import "server-only";
import { isOpenStatus, TASK_STATUSES, type TaskStatusKey } from "@marktwerk/core";
import { auditLog, notification, task } from "@marktwerk/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import { openSubtaskCount, type PermitFiled, unfileOwnPermit } from "./task-status";
import {
  cancelOpenSubtasks,
  cancelSubtasks,
  lockedParent,
  nestingProblemOf,
  reopenSubtasks,
  type SubtaskChange,
} from "./task-subtasks";
import {
  activeStaff,
  assignedKey,
  checkId,
  columnsOf,
  loadTask,
  need,
  type StateKey,
  stateDiff,
  stateOf,
  type TaskChange,
  TaskInputError,
  type TaskRow,
  type TaskState,
  type Tx,
  writeAudit,
} from "./tasks";

// ---------------------------------------------------------------------------------------------
// delete and restore (user test 2, UT2-13)

/**
 * "Löschen": the task goes to status `cancelled`, which every list, count and job already leaves out. Nothing
 * else changes, so the undo toast (through the `task.delete` audit entry) and "Wiederherstellen" in the Verlauf
 * bring it back exactly as it was. Owner, manager and staff may delete (`task:delete`); field users can't.
 */
export async function deleteTask(actor: Actor, taskId: string): Promise<TaskChange> {
  need(actor, "delete");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const before = stateOf(row);
    const after: TaskState = { ...before, status: "cancelled" };
    await tx.update(task).set({ status: "cancelled" }).where(eq(task.id, row.id));
    // Its open subtasks go with it (ADR 0021); finished ones stay as they are.
    const subtasks = await cancelOpenSubtasks(tx, row.id);
    const auditId = await writeAudit(tx, actor, "task.delete", row.id, {
      ...stateDiff(before, after),
      title: row.title,
      ...(subtasks.length > 0 ? { subtasks } : {}),
    });
    return { changed: true, auditId };
  });
}

/**
 * "Wiederherstellen" of a deleted task: back to the status it had before its newest `task.delete`
 * (`todo` when there is none, e.g. a task cancelled with its event). Audited as `task.restore`, undoable.
 */
export async function restoreTask(actor: Actor, taskId: string): Promise<TaskChange> {
  need(actor, "delete");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status !== "cancelled") throw new TaskInputError("invalid_state");
    // A subtask comes back only under a parent that is there.
    if (row.parentTaskId) {
      const [parent] = await tx
        .select({ status: task.status })
        .from(task)
        .where(eq(task.id, row.parentTaskId));
      if (parent?.status === "cancelled")
        throw new TaskInputError("invalid_parent", ["parent_cancelled"]);
    }
    const [deleted] = await tx
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "task"),
          eq(auditLog.entityId, row.id),
          eq(auditLog.action, "task.delete"),
        ),
      )
      .orderBy(sql`${auditLog.at} desc, ${auditLog.id} desc`)
      .limit(1);
    const deletedDiff = deleted?.diff as {
      before?: { status?: TaskStatusKey };
      subtasks?: SubtaskChange[];
    } | null;
    const previous = deletedDiff?.before?.status;
    const status: TaskStatusKey =
      previous && TASK_STATUSES.includes(previous) && previous !== "cancelled" ? previous : "todo";
    const before = stateOf(row);
    const after: TaskState = { ...before, status };
    await tx.update(task).set({ status }).where(eq(task.id, row.id));
    // The subtasks the delete took with it come back too (a finished parent keeps none open).
    const subtasks = isOpenStatus(status)
      ? await reopenSubtasks(tx, row.id, deletedDiff?.subtasks ?? [])
      : [];
    const auditId = await writeAudit(tx, actor, "task.restore", row.id, {
      ...stateDiff(before, after),
      title: row.title,
      ...(subtasks.length > 0 ? { subtasks } : {}),
    });
    return { changed: true, auditId };
  });
}

// ---------------------------------------------------------------------------------------------
// undo

const UNDOABLE = [
  "task.move",
  "task.assign",
  "task.status",
  "task.snooze",
  "task.unsnooze",
  "task.delete",
  "task.restore",
  "task.parent",
];

/**
 * Undo toast: reverts one of the actor's own moves, assignments or status changes, but only while the
 * task still has the values that change produced (nobody changed it since; otherwise `conflict`).
 * Works from the audit entry, so the client cannot ask for arbitrary values.
 */
export async function undoTaskChange(
  actor: Actor,
  auditId: string,
): Promise<{ taskId: string; action: string }> {
  need(actor, "write");
  checkId(auditId, "not_undoable");
  return db.transaction((tx) => undoEntry(tx, actor, auditId));
}

/**
 * Undo toast of a bulk change (cleanup): all entries are reverted in one transaction, or none. Last change first,
 * so a parent the cleanup skipped after its subtasks is open again before they are (ADR 0021).
 */
export async function undoTaskChanges(
  actor: Actor,
  auditIds: string[],
): Promise<{ undone: number }> {
  need(actor, "write");
  for (const id of auditIds) checkId(id, "not_undoable");
  return db.transaction(async (tx) => {
    for (const id of [...auditIds].reverse()) await undoEntry(tx, actor, id);
    return { undone: auditIds.length };
  });
}

async function undoEntry(
  tx: Tx,
  actor: Actor,
  auditId: string,
): Promise<{ taskId: string; action: string }> {
  const [entry] = await tx
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.id, auditId),
        eq(auditLog.entityType, "task"),
        eq(auditLog.actorId, actor.id),
        inArray(auditLog.action, UNDOABLE),
      ),
    );
  const diff = entry?.diff as {
    before?: Partial<TaskState>;
    after?: Partial<TaskState>;
    subtasks?: SubtaskChange[];
    permitFiled?: PermitFiled;
  } | null;
  if (!entry?.entityId || !diff?.before || !diff.after) throw new TaskInputError("not_undoable");
  if ("assigneeId" in diff.before) need(actor, "assign");
  // Undoing a delete brings the task back, undoing a restore deletes it again: both are deleting rights.
  if (entry.action === "task.delete" || entry.action === "task.restore") need(actor, "delete");

  const row = await loadTask(tx, actor, entry.entityId);
  const current = stateOf(row);
  const expected = diff.after;
  for (const key of Object.keys(expected) as StateKey[]) {
    if (current[key] !== expected[key]) throw new TaskInputError("conflict");
  }
  // A person who has been deactivated since cannot be put back.
  if (diff.before.assigneeId) await activeStaff(tx, diff.before.assigneeId);
  await assertUndoKeepsTree(tx, row, diff.before);

  await tx.update(task).set(columnsOf(diff.before)).where(eq(task.id, row.id));
  // A delete took the open subtasks with it, a restore brought them back: undo does the reverse.
  if (entry.action === "task.delete") await reopenSubtasks(tx, row.id, diff.subtasks ?? []);
  if (entry.action === "task.restore") await cancelSubtasks(tx, row.id, diff.subtasks ?? []);
  // Marking the task done filed its permit (SAI8): undo takes that back too.
  if (diff.permitFiled) await unfileOwnPermit(tx, actor, row.id, diff.permitFiled);
  if (entry.action === "task.assign") {
    // the person was told "assigned"; take that back while they have not read it
    await tx
      .delete(notification)
      .where(
        and(
          eq(notification.dedupeKey, assignedKey(row.id, entry.id)),
          eq(notification.state, "unread"),
        ),
      );
  }
  await writeAudit(tx, actor, "task.undo", row.id, {
    of: entry.id,
    ofAction: entry.action,
    before: diff.after,
    after: diff.before,
  });
  return { taskId: row.id, action: entry.action };
}

/**
 * Undo must not break the subtask rules that hold since: putting a task back under a parent needs that nesting to
 * be allowed now, reopening a subtask needs an open parent, and finishing a parent again needs its subtasks done.
 */
async function assertUndoKeepsTree(tx: Tx, row: TaskRow, before: Partial<TaskState>) {
  const parentId = "parentTaskId" in before ? (before.parentTaskId ?? null) : row.parentTaskId;
  const status = before.status ?? row.status;
  if ("parentTaskId" in before && parentId !== null) {
    const parent = await lockedParent(tx, parentId);
    if (!parent || (await nestingProblemOf(tx, row, status, parent)) !== null)
      throw new TaskInputError("conflict");
  } else if (before.status && isOpenStatus(status) && parentId !== null) {
    const [parent] = await tx
      .select({ status: task.status })
      .from(task)
      .where(eq(task.id, parentId));
    if (parent && !isOpenStatus(parent.status)) throw new TaskInputError("conflict");
  }
  if (before.status === "done" && (await openSubtaskCount(tx, row.id)) > 0)
    throw new TaskInputError("conflict");
}
