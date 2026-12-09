import "server-only";
import {
  addDays,
  isoDate,
  latestSeasonBefore,
  proposeSeasonDates,
  type SeasonMarketPlan,
} from "@marktwerk/core";
import { event, eventPreset, eventType, venue } from "@marktwerk/db/schema";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne } from "drizzle-orm";
import { db } from "../db";
import { type ScheduleContextEvent, scheduledEventsBetween } from "../services/events";

export type SeasonPlanMarket = {
  id: string;
  name: string;
  color: string | null;
  typeKey: string;
  typeNameDe: string;
  typeNameEn: string;
  venueId: string;
  venueName: string;
  /** Number of its dates in the source season (not cancelled). */
  sourceCount: number;
  plan: SeasonMarketPlan;
  /** The market's dates already in the target season (any status but archived): the week rule looks at them. */
  existing: { id: string; startsOn: string; endsOn: string; status: string }[];
};

export type SeasonPlanView = {
  season: number;
  /** null: no season before the target has dates of any market. */
  sourceSeason: number | null;
  /** Seasons with market dates before the target, newest first (the "Vorlage" picker). */
  sourceSeasons: number[];
  /** Active markets with dates in the source season, by name. */
  markets: SeasonPlanMarket[];
  /** Active markets without a date in the source season: they are planned with "Markt planen". */
  withoutSource: { id: string; name: string; color: string | null; typeKey: string }[];
  /** Every scheduled date around the target season, for the venue and holiday hints of edited dates. */
  context: ScheduleContextEvent[];
};

/**
 * "Saison planen" (UX-D16): the proposal for every active market, from its dates of the source season (default: the
 * latest season before the target with market dates) moved to the same weekday and KW in the target season. Dates
 * in a week the market already has a date in are left out (`proposeSeasonDates`). Archived and inactive markets
 * and single events (no market) are not part of it. Read-only.
 */
export async function getSeasonPlan(
  season: number,
  requestedSource?: number | null,
): Promise<SeasonPlanView> {
  const seasonRows = await db
    .selectDistinct({ season: event.season })
    .from(event)
    .where(
      and(
        isNotNull(event.presetId),
        isNull(event.archivedAt),
        ne(event.status, "cancelled"),
        lte(event.season, season - 1),
      ),
    );
  const sourceSeasons = seasonRows.map((r) => r.season).sort((a, b) => b - a);
  const sourceSeason =
    requestedSource && sourceSeasons.includes(requestedSource)
      ? requestedSource
      : latestSeasonBefore(sourceSeasons, season);

  const presets = await db
    .select({
      id: eventPreset.id,
      name: eventPreset.name,
      color: eventPreset.color,
      typeKey: eventType.key,
      typeNameDe: eventType.nameDe,
      typeNameEn: eventType.nameEn,
      venueId: venue.id,
      venueName: venue.name,
    })
    .from(eventPreset)
    .innerJoin(eventType, eq(eventType.id, eventPreset.eventTypeId))
    .innerJoin(venue, eq(venue.id, eventPreset.venueId))
    .where(and(isNull(eventPreset.archivedAt), eq(eventPreset.active, true)))
    .orderBy(asc(eventPreset.name));
  const ids = presets.map((p) => p.id);
  const from = addDays(isoDate(season, 1, 1), -7);
  const to = addDays(isoDate(season, 12, 31), 7);
  const [sourceRows, targetRows, context] = await Promise.all([
    ids.length > 0 && sourceSeason !== null
      ? db
          .select({ presetId: event.presetId, startsOn: event.startsOn, endsOn: event.endsOn })
          .from(event)
          .where(
            and(
              inArray(event.presetId, ids),
              eq(event.season, sourceSeason),
              isNull(event.archivedAt),
              ne(event.status, "cancelled"),
            ),
          )
          .orderBy(asc(event.startsOn))
      : Promise.resolve([]),
    ids.length > 0
      ? db
          .select({
            id: event.id,
            presetId: event.presetId,
            startsOn: event.startsOn,
            endsOn: event.endsOn,
            status: event.status,
          })
          .from(event)
          .where(
            and(
              inArray(event.presetId, ids),
              isNull(event.archivedAt),
              gte(event.startsOn, from),
              lte(event.startsOn, to),
            ),
          )
          .orderBy(asc(event.startsOn))
      : Promise.resolve([]),
    scheduledEventsBetween(from, to),
  ]);

  const markets: SeasonPlanMarket[] = [];
  const withoutSource: SeasonPlanView["withoutSource"] = [];
  for (const preset of presets) {
    const source = sourceRows.filter((r) => r.presetId === preset.id);
    if (source.length === 0) {
      withoutSource.push({
        id: preset.id,
        name: preset.name,
        color: preset.color,
        typeKey: preset.typeKey,
      });
      continue;
    }
    const around = targetRows.filter((r) => r.presetId === preset.id);
    markets.push({
      ...preset,
      sourceCount: source.length,
      plan: proposeSeasonDates(source, season, around),
      existing: around
        .filter((r) => r.startsOn.startsWith(`${season}-`))
        .map(({ id, startsOn, endsOn, status }) => ({ id, startsOn, endsOn, status })),
    });
  }
  return { season, sourceSeason, sourceSeasons, markets, withoutSource, context };
}
