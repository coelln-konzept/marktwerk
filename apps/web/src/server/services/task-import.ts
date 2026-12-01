import "server-only";
import {
  type CarryOrigin,
  type CarryTask,
  can,
  type ItemCondition,
  subtaskToChildItem,
  type TemplateItemFields,
  taskToTemplateItem,
} from "@marktwerk/core";
import {
  auditLog,
  checklist,
  checklistTemplate,
  event,
  eventPreset,
  eventType,
  task,
  templateItem,
  templateVersion,
} from "@marktwerk/db/schema";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { forbidden } from "next/navigation";
import { todayIn } from "@/lib/format";
import { type Actor, visibleEvents } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { linkPermitTasks, permitTypesAppliedFor } from "./permits";
import {
  type DesiredTask,
  type DueDefaults,
  desiredTask,
  desiredTasks,
  type EventContext,
  ensureChecklist,
  holidaysFor,
  insertTemplateTaskRows,
  loadDueDefaults,
  loadEventContexts,
  loadPublishedVersions,
  type TemplateItemRow,
  type TemplateVersionContent,
} from "./task-instantiation";
import { marketTemplateOf, masterTemplateWithVersion } from "./task-sources";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** At most this many tasks in one import (a long template has ~80 items). */
export const MAX_IMPORT_KEYS = 300;

export type ImportError =
  | "not_found"
  | "invalid_source"
  | "no_published_version"
  | "nothing_chosen"
  | "already_present"
  | "invalid_selection";

export class TaskImportError extends Error {
  constructor(readonly code: ImportError) {
    super(code);
  }
}

/** Where imported tasks come from (spec B2): a template (Grundvorlage, Typvorlage, a market's) or another date. */
export type ImportSource =
  | { kind: "template"; templateId: string }
  | { kind: "event"; eventId: string };

/** One task the source offers: a top-level item or task, with its subtasks. */
export type ImportRow = {
  /** The item's stable key (template) or the source task's id (another date). */
  key: string;
  title: string;
  /**
   * Present on this date already (same stable key), or it applies for a permit of this date that has its apply task
   * already (one apply task per permit, TV15): "schon vorhanden", can't be ticked.
   */
  present: boolean;
  /** When it would be due on this date (from this date's anchors); null = no date. */
  dueAt: number | null;
  children: { title: string; dueAt: number | null }[];
};

export type ImportPreview = {
  source: ImportSource;
  sourceName: string;
  /** Business date of today (for "n sofort fällig"). */
  today: string;
  rows: ImportRow[];
};

function need(actor: Actor) {
  if (!can(actor.role, "task", "write") || !can(actor.role, "template", "read")) forbidden();
}

/** Is `value` a well-formed import source? */
export function parseImportSource(value: unknown): ImportSource | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { kind?: unknown; templateId?: unknown; eventId?: unknown };
  if (v.kind === "template" && typeof v.templateId === "string" && UUID.test(v.templateId))
    return { kind: "template", templateId: v.templateId };
  if (v.kind === "event" && typeof v.eventId === "string" && UUID.test(v.eventId))
    return { kind: "event", eventId: v.eventId };
  return null;
}

/** The target date (visible to the person, not archived) with its anchors and duties. */
async function targetOf(tx: Tx, actor: Actor, eventId: string): Promise<EventContext> {
  if (!UUID.test(eventId)) throw new TaskImportError("not_found");
  const [row] = await tx
    .select({ id: event.id })
    .from(event)
    .where(and(eq(event.id, eventId), visibleEvents(actor)));
  if (!row) throw new TaskImportError("not_found");
  const [ctx] = await loadEventContexts(tx, [eventId]);
  if (!ctx) throw new TaskImportError("not_found");
  return ctx;
}

/**
 * What this date has already: the stable keys of its tasks (not deleted) and the permit types its per-date permits
 * are all applied for by a task. An item or task with one of those keys or naming one of those types is
 * "schon vorhanden".
 */
type Present = { keys: Set<string>; permitTypes: Set<string> };

const isPresent = (present: Present, stableKey: string | null, permitType: string | null) =>
  (stableKey !== null && present.keys.has(stableKey)) ||
  (permitType !== null && present.permitTypes.has(permitType));

async function presentOn(tx: Tx, eventId: string): Promise<Present> {
  const rows = await tx
    .select({ key: task.templateStableKey })
    .from(task)
    .where(
      and(
        eq(task.eventId, eventId),
        isNotNull(task.templateStableKey),
        ne(task.status, "cancelled"),
      ),
    );
  return {
    keys: new Set(rows.flatMap((r) => (r.key ? [r.key] : []))),
    permitTypes: await permitTypesAppliedFor(tx, eventId),
  };
}

// ---------------------------------------------------------------------------------------------
// Source: a template

type TemplatePlan = {
  kind: "template";
  name: string;
  version: TemplateVersionContent;
  desired: DesiredTask[];
};

async function planTemplate(tx: Tx, templateId: string, ctx: EventContext, defaults: DueDefaults) {
  const [template] = await tx
    .select({ id: checklistTemplate.id, kind: checklistTemplate.kind })
    .from(checklistTemplate)
    .where(and(eq(checklistTemplate.id, templateId), isNull(checklistTemplate.archivedAt)));
  if (!template || template.kind !== "event") throw new TaskImportError("invalid_source");
  const version = (await loadPublishedVersions(tx, [templateId])).get(templateId);
  if (!version) throw new TaskImportError("no_published_version");
  // Only the items that apply to this date (conditions), as the tasks they would become here.
  const { desired } = desiredTasks(version, ctx, defaults);
  return { kind: "template", name: version.templateName, version, desired } satisfies TemplatePlan;
}

function templateRows(plan: TemplatePlan, present: Present): ImportRow[] {
  return plan.desired
    .filter((d) => !d.parentKey)
    .map((d) => ({
      key: d.stableKey,
      title: d.title,
      present: isPresent(present, d.stableKey, d.permitType),
      dueAt: d.dueAt,
      children: plan.desired
        .filter((c) => c.parentKey === d.stableKey)
        .map((c) => ({ title: c.title, dueAt: c.dueAt })),
    }));
}

// ---------------------------------------------------------------------------------------------
// Source: another date

/** A task of the other date turned into what it becomes here (spec B2: anchor + offset, as in A2). */
type DateTask = {
  sourceId: string;
  stableKey: string | null;
  parentSourceId: string | null;
  fields: TemplateItemFields;
  /** No date at all on the other date: none here either. */
  undated: boolean;
  desired: DesiredTask;
};

type DatePlan = { kind: "event"; name: string; tasks: DateTask[] };

const taskColumns = {
  id: task.id,
  title: task.title,
  description: task.description,
  phase: task.phase,
  category: task.category,
  priority: task.priority,
  estimateMinutes: task.estimateMinutes,
  requiresPhoto: task.requiresPhoto,
  requiresNote: task.requiresNote,
  requiresAttachment: task.requiresAttachment,
  isKey: task.isKey,
  dutyRoleId: task.dutyRoleId,
  anchorKey: task.anchorKey,
  offsetDays: task.offsetDays,
  dayMode: task.dayMode,
  dueAt: task.dueAt,
  dueOverridden: task.dueOverridden,
  templateItemId: task.templateItemId,
  templateStableKey: task.templateStableKey,
  permitType: task.permitType,
  parentTaskId: task.parentTaskId,
  boardSort: task.boardSort,
};

/** The item fields as a template item row, so `desiredTask` (the one item → task path) works them out here. */
function asItemRow(
  id: string,
  key: string,
  sort: number,
  fields: TemplateItemFields,
): TemplateItemRow {
  const now = new Date(0);
  return {
    ...fields,
    condition: fields.condition as TemplateItemRow["condition"],
    id,
    versionId: id,
    stableKey: key,
    sort,
    createdAt: now,
    updatedAt: now,
  } as TemplateItemRow;
}

async function planDate(
  tx: Tx,
  actor: Actor,
  sourceEventId: string,
  ctx: EventContext,
  defaults: DueDefaults,
): Promise<DatePlan> {
  if (sourceEventId === ctx.id) throw new TaskImportError("invalid_source");
  const [source] = await tx
    .select({ id: event.id, name: event.name })
    .from(event)
    .where(and(eq(event.id, sourceEventId), visibleEvents(actor)));
  if (!source) throw new TaskImportError("invalid_source");
  const [sourceCtx] = await loadEventContexts(tx, [sourceEventId]);
  if (!sourceCtx) throw new TaskImportError("invalid_source");
  // The work of that date: tasks from its templates and tasks made by hand (not the ones a permit, a payable or an
  // obligation of that date made), not deleted.
  const rows = await tx
    .select(taskColumns)
    .from(task)
    .where(
      and(
        eq(task.eventId, sourceEventId),
        ne(task.status, "cancelled"),
        inArray(task.source, ["template", "manual"]),
      ),
    )
    .orderBy(asc(task.dueAt), asc(task.boardSort), asc(task.title));
  const itemIds = [...new Set(rows.flatMap((r) => (r.templateItemId ? [r.templateItemId] : [])))];
  const items =
    itemIds.length === 0
      ? []
      : await tx.select().from(templateItem).where(inArray(templateItem.id, itemIds));
  const originOf = new Map<string, CarryOrigin>(
    items.map((i) => [
      i.id,
      {
        anchorKey: i.anchorKey,
        offsetDays: i.offsetDays,
        dayMode: i.dayMode,
        dueTime: i.dueTime,
        permitType: i.permitType,
        contactRole: i.contactRole,
        approverDutyRoleId: i.approverDutyRoleId,
        condition: i.condition as ItemCondition | null,
        dutyRoleId: i.dutyRoleId,
        ownDue: i.ownDue,
      },
    ]),
  );
  const carryCtx = {
    anchors: sourceCtx.anchors,
    startsOn: sourceCtx.startsOn,
    timeZone: defaults.timeZone,
  };
  const toCarry = (r: (typeof rows)[number]): CarryTask => ({ ...r, phase: r.phase });
  const origin = (r: (typeof rows)[number]) =>
    r.templateItemId ? (originOf.get(r.templateItemId) ?? null) : null;

  const top = rows.filter((r) => r.parentTaskId === null);
  const topIds = new Set(top.map((r) => r.id));
  const fieldsOf = new Map<string, TemplateItemFields>();
  for (const r of top) fieldsOf.set(r.id, taskToTemplateItem(toCarry(r), origin(r), carryCtx));
  const converted: Omit<DateTask, "desired">[] = [];
  for (const r of rows) {
    const undated = r.dueAt === null && r.anchorKey === null;
    if (r.parentTaskId === null) {
      converted.push({
        sourceId: r.id,
        stableKey: r.templateStableKey,
        parentSourceId: null,
        fields: fieldsOf.get(r.id) as TemplateItemFields,
        undated,
      });
    } else if (topIds.has(r.parentTaskId)) {
      const parent = rows.find((p) => p.id === r.parentTaskId);
      const parentFields = fieldsOf.get(r.parentTaskId) as TemplateItemFields;
      converted.push({
        sourceId: r.id,
        stableKey: r.templateStableKey,
        parentSourceId: r.parentTaskId,
        fields: subtaskToChildItem(
          toCarry(r),
          origin(r),
          { key: r.parentTaskId, fields: parentFields, dutyRoleId: parent?.dutyRoleId ?? null },
          carryCtx,
        ),
        undated,
      });
    }
  }
  const rowsAsItems = converted.map((c, i) =>
    asItemRow(c.sourceId, c.stableKey ?? c.sourceId, i, c.fields),
  );
  const context = { defaults, holidays: holidaysFor(ctx, rowsAsItems) };
  const tasks = converted.map((c, i) => {
    const desired = desiredTask(rowsAsItems[i] as TemplateItemRow, ctx, context);
    return { ...c, desired: c.undated ? { ...desired, dueAt: null } : desired };
  });
  return { kind: "event", name: source.name, tasks };
}

function dateRows(plan: DatePlan, present: Present): ImportRow[] {
  return plan.tasks
    .filter((t) => t.parentSourceId === null)
    .map((t) => ({
      key: t.sourceId,
      title: t.desired.title,
      present: isPresent(present, t.stableKey, t.desired.permitType),
      dueAt: t.desired.dueAt,
      children: plan.tasks
        .filter((c) => c.parentSourceId === t.sourceId)
        .map((c) => ({ title: c.desired.title, dueAt: c.desired.dueAt })),
    }));
}

// ---------------------------------------------------------------------------------------------
// Preview and import

async function planFor(tx: Tx, actor: Actor, ctx: EventContext, source: ImportSource) {
  const defaults = await loadDueDefaults(tx);
  const plan =
    source.kind === "template"
      ? await planTemplate(tx, source.templateId, ctx, defaults)
      : await planDate(tx, actor, source.eventId, ctx, defaults);
  return { plan, defaults };
}

/**
 * "Aufgaben importieren…", steps 2 and 3 (spec B2): what the source offers for this date, each with its due date
 * worked out from this date's anchors and whether it is here already (same stable key). Read-only.
 */
export async function previewTaskImport(
  actor: Actor,
  eventId: string,
  rawSource: ImportSource,
): Promise<ImportPreview> {
  need(actor);
  const source = parseImportSource(rawSource);
  if (!source) throw new TaskImportError("invalid_source");
  return db.transaction(async (tx) => {
    const ctx = await targetOf(tx, actor, eventId);
    const { plan, defaults } = await planFor(tx, actor, ctx, source);
    const present = await presentOn(tx, eventId);
    return {
      source,
      sourceName: plan.name,
      today: todayIn(defaults.timeZone),
      rows: plan.kind === "template" ? templateRows(plan, present) : dateRows(plan, present),
    };
  });
}

export type ImportResult = { created: number; taskIds: string[]; auditId: string };

/**
 * THE path that imports tasks into a date ("Aufgaben importieren…", spec B2), built on the instantiation helpers.
 * `keys` are top-level rows of the preview (item stable keys, or task ids of the other date); their subtasks come
 * along. A row that is present on this date already is refused (`already_present`), nothing is written.
 *
 * - From a template: the tasks link to the item (`template_item_id`, `stable_key`) in this date's checklist for that
 *   template (made when missing), exactly as instantiation makes them; a task of the item that was deleted here is
 *   brought back instead of a second one.
 * - From another date: manual tasks with the converted anchor + offset (a hand-set date becomes the offset from the
 *   event day, as in A2), keeping the stable key so a second import recognises them; assignee, status, comments
 *   and files are not copied.
 *
 * Audited as one `task.import` entry on the event (its id drives the undo).
 */
export async function importTasks(
  actor: Actor,
  eventId: string,
  rawSource: ImportSource,
  keys: string[],
): Promise<ImportResult> {
  need(actor);
  const source = parseImportSource(rawSource);
  if (!source) throw new TaskImportError("invalid_source");
  if (!Array.isArray(keys) || keys.some((k) => typeof k !== "string"))
    throw new TaskImportError("invalid_selection");
  const wanted = [...new Set(keys)];
  if (wanted.length === 0) throw new TaskImportError("nothing_chosen");
  if (wanted.length > MAX_IMPORT_KEYS) throw new TaskImportError("invalid_selection");

  return db.transaction(async (tx) => {
    // One import per date at a time: a parallel one cannot add the same task twice.
    await tx.select({ id: event.id }).from(event).where(eq(event.id, eventId)).for("update");
    const ctx = await targetOf(tx, actor, eventId);
    const { plan } = await planFor(tx, actor, ctx, source);
    const present = await presentOn(tx, eventId);
    const rows = plan.kind === "template" ? templateRows(plan, present) : dateRows(plan, present);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const picked = wanted.map((k) => byKey.get(k));
    if (picked.some((r) => r === undefined)) throw new TaskImportError("invalid_selection");
    if (picked.some((r) => r?.present)) throw new TaskImportError("already_present");

    const taskIds =
      plan.kind === "template"
        ? await importFromTemplate(tx, ctx, plan, new Set(wanted), present.keys)
        : await importFromDate(tx, ctx, plan, new Set(wanted), present.keys);
    // Imported tasks that apply for a permit of this date without an apply task are linked to it.
    await linkPermitTasks(tx, [eventId], actor);

    const [entry] = await tx
      .insert(auditLog)
      .values({
        actorId: actor.id,
        action: "task.import",
        entityType: "event",
        entityId: eventId,
        diff: {
          source:
            plan.kind === "template"
              ? {
                  kind: "template",
                  templateId: plan.version.templateId,
                  versionId: plan.version.versionId,
                  version: plan.version.version,
                  name: plan.name,
                }
              : {
                  kind: "event",
                  eventId: (source as { eventId: string }).eventId,
                  name: plan.name,
                },
          keys: wanted,
          taskIds,
          titles: picked.map((r) => r?.title),
        },
      })
      .returning({ id: auditLog.id });
    if (!entry) throw new Error("audit insert failed");
    return { created: taskIds.length, taskIds, auditId: entry.id };
  });
}

async function importFromTemplate(
  tx: Tx,
  ctx: EventContext,
  plan: TemplatePlan,
  wanted: Set<string>,
  present: Set<string>,
): Promise<string[]> {
  const desired = plan.desired.filter(
    (d) =>
      !present.has(d.stableKey) &&
      (wanted.has(d.stableKey) || (d.parentKey !== null && wanted.has(d.parentKey))),
  );
  const [{ sort } = { sort: 0 }] = await tx
    .select({ sort: checklist.sort })
    .from(checklist)
    .where(and(eq(checklist.eventId, ctx.id), isNull(checklist.archivedAt)))
    .orderBy(desc(checklist.sort))
    .limit(1);
  const list = await ensureChecklist(tx, ctx, plan.version, sort + 1);
  // Tasks of these items that were deleted on this date: brought back with the item's current values (the unique
  // index allows one task per item and checklist).
  const deleted = await tx
    .select({ id: task.id, key: task.templateStableKey })
    .from(task)
    .where(
      and(
        eq(task.checklistId, list.id),
        eq(task.status, "cancelled"),
        inArray(
          task.templateStableKey,
          desired.map((d) => d.stableKey),
        ),
      ),
    );
  const revived: string[] = [];
  for (const row of deleted) {
    const d = desired.find((x) => x.stableKey === row.key);
    if (!d) continue;
    await tx
      .update(task)
      .set({
        status: "todo",
        completedAt: null,
        templateItemId: d.itemId,
        title: d.title,
        description: d.description,
        phase: d.phase as "pre" | "live" | "post",
        category: d.category as (typeof task.$inferInsert)["category"],
        priority: d.priority as "low" | "normal" | "high",
        estimateMinutes: d.estimateMinutes,
        requiresPhoto: d.requiresPhoto,
        requiresNote: d.requiresNote,
        requiresAttachment: d.requiresAttachment,
        isKey: d.isKey,
        dutyRoleId: d.dutyRoleId,
        anchorKey: d.anchorKey,
        offsetDays: d.offsetDays,
        dayMode: d.dayMode,
        dueAt: d.dueAt === null ? null : new Date(d.dueAt),
        dueOverridden: false,
        customized: false,
        removedFromTemplate: false,
      })
      .where(eq(task.id, row.id));
    revived.push(row.id);
  }
  const created = await insertTemplateTaskRows(tx, ctx, list.id, desired);
  return [...revived, ...created];
}

async function importFromDate(
  tx: Tx,
  ctx: EventContext,
  plan: DatePlan,
  wanted: Set<string>,
  present: Set<string>,
): Promise<string[]> {
  const chosen = plan.tasks.filter(
    (t) =>
      (t.stableKey === null || !present.has(t.stableKey)) &&
      (wanted.has(t.sourceId) || (t.parentSourceId !== null && wanted.has(t.parentSourceId))),
  );
  const [{ sort } = { sort: 0 }] = await tx
    .select({ sort: task.boardSort })
    .from(task)
    .where(eq(task.eventId, ctx.id))
    .orderBy(desc(task.boardSort))
    .limit(1);
  const values = (t: DateTask, i: number, parentTaskId: string | null) => {
    const d = t.desired;
    return {
      eventId: ctx.id,
      parentTaskId,
      checklistId: null,
      templateItemId: null,
      templateStableKey: t.stableKey,
      permitType: d.permitType as (typeof task.$inferInsert)["permitType"],
      source: "manual" as const,
      title: d.title,
      description: d.description,
      phase: d.phase as "pre" | "live" | "post",
      category: d.category as (typeof task.$inferInsert)["category"],
      priority: d.priority as "low" | "normal" | "high",
      dutyRoleId: d.dutyRoleId,
      assigneeId: d.assigneeId,
      anchorKey: t.undated ? null : d.anchorKey,
      offsetDays: t.undated ? null : d.offsetDays,
      dayMode: d.dayMode,
      dueAt: d.dueAt === null ? null : new Date(d.dueAt),
      estimateMinutes: d.estimateMinutes,
      requiresPhoto: d.requiresPhoto,
      requiresNote: d.requiresNote,
      requiresAttachment: d.requiresAttachment,
      isKey: d.isKey,
      approverStaffMemberId: d.approverStaffMemberId,
      boardSort: sort + i + 1,
    };
  };
  const ids: string[] = [];
  const newIdOf = new Map<string, string>();
  const parents = chosen.filter((t) => t.parentSourceId === null);
  for (const [i, t] of parents.entries()) {
    const [row] = await tx
      .insert(task)
      .values(values(t, i, null))
      .returning({ id: task.id });
    if (!row) throw new Error("task insert failed");
    newIdOf.set(t.sourceId, row.id);
    ids.push(row.id);
  }
  const children = chosen.filter((t) => t.parentSourceId !== null);
  for (const [i, t] of children.entries()) {
    const parentId = newIdOf.get(t.parentSourceId as string);
    if (!parentId) continue;
    const [row] = await tx
      .insert(task)
      .values(values(t, parents.length + i, parentId))
      .returning({ id: task.id });
    if (!row) throw new Error("task insert failed");
    ids.push(row.id);
  }
  return ids;
}

/**
 * Undo of an import (the toast's "Rückgängig"): cancels the imported tasks nobody touched since (still open as
 * imported, no task change in the audit trail after the import). Returns how many were cancelled; audited as
 * `task.import_undo`.
 */
export async function undoTaskImport(actor: Actor, auditId: string): Promise<number> {
  need(actor);
  if (!UUID.test(auditId)) throw new TaskImportError("not_found");
  return db.transaction(async (tx) => {
    const [entry] = await tx
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.id, auditId), eq(auditLog.action, "task.import")));
    if (!entry?.entityId) throw new TaskImportError("not_found");
    await targetOf(tx, actor, entry.entityId);
    const ids = ((entry.diff as { taskIds?: unknown } | null)?.taskIds ?? []) as string[];
    const valid = ids.filter((id) => typeof id === "string" && UUID.test(id));
    if (valid.length === 0) return 0;
    const rows = await tx
      .select({ id: task.id })
      .from(task)
      .where(and(inArray(task.id, valid), eq(task.status, "todo")))
      .orderBy(task.id)
      .for("update");
    const touched = await tx
      .select({ id: auditLog.entityId })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "task"),
          inArray(
            auditLog.entityId,
            rows.map((r) => r.id),
          ),
          gt(auditLog.at, entry.at),
        ),
      );
    const touchedIds = new Set(touched.map((t) => t.id));
    const untouched = rows.filter((r) => !touchedIds.has(r.id)).map((r) => r.id);
    if (untouched.length === 0) return 0;
    await tx.update(task).set({ status: "cancelled" }).where(inArray(task.id, untouched));
    await audit(tx, actor.id, [
      {
        action: "task.import_undo",
        entityType: "event",
        entityId: entry.entityId,
        diff: { importId: entry.id, cancelled: untouched },
      },
    ]);
    return untouched.length;
  });
}

// ---------------------------------------------------------------------------------------------
// Step 1: the sources

export type ImportSources = {
  master: { templateId: string; name: string } | null;
  typeTemplates: { templateId: string; name: string; typeNameDe: string; typeNameEn: string }[];
  markets: { templateId: string; marketName: string; templateName: string }[];
  events: { id: string; name: string; startsOn: string; endsOn: string }[];
};

/** At most this many other dates in the picker (newest first; the picker searches them). */
const MAX_SOURCE_EVENTS = 400;

/**
 * Step 1 of "Aufgaben importieren…": the Grundvorlage, the Typvorlagen and the markets' templates with a published
 * version, and the other dates that have tasks (newest first).
 */
export async function listImportSources(actor: Actor, eventId: string): Promise<ImportSources> {
  need(actor);
  const master = await masterTemplateWithVersion(db);
  const typeTemplates = await db
    .select({
      templateId: checklistTemplate.id,
      name: checklistTemplate.name,
      typeNameDe: eventType.nameDe,
      typeNameEn: eventType.nameEn,
    })
    .from(checklistTemplate)
    .innerJoin(eventType, eq(eventType.id, checklistTemplate.typeTemplateForId))
    .innerJoin(
      templateVersion,
      and(
        eq(templateVersion.templateId, checklistTemplate.id),
        eq(templateVersion.status, "published"),
      ),
    )
    .where(isNull(checklistTemplate.archivedAt))
    .orderBy(asc(eventType.sort));
  const presets = await db
    .select({ id: eventPreset.id, name: eventPreset.name })
    .from(eventPreset)
    .where(and(isNull(eventPreset.archivedAt), eq(eventPreset.active, true)))
    .orderBy(asc(eventPreset.name));
  const markets: ImportSources["markets"] = [];
  for (const p of presets) {
    const template = await marketTemplateOf(db, p.id);
    if (template)
      markets.push({
        templateId: template.templateId,
        marketName: p.name,
        templateName: template.name,
      });
  }
  const withTasks = db
    .selectDistinct({ eventId: task.eventId })
    .from(task)
    .where(and(ne(task.status, "cancelled"), inArray(task.source, ["template", "manual"])));
  const events = await db
    .select({ id: event.id, name: event.name, startsOn: event.startsOn, endsOn: event.endsOn })
    .from(event)
    .where(
      and(
        visibleEvents(actor),
        UUID.test(eventId) ? ne(event.id, eventId) : undefined,
        inArray(event.id, withTasks),
      ),
    )
    .orderBy(desc(event.startsOn), asc(event.name))
    .limit(MAX_SOURCE_EVENTS);
  return {
    master: master ? { templateId: master.templateId, name: master.name } : null,
    typeTemplates,
    markets,
    events,
  };
}
