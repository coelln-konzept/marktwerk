import "server-only";
import {
  addDays,
  can,
  dateInSameWeek,
  isInEventDateRange,
  isIsoDate,
  isoDate,
} from "@marktwerk/core";
import { event } from "@marktwerk/db/schema";
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import { todayIn } from "@/lib/format";
import type { Actor } from "../actor";
import { db } from "../db";
import {
  type CreatedEvent,
  EventInputError,
  type EventTemplate,
  instantiateEvents,
  MAX_DATES_PER_RUN,
  MAX_EVENT_DAYS,
  MAX_SEASON_DATES,
  presetTemplate,
} from "./events";

/** The dates ticked for one market in "Saison planen". */
export type SeasonMarketSelection = {
  presetId: string;
  days: { startsOn: string; durationDays: number }[];
};

export type SeasonPlanResult = {
  /** Markets that got at least one new date. */
  markets: number;
  created: CreatedEvent[];
  /** Ticked dates left out because the market has a date in that week by now (a second run, a second tab). */
  skipped: number;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The market's dates (not archived, any status, also cancelled ones: a cancelled week was decided already) around
 * the target season, for the "already a date in that week" rule. A week a little into the neighbour years counts
 * too: KW 1 can start in December.
 */
export async function marketDatesAround(
  runner: Pick<Tx, "select">,
  presetId: string,
  season: number,
): Promise<{ startsOn: string }[]> {
  return runner
    .select({ startsOn: event.startsOn })
    .from(event)
    .where(
      and(
        eq(event.presetId, presetId),
        isNull(event.archivedAt),
        gte(event.startsOn, addDays(isoDate(season, 1, 1), -7)),
        lte(event.startsOn, addDays(isoDate(season, 12, 31), 7)),
      ),
    );
}

function validSelection(
  season: number,
  markets: SeasonMarketSelection[],
  today: string,
): SeasonMarketSelection[] {
  if (!Number.isInteger(season)) throw new EventInputError("invalid_season");
  const byPreset = new Map<string, Map<string, number>>();
  for (const market of markets) {
    if (typeof market?.presetId !== "string" || !Array.isArray(market.days))
      throw new EventInputError("invalid_selection");
    const days = byPreset.get(market.presetId) ?? new Map<string, number>();
    for (const day of market.days) {
      const startsOn = day?.startsOn;
      if (!isIsoDate(startsOn)) throw new EventInputError("invalid_date");
      // Every date belongs to the season being planned, and lies in the plannable years (UX-041).
      if (!startsOn.startsWith(`${season}-`) || !isInEventDateRange(startsOn, today))
        throw new EventInputError("date_out_of_season");
      const n = day.durationDays;
      if (!Number.isInteger(n) || n < 1 || n > MAX_EVENT_DAYS)
        throw new EventInputError("invalid_duration");
      days.set(startsOn, n);
    }
    byPreset.set(market.presetId, days);
  }
  const selection = [...byPreset].flatMap(([presetId, days]) =>
    days.size === 0
      ? []
      : [
          {
            presetId,
            days: [...days]
              .map(([startsOn, durationDays]) => ({ startsOn, durationDays }))
              .sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1)),
          },
        ],
  );
  const total = selection.reduce((n, m) => n + m.days.length, 0);
  if (total === 0) throw new EventInputError("no_dates");
  if (total > MAX_SEASON_DATES || selection.some((m) => m.days.length > MAX_DATES_PER_RUN))
    throw new EventInputError("too_many_dates");
  return selection;
}

/**
 * "Saison planen" (UX-D16): creates the ticked dates of every market in one go. Each market goes through THE one
 * instantiation path (`instantiateEvents`, so tasks from the market's template, the logbook fill with its season
 * permits and an `event.create` audit entry per date, source "season"), all in **one transaction**: the run is all
 * or nothing, so a failure (a market archived meanwhile) never leaves half a season, and the toast's counts and its
 * Rückgängig cover exactly one run. Dates whose week already holds one of the market's dates are skipped again here
 * (a second tab, a double submit), so the run can be repeated safely.
 */
export async function planSeason(
  actor: Actor,
  input: { season: number; markets: SeasonMarketSelection[] },
  today: string = todayIn(),
): Promise<SeasonPlanResult> {
  if (!can(actor.role, "event", "write")) forbidden();
  const selection = validSelection(input.season, input.markets, today);
  // Only active, not archived markets (throws preset_not_found otherwise), checked before anything is written.
  const templates = new Map<string, EventTemplate>();
  for (const market of selection)
    templates.set(market.presetId, await presetTemplate(market.presetId));

  return db.transaction(async (tx) => {
    const result: SeasonPlanResult = { markets: 0, created: [], skipped: 0 };
    for (const market of selection) {
      const template = templates.get(market.presetId) as EventTemplate;
      // Two runs for the same market wait for each other, so the week check below sees the other's dates.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`season-plan:${market.presetId}`}, 0))`,
      );
      const existing = await marketDatesAround(tx, market.presetId, input.season);
      const days = market.days.filter((d) => dateInSameWeek(d.startsOn, existing) === null);
      result.skipped += market.days.length - days.length;
      if (days.length === 0) continue;
      const created = await instantiateEvents(tx, actor, template, days, "season");
      result.markets += 1;
      result.created.push(...created);
    }
    return result;
  });
}
