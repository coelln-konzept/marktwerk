import "server-only";
import { assignedText, isOpenStatus, isValidSnoozeDate, taskLink } from "@marktwerk/core";
import { insertNotifications } from "@marktwerk/db";
import { staffMember, task } from "@marktwerk/db/schema";
import { eq } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import {
  activeStaff,
  assignedKey,
  clock,
  contextNameOf,
  loadTask,
  need,
  stateDiff,
  stateOf,
  type TaskChange,
  type TaskClock,
  TaskInputError,
  writeAudit,
} from "./tasks";

// ---------------------------------------------------------------------------------------------
// assign

/**
 * Assigns or unassigns (`null`) a task. Either way the assignment counts as done by hand
 * (`assignee_overridden`), so a later change of the event's duty holder leaves it alone. The new
 * assignee gets an `assigned` notification, unless they did it themselves.
 */
export async function assignTask(
  actor: Actor,
  taskId: string,
  staffMemberId: string | null,
): Promise<TaskChange & { from: string | null; to: string | null; toName: string | null }> {
  need(actor, "assign");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const person = staffMemberId === null ? null : await activeStaff(tx, staffMemberId);
    const from = row.assigneeId;
    const to = person?.id ?? null;
    if (from === to)
      return { changed: false, auditId: null, from, to, toName: person?.name ?? null };

    const before = stateOf(row);
    const after = { ...before, assigneeId: to, assigneeOverridden: true };
    const diff = stateDiff(before, after);
    await tx
      .update(task)
      .set({ assigneeId: to, assigneeOverridden: true })
      .where(eq(task.id, row.id));
    const fromName = from
      ? ((
          await tx
            .select({ name: staffMember.displayName })
            .from(staffMember)
            .where(eq(staffMember.id, from))
        )[0]?.name ?? null)
      : null;
    const auditId = await writeAudit(tx, actor, "task.assign", row.id, {
      before: diff.before,
      after: diff.after,
      fromName,
      toName: person?.name ?? null,
    });
    if (person && person.id !== actor.staffMemberId) {
      const text = assignedText(
        { title: row.title, eventName: await contextNameOf(tx, row) },
        actor.displayName,
      );
      await insertNotifications(tx, [
        {
          recipientStaffMemberId: person.id,
          reason: "assigned",
          subjectType: "task",
          subjectId: row.id,
          title: text.title,
          body: text.body,
          link: taskLink(row.id, row.eventId),
          dedupeKey: assignedKey(row.id, auditId),
        },
      ]);
    }
    return { changed: true, auditId, from, to, toName: person?.name ?? null };
  });
}

// ---------------------------------------------------------------------------------------------
// snooze

/**
 * Snoozes ("Zurückstellen") an open task until `until` (`YYYY-MM-DD`, Berlin, after today): it drops out of
 * the due lists, KPIs, reminders and the digest and is back on that date. The due date is not touched.
 * Snoozing an already snoozed task moves the date.
 */
export async function snoozeTask(
  actor: Actor,
  taskId: string,
  until: string,
  at?: TaskClock,
): Promise<TaskChange & { until: string }> {
  need(actor, "write");
  const { today } = clock(at);
  if (!isValidSnoozeDate(until, today)) throw new TaskInputError("invalid_input");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (!isOpenStatus(row.status)) throw new TaskInputError("invalid_state");
    if (row.snoozedUntil === until) return { changed: false, auditId: null, until };
    const before = stateOf(row);
    const after = { ...before, snoozedUntil: until };
    const diff = stateDiff(before, after);
    await tx.update(task).set({ snoozedUntil: until }).where(eq(task.id, row.id));
    const auditId = await writeAudit(tx, actor, "task.snooze", row.id, {
      until,
      before: diff.before,
      after: diff.after,
    });
    return { changed: true, auditId, until };
  });
}

/** Ends the snooze early ("Zurückstellung aufheben"). */
export async function unsnoozeTask(actor: Actor, taskId: string): Promise<TaskChange> {
  need(actor, "write");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.snoozedUntil === null) return { changed: false, auditId: null };
    const before = stateOf(row);
    const after = { ...before, snoozedUntil: null };
    const diff = stateDiff(before, after);
    await tx.update(task).set({ snoozedUntil: null }).where(eq(task.id, row.id));
    const auditId = await writeAudit(tx, actor, "task.unsnooze", row.id, {
      before: diff.before,
      after: diff.after,
    });
    return { changed: true, auditId };
  });
}
