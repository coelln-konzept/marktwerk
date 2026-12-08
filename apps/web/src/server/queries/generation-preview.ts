import "server-only";
import {
  businessDate,
  defaultAnchors,
  endsOnFor,
  groupConsecutiveDates,
  marketSeasonPermitCovers,
  type PermitStatus,
} from "@marktwerk/core";
import {
  checklistTemplate,
  eventPresetTemplate,
  eventType,
  marketPermitBlueprint,
  permit,
  venue,
} from "@marktwerk/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import {
  EventInputError,
  MAX_EVENT_DAYS,
  presetTemplate,
  validatePlannableDates,
} from "../services/events";
import {
  desiredTasks,
  type EventContext,
  loadDueDefaults,
  loadPublishedVersions,
} from "../services/task-instantiation";

/** What one new date would bring along, worked out without writing anything. */
export type DatePreview = {
  startsOn: string;
  tasks: number;
  dueNow: number;
  permitsCovered: number;
  permitsNew: number;
};

export type GenerationPreview = {
  dates: DatePreview[];
  noTemplate: boolean;
  noRequirements: boolean;
};

/**
 * Read-only preview of "Markt planen": tasks from templates + market blueprints coverage (ADR 0026).
 */
export async function previewGeneration(
  presetId: string,
  rawDates: string[],
  options: { merge?: boolean } = {},
): Promise<GenerationPreview> {
  const days = validatePlannableDates(rawDates);
  const template = await presetTemplate(presetId);
  const plan = options.merge
    ? groupConsecutiveDates(days, template.durationDays, MAX_EVENT_DAYS)
    : days.map((startsOn) => ({ startsOn, durationDays: template.durationDays }));
  const today = businessDate();

  return db.transaction(
    async (tx) => {
      const [meta] = await tx
        .select({ typeKey: eventType.key, venueKind: venue.kind })
        .from(eventType)
        .innerJoin(venue, eq(venue.id, template.venueId))
        .where(eq(eventType.id, template.eventTypeId));
      if (!meta) throw new EventInputError("preset_not_found");

      const links = await tx
        .select({ templateId: eventPresetTemplate.templateId })
        .from(eventPresetTemplate)
        .innerJoin(checklistTemplate, eq(checklistTemplate.id, eventPresetTemplate.templateId))
        .where(
          and(
            eq(eventPresetTemplate.presetId, presetId),
            eq(checklistTemplate.kind, "event"),
            isNull(checklistTemplate.archivedAt),
          ),
        )
        .orderBy(asc(eventPresetTemplate.sort), asc(checklistTemplate.name));
      const versions = await loadPublishedVersions(tx, [
        ...new Set(links.map((l) => l.templateId)),
      ]);
      const defaults = await loadDueDefaults(tx);

      const blueprints = await tx
        .select()
        .from(marketPermitBlueprint)
        .where(
          and(
            eq(marketPermitBlueprint.presetId, presetId),
            isNull(marketPermitBlueprint.archivedAt),
          ),
        );
      const existingPermits =
        blueprints.length === 0
          ? []
          : await tx
              .select({
                blueprintId: permit.blueprintId,
                status: permit.status,
                season: permit.season,
                validUntil: permit.validUntil,
              })
              .from(permit)
              .where(
                and(
                  eq(permit.scope, "market_season"),
                  eq(permit.presetId, presetId),
                  isNull(permit.archivedAt),
                ),
              );

      const pool: {
        blueprintId: string | null;
        status: PermitStatus;
        season: number | null;
        validUntil: string | null;
      }[] = existingPermits.map((p) => ({
        blueprintId: p.blueprintId,
        status: p.status,
        season: p.season,
        validUntil: p.validUntil,
      }));

      const dates: DatePreview[] = [];
      for (const { startsOn, durationDays } of plan) {
        const endsOn = endsOnFor(startsOn, durationDays);
        const ev: EventContext = {
          id: startsOn,
          name: template.name,
          startsOn,
          endsOn,
          presetId,
          facts: {
            eventTypeKey: meta.typeKey,
            venueId: template.venueId,
            venueKind: meta.venueKind,
          },
          anchors: new Map(Object.entries(defaultAnchors(startsOn, durationDays))),
          duties: new Map(),
        };
        let tasks = 0;
        let dueNow = 0;
        for (const link of links) {
          const version = versions.get(link.templateId);
          if (!version) continue;
          for (const d of desiredTasks(version, ev, defaults).desired) {
            if (d.parentKey) continue;
            tasks += 1;
            if (d.dueAt !== null && businessDate(new Date(d.dueAt)) <= today) dueNow += 1;
          }
        }

        let permitsCovered = 0;
        let permitsNew = 0;
        const season = Number(startsOn.slice(0, 4));
        for (const bp of blueprints) {
          if (bp.scope === "per_event") {
            permitsNew += 1;
            continue;
          }
          const covered = pool.some(
            (p) => p.blueprintId === bp.id && marketSeasonPermitCovers(p, season, endsOn),
          );
          if (covered) {
            permitsCovered += 1;
          } else {
            permitsNew += 1;
            pool.push({ blueprintId: bp.id, status: "open", season, validUntil: null });
          }
        }
        dates.push({ startsOn, tasks, dueNow, permitsCovered, permitsNew });
      }
      return { dates, noTemplate: versions.size === 0, noRequirements: blueprints.length === 0 };
    },
    { accessMode: "read only" },
  );
}
