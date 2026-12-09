import "server-only";
import { computeApplyBy, marketSeasonPermitCovers } from "@marktwerk/core";
import {
  auditLog,
  document,
  event,
  eventPreset,
  marketPermitBlueprint,
  permit,
  permitMarket,
  seasonBundleTemplate,
  seasonBundleTemplateMarket,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNull, ne, notExists, sql } from "drizzle-orm";
import type { Actor } from "../actor";
import { audit } from "./audit";
import type { Tx } from "./permits";

/**
 * Simple, transparent permit sync hooks (ADR 0026):
 * 1. `ensurePermitsForNewEvents`: when Termine are created, ensures market_season permits,
 *    per_event permits, and season_bundle permits exist, and flags already-applied/granted permits.
 * 2. `flagPermitsOnDateChange`: when a Termin is moved, cancelled, or deleted, flags any
 *    applied/granted market_season or season_bundle permits covering that market & season.
 * 3. `updateEventPermitsOnMove`: updates `applyBy` for open per-event permits from blueprints.
 *
 * No task creation, no M:N event_permit table, no auto-confirm.
 */

export async function ensurePermitsForNewEvents(
  tx: Tx,
  eventIds: readonly string[],
  actor?: Pick<Actor, "id">,
): Promise<{ createdPermits: string[]; flaggedPermits: number }> {
  const result = { createdPermits: [] as string[], flaggedPermits: 0 };
  if (eventIds.length === 0) return result;

  const events = await tx
    .select({
      id: event.id,
      presetId: event.presetId,
      startsOn: event.startsOn,
      endsOn: event.endsOn,
      season: event.season,
    })
    .from(event)
    .where(and(inArray(event.id, [...eventIds]), isNull(event.archivedAt)))
    .orderBy(asc(event.startsOn), asc(event.id));

  const withPreset = events.filter(
    (e): e is typeof e & { presetId: string } => e.presetId !== null,
  );
  if (withPreset.length === 0) return result;

  const presetIds = [...new Set(withPreset.map((e) => e.presetId))];
  const seasons = [...new Set(withPreset.map((e) => e.season))];

  // Two runs for the same Markt at the same time (two tabs, a double click) would both find no season permit and both
  // make one (AU22). Locking the Märkte first makes the second run wait and then see the first one's permits. NO KEY
  // UPDATE: the new events' foreign keys already hold KEY SHARE on these rows, which FOR UPDATE would deadlock against.
  await tx
    .select({ id: eventPreset.id })
    .from(eventPreset)
    .where(inArray(eventPreset.id, [...presetIds].sort()))
    .orderBy(eventPreset.id)
    .for("no key update");

  const blueprints = await tx
    .select()
    .from(marketPermitBlueprint)
    .where(
      and(
        inArray(marketPermitBlueprint.presetId, presetIds),
        isNull(marketPermitBlueprint.archivedAt),
      ),
    )
    .orderBy(asc(marketPermitBlueprint.sort), asc(marketPermitBlueprint.title));

  // Existing market_season permits for these markets (including multi-year granted ones)
  const existingSeasonPermits = await tx
    .select()
    .from(permit)
    .where(
      and(
        eq(permit.scope, "market_season"),
        inArray(permit.presetId, presetIds),
        isNull(permit.archivedAt),
      ),
    );

  // Flag any already applied/granted market_season permits for the touched (presetId, season) pairs
  const touchedPairs = new Set(withPreset.map((e) => `${e.presetId}:${e.season}`));
  const toFlag = existingSeasonPermits
    .filter(
      (p) =>
        p.presetId &&
        p.season !== null &&
        touchedPairs.has(`${p.presetId}:${p.season}`) &&
        (p.status === "applied" || p.status === "granted"),
    )
    .map((p) => p.id);

  // 1. Market-season permits (one per blueprint + season, unless covered by existing/multi-year)
  for (const key of touchedPairs) {
    const [presetId, seasonStr] = key.split(":") as [string, string];
    const season = Number(seasonStr);
    const pairEvents = withPreset.filter((e) => e.presetId === presetId && e.season === season);
    const earliest = pairEvents[0]?.startsOn;
    const latestEnd = pairEvents.at(-1)?.endsOn;
    if (!earliest) continue;

    for (const bp of blueprints) {
      if (bp.presetId !== presetId || bp.scope !== "per_season") continue;
      const covered = existingSeasonPermits.some(
        (p) =>
          p.presetId === presetId &&
          p.blueprintId === bp.id &&
          marketSeasonPermitCovers(p, season, latestEnd),
      );
      if (covered) continue;

      const applyBy = computeApplyBy(earliest, bp.leadTimeDays, bp.applyByMd);
      const [created] = await tx
        .insert(permit)
        .values({
          scope: "market_season",
          presetId,
          season,
          blueprintId: bp.id,
          title: bp.title,
          category: bp.category,
          authorityContactId: bp.authorityContactId,
          status: "open",
          applyBy,
        })
        .returning();
      if (created) {
        existingSeasonPermits.push(created);
        result.createdPermits.push(created.id);
      }
    }
  }

  // 2. Per-event permits (e.g. Halteverbot / PVBT)
  for (const ev of withPreset) {
    for (const bp of blueprints) {
      if (bp.presetId !== ev.presetId || bp.scope !== "per_event") continue;
      const applyBy = computeApplyBy(ev.startsOn, bp.leadTimeDays, bp.applyByMd);
      const [created] = await tx
        .insert(permit)
        .values({
          scope: "event",
          eventId: ev.id,
          season: ev.season,
          blueprintId: bp.id,
          title: bp.title,
          category: bp.category,
          authorityContactId: bp.authorityContactId,
          status: "open",
          applyBy,
        })
        .returning({ id: permit.id });
      if (created) result.createdPermits.push(created.id);
    }
  }

  // 3. Reusable season bundle templates (e.g. Toiletten)
  const bundleLinks = await tx
    .select({
      templateId: seasonBundleTemplateMarket.templateId,
      presetId: seasonBundleTemplateMarket.presetId,
    })
    .from(seasonBundleTemplateMarket)
    .where(inArray(seasonBundleTemplateMarket.presetId, presetIds));

  const templateIds = [...new Set(bundleLinks.map((l) => l.templateId))].sort();
  if (templateIds.length > 0) {
    // A bundle spans several Märkte: runs for different Märkte of one bundle must not both create it (AU22).
    await tx
      .select({ id: seasonBundleTemplate.id })
      .from(seasonBundleTemplate)
      .where(inArray(seasonBundleTemplate.id, templateIds))
      .orderBy(seasonBundleTemplate.id)
      .for("update");
    const templates = await tx
      .select()
      .from(seasonBundleTemplate)
      .where(
        and(inArray(seasonBundleTemplate.id, templateIds), isNull(seasonBundleTemplate.archivedAt)),
      );
    const allTemplateMarkets = await tx
      .select({
        templateId: seasonBundleTemplateMarket.templateId,
        presetId: seasonBundleTemplateMarket.presetId,
      })
      .from(seasonBundleTemplateMarket)
      .where(inArray(seasonBundleTemplateMarket.templateId, templateIds));

    const existingBundles = await tx
      .select()
      .from(permit)
      .where(
        and(
          eq(permit.scope, "season_bundle"),
          inArray(permit.season, seasons),
          isNull(permit.archivedAt),
        ),
      );

    for (const tpl of templates) {
      const tplPresets = allTemplateMarkets
        .filter((m) => m.templateId === tpl.id)
        .map((m) => m.presetId);
      for (const season of seasons) {
        const matchingEvents = withPreset.filter(
          (e) => e.season === season && tplPresets.includes(e.presetId),
        );
        if (matchingEvents.length === 0) continue;

        const existing = existingBundles.find(
          (b) => b.bundleTemplateId === tpl.id && b.season === season,
        );
        if (existing) {
          if (existing.status === "applied" || existing.status === "granted") {
            toFlag.push(existing.id);
          }
          continue;
        }

        const earliest = matchingEvents[0]?.startsOn;
        if (!earliest) continue;
        const applyBy = computeApplyBy(earliest, tpl.leadTimeDays, tpl.applyByMd);
        const [created] = await tx
          .insert(permit)
          .values({
            scope: "season_bundle",
            season,
            bundleTemplateId: tpl.id,
            title: tpl.title,
            category: tpl.category,
            authorityContactId: tpl.authorityContactId,
            status: "open",
            applyBy,
          })
          .returning();
        if (created) {
          if (tplPresets.length > 0) {
            await tx
              .insert(permitMarket)
              .values(tplPresets.map((presetId) => ({ permitId: created.id, presetId })))
              .onConflictDoNothing();
          }
          existingBundles.push(created);
          result.createdPermits.push(created.id);
        }
      }
    }
  }

  // Also flag any ad-hoc season_bundle permits covering these markets that are already applied/granted
  const existingAdHocBundleLinks = await tx
    .select({ permitId: permitMarket.permitId })
    .from(permitMarket)
    .innerJoin(permit, eq(permit.id, permitMarket.permitId))
    .where(
      and(
        inArray(permitMarket.presetId, presetIds),
        inArray(permit.season, seasons),
        eq(permit.scope, "season_bundle"),
        isNull(permit.archivedAt),
        inArray(permit.status, ["applied", "granted"]),
      ),
    );
  for (const row of existingAdHocBundleLinks) toFlag.push(row.permitId);

  const uniqueToFlag = [...new Set(toFlag)];
  if (uniqueToFlag.length > 0) {
    await tx
      .update(permit)
      .set({ datesChangedAt: new Date() })
      .where(inArray(permit.id, uniqueToFlag));
    result.flaggedPermits = uniqueToFlag.length;
  }

  if (actor && result.createdPermits.length > 0) {
    await audit(
      tx,
      actor.id,
      result.createdPermits.map((id) => ({
        action: "permit.create",
        entityType: "permit",
        entityId: id,
        diff: { source: "event_plan" },
      })),
    );
  }

  return result;
}

/**
 * Flags all `applied` or `granted` market_season and season_bundle permits covering `(presetId, season)`
 * with `datesChangedAt = now()` whenever a Termin is moved, cancelled, or deleted (ADR 0026).
 */
export async function flagPermitsOnDateChange(
  tx: Tx,
  presetId: string | null,
  season: number,
): Promise<number> {
  if (!presetId) return 0;
  const seasonPermits = await tx
    .select({ id: permit.id })
    .from(permit)
    .where(
      and(
        eq(permit.scope, "market_season"),
        eq(permit.presetId, presetId),
        eq(permit.season, season),
        isNull(permit.archivedAt),
        inArray(permit.status, ["applied", "granted"]),
      ),
    );
  const bundlePermits = await tx
    .select({ id: permit.id })
    .from(permitMarket)
    .innerJoin(permit, eq(permit.id, permitMarket.permitId))
    .where(
      and(
        eq(permitMarket.presetId, presetId),
        eq(permit.scope, "season_bundle"),
        eq(permit.season, season),
        isNull(permit.archivedAt),
        inArray(permit.status, ["applied", "granted"]),
      ),
    );
  const ids = [...new Set([...seasonPermits, ...bundlePermits].map((r) => r.id))];
  if (ids.length === 0) return 0;
  await tx.update(permit).set({ datesChangedAt: new Date() }).where(inArray(permit.id, ids));
  return ids.length;
}

export type PermitMovePlan = {
  /** Open date permits from a blueprint: their "Antrag bis" follows the new first day (old → new). */
  moving: { id: string; title: string; from: string | null; to: string }[];
  /** Open date permits made by hand (no blueprint): their "Antrag bis" stays. */
  kept: { id: string; title: string; applyBy: string }[];
};

/**
 * What a move of a Termin to `newStartsOn` does to its own open permits (scope `event`), nothing written. Used by
 * the "Verschieben" preview and by `updateEventPermitsOnMove`, so both always agree (UX-D3, ADR 0026).
 */
export async function planEventPermitsOnMove(
  q: Pick<Tx, "select">,
  eventId: string,
  newStartsOn: string,
): Promise<PermitMovePlan> {
  const rows = await q
    .select({
      id: permit.id,
      title: permit.title,
      applyBy: permit.applyBy,
      leadTimeDays: marketPermitBlueprint.leadTimeDays,
      applyByMd: marketPermitBlueprint.applyByMd,
    })
    .from(permit)
    .leftJoin(marketPermitBlueprint, eq(marketPermitBlueprint.id, permit.blueprintId))
    .where(
      and(
        eq(permit.scope, "event"),
        eq(permit.eventId, eventId),
        eq(permit.status, "open"),
        isNull(permit.archivedAt),
      ),
    )
    .orderBy(asc(permit.title), asc(permit.id));
  const plan: PermitMovePlan = { moving: [], kept: [] };
  for (const r of rows) {
    if (r.leadTimeDays === null) {
      if (r.applyBy) plan.kept.push({ id: r.id, title: r.title, applyBy: r.applyBy });
      continue;
    }
    const to = computeApplyBy(newStartsOn, r.leadTimeDays, r.applyByMd);
    if (to !== r.applyBy) plan.moving.push({ id: r.id, title: r.title, from: r.applyBy, to });
  }
  return plan;
}

/**
 * Updates `applyBy` (and the season) of the open per-event permits derived from a blueprint when a Termin moves.
 * Returns the permits whose "Antrag bis" changed.
 */
export async function updateEventPermitsOnMove(
  tx: Tx,
  eventId: string,
  newStartsOn: string,
  newSeason: number,
): Promise<PermitMovePlan["moving"]> {
  const { moving } = await planEventPermitsOnMove(tx, eventId, newStartsOn);
  for (const row of moving) {
    await tx.update(permit).set({ applyBy: row.to }).where(eq(permit.id, row.id));
  }
  await tx
    .update(permit)
    .set({ season: newSeason })
    .where(
      and(
        eq(permit.scope, "event"),
        eq(permit.eventId, eventId),
        isNull(permit.archivedAt),
        ne(permit.season, newSeason),
      ),
    );
  return moving;
}

/**
 * Undo of a "Markt planen" / "Saison planen" run (AU21, ADR 0026): archives the permits `ensurePermitsForNewEvents`
 * created for the undone dates that nobody has worked on since (still `open`, no audit entry but their creation, no
 * document) and that nothing else needs: a date's own permit (scope `event`) of an undone date; a season permit or
 * season bundle only when no other date of its Markt (bundle: of its Märkte) in that season is left. Archived
 * permits can be restored in the Archiv. Returns the archived permit ids.
 */
export async function archiveUntouchedRunPermits(
  tx: Tx,
  actorId: string,
  undoneEventIds: readonly string[],
): Promise<string[]> {
  const ids = [...new Set(undoneEventIds)];
  if (ids.length === 0) return [];
  const undone = await tx
    .select({ presetId: event.presetId, season: event.season })
    .from(event)
    .where(inArray(event.id, ids));
  const presetIds = [...new Set(undone.flatMap((e) => (e.presetId ? [e.presetId] : [])))];
  const seasons = [...new Set(undone.map((e) => e.season))];

  const untouched = and(
    isNull(permit.archivedAt),
    eq(permit.status, "open"),
    notExists(
      tx
        .select({ one: sql`1` })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, "permit"),
            eq(auditLog.entityId, permit.id),
            ne(auditLog.action, "permit.create"),
          ),
        ),
    ),
    notExists(tx.select({ one: sql`1` }).from(document).where(eq(document.permitId, permit.id))),
  );
  // A live date of this Markt in this season (outside the undone ones).
  const liveDateOf = (presetCol: unknown) =>
    sql`exists (select 1 from ${event} e where e.preset_id = ${presetCol} and e.season = ${permit.season}
      and e.archived_at is null and e.id not in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )}))`;

  const own = await tx
    .select({ id: permit.id })
    .from(permit)
    .where(and(eq(permit.scope, "event"), inArray(permit.eventId, ids), untouched));
  const seasonal =
    presetIds.length === 0
      ? []
      : await tx
          .select({ id: permit.id })
          .from(permit)
          .where(
            and(
              eq(permit.scope, "market_season"),
              inArray(permit.presetId, presetIds),
              inArray(permit.season, seasons),
              untouched,
              sql`not ${liveDateOf(permit.presetId)}`,
            ),
          );
  const bundles =
    presetIds.length === 0
      ? []
      : await tx
          .select({ id: permit.id })
          .from(permit)
          .where(
            and(
              eq(permit.scope, "season_bundle"),
              inArray(permit.season, seasons),
              untouched,
              sql`exists (select 1 from ${permitMarket} pm where pm.permit_id = ${permit.id}
                and pm.preset_id in (${sql.join(
                  presetIds.map((id) => sql`${id}`),
                  sql`, `,
                )}))`,
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(permitMarket)
                  .where(
                    and(
                      eq(permitMarket.permitId, permit.id),
                      sql`${liveDateOf(permitMarket.presetId)}`,
                    ),
                  ),
              ),
            ),
          );
  const archived = [...new Set([...own, ...seasonal, ...bundles].map((p) => p.id))].sort();
  if (archived.length === 0) return [];
  await tx.update(permit).set({ archivedAt: new Date() }).where(inArray(permit.id, archived));
  await audit(
    tx,
    actorId,
    archived.map((id) => ({
      action: "permit.archive",
      entityType: "permit",
      entityId: id,
      diff: { source: "event_undo", eventIds: ids },
    })),
  );
  return archived;
}
