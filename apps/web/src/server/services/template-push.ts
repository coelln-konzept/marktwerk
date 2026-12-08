import "server-only";
import {
  applyItemDiff,
  type ConflictReason,
  can,
  type DiffField,
  type DiffItem,
  diffTemplateItems,
  type ItemDiff,
  itemDiffSize,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  checklistTemplate,
  eventPreset,
  eventType,
  templateItem,
  templateVersion,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import type { TemplateItemRow } from "./task-instantiation";
import {
  type ApplyResult,
  applyTemplateToUpcomingEvents,
  countDueNowOnUpcomingEvents,
} from "./template-propagation";
import { itemFields, publishItemsAsVersion } from "./templates";

/*
 * "An Märkte weitergeben…" (ADR 0025, spec 2026-12-01 A1): the Grundvorlage or a Typvorlage hands its published
 * version down one level, to the copies made from it. Deliberate like every template change: nothing is
 * pre-selected, each target shows a three-way preview (core `diffTemplateItems`), removals are separate unticked
 * choices, and items the target changed itself stay. Applying publishes a new version of each picked target and
 * moves its `synced_from_version_id`; optionally the market's upcoming dates take it over through the one date
 * propagation path. One level per push: a Typvorlage's markets need their own push.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type PushError =
  | "not_found"
  | "not_a_source"
  | "no_published_version"
  | "no_targets"
  | "not_applicable"
  | "invalid_input";

export class TemplatePushError extends Error {
  constructor(readonly code: PushError) {
    super(code);
  }
}

/** At most this many targets in one push (there are ~30 markets). */
export const MAX_PUSH_TARGETS = 150;

export type PushTargetPlan = {
  templateId: string;
  name: string;
  level: "type_template" | "market";
  /** The market (Markt-Vorlage) or the event type (Typvorlage) the target belongs to. */
  ownerName: string;
  /** The source version the target was copied from or last synced to. */
  baseVersion: number | null;
  /** The target's current published version. */
  targetVersion: number;
  /** An open draft blocks the push (it would be published over it). */
  hasDraft: boolean;
  /** The target is at the source's published version already. */
  upToDate: boolean;
  add: { key: string; title: string }[];
  update: { key: string; title: string; fields: DiffField[] }[];
  conflict: { key: string; title: string; reason: ConflictReason }[];
  remove: { key: string; title: string; parentKey: string | null }[];
  /** add + update + offered removals */
  size: number;
  /**
   * Market targets: new tasks the upcoming dates would get due today with "auch auf kommende Termine anwenden",
   * because their date has passed (UX-D17, "n sofort fällig"); 0 otherwise.
   */
  dueNowOnDates: number;
};

export type PushPreview = {
  templateId: string;
  templateName: string;
  level: "master" | "type_template";
  /** The type name of a Typvorlage (for "Aus Typvorlage Flohmarkt v4 übernommen"). */
  typeName: string | null;
  version: { id: string; version: number; changeNote: string | null };
  targets: PushTargetPlan[];
};

type Source = {
  id: string;
  name: string;
  level: "master" | "type_template";
  typeName: string | null;
  version: { id: string; version: number; changeNote: string | null };
  items: DiffItem[];
  versionIds: string[];
};

type Planned = {
  plan: PushTargetPlan;
  target: DiffItem[];
  diff: ItemDiff;
  ownerPresetId: string | null;
};

const asItems = (rows: (typeof templateItem.$inferSelect)[]): DiffItem[] =>
  rows.map((r) => ({ stableKey: r.stableKey, ...itemFields(r) }));

async function itemsOfVersions(tx: Tx, versionIds: string[]) {
  const result = new Map<string, DiffItem[]>();
  if (versionIds.length === 0) return result;
  const rows = await tx
    .select()
    .from(templateItem)
    .where(inArray(templateItem.versionId, versionIds))
    .orderBy(asc(templateItem.sort), asc(templateItem.createdAt));
  for (const id of versionIds) result.set(id, asItems(rows.filter((r) => r.versionId === id)));
  return result;
}

/** The Grundvorlage or a Typvorlage with its published version; anything else is not a push source. */
async function loadSource(tx: Tx, templateId: string): Promise<Source> {
  if (!isUuid(templateId)) throw new TemplatePushError("not_found");
  const [row] = await tx
    .select({
      id: checklistTemplate.id,
      name: checklistTemplate.name,
      isMaster: checklistTemplate.isMaster,
      typeTemplateForId: checklistTemplate.typeTemplateForId,
      typeName: eventType.nameDe,
    })
    .from(checklistTemplate)
    .leftJoin(eventType, eq(eventType.id, checklistTemplate.typeTemplateForId))
    .where(and(eq(checklistTemplate.id, templateId), isNull(checklistTemplate.archivedAt)));
  if (!row) throw new TemplatePushError("not_found");
  if (!row.isMaster && !row.typeTemplateForId) throw new TemplatePushError("not_a_source");
  const versions = await tx
    .select({
      id: templateVersion.id,
      version: templateVersion.version,
      status: templateVersion.status,
      changeNote: templateVersion.changeNote,
    })
    .from(templateVersion)
    .where(eq(templateVersion.templateId, row.id));
  const published = versions.find((v) => v.status === "published");
  if (!published) throw new TemplatePushError("no_published_version");
  const items = (await itemsOfVersions(tx, [published.id])).get(published.id) ?? [];
  return {
    id: row.id,
    name: row.name,
    level: row.isMaster ? "master" : "type_template",
    typeName: row.typeName,
    version: { id: published.id, version: published.version, changeNote: published.changeNote },
    items,
    versionIds: versions.map((v) => v.id),
  };
}

/**
 * The copies one level below the source: templates whose `synced_from_version_id` is a version of it. From the
 * Grundvorlage: the Typvorlagen and the markets copied directly from it; from a Typvorlage: its markets. Archived
 * templates, archived markets and types, and copies without a published version are left out.
 */
async function planTargets(tx: Tx, source: Source, only?: string[]): Promise<Planned[]> {
  const rows = await tx
    .select({
      id: checklistTemplate.id,
      name: checklistTemplate.name,
      ownerPresetId: checklistTemplate.ownerPresetId,
      typeTemplateForId: checklistTemplate.typeTemplateForId,
      syncedFromVersionId: checklistTemplate.syncedFromVersionId,
      presetName: eventPreset.name,
      presetArchivedAt: eventPreset.archivedAt,
      typeName: eventType.nameDe,
      typeArchivedAt: eventType.archivedAt,
    })
    .from(checklistTemplate)
    .leftJoin(eventPreset, eq(eventPreset.id, checklistTemplate.ownerPresetId))
    .leftJoin(eventType, eq(eventType.id, checklistTemplate.typeTemplateForId))
    .where(
      and(
        inArray(checklistTemplate.syncedFromVersionId, source.versionIds),
        isNull(checklistTemplate.archivedAt),
        only ? inArray(checklistTemplate.id, only) : undefined,
      ),
    )
    .orderBy(asc(checklistTemplate.name));
  const targets = rows.filter((r) =>
    r.ownerPresetId
      ? r.presetName !== null && r.presetArchivedAt === null
      : r.typeTemplateForId !== null && r.typeArchivedAt === null,
  );
  if (targets.length === 0) return [];
  const versions = await tx
    .select({
      id: templateVersion.id,
      templateId: templateVersion.templateId,
      version: templateVersion.version,
      status: templateVersion.status,
    })
    .from(templateVersion)
    .where(
      inArray(
        templateVersion.templateId,
        targets.map((t) => t.id),
      ),
    );
  const baseNumbers = await tx
    .select({ id: templateVersion.id, version: templateVersion.version })
    .from(templateVersion)
    .where(inArray(templateVersion.id, source.versionIds));
  const numberOf = new Map(baseNumbers.map((v) => [v.id, v.version]));
  const publishedOf = new Map(
    versions.filter((v) => v.status === "published").map((v) => [v.templateId, v]),
  );
  const items = await itemsOfVersions(tx, [
    ...new Set([
      ...[...publishedOf.values()].map((v) => v.id),
      ...targets.flatMap((t) => (t.syncedFromVersionId ? [t.syncedFromVersionId] : [])),
    ]),
  ]);

  const result: Planned[] = [];
  for (const t of targets) {
    const published = publishedOf.get(t.id);
    if (!published) continue;
    const target = items.get(published.id) ?? [];
    const upToDate = t.syncedFromVersionId === source.version.id;
    const base = t.syncedFromVersionId ? (items.get(t.syncedFromVersionId) ?? null) : null;
    const diff = upToDate
      ? { add: [], update: [], conflict: [], remove: [], same: target.length }
      : diffTemplateItems(base, source.items, target);
    result.push({
      target,
      diff,
      ownerPresetId: t.ownerPresetId,
      plan: {
        templateId: t.id,
        name: t.name,
        level: t.ownerPresetId ? "market" : "type_template",
        ownerName: (t.ownerPresetId ? t.presetName : t.typeName) ?? "",
        baseVersion: t.syncedFromVersionId ? (numberOf.get(t.syncedFromVersionId) ?? null) : null,
        targetVersion: published.version,
        hasDraft: versions.some((v) => v.templateId === t.id && v.status === "draft"),
        upToDate,
        add: diff.add.map((i) => ({ key: i.stableKey, title: i.title })),
        update: diff.update.map((u) => ({
          key: u.item.stableKey,
          title: u.item.title,
          fields: u.fields,
        })),
        conflict: diff.conflict,
        remove: diff.remove.map((i) => ({
          key: i.stableKey,
          title: i.title,
          parentKey: i.parentKey,
        })),
        size: itemDiffSize(diff),
        dueNowOnDates: 0,
      },
    });
  }
  // Typvorlagen first, then markets, each by name.
  return result.sort(
    (a, b) =>
      Number(a.plan.level === "market") - Number(b.plan.level === "market") ||
      a.plan.name.localeCompare(b.plan.name, "de"),
  );
}

/**
 * "An Märkte weitergeben…", steps 1 and 2: the copies one level below the Grundvorlage or a Typvorlage, each with
 * its three-way preview against the source's published version. Nothing is written and nothing pre-selected.
 */
export async function previewTemplatePush(actor: Actor, templateId: string): Promise<PushPreview> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const source = await loadSource(tx, templateId);
    const planned = await planTargets(tx, source);
    for (const p of planned) {
      if (!p.ownerPresetId || p.plan.upToDate || p.plan.hasDraft || p.plan.size === 0) continue;
      p.plan.dueNowOnDates = await countDueNowOnUpcomingEvents(
        tx,
        p.plan.templateId,
        pushedVersion(p, source),
      );
    }
    return {
      templateId: source.id,
      templateName: source.name,
      level: source.level,
      typeName: source.typeName,
      version: source.version,
      targets: planned.map((p) => p.plan),
    };
  });
}

/**
 * The version a market target would publish (`applyItemDiff` without removals: they add no task), as the date
 * propagation reads it. Never written; the ids are placeholders.
 */
function pushedVersion(p: Planned, source: Source) {
  const next = applyItemDiff(source.items, p.target, p.diff, new Set<string>());
  const now = new Date();
  const items = next.map(
    ({ stableKey, ...fields }, sort) =>
      ({
        ...fields,
        contactRole: fields.contactRole ?? null,
        id: `push-preview:${stableKey}`,
        versionId: "push-preview",
        stableKey,
        sort,
        createdAt: now,
        updatedAt: now,
      }) as TemplateItemRow,
  );
  return {
    templateId: p.plan.templateId,
    templateName: p.plan.name,
    versionId: "push-preview",
    version: p.plan.targetVersion + 1,
    items,
  };
}

export type PushPick = {
  templateId: string;
  /** Offered removals the person ticked; everything else offered stays. */
  removeKeys: string[];
};

export type PushResult = {
  targets: number;
  added: number;
  updated: number;
  removed: number;
  /** Items changed in the target that stayed as they were. */
  kept: number;
  /** Set when "auch auf kommende Termine anwenden" was ticked. */
  dates: Omit<ApplyResult, "perEvent"> | null;
};

/** The note on the target's new version: "Aus Typvorlage Flohmarkt v4 übernommen". */
const changeNoteOf = (source: Source) =>
  source.level === "master"
    ? `Aus der Grundvorlage v${source.version.version} übernommen`
    : `Aus Typvorlage ${source.typeName ?? source.name} v${source.version.version} übernommen`;

/**
 * "Weitergeben": for each picked target, in one transaction, the merge is planned again (so it equals the
 * preview), the target gets a new published version with the adds, the updates and the ticked removals (change
 * note names the source), and `synced_from_version_id` moves to the source's published version. With
 * `applyToDates` each picked market's upcoming dates take over its new version through the one date propagation
 * path (`applyTemplateToUpcomingEvents`, same merge rules as "Auf Veranstaltungen anwenden…"). A target with an open
 * draft, at the source's version already, or with nothing to take over is refused (`not_applicable`). Audited as
 * template.push (per target) and template.publish.
 */
export async function pushTemplate(
  actor: Actor,
  templateId: string,
  picks: PushPick[],
  options: { applyToDates: boolean },
): Promise<PushResult> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (!Array.isArray(picks) || picks.length === 0) throw new TemplatePushError("no_targets");
  if (picks.length > MAX_PUSH_TARGETS) throw new TemplatePushError("invalid_input");
  const removeOf = new Map<string, Set<string>>();
  for (const pick of picks) {
    if (
      pick === null ||
      typeof pick !== "object" ||
      typeof pick.templateId !== "string" ||
      !isUuid(pick.templateId) ||
      !Array.isArray(pick.removeKeys) ||
      !pick.removeKeys.every((k) => typeof k === "string") ||
      removeOf.has(pick.templateId)
    )
      throw new TemplatePushError("invalid_input");
    removeOf.set(pick.templateId, new Set(pick.removeKeys));
  }
  const applyToDates = options?.applyToDates === true;
  const ids = [...removeOf.keys()];

  return db.transaction(async (tx) => {
    // Lock the source and the targets in a fixed order so two pushes cannot deadlock or interleave.
    await tx
      .select({ id: checklistTemplate.id })
      .from(checklistTemplate)
      .where(inArray(checklistTemplate.id, [templateId, ...ids]))
      .orderBy(asc(checklistTemplate.id))
      .for("update");
    const source = await loadSource(tx, templateId);
    const planned = await planTargets(tx, source, ids);
    if (planned.length !== ids.length) throw new TemplatePushError("not_applicable");

    const result: PushResult = {
      targets: 0,
      added: 0,
      updated: 0,
      removed: 0,
      kept: 0,
      dates: null,
    };
    const note = changeNoteOf(source);
    const entries: Parameters<typeof audit>[2] = [];
    const markets: string[] = [];
    for (const p of planned) {
      const ticked = removeOf.get(p.plan.templateId) ?? new Set<string>();
      const removing = p.diff.remove.filter((i) => ticked.has(i.stableKey));
      if (p.plan.hasDraft || p.plan.upToDate) throw new TemplatePushError("not_applicable");
      if (p.diff.add.length + p.diff.update.length + removing.length === 0)
        throw new TemplatePushError("not_applicable");
      const next = applyItemDiff(source.items, p.target, p.diff, ticked);
      const removedKeys = p.target
        .filter((i) => !next.some((n) => n.stableKey === i.stableKey))
        .map((i) => i.stableKey);
      const published = await publishItemsAsVersion(tx, actor, p.plan.templateId, next, note);
      await tx
        .update(checklistTemplate)
        .set({ syncedFromVersionId: source.version.id })
        .where(eq(checklistTemplate.id, p.plan.templateId));
      result.targets += 1;
      result.added += p.diff.add.length;
      result.updated += p.diff.update.length;
      result.removed += removedKeys.length;
      result.kept += p.diff.conflict.length;
      if (p.ownerPresetId) markets.push(p.plan.templateId);
      entries.push(
        {
          action: "template.push",
          entityType: "checklist_template",
          entityId: p.plan.templateId,
          diff: {
            sourceTemplateId: source.id,
            sourceName: source.name,
            sourceVersion: source.version.version,
            fromBaseVersion: p.plan.baseVersion,
            version: published.version,
            added: p.diff.add.map((i) => i.stableKey),
            updated: p.diff.update.map((u) => u.item.stableKey),
            removed: removedKeys,
            kept: p.diff.conflict.map((c) => c.key),
            applyToDates,
          },
        },
        {
          action: "template.publish",
          entityType: "template_version",
          entityId: published.versionId,
          diff: {
            templateId: p.plan.templateId,
            templateName: p.plan.name,
            version: published.version,
            items: next.length,
            retiredVersion: published.retired,
            changeNote: note,
          },
        },
      );
    }
    await audit(tx, actor.id, entries);

    if (applyToDates) {
      const dates = { events: 0, added: 0, updated: 0, removed: 0, cancelled: 0 };
      for (const id of markets) {
        const applied = await applyTemplateToUpcomingEvents(tx, actor, id);
        dates.events += applied.events;
        dates.added += applied.added;
        dates.updated += applied.updated;
        dates.removed += applied.removed;
        dates.cancelled += applied.cancelled;
      }
      result.dates = dates;
    }
    return result;
  });
}
