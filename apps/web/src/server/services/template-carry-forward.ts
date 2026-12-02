import "server-only";
import {
  type CarryContext,
  type CarryOrigin,
  type CarryTask,
  can,
  checkItemTree,
  checkTemplateItem,
  clockTime,
  type Divergence,
  type DivergenceField,
  dateDivergences,
  insertPoint,
  isIsoDate,
  isOpenStatus,
  itemFieldChanges,
  MAX_ITEMS_PER_VERSION,
  MAX_OFFSET_DAYS,
  planPropagation,
  subtaskToChildItem,
  type TemplateItemFields,
  taskToTemplateItem,
  uniqueItemKey,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  auditLog,
  checklist,
  checklistTemplate,
  event,
  eventPreset,
  eventPresetTemplate,
  task,
  templateItem,
  templateVersion,
} from "@marktwerk/db/schema";
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { visibleTasks } from "../task-scope";
import { linkPermitTasks } from "./permit-task-links";
import {
  type DesiredTask,
  desiredTasks,
  type EventContext,
  ensureChecklist,
  holidaysForAnchors,
  insertTemplateTasks,
  loadDueDefaults,
  loadEventContexts,
  loadPublishedVersions,
} from "./task-instantiation";
import {
  type ExistingTask,
  existingTasks,
  FINISHED_STATUSES,
  moveToNewParents,
  taskUpdateFor,
} from "./template-propagation";
import { CHANGE_NOTE_MAX, copyItems, itemFields } from "./templates";

/*
 * "Auch für künftige Termine von <Markt>" (ADR 0025, spec A2): THE one service path that writes a change made on one
 * date of a market into the market's template and its later dates. Used by the task drawer (edit, add, delete toast)
 * and by the catch-up list of "Markt planen" (spec A3). Never automatic: every call is a person's explicit tick.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TaskRow = typeof task.$inferSelect;
type ItemRow = typeof templateItem.$inferSelect;

export type CarryKind = "upsert" | "remove";

export type CarryError =
  | "not_found"
  | "no_market"
  | "no_template"
  | "subtask"
  | "invalid_source"
  | "invalid_state"
  | "not_in_template"
  | "invalid_item"
  | "too_many_items"
  | "wrong_market"
  | "not_undoable";

export class CarryForwardError extends Error {
  constructor(readonly code: CarryError) {
    super(code);
  }
}

/** "14.03." of a `YYYY-MM-DD`. */
const dayMonth = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.`;

// ---------------------------------------------------------------------------------------------
// Conversions

function carryTaskOf(row: TaskRow): CarryTask {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    phase: row.phase,
    category: row.category,
    priority: row.priority,
    estimateMinutes: row.estimateMinutes,
    requiresPhoto: row.requiresPhoto,
    requiresNote: row.requiresNote,
    requiresAttachment: row.requiresAttachment,
    isKey: row.isKey,
    dutyRoleId: row.dutyRoleId,
    anchorKey: row.anchorKey,
    offsetDays: row.offsetDays,
    dayMode: row.dayMode,
    dueAt: row.dueAt,
    dueOverridden: row.dueOverridden,
    permitType: row.permitType,
  };
}

function originOf(row: ItemRow | undefined): CarryOrigin | null {
  if (!row) return null;
  return {
    anchorKey: row.anchorKey,
    offsetDays: row.offsetDays,
    dayMode: row.dayMode,
    dueTime: clockTime(row.dueTime),
    permitType: row.permitType,
    contactRole: row.contactRole,
    approverDutyRoleId: row.approverDutyRoleId,
    condition: row.condition ?? null,
    dutyRoleId: row.dutyRoleId,
    ownDue: row.ownDue,
  };
}

/** Every field of two items equal (what publishing calls "no changes"). */
function sameItem(a: TemplateItemFields, b: TemplateItemFields): boolean {
  const keys = Object.keys(a) as (keyof TemplateItemFields)[];
  return keys.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
}

/** The date's context for the conversion: anchors, time zone and holidays for business-day items. */
async function carryContext(tx: Tx, ctx: EventContext): Promise<CarryContext> {
  const defaults = await loadDueDefaults(tx);
  return {
    anchors: ctx.anchors,
    startsOn: ctx.startsOn,
    timeZone: defaults.timeZone,
    holidays: holidaysForAnchors(ctx.anchors, MAX_OFFSET_DAYS),
  };
}

// ---------------------------------------------------------------------------------------------
// The market's template

/**
 * The template a market's dates take their tasks from: the template of the task's checklist when it is linked to the
 * market, else the market's own copy (`owner_preset_id`), else the first event template linked to it.
 */
async function marketTemplateOf(
  tx: Pick<Tx, "select">,
  presetId: string,
  checklistId: string | null,
): Promise<string | null> {
  const links = await tx
    .select({
      templateId: eventPresetTemplate.templateId,
      owner: checklistTemplate.ownerPresetId,
    })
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
  if (checklistId) {
    const [list] = await tx
      .select({ templateId: checklist.templateId })
      .from(checklist)
      .where(eq(checklist.id, checklistId));
    if (list?.templateId && links.some((l) => l.templateId === list.templateId))
      return list.templateId;
  }
  return (links.find((l) => l.owner === presetId) ?? links[0])?.templateId ?? null;
}

const itemsOf = (tx: Tx, versionId: string) =>
  tx
    .select()
    .from(templateItem)
    .where(eq(templateItem.versionId, versionId))
    .orderBy(asc(templateItem.sort), asc(templateItem.createdAt));

/** What goes into a template version: items to write (parents first) and keys to delete. */
type ItemChange = {
  upserts: { key: string; fields: TemplateItemFields }[];
  removes: string[];
};

/** Writes `sort` 0…n-1 in the given order. */
async function reorder(tx: Tx, rows: { id: string; sort: number }[]) {
  for (const [index, row] of rows.entries())
    if (row.sort !== index)
      await tx.update(templateItem).set({ sort: index }).where(eq(templateItem.id, row.id));
}

/**
 * Applies an item change to one version (the new published one, or the open draft): existing keys are updated in
 * place, new ones go where their phase and due date put them (children after their parent's last child), removed ones
 * are deleted with their children. A child whose parent is not in the version is left out (a draft can differ).
 */
async function writeItems(tx: Tx, versionId: string, change: ItemChange): Promise<void> {
  if (change.removes.length > 0)
    await tx
      .delete(templateItem)
      .where(
        and(eq(templateItem.versionId, versionId), inArray(templateItem.stableKey, change.removes)),
      );
  for (const { key, fields } of change.upserts) {
    const rows = await itemsOf(tx, versionId);
    const existing = rows.find((r) => r.stableKey === key);
    if (existing) {
      await tx.update(templateItem).set(fields).where(eq(templateItem.id, existing.id));
      continue;
    }
    if (fields.parentKey && !rows.some((r) => r.stableKey === fields.parentKey)) continue;
    const [inserted] = await tx
      .insert(templateItem)
      .values({ ...fields, versionId, stableKey: key, sort: rows.length })
      .returning({ id: templateItem.id, sort: templateItem.sort });
    if (!inserted) throw new Error("insert failed");
    let at = rows.length;
    if (fields.parentKey) {
      const family = rows.filter(
        (r) => r.stableKey === fields.parentKey || r.parentKey === fields.parentKey,
      );
      const last = family.at(-1);
      at = last ? rows.indexOf(last) + 1 : rows.length;
    } else {
      const top = rows.filter((r) => r.parentKey === null);
      const point = insertPoint(
        top.map((r) => ({
          key: r.stableKey,
          phase: r.phase,
          anchorKey: r.anchorKey,
          offsetDays: r.offsetDays,
        })),
        fields,
      );
      if (point.beforeKey) at = rows.findIndex((r) => r.stableKey === point.beforeKey);
      else if (point.afterKey) {
        // After that row and its children.
        const after = rows.findIndex((r) => r.stableKey === point.afterKey);
        at = after + 1;
        while (at < rows.length && rows[at]?.parentKey === point.afterKey) at += 1;
      }
    }
    const order = rows.map((r) => ({ id: r.id, sort: r.sort }));
    order.splice(at, 0, inserted);
    await reorder(tx, order);
  }
}

/** Every field of an item row, for the draft snapshot (undo puts these back). */
type ItemSnapshot = TemplateItemFields & { key: string; sort: number };

const snapshotOf = (row: ItemRow): ItemSnapshot => ({
  ...itemFields(row),
  key: row.stableKey,
  sort: row.sort,
});

/**
 * The number of the next published version: one above the newest non-draft version. An open draft holds that number
 * (it was made from the published version) and moves one up, so it stays the newest version.
 */
async function makeRoomForVersion(
  tx: Tx,
  versions: { id: string; version: number; status: string }[],
): Promise<number> {
  const number =
    Math.max(0, ...versions.filter((v) => v.status !== "draft").map((v) => v.version)) + 1;
  const draft = versions.find((v) => v.status === "draft");
  if (draft && draft.version <= number)
    await tx
      .update(templateVersion)
      .set({ version: number + 1 })
      .where(eq(templateVersion.id, draft.id));
  return number;
}

// ---------------------------------------------------------------------------------------------
// Later dates

/** A task column value as stored in the audit entry (dates as ISO strings). */
type Stored = Record<string, unknown>;

const store = (values: Record<string, unknown>): Stored =>
  Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]),
  );

const DATE_COLUMNS = new Set(["dueAt", "completedAt"]);
const revive = (values: Stored): Partial<typeof task.$inferInsert> =>
  Object.fromEntries(
    Object.entries(values).map(([k, v]) => [
      k,
      DATE_COLUMNS.has(k) && typeof v === "string" ? new Date(v) : v,
    ]),
  );

type LaterChange = {
  eventId: string;
  startsOn: string;
  /** A checklist this carry-forward had to make (deleted again by undo when empty). */
  checklistCreated: string | null;
  created: string[];
  updated: { id: string; before: Stored }[];
  cancelled: { id: string; from: string }[];
};

/**
 * The one item (with its child items) applied to one later date with the propagation merge rules: a missing task is
 * added, an open untouched task takes over the item's fields, a removed item cancels its open untouched tasks (and
 * their open subtasks). Done, skipped, cancelled and customised tasks, comments, evidence and assignees set by hand are
 * never touched.
 */
async function applyToDate(
  tx: Tx,
  ctx: EventContext,
  version: Parameters<typeof desiredTasks>[0],
  defaults: Awaited<ReturnType<typeof loadDueDefaults>>,
  kind: CarryKind,
  keys: { touched: ReadonlySet<string>; wanted: ReadonlySet<string> },
): Promise<LaterChange> {
  const change: LaterChange = {
    eventId: ctx.id,
    startsOn: ctx.startsOn,
    checklistCreated: null,
    created: [],
    updated: [],
    cancelled: [],
  };
  const [list] = await tx
    .select({ id: checklist.id })
    .from(checklist)
    .where(
      and(
        eq(checklist.eventId, ctx.id),
        eq(checklist.templateId, version.templateId),
        isNull(checklist.archivedAt),
      ),
    );
  const rows = list
    ? await tx
        .select({ task, permitType: templateItem.permitType })
        .from(task)
        .leftJoin(templateItem, eq(templateItem.id, task.templateItemId))
        .where(eq(task.checklistId, list.id))
    : [];
  const byId = new Map(rows.map((r) => [r.task.id, r.task]));
  const existing = existingTasks(rows).filter(
    (t) => t.templateStableKey !== null && keys.touched.has(t.templateStableKey),
  );
  const desired =
    kind === "upsert"
      ? desiredTasks(version, ctx, defaults).desired.filter((d) => keys.wanted.has(d.stableKey))
      : [];
  const plan = planPropagation<DesiredTask, ExistingTask>(desired, existing);

  if (plan.add.length > 0) {
    let target = list;
    if (!target) {
      const made = await ensureChecklist(tx, ctx, version, 0);
      if (made.created) change.checklistCreated = made.id;
      target = made;
    }
    await insertTemplateTasks(tx, ctx, target.id, plan.add);
    const made = await tx
      .select({ id: task.id })
      .from(task)
      .where(
        and(
          eq(task.checklistId, target.id),
          inArray(
            task.templateStableKey,
            plan.add.map((a) => a.stableKey),
          ),
        ),
      );
    change.created = made.map((m) => m.id);
  }
  for (const u of plan.update) {
    const set = taskUpdateFor(u);
    const row = byId.get(u.task.id);
    if (!row) continue;
    const before = Object.fromEntries(Object.keys(set).map((k) => [k, row[k as keyof TaskRow]]));
    change.updated.push({ id: row.id, before: store(before) });
    await tx.update(task).set(set).where(eq(task.id, row.id));
  }
  if (list)
    await moveToNewParents(
      tx,
      list.id,
      plan.update.filter((u) => u.changes.includes("parent")),
    );
  // Upsert: subtasks whose child item is gone. Remove: the item's tasks and their open subtasks.
  const gone = kind === "upsert" ? plan.cancel : [...plan.remove, ...plan.cancel];
  const goneIds = new Set(gone.map((t) => t.id));
  for (const t of rows.map((r) => r.task))
    if (
      kind === "remove" &&
      t.parentTaskId &&
      goneIds.has(t.parentTaskId) &&
      !goneIds.has(t.id) &&
      isOpenStatus(t.status)
    )
      goneIds.add(t.id);
  for (const id of goneIds) {
    const row = byId.get(id);
    if (!row || !isOpenStatus(row.status)) continue;
    change.cancelled.push({ id, from: row.status });
  }
  if (change.cancelled.length > 0)
    await tx
      .update(task)
      .set({ status: "cancelled" })
      .where(
        inArray(
          task.id,
          change.cancelled.map((c) => c.id),
        ),
      );
  return change;
}

// ---------------------------------------------------------------------------------------------
// Carry forward

export type CarryResult = {
  changed: boolean;
  /** The `template.carry_forward` entry (undo toast), null when nothing changed. */
  auditId: string | null;
  /** The template version it published, null when the template already had the change. */
  version: number | null;
  /** Later dates the change reached, and how many tasks there were created / updated / cancelled. */
  dates: number;
  created: number;
  updated: number;
  cancelled: number;
};

type SourceLink = { id: string; before: Stored };

/**
 * "Auch für künftige Termine von <Markt>" (spec A2), in one transaction:
 * 1. writes the task (`upsert`: as it is now, with its subtasks as child items) or its removal (`remove`: the task
 *    was deleted) into a new published version of the market's template, change note "Vom Termin 14.03.
 *    übernommen: <Titel>", and the same change into an open draft;
 * 2. applies that one item to the market's dates that start after this one and are not completed, closed or
 *    cancelled, with the propagation merge rules;
 * 3. audits `template.carry_forward` with everything undo needs.
 * A manual task becomes a new item (new `stable_key`) and is linked to it, so later edits and the catch-up list match
 * it. Needs `template:write`.
 */
export async function carryTaskChangeForward(
  actor: Actor,
  taskId: string,
  kind: CarryKind,
): Promise<CarryResult> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction((tx) => carryInTx(tx, actor, taskId, kind));
}

/** {@link carryTaskChangeForward} inside the caller's transaction ("Markt planen" carries before it creates). */
export async function carryInTx(
  tx: Tx,
  actor: Actor,
  taskId: string,
  kind: CarryKind,
  expectedPresetId?: string,
): Promise<CarryResult> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (kind !== "upsert" && kind !== "remove") throw new CarryForwardError("invalid_state");
  if (typeof taskId !== "string" || !isUuid(taskId)) throw new CarryForwardError("not_found");
  const [row] = await tx
    .select()
    .from(task)
    .where(and(eq(task.id, taskId), visibleTasks(actor)))
    .for("update");
  if (!row) throw new CarryForwardError("not_found");
  if (!row.eventId) throw new CarryForwardError("no_market");
  const [ev] = await tx
    .select({ id: event.id, presetId: event.presetId, startsOn: event.startsOn })
    .from(event)
    .where(and(eq(event.id, row.eventId), isNull(event.archivedAt)));
  if (!ev?.presetId) throw new CarryForwardError("no_market");
  if (expectedPresetId && ev.presetId !== expectedPresetId)
    throw new CarryForwardError("wrong_market");
  if (kind === "upsert") {
    if (row.parentTaskId) throw new CarryForwardError("subtask");
    if (row.source !== "manual" && row.source !== "template")
      throw new CarryForwardError("invalid_source");
    if (row.status === "cancelled") throw new CarryForwardError("invalid_state");
  } else {
    if (row.status !== "cancelled") throw new CarryForwardError("invalid_state");
    if (!row.templateStableKey) throw new CarryForwardError("not_in_template");
  }

  const templateId = await marketTemplateOf(tx, ev.presetId, row.checklistId);
  if (!templateId) throw new CarryForwardError("no_template");
  const [template] = await tx
    .select({ id: checklistTemplate.id, name: checklistTemplate.name })
    .from(checklistTemplate)
    .where(and(eq(checklistTemplate.id, templateId), isNull(checklistTemplate.archivedAt)))
    .for("update");
  if (!template) throw new CarryForwardError("no_template");
  const versions = await tx
    .select()
    .from(templateVersion)
    .where(eq(templateVersion.templateId, template.id))
    .orderBy(desc(templateVersion.version));
  const published = versions.find((v) => v.status === "published");
  if (!published) throw new CarryForwardError("no_template");
  const draft = versions.find((v) => v.status === "draft") ?? null;
  const pItems = await itemsOf(tx, published.id);
  const pByKey = new Map(pItems.map((i) => [i.stableKey, i]));
  const dItems = draft ? await itemsOf(tx, draft.id) : [];

  const [context] = await loadEventContexts(tx, [ev.id]);
  if (!context) throw new CarryForwardError("not_found");

  // 1. The item change.
  const change: ItemChange = { upserts: [], removes: [] };
  /** The tasks of this date that get linked to the items (upsert). */
  const links: { taskId: string; key: string; fields: TemplateItemFields }[] = [];
  let key = row.templateStableKey ?? "";
  let fieldChanges: DivergenceField[] | "new" | "removed" = "removed";
  if (kind === "upsert") {
    const subtasks = await tx
      .select()
      .from(task)
      .where(eq(task.parentTaskId, row.id))
      .orderBy(asc(task.boardSort), asc(task.createdAt));
    const fromIds = [row, ...subtasks]
      .filter((t) => t.templateItemId && !(t.templateStableKey && pByKey.has(t.templateStableKey)))
      .map((t) => t.templateItemId as string);
    const older =
      fromIds.length > 0
        ? await tx.select().from(templateItem).where(inArray(templateItem.id, fromIds))
        : [];
    const origin = (t: TaskRow) =>
      originOf(
        (t.templateStableKey ? pByKey.get(t.templateStableKey) : undefined) ??
          older.find((o) => o.id === t.templateItemId),
      );
    const eventKeys = await tx
      .select({ key: task.templateStableKey })
      .from(task)
      .where(eq(task.eventId, ev.id));
    const taken = new Set([
      ...pItems.map((i) => i.stableKey),
      ...dItems.map((i) => i.stableKey),
      ...eventKeys.flatMap((k) => (k.key ? [k.key] : [])),
    ]);
    const freshKey = (title: string) => {
      const k = uniqueItemKey(title, taken);
      taken.add(k);
      return k;
    };
    const ctx = await carryContext(tx, context);
    key = row.templateStableKey ?? freshKey(row.title);
    const fields = taskToTemplateItem(carryTaskOf(row), origin(row), ctx);
    change.upserts.push({ key, fields });
    links.push({ taskId: row.id, key, fields });
    for (const s of subtasks) {
      if (s.status === "cancelled") {
        const item = s.templateStableKey ? pByKey.get(s.templateStableKey) : undefined;
        if (item && item.parentKey === key) change.removes.push(item.stableKey);
        continue;
      }
      const own = s.templateStableKey ? pByKey.get(s.templateStableKey) : undefined;
      const childKey =
        s.templateStableKey && (!own || own.parentKey === key) && s.templateStableKey !== key
          ? s.templateStableKey
          : freshKey(s.title);
      const childFields = subtaskToChildItem(
        carryTaskOf(s),
        origin(s),
        { key, fields, dutyRoleId: row.dutyRoleId },
        ctx,
      );
      change.upserts.push({ key: childKey, fields: childFields });
      links.push({ taskId: s.id, key: childKey, fields: childFields });
    }
    for (const u of change.upserts) {
      if (checkTemplateItem(u.fields).length > 0) throw new CarryForwardError("invalid_item");
    }
    const before = pByKey.get(key);
    fieldChanges = before ? itemFieldChanges(itemFields(before), fields) : "new";
  } else {
    if (!pByKey.has(key)) throw new CarryForwardError("not_in_template");
    change.removes.push(key);
  }

  const templateChanged =
    change.removes.some((k) => pByKey.has(k)) ||
    change.upserts.some((u) => {
      const before = pByKey.get(u.key);
      return !before || !sameItem(itemFields(before), u.fields);
    });

  // The keys the later dates are compared on: the item, its children (also removed ones).
  const childKeys = pItems.filter((i) => i.parentKey === key).map((i) => i.stableKey);
  const wanted = new Set(change.upserts.map((u) => u.key));
  const touched = new Set([...wanted, ...change.removes, key, ...childKeys]);

  let newVersion: { id: string; version: number } | null = null;
  let draftSnapshot: { id: string; before: ItemSnapshot[]; inserted: string[] } | null = null;
  const note = `Vom Termin ${dayMonth(ev.startsOn)} übernommen: ${row.title}${
    kind === "remove" ? " (entfernt)" : ""
  }`.slice(0, CHANGE_NOTE_MAX);
  if (templateChanged) {
    const number = await makeRoomForVersion(tx, versions);
    await tx
      .update(templateVersion)
      .set({ status: "retired" })
      .where(eq(templateVersion.id, published.id));
    const [created] = await tx
      .insert(templateVersion)
      .values({
        templateId: template.id,
        version: number,
        status: "published",
        publishedAt: new Date(),
        publishedById: actor.staffMemberId,
        changeNote: note,
      })
      .returning({ id: templateVersion.id });
    if (!created) throw new Error("insert failed");
    newVersion = { id: created.id, version: number };
    await copyItems(tx, published.id, created.id);
    await writeItems(tx, created.id, change);
    const rows = await itemsOf(tx, created.id);
    if (rows.length > MAX_ITEMS_PER_VERSION) throw new CarryForwardError("too_many_items");
    if (checkItemTree(rows).length > 0) throw new CarryForwardError("invalid_item");

    if (draft) {
      const affected = new Set([
        ...touched,
        ...dItems.filter((i) => i.parentKey && touched.has(i.parentKey)).map((i) => i.stableKey),
      ]);
      draftSnapshot = {
        id: draft.id,
        before: dItems.filter((i) => affected.has(i.stableKey)).map(snapshotOf),
        inserted: change.upserts
          .map((u) => u.key)
          .filter((k) => !dItems.some((i) => i.stableKey === k)),
      };
      await writeItems(tx, draft.id, change);
      if (checkItemTree(await itemsOf(tx, draft.id)).length > 0)
        throw new CarryForwardError("invalid_item");
    }
  }

  const version = (await loadPublishedVersions(tx, [template.id])).get(template.id);
  if (!version) throw new CarryForwardError("no_template");
  const idOf = new Map(version.items.map((i) => [i.stableKey, i.id]));

  // The task (and its subtasks) of this date now stand for the item: linked, in the template's checklist, untouched.
  const source: SourceLink[] = [];
  if (kind === "upsert") {
    const list = await ensureChecklist(tx, context, version, 0);
    const rows = await tx
      .select()
      .from(task)
      .where(
        inArray(
          task.id,
          links.map((l) => l.taskId),
        ),
      );
    for (const link of links) {
      const t = rows.find((r) => r.id === link.taskId);
      const itemId = idOf.get(link.key) ?? null;
      if (!t) continue;
      const next = {
        templateItemId: itemId,
        templateStableKey: link.key,
        checklistId: list.id,
        customized: false,
        removedFromTemplate: false,
        anchorKey: link.fields.anchorKey,
        offsetDays: link.fields.offsetDays,
        dayMode: link.fields.dayMode,
        phase: link.fields.phase,
      };
      const before = Object.fromEntries(Object.keys(next).map((k) => [k, t[k as keyof TaskRow]]));
      if (JSON.stringify(store(before)) === JSON.stringify(store(next))) continue;
      source.push({ id: t.id, before: store(before) });
      await tx.update(task).set(next).where(eq(task.id, t.id));
    }
  }

  // 2. The market's later dates.
  const laterRows = await tx
    .select({ id: event.id })
    .from(event)
    .where(
      and(
        eq(event.presetId, ev.presetId),
        gt(event.startsOn, ev.startsOn),
        notInArray(event.status, [...FINISHED_STATUSES]),
        isNull(event.archivedAt),
      ),
    )
    .orderBy(asc(event.startsOn), asc(event.id))
    .for("update");
  const laterContexts = await loadEventContexts(
    tx,
    laterRows.map((r) => r.id),
  );
  const defaults = await loadDueDefaults(tx);
  const later: LaterChange[] = [];
  for (const ctx of laterContexts) {
    const done = await applyToDate(tx, ctx, version, defaults, kind, { touched, wanted });
    if (done.created.length + done.updated.length + done.cancelled.length > 0) later.push(done);
  }
  if (later.length > 0)
    await linkPermitTasks(
      tx,
      later.map((l) => l.eventId),
      actor,
    );

  const counts = {
    dates: later.length,
    created: later.reduce((n, l) => n + l.created.length, 0),
    updated: later.reduce((n, l) => n + l.updated.length, 0),
    cancelled: later.reduce((n, l) => n + l.cancelled.length, 0),
  };
  if (!newVersion && source.length === 0 && later.length === 0)
    return { changed: false, auditId: null, version: null, ...counts };

  const [entry] = await tx
    .insert(auditLog)
    .values({
      actorId: actor.id,
      action: "template.carry_forward",
      entityType: "task",
      entityId: row.id,
      diff: {
        kind,
        title: row.title,
        eventId: ev.id,
        eventStartsOn: ev.startsOn,
        presetId: ev.presetId,
        templateId: template.id,
        templateName: template.name,
        key,
        changes: fieldChanges,
        changeNote: newVersion ? note : null,
        version: newVersion
          ? {
              fromId: published.id,
              from: published.version,
              toId: newVersion.id,
              to: newVersion.version,
            }
          : null,
        draft: draftSnapshot,
        source,
        later,
        ...counts,
      },
    })
    .returning({ id: auditLog.id });
  if (!entry) throw new Error("audit entry missing");
  return {
    changed: true,
    auditId: entry.id,
    version: newVersion?.version ?? null,
    ...counts,
  };
}

// ---------------------------------------------------------------------------------------------
// Undo

type CarryDiff = {
  title: string;
  templateId: string;
  changeNote: string | null;
  version: { fromId: string; from: number; toId: string; to: number } | null;
  draft: { id: string; before: ItemSnapshot[]; inserted: string[] } | null;
  source: SourceLink[];
  later: LaterChange[];
};

/** Puts the draft's affected rows back as they were (updates in place, re-inserts removed ones, drops added ones). */
async function restoreDraft(tx: Tx, snapshot: NonNullable<CarryDiff["draft"]>) {
  const [draft] = await tx
    .select({ id: templateVersion.id })
    .from(templateVersion)
    .where(and(eq(templateVersion.id, snapshot.id), eq(templateVersion.status, "draft")));
  if (!draft) return;
  if (snapshot.inserted.length > 0)
    await tx
      .delete(templateItem)
      .where(
        and(
          eq(templateItem.versionId, draft.id),
          inArray(templateItem.stableKey, snapshot.inserted),
        ),
      );
  const ordered = [
    ...snapshot.before.filter((s) => s.parentKey === null),
    ...snapshot.before.filter((s) => s.parentKey !== null),
  ];
  for (const { key, sort, ...fields } of ordered) {
    const [existing] = await tx
      .select({ id: templateItem.id })
      .from(templateItem)
      .where(and(eq(templateItem.versionId, draft.id), eq(templateItem.stableKey, key)));
    if (existing) await tx.update(templateItem).set(fields).where(eq(templateItem.id, existing.id));
    else
      await tx
        .insert(templateItem)
        .values({ ...fields, versionId: draft.id, stableKey: key, sort });
  }
  const rows = await itemsOf(tx, draft.id);
  await reorder(tx, rows);
}

/**
 * Undo toast of a carry-forward: the template goes back to the version before it (as a new published version, the
 * draft's rows as they were), the source task is unlinked again, and on the later dates the tasks it created are
 * deleted, the ones it updated get their fields back and the ones it cancelled their status, each only while nobody
 * has worked on it since. Refused (`not_undoable`) once the template has a newer version or it was undone already.
 */
export async function undoCarryForward(
  actor: Actor,
  auditId: string,
): Promise<{ changed: boolean; auditId: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (typeof auditId !== "string" || !isUuid(auditId)) throw new CarryForwardError("not_found");
  return db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.id, auditId), eq(auditLog.action, "template.carry_forward")))
      .for("update");
    if (!entry?.entityId) throw new CarryForwardError("not_found");
    const [undone] = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "template.carry_forward_undo"),
          sql`${auditLog.diff}->>'of' = ${auditId}`,
        ),
      )
      .limit(1);
    if (undone) throw new CarryForwardError("not_undoable");
    const d = entry.diff as CarryDiff;

    let restoredVersion: number | null = null;
    if (d.version) {
      const [template] = await tx
        .select({ id: checklistTemplate.id })
        .from(checklistTemplate)
        .where(eq(checklistTemplate.id, d.templateId))
        .for("update");
      if (!template) throw new CarryForwardError("not_undoable");
      const versions = await tx
        .select()
        .from(templateVersion)
        .where(eq(templateVersion.templateId, template.id))
        .orderBy(desc(templateVersion.version));
      const published = versions.find((v) => v.status === "published");
      if (published?.id !== d.version.toId) throw new CarryForwardError("not_undoable");
      const number = await makeRoomForVersion(tx, versions);
      await tx
        .update(templateVersion)
        .set({ status: "retired" })
        .where(eq(templateVersion.id, published.id));
      const [created] = await tx
        .insert(templateVersion)
        .values({
          templateId: template.id,
          version: number,
          status: "published",
          publishedAt: new Date(),
          publishedById: actor.staffMemberId,
          changeNote: `Rückgängig: ${d.changeNote ?? d.title}`.slice(0, CHANGE_NOTE_MAX),
        })
        .returning({ id: templateVersion.id });
      if (!created) throw new Error("insert failed");
      await copyItems(tx, d.version.fromId, created.id);
      restoredVersion = number;
      if (d.draft) await restoreDraft(tx, d.draft);
    }

    for (const s of d.source ?? [])
      await tx.update(task).set(revive(s.before)).where(eq(task.id, s.id));

    let deleted = 0;
    let restored = 0;
    let reopened = 0;
    for (const l of d.later ?? []) {
      if (l.created.length > 0) {
        const gone = await tx
          .delete(task)
          .where(
            and(
              inArray(task.id, l.created),
              eq(task.status, "todo"),
              eq(task.customized, false),
              eq(task.assigneeOverridden, false),
            ),
          )
          .returning({ id: task.id });
        deleted += gone.length;
      }
      for (const u of l.updated) {
        const back = await tx
          .update(task)
          .set(revive(u.before))
          .where(
            and(
              eq(task.id, u.id),
              eq(task.customized, false),
              ne(task.status, "done"),
              ne(task.status, "skipped"),
              ne(task.status, "cancelled"),
            ),
          )
          .returning({ id: task.id });
        restored += back.length;
      }
      for (const c of l.cancelled) {
        const back = await tx
          .update(task)
          .set({ status: c.from as TaskRow["status"] })
          .where(and(eq(task.id, c.id), eq(task.status, "cancelled")))
          .returning({ id: task.id });
        reopened += back.length;
      }
      if (l.checklistCreated) {
        const [left] = await tx
          .select({ id: task.id })
          .from(task)
          .where(eq(task.checklistId, l.checklistCreated))
          .limit(1);
        if (!left) await tx.delete(checklist).where(eq(checklist.id, l.checklistCreated));
      }
    }

    const [undo] = await tx
      .insert(auditLog)
      .values({
        actorId: actor.id,
        action: "template.carry_forward_undo",
        entityType: "task",
        entityId: entry.entityId,
        diff: {
          of: auditId,
          title: d.title,
          templateId: d.templateId,
          version: restoredVersion,
          deleted,
          restored,
          reopened,
        },
      })
      .returning({ id: auditLog.id });
    if (!undo) throw new Error("audit entry missing");
    return { changed: true, auditId: undo.id };
  });
}

// ---------------------------------------------------------------------------------------------
// Catch-up in "Markt planen" (spec A3)

export type CatchUp = {
  /** The previous date: the market's latest date before the first planned one that is not cancelled. */
  eventId: string;
  startsOn: string;
  marketName: string;
  rows: Divergence[];
};

/**
 * "N Änderungen vom 14.03. sind noch nicht in der Vorlage": the changes of the market's previous date that are not in
 * its template (`dateDivergences`). Null when there is no previous date, no template, or the actor may not change
 * templates. Nothing is stored: an unticked change shows again while that date stays the previous one.
 */
export async function previousDateChanges(
  actor: Actor,
  presetId: string,
  firstDate: string,
): Promise<CatchUp | null> {
  if (!can(actor.role, "template", "write")) return null;
  if (!isUuid(presetId) || !isIsoDate(firstDate)) return null;
  return db.transaction(async (tx) => {
    const [prev] = await tx
      .select({ id: event.id, startsOn: event.startsOn, marketName: eventPreset.name })
      .from(event)
      .innerJoin(eventPreset, eq(eventPreset.id, event.presetId))
      .where(
        and(
          eq(event.presetId, presetId),
          lt(event.startsOn, firstDate),
          ne(event.status, "cancelled"),
          isNull(event.archivedAt),
        ),
      )
      .orderBy(desc(event.startsOn), desc(event.id))
      .limit(1);
    if (!prev) return null;
    const templateId = await marketTemplateOf(tx, presetId, null);
    if (!templateId) return null;
    const version = (await loadPublishedVersions(tx, [templateId])).get(templateId);
    if (!version) return null;
    const [context] = await loadEventContexts(tx, [prev.id]);
    if (!context) return null;
    const ctx = await carryContext(tx, context);

    const rows = await tx
      .select({ task })
      .from(task)
      .leftJoin(checklist, eq(checklist.id, task.checklistId))
      .where(
        and(
          eq(task.eventId, prev.id),
          or(eq(task.source, "manual"), eq(checklist.templateId, templateId)),
        ),
      )
      .orderBy(asc(task.boardSort), asc(task.createdAt));
    const tasks = rows.map((r) => r.task);
    const cancelled = tasks.filter((t) => t.status === "cancelled").map((t) => t.id);
    const deletedRows =
      cancelled.length > 0
        ? await tx
            .selectDistinct({ id: auditLog.entityId })
            .from(auditLog)
            .where(
              and(
                eq(auditLog.entityType, "task"),
                eq(auditLog.action, "task.delete"),
                inArray(auditLog.entityId, cancelled),
              ),
            )
        : [];
    const deleted = new Set(deletedRows.map((r) => r.id));
    const byKey = new Map(version.items.map((i) => [i.stableKey, i]));
    const origin = (t: TaskRow) =>
      originOf(t.templateStableKey ? byKey.get(t.templateStableKey) : undefined);
    const fieldsOf = new Map<string, TemplateItemFields>();
    for (const t of tasks.filter((x) => x.parentTaskId === null))
      fieldsOf.set(t.id, taskToTemplateItem(carryTaskOf(t), origin(t), ctx));
    const parentOf = new Map(tasks.map((t) => [t.id, t]));
    for (const t of tasks.filter((x) => x.parentTaskId !== null)) {
      const parent = parentOf.get(t.parentTaskId as string);
      const parentFields = parent ? fieldsOf.get(parent.id) : undefined;
      fieldsOf.set(
        t.id,
        parent && parentFields
          ? subtaskToChildItem(
              carryTaskOf(t),
              origin(t),
              {
                key: parent.templateStableKey ?? "",
                fields: parentFields,
                dutyRoleId: parent.dutyRoleId,
              },
              ctx,
            )
          : taskToTemplateItem(carryTaskOf(t), origin(t), ctx),
      );
    }
    const result = dateDivergences(
      version.items.map((i) => ({ ...itemFields(i), stableKey: i.stableKey })),
      tasks.map((t) => ({
        id: t.id,
        title: t.title,
        source: t.source,
        status: t.status,
        customized: t.customized,
        deleted: deleted.has(t.id),
        parentTaskId: t.parentTaskId,
        templateStableKey: t.templateStableKey,
        fields: fieldsOf.get(t.id) as TemplateItemFields,
      })),
    );
    return { eventId: prev.id, startsOn: prev.startsOn, marketName: prev.marketName, rows: result };
  });
}

/** The changes ticked in the catch-up list, as "Markt planen" sends them. */
export type CatchUpPick = { taskId: string; kind: CarryKind };

/** Checks the picks a client sent (at most one per task, a sane number). */
export function cleanPicks(picks: unknown): CatchUpPick[] {
  if (picks === undefined || picks === null) return [];
  if (!Array.isArray(picks) || picks.length > 200) throw new CarryForwardError("invalid_state");
  const seen = new Set<string>();
  return picks.map((p) => {
    const pick = p as CatchUpPick;
    if (
      !pick ||
      typeof pick.taskId !== "string" ||
      !isUuid(pick.taskId) ||
      (pick.kind !== "upsert" && pick.kind !== "remove") ||
      seen.has(pick.taskId)
    )
      throw new CarryForwardError("invalid_state");
    seen.add(pick.taskId);
    return { taskId: pick.taskId, kind: pick.kind };
  });
}
