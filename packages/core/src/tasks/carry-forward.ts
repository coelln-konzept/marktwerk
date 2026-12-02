/*
 * "Auch für künftige Termine von <Markt>" and the catch-up list of "Markt planen" (ADR 0025, spec A2/A3): a task of
 * one date turned back into a template item, and the changes of a date that are not in its market's template yet.
 * Pure; the service reads the rows and writes the result.
 */
import { businessDate } from "../dates/business-date";
import { addDays, daysBetween } from "../dates/calendar";
import { DEFAULT_TIME_ZONE } from "../dates/relative";
import { type DayMode, dueDateFor, type HolidayDates, MAX_OFFSET_DAYS } from "./due";
import type { TaskCategory, TaskPhase, TaskPriority, TemplateItemFields } from "./template-items";

/** The fields of a task that become a template item (never assignee, status, comments, files, contact, snooze). */
export type CarryTask = {
  id: string;
  title: string;
  description: string | null;
  /** Null for a manual task: derived from its due date. */
  phase: TaskPhase | null;
  category: TaskCategory;
  priority: TaskPriority;
  estimateMinutes: number;
  requiresPhoto: boolean;
  requiresNote: boolean;
  requiresAttachment: boolean;
  isKey: boolean;
  dutyRoleId: string | null;
  anchorKey: string | null;
  offsetDays: number | null;
  dayMode: DayMode;
  dueAt: Date | null;
  /** Due date set by hand: it becomes an offset from the event day. */
  dueOverridden: boolean;
  /**
   * The permit type a task without an item keeps itself (`task.permit_type`: an unlinked copy or an imported task,
   * TV15); used when there is no origin item.
   */
  permitType?: TemplateItemFields["permitType"];
};

/**
 * The item the task came from (its own row of the current version, if any): permit type, contact role, approver,
 * condition and time are carried over from it, since a task does not know them.
 */
export type CarryOrigin = Pick<
  TemplateItemFields,
  | "anchorKey"
  | "offsetDays"
  | "dayMode"
  | "dueTime"
  | "permitType"
  | "contactRole"
  | "approverDutyRoleId"
  | "condition"
  | "dutyRoleId"
  | "ownDue"
>;

/** The date the task belongs to. */
export type CarryContext = {
  /** Anchor key → `YYYY-MM-DD` of the event (`event_day` at least). */
  anchors: ReadonlyMap<string, string>;
  /** First day of the event (fallback when it has no `event_day` anchor). */
  startsOn: string;
  timeZone?: string;
  /** Holidays around the anchors, for business-day items (see `holidayWindow`). */
  holidays?: HolidayDates;
};

type Due = Pick<TemplateItemFields, "anchorKey" | "offsetDays" | "dayMode">;

const clampOffset = (days: number) => Math.max(-MAX_OFFSET_DAYS, Math.min(MAX_OFFSET_DAYS, days));

/**
 * When the task is due, as anchor + offset: its own anchor and offset while they decide the date; a hand-set date
 * becomes the offset in calendar days from the `event_day` anchor (calendar days between two dates, so a DST change
 * in between cannot shift it), unless the hand-set date is exactly what its anchor gives anyway. A task without any
 * date keeps its item's schedule, else it is due on the event day.
 */
export function carriedDue(task: CarryTask, origin: CarryOrigin | null, ctx: CarryContext): Due {
  const own =
    task.anchorKey !== null && task.offsetDays !== null
      ? { anchorKey: task.anchorKey, offsetDays: task.offsetDays, dayMode: task.dayMode }
      : null;
  if (own && !task.dueOverridden) return own;
  if (task.dueAt) {
    const dueOn = businessDate(task.dueAt, ctx.timeZone ?? DEFAULT_TIME_ZONE);
    if (own) {
      const anchorDate = ctx.anchors.get(own.anchorKey);
      if (
        anchorDate &&
        dueDateFor(anchorDate, own.offsetDays, own.dayMode, ctx.holidays ?? new Set()) === dueOn
      )
        return own;
    }
    const eventDay = ctx.anchors.get("event_day") ?? ctx.startsOn;
    return {
      anchorKey: "event_day",
      offsetDays: clampOffset(daysBetween(eventDay, dueOn)),
      dayMode: "calendar",
    };
  }
  if (own) return own;
  if (origin)
    return { anchorKey: origin.anchorKey, offsetDays: origin.offsetDays, dayMode: origin.dayMode };
  return { anchorKey: "event_day", offsetDays: 0, dayMode: "calendar" };
}

/** Phase of a task without one (manual tasks): before the event day "pre", on it "live", after it "post". */
function phaseFor(due: Due, ctx: CarryContext): TaskPhase {
  if (due.anchorKey !== "event_day") return "pre";
  if (due.offsetDays < 0) return "pre";
  const eventDay = ctx.anchors.get("event_day") ?? ctx.startsOn;
  const lastDay = ctx.anchors.get("teardown_day") ?? eventDay;
  return addDays(eventDay, due.offsetDays) <= lastDay ? "live" : "post";
}

/**
 * The template item a task of a date stands for (spec A2): title, description, category, phase, duty role,
 * priority, estimate, evidence flags, Kernaufgabe and its due date as anchor + offset (`carriedDue`); permit type,
 * contact role, approver, condition and time come from the item it came from. Never carried: assignee, status,
 * comments, files, the specific contact, snooze. A top-level item (`parentKey` null).
 */
export function taskToTemplateItem(
  task: CarryTask,
  origin: CarryOrigin | null,
  ctx: CarryContext,
): TemplateItemFields {
  const due = carriedDue(task, origin, ctx);
  return {
    title: task.title,
    description: task.description,
    phase: task.phase ?? phaseFor(due, ctx),
    category: task.category,
    ...due,
    dueTime: origin?.dueTime ?? null,
    dutyRoleId: task.dutyRoleId,
    priority: task.priority,
    estimateMinutes: task.estimateMinutes,
    requiresPhoto: task.requiresPhoto,
    requiresNote: task.requiresNote,
    requiresAttachment: task.requiresAttachment,
    isKey: task.isKey,
    permitType: origin ? origin.permitType : (task.permitType ?? null),
    contactRole: origin?.contactRole ?? null,
    approverDutyRoleId: origin?.approverDutyRoleId ?? null,
    parentKey: null,
    ownDue: false,
    condition: origin?.condition ?? null,
  };
}

/**
 * A subtask as a child item of `parentKey` (ADR 0021): the parent's phase; its own schedule only when it differs from
 * the parent's (`ownDue`), and a duty role only when it is not just the parent's inherited one.
 */
export function subtaskToChildItem(
  subtask: CarryTask,
  origin: CarryOrigin | null,
  parent: { key: string; fields: TemplateItemFields; dutyRoleId: string | null },
  ctx: CarryContext,
): TemplateItemFields {
  const fields = taskToTemplateItem(subtask, origin, ctx);
  const undated = subtask.dueAt === null && subtask.anchorKey === null;
  const sameDue =
    undated ||
    (fields.anchorKey === parent.fields.anchorKey &&
      fields.offsetDays === parent.fields.offsetDays &&
      fields.dayMode === parent.fields.dayMode);
  const inheritedRole =
    (origin === null || origin.dutyRoleId === null) && subtask.dutyRoleId === parent.dutyRoleId;
  return {
    ...fields,
    ...(sameDue
      ? {
          anchorKey: parent.fields.anchorKey,
          offsetDays: parent.fields.offsetDays,
          dayMode: parent.fields.dayMode,
          dueTime: origin?.ownDue ? origin.dueTime : parent.fields.dueTime,
        }
      : {}),
    phase: parent.fields.phase,
    dutyRoleId: inheritedRole ? null : subtask.dutyRoleId,
    parentKey: parent.key,
    ownDue: !sameDue,
  };
}

// ---------------------------------------------------------------------------------------------
// Catch-up (spec A3)

/** The fields compared between a task and its item, named like the propagation preview's changes. */
export type DivergenceField =
  | "title"
  | "description"
  | "phase"
  | "category"
  | "priority"
  | "estimate"
  | "evidence"
  | "key"
  | "duty"
  | "due"
  | "subtasks";

/** What differs between two items (assignee, status and comments are no item fields, so they never count). */
export function itemFieldChanges(
  item: TemplateItemFields,
  task: TemplateItemFields,
): DivergenceField[] {
  const changes: DivergenceField[] = [];
  if (item.title !== task.title) changes.push("title");
  if ((item.description ?? null) !== (task.description ?? null)) changes.push("description");
  if (item.phase !== task.phase) changes.push("phase");
  if (item.category !== task.category) changes.push("category");
  if (item.priority !== task.priority) changes.push("priority");
  if (item.estimateMinutes !== task.estimateMinutes) changes.push("estimate");
  if (
    item.requiresPhoto !== task.requiresPhoto ||
    item.requiresNote !== task.requiresNote ||
    item.requiresAttachment !== task.requiresAttachment
  )
    changes.push("evidence");
  if (item.isKey !== task.isKey) changes.push("key");
  if ((item.dutyRoleId ?? null) !== (task.dutyRoleId ?? null)) changes.push("duty");
  if (
    item.anchorKey !== task.anchorKey ||
    item.offsetDays !== task.offsetDays ||
    item.dayMode !== task.dayMode
  )
    changes.push("due");
  return changes;
}

/** An item of the market template's published version. */
export type DivergenceItem = TemplateItemFields & { stableKey: string };

/** A task of the previous date, with the item it would become (`taskToTemplateItem`). */
export type DivergenceTask = {
  id: string;
  title: string;
  source: string;
  status: string;
  customized: boolean;
  /** Deleted by someone ("Löschen", a `task.delete`), not cancelled with its event or its parent. */
  deleted: boolean;
  parentTaskId: string | null;
  templateStableKey: string | null;
  fields: TemplateItemFields;
};

export type Divergence =
  | { kind: "added"; taskId: string; title: string; subtasks: string[] }
  | { kind: "edited"; taskId: string; title: string; key: string; changes: DivergenceField[] }
  | { kind: "removed"; taskId: string; title: string; key: string };

const live = (status: string) => status !== "cancelled" && status !== "skipped";

/**
 * The changes of a date that are not in its market's template (spec A3), by `stable_key`:
 * - **added**: open or done top-level tasks made by hand (`source = manual`) whose key is not an item, with the
 *   titles of their subtasks
 * - **edited**: top-level tasks of an item that were edited by hand (`customized`) and whose converted fields differ
 *   from the item, or that got subtasks by hand
 * - **removed**: items whose task on the date was deleted by someone (not cancelled by the event); a child item only
 *   when its parent's task is still there
 * In task order. Assignee, status and comments are ignored.
 */
export function dateDivergences(
  templateItems: readonly DivergenceItem[],
  previousDateTasks: readonly DivergenceTask[],
): Divergence[] {
  const items = new Map(templateItems.map((i) => [i.stableKey, i]));
  const byId = new Map(previousDateTasks.map((t) => [t.id, t]));
  const subtasksOf = (id: string) =>
    previousDateTasks.filter((t) => t.parentTaskId === id && live(t.status));
  const result: Divergence[] = [];
  for (const task of previousDateTasks) {
    const item = task.templateStableKey ? items.get(task.templateStableKey) : undefined;
    if (task.parentTaskId === null && !item) {
      if (task.source === "manual" && live(task.status))
        result.push({
          kind: "added",
          taskId: task.id,
          title: task.title,
          subtasks: subtasksOf(task.id).map((s) => s.title),
        });
      continue;
    }
    if (!item || !task.templateStableKey) continue;
    if (task.status === "cancelled") {
      const parent = task.parentTaskId ? byId.get(task.parentTaskId) : undefined;
      if (task.deleted && parent?.status !== "cancelled")
        result.push({
          kind: "removed",
          taskId: task.id,
          title: task.title,
          key: task.templateStableKey,
        });
      continue;
    }
    if (task.parentTaskId !== null || !live(task.status)) continue;
    const changes = task.customized ? itemFieldChanges(item, task.fields) : [];
    const handMade = subtasksOf(task.id).some(
      (s) => s.templateStableKey === null || !items.has(s.templateStableKey),
    );
    if (handMade) changes.push("subtasks");
    if (changes.length > 0)
      result.push({
        kind: "edited",
        taskId: task.id,
        title: task.title,
        key: task.templateStableKey,
        changes,
      });
  }
  return result;
}
