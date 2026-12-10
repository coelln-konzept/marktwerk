import "server-only";
import {
  assignedText,
  businessDate,
  can,
  checkNotifySetting,
  clockTime,
  dueAtForDate,
  isIsoDate,
  NOTIFY_CHANNELS,
  NOTIFY_TIMINGS,
  type NotifyChannel,
  type NotifyTiming,
  nestingProblem,
  ownDueTime,
  taskLink,
  withDueTime,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { insertNotifications } from "@marktwerk/db";
import { auditLog, contact, event, eventDuty, task } from "@marktwerk/db/schema";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { loadDueDefaults } from "./task-instantiation";
import { type ParentRow, visibleParent } from "./task-subtasks";
import {
  activeStaff,
  assignedKey,
  checkId,
  cleanEstimate,
  cleanText,
  cleanTitle,
  loadTask,
  need,
  TaskInputError,
  type TaskRow,
  type Tx,
  writeAudit,
} from "./tasks";

// ---------------------------------------------------------------------------------------------
// notify setting ("Benachrichtigung senden an"): stored on the task, nothing is sent yet

/** `at` is an ISO instant (only with timing `custom`). */
export type NotifyInput = {
  channels: NotifyChannel[];
  timing: NotifyTiming | null;
  at: string | null;
};

const NO_NOTIFY: NotifyInput = { channels: [], timing: null, at: null };

/** The setting as saved on a task row, in the shape the audit diff and the patch use. */
function notifyOf(row: Pick<TaskRow, "notifyChannels" | "notifyTiming" | "notifyAt">): NotifyInput {
  return {
    channels: NOTIFY_CHANNELS.filter((c) => row.notifyChannels.includes(c)),
    timing: row.notifyTiming,
    at: row.notifyAt ? row.notifyAt.toISOString() : null,
  };
}

/** Validates the shape and normalizes it: channels deduplicated in fixed order, no channels = no timing. */
function cleanNotify(input: NotifyInput | undefined): NotifyInput {
  if (input === undefined) return NO_NOTIFY;
  if (!input || typeof input !== "object" || !Array.isArray(input.channels))
    throw new TaskInputError("invalid_input");
  if (input.channels.some((c) => !NOTIFY_CHANNELS.includes(c)))
    throw new TaskInputError("invalid_input");
  const channels = NOTIFY_CHANNELS.filter((c) => input.channels.includes(c));
  if (channels.length === 0) return NO_NOTIFY;
  const timing = input.timing ?? null;
  if (timing !== null && !NOTIFY_TIMINGS.includes(timing))
    throw new TaskInputError("invalid_input");
  let at: string | null = null;
  if (input.at != null) {
    const instant = typeof input.at === "string" ? new Date(input.at) : null;
    if (!instant || Number.isNaN(instant.getTime())) throw new TaskInputError("invalid_input");
    at = instant.toISOString();
  }
  return { channels, timing, at };
}

/** Rejects a setting that does not fit the task (relative timing without a due date, custom without a date, ...). */
function assertNotifyFits(notify: NotifyInput, hasDue: boolean) {
  const problem = checkNotifySetting(
    {
      channels: notify.channels,
      timing: notify.timing,
      at: notify.at ? new Date(notify.at) : null,
    },
    hasDue,
  );
  if (problem) throw new TaskInputError("invalid_notify");
}

const sameNotify = (a: NotifyInput, b: NotifyInput) =>
  a.timing === b.timing &&
  a.at === b.at &&
  a.channels.length === b.channels.length &&
  a.channels.every((c, i) => c === b.channels[i]);

// ---------------------------------------------------------------------------------------------
// edit

/** Names of contacts (for the audit entry) and whether each is live; ids that are no uuid count as unknown. */
async function contactNames(
  tx: Tx,
  ids: (string | null)[],
): Promise<Map<string, { name: string; live: boolean }>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null && isUuid(id)))];
  if (wanted.length === 0) return new Map();
  const rows = await tx
    .select({ id: contact.id, name: contact.name, archivedAt: contact.archivedAt })
    .from(contact)
    .where(inArray(contact.id, wanted));
  return new Map(rows.map((r) => [r.id, { name: r.name, live: r.archivedAt === null }]));
}

export type TaskPatch = {
  title?: string;
  description?: string | null;
  category?: TaskCategory;
  estimateMinutes?: number;
  /** Kernaufgabe flag (a task every market needs). */
  isKey?: boolean;
  /** Evidence the task asks for before "Erledigt" (a photo / an attachment on the task). */
  requiresPhoto?: boolean;
  requiresAttachment?: boolean;
  /** `YYYY-MM-DD`, or null to clear. Editing it pins the date against anchor shifts. */
  dueOn?: string | null;
  /**
   * Own due time "HH:mm" (Fahrplan R26a), or null for none (the company default time). Optional and rarely used
   * (decision 2026-12-10): it keeps the day and does not pin the date, so the task still follows the event date
   * and keeps this time when it does. Needs a due date (applied after a `dueOn` change in the same patch).
   */
  dueTime?: string | null;
  /** "Benachrichtigung senden an": channels and when. No channels clears the timing. */
  notify?: NotifyInput;
  /**
   * The contact the task is about (Fahrplan R24), null to remove it. Needs `contact` read; a new one must be a live
   * contact. Not a content edit: it leaves `customized` alone (propagation never touches the contact).
   */
  contactId?: string | null;
  /**
   * Undo of a due-date edit: puts back the flags the edit set, so a date that followed the event date
   * keeps following it. Only honoured together with a `dueOn` change that reverses the newest due-date edit of
   * the task; the flags are read from that edit's audit entry, never from the client (AU11). Otherwise the
   * change is an ordinary edit.
   */
  restoreFlags?: boolean;
};

/**
 * Title, description, estimate, Kernaufgabe flag, due date and notify setting. Marks the task as customized
 * (except for a notify-only change) and the due date as set by hand.
 */
export async function updateTask(
  actor: Actor,
  taskId: string,
  patch: TaskPatch,
): Promise<{ changed: boolean; fields: string[] }> {
  need(actor, "write");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const set: Partial<typeof task.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    let flags: { dueOverridden: boolean; customized: boolean } | null = null;

    if (patch.title !== undefined) {
      const title = cleanTitle(patch.title);
      if (title !== row.title) {
        set.title = title;
        before.title = row.title;
        after.title = title;
      }
    }
    if (patch.description !== undefined) {
      const description = cleanText(patch.description);
      if (description !== row.description) {
        set.description = description;
        before.description = row.description;
        after.description = description;
      }
    }
    if (patch.category !== undefined) {
      if (!task.category.enumValues.includes(patch.category))
        throw new TaskInputError("invalid_input");
      if (patch.category !== row.category) {
        set.category = patch.category;
        before.category = row.category;
        after.category = patch.category;
      }
    }
    if (patch.estimateMinutes !== undefined) {
      const minutes = cleanEstimate(patch.estimateMinutes);
      if (minutes !== row.estimateMinutes) {
        set.estimateMinutes = minutes;
        before.estimateMinutes = row.estimateMinutes;
        after.estimateMinutes = minutes;
      }
    }
    if (patch.isKey !== undefined) {
      if (typeof patch.isKey !== "boolean") throw new TaskInputError("invalid_input");
      if (patch.isKey !== row.isKey) {
        set.isKey = patch.isKey;
        before.isKey = row.isKey;
        after.isKey = patch.isKey;
      }
    }
    for (const key of ["requiresPhoto", "requiresAttachment"] as const) {
      const value = patch[key];
      if (value === undefined) continue;
      if (typeof value !== "boolean") throw new TaskInputError("invalid_input");
      if (value !== row[key]) {
        set[key] = value;
        before[key] = row[key];
        after[key] = value;
      }
    }
    if (patch.dueOn !== undefined) {
      if (patch.dueOn !== null && !isIsoDate(patch.dueOn))
        throw new TaskInputError("invalid_input");
      const was = row.dueAt ? businessDate(row.dueAt) : null;
      if (patch.dueOn !== was) {
        set.dueAt = patch.dueOn === null ? null : dueAtForDate(patch.dueOn, row.dueAt);
        set.dueOverridden = true;
        before.dueOn = was;
        after.dueOn = patch.dueOn;
        // What the undo of this edit puts back (read from this entry, AU11).
        flags = { dueOverridden: row.dueOverridden, customized: row.customized };
      }
    }
    if (patch.dueTime !== undefined) {
      const time = patch.dueTime === null ? null : clockTime(patch.dueTime);
      if (patch.dueTime !== null && time === null) throw new TaskInputError("invalid_input");
      const current = set.dueAt !== undefined ? set.dueAt : row.dueAt;
      if (current === null) {
        // No date, no time: clearing is a no-op, setting one is refused.
        if (time !== null) throw new TaskInputError("invalid_input");
      } else {
        const defaults = await loadDueDefaults(tx);
        const next = withDueTime(current, time, defaults.defaultDueTime, defaults.timeZone);
        const was = row.dueAt
          ? ownDueTime(row.dueAt, defaults.defaultDueTime, defaults.timeZone)
          : null;
        const now = ownDueTime(next, defaults.defaultDueTime, defaults.timeZone);
        if (next.getTime() !== current.getTime()) set.dueAt = next;
        if (now !== was) {
          before.dueTime = was;
          after.dueTime = now;
        }
      }
    }
    if (patch.notify !== undefined) {
      const notify = cleanNotify(patch.notify);
      const was = notifyOf(row);
      if (!sameNotify(notify, was)) {
        set.notifyChannels = notify.channels;
        set.notifyTiming = notify.timing;
        set.notifyAt = notify.at ? new Date(notify.at) : null;
        // The recipient is whoever sets it (decision 2026-11-04); none without channels.
        set.notifyUserId = notify.channels.length > 0 ? actor.id : null;
        before.notify = { ...was, userId: row.notifyUserId };
        after.notify = { ...notify, userId: set.notifyUserId };
      }
    }
    if (patch.contactId !== undefined) {
      // Contact data is the office's (field users have no `contact` read): they can't link one either.
      if (!can(actor.role, "contact", "read")) forbidden();
      const next = patch.contactId || null;
      if (next !== row.contactId) {
        const names = await contactNames(tx, [row.contactId, next]);
        if (next !== null && !names.get(next)?.live) throw new TaskInputError("invalid_contact");
        set.contactId = next;
        before.contactId = row.contactId;
        after.contactId = next;
        before.contactName = row.contactId ? (names.get(row.contactId)?.name ?? null) : null;
        after.contactName = next ? (names.get(next)?.name ?? null) : null;
      }
    }
    // The moment is computed from the due date, so a relative timing cannot outlive it.
    if ("notify" in after || "dueOn" in after) {
      const hasDue = "dueOn" in after ? after.dueOn !== null : row.dueAt !== null;
      assertNotifyFits("notify" in after ? cleanNotify(patch.notify) : notifyOf(row), hasDue);
    }

    const fields = Object.keys(after).filter((f) => f !== "contactName");
    if (fields.length === 0) return { changed: false, fields };
    // The notification preference and the contact are no content edits: changing only them leaves `customized`
    // alone, so template propagation still updates the task.
    if (fields.some((f) => f !== "notify" && f !== "contactId")) set.customized = true;
    if (patch.restoreFlags === true && "dueOn" in after) {
      const restored = await flagsOfDueEdit(tx, row.id, after.dueOn, before.dueOn);
      if (restored) {
        set.dueOverridden = restored.dueOverridden;
        set.customized = restored.customized;
      }
    }
    await tx.update(task).set(set).where(eq(task.id, row.id));
    await writeAudit(tx, actor, "task.update", row.id, {
      before,
      after,
      ...(flags ? { flags } : {}),
    });
    return { changed: true, fields };
  });
}

/**
 * The flags the newest due-date edit of the task found, if this change reverses it (it moves the date from what
 * that edit set back to what it found: `to` is the date this change sets, `from` the one it replaces). Null
 * otherwise, or for an entry without them.
 */
async function flagsOfDueEdit(
  tx: Tx,
  taskId: string,
  to: unknown,
  from: unknown,
): Promise<{ dueOverridden: boolean; customized: boolean } | null> {
  const [entry] = await tx
    .select({ diff: auditLog.diff })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "task.update"),
        eq(auditLog.entityType, "task"),
        eq(auditLog.entityId, taskId),
        sql`${auditLog.diff} -> 'after' ? 'dueOn'`,
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(1);
  const diff = entry?.diff as {
    before?: { dueOn?: unknown };
    after?: { dueOn?: unknown };
    flags?: { dueOverridden?: unknown; customized?: unknown };
  } | null;
  if (!diff || diff.after?.dueOn !== from || diff.before?.dueOn !== to) return null;
  const f = diff.flags;
  if (typeof f?.dueOverridden !== "boolean" || typeof f.customized !== "boolean") return null;
  return { dueOverridden: f.dueOverridden, customized: f.customized };
}

export type EffortFeedback = NonNullable<TaskRow["effortFeedback"]>;

/** How the team felt about the estimate once the task is done (feeds better estimates later). */
export async function setEffortFeedback(
  actor: Actor,
  taskId: string,
  feedback: EffortFeedback | null,
): Promise<{ changed: boolean }> {
  need(actor, "write");
  if (feedback !== null && !["as_planned", "longer", "shorter"].includes(feedback))
    throw new TaskInputError("invalid_input");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status !== "done") throw new TaskInputError("invalid_state");
    if (row.effortFeedback === feedback) return { changed: false };
    await tx.update(task).set({ effortFeedback: feedback }).where(eq(task.id, row.id));
    await writeAudit(tx, actor, "task.effort", row.id, {
      before: { effortFeedback: row.effortFeedback },
      after: { effortFeedback: feedback },
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------------------------------------
// create

type TaskCategory = TaskRow["category"];
type TaskPriority = TaskRow["priority"];

export type NewTask = {
  title: string;
  /** Null / omitted: a task without an event (office, company). */
  eventId?: string | null;
  description?: string | null;
  dueOn?: string | null;
  estimateMinutes?: number;
  category?: TaskCategory;
  priority?: TaskPriority;
  /** Needs the `assign` permission. */
  assigneeId?: string | null;
  /** "Benachrichtigung senden an" (default: nobody). Relative timings need `dueOn`. */
  notify?: NotifyInput;
  /**
   * "Unteraufgabe hinzufügen" (ADR 0021): the new task becomes a subtask of this one. It takes the parent's
   * event (an `eventId` that differs is `invalid_parent`), checklist, phase and category (unless given).
   */
  parentId?: string | null;
};

/** A task made by hand (`source = manual`), on an event or without one, or as a subtask of another. */
export async function createTask(actor: Actor, input: NewTask): Promise<{ id: string }> {
  need(actor, "write");
  const title = cleanTitle(input.title);
  const description = cleanText(input.description);
  const estimate = cleanEstimate(input.estimateMinutes ?? 0);
  if (input.dueOn != null && !isIsoDate(input.dueOn)) throw new TaskInputError("invalid_input");
  if (input.category && !task.category.enumValues.includes(input.category))
    throw new TaskInputError("invalid_input");
  if (input.priority && !task.priority.enumValues.includes(input.priority))
    throw new TaskInputError("invalid_input");
  if (input.assigneeId) need(actor, "assign");
  const notify = cleanNotify(input.notify);
  assertNotifyFits(notify, input.dueOn != null);

  return db.transaction(async (tx) => {
    let eventId = input.eventId ?? null;
    let parent: ParentRow | null = null;
    if (input.parentId) {
      parent = await visibleParent(tx, actor, input.parentId);
      if (input.eventId === undefined) eventId = parent.eventId;
      const problem = nestingProblem({
        taskId: "",
        taskEventId: eventId,
        taskHasSubtasks: false,
        taskOpen: true,
        parent,
      });
      if (problem) throw new TaskInputError("invalid_parent", [problem]);
    }
    let eventName: string | null = null;
    if (eventId) {
      checkId(eventId, "invalid_event");
      const [found] = await tx
        .select({ name: event.name })
        .from(event)
        .where(and(eq(event.id, eventId), isNull(event.archivedAt)));
      if (!found) throw new TaskInputError("invalid_event");
      // Field users: only events they work at.
      if (actor.role === "field") {
        const [duty] = actor.staffMemberId
          ? await tx
              .select({ one: eventDuty.eventId })
              .from(eventDuty)
              .where(
                and(
                  eq(eventDuty.eventId, eventId),
                  eq(eventDuty.staffMemberId, actor.staffMemberId),
                ),
              )
          : [];
        if (!duty) throw new TaskInputError("invalid_event");
      }
      eventName = found.name;
    } else if (actor.role === "field" && !actor.staffMemberId) {
      throw new TaskInputError("invalid_event");
    }
    const person = input.assigneeId ? await activeStaff(tx, input.assigneeId) : null;

    const [created] = await tx
      .insert(task)
      .values({
        eventId,
        parentTaskId: parent?.id ?? null,
        checklistId: parent?.checklistId ?? null,
        phase: parent?.phase ?? null,
        source: "manual",
        title,
        description,
        category: input.category ?? parent?.category ?? "general",
        priority: input.priority ?? "normal",
        estimateMinutes: estimate,
        dueAt: input.dueOn ? dueAtForDate(input.dueOn, null) : null,
        dueOverridden: input.dueOn != null,
        assigneeId: person?.id ?? null,
        assigneeOverridden: person !== null,
        customized: false,
        notifyChannels: notify.channels,
        notifyTiming: notify.timing,
        notifyAt: notify.at ? new Date(notify.at) : null,
        notifyUserId: notify.channels.length > 0 ? actor.id : null,
      })
      .returning({ id: task.id });
    if (!created) throw new Error("task missing");
    const auditId = await writeAudit(tx, actor, "task.create", created.id, {
      title,
      eventId,
      ...(parent ? { parentTaskId: parent.id, parentTitle: parent.title } : {}),
      dueOn: input.dueOn ?? null,
      estimateMinutes: estimate,
      assigneeId: person?.id ?? null,
      notify: { ...notify, userId: notify.channels.length > 0 ? actor.id : null },
    });
    if (person && person.id !== actor.staffMemberId) {
      const text = assignedText({ title, eventName }, actor.displayName);
      await insertNotifications(tx, [
        {
          recipientStaffMemberId: person.id,
          reason: "assigned",
          subjectType: "task",
          subjectId: created.id,
          title: text.title,
          body: text.body,
          link: taskLink(created.id, eventId),
          dedupeKey: assignedKey(created.id, auditId),
        },
      ]);
    }
    return created;
  });
}
