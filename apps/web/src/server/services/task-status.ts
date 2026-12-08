import "server-only";
import {
  fileEvidenceOf,
  isOpenStatus,
  missingEvidence,
  OPEN_STATUSES,
  PAST_EVENT_SKIP_REASON,
  pastEventCutoff,
  resolveRelativeDue,
  TASK_STATUSES,
  type TaskStatusKey,
} from "@marktwerk/core";
import { document, event, task } from "@marktwerk/db/schema";
import { and, count, eq, inArray, isNull, lt, or } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import { deadlineScope } from "../task-scope";
import {
  checkId,
  cleanText,
  clock,
  columnsOf,
  loadTask,
  need,
  type ParentReady,
  stateDiff,
  stateOf,
  type TaskChange,
  type TaskClock,
  TaskInputError,
  type TaskRow,
  type TaskState,
  type Tx,
  writeAudit,
} from "./tasks";

// ---------------------------------------------------------------------------------------------
// status

export type StatusInput = {
  /** Why it waits (`waiting_external`, `blocked`) or is skipped (required). */
  reason?: string | null;
  /** An optional note given while marking done; kept in the audit entry and shown in the activity. */
  note?: string | null;
};

/**
 * The column changes for a status change, with all rules applied: skipping needs a reason, "done"
 * needs its evidence (ticked check items, photo/attachment documents on the task; never a note), leaving
 * "done" reopens the task. The optional completion note is returned so the caller can store it.
 */
export async function statusPatch(
  tx: Tx,
  actor: Pick<Actor, "staffMemberId">,
  row: TaskRow,
  to: TaskStatusKey,
  input: StatusInput,
  now: Date,
): Promise<{ patch: Partial<TaskState>; note: string | null }> {
  if (!TASK_STATUSES.includes(to) || to === "cancelled") throw new TaskInputError("invalid_status");
  if (row.status === "cancelled") throw new TaskInputError("invalid_state");
  const reason = cleanText(input.reason);
  const note = cleanText(input.note);
  const patch: Partial<TaskState> = {
    status: to,
    waitingReason: null,
    skippedReason: null,
    completedAt: null,
    completedByStaffMemberId: null,
  };

  if (to === "skipped") {
    if (!reason) throw new TaskInputError("reason_required");
    patch.skippedReason = reason;
  } else if (to === "waiting_external" || to === "blocked") {
    patch.waitingReason = reason;
  } else if (to === "done") {
    const openSubtasks = await openSubtaskCount(tx, row.id);
    // Photo and attachment are live documents on the task: kind "photo" = photo, any other kind = attachment.
    const files =
      row.requiresPhoto || row.requiresAttachment
        ? await tx
            .select({ kind: document.kind })
            .from(document)
            .where(and(eq(document.taskId, row.id), isNull(document.archivedAt)))
        : [];
    const missing = missingEvidence({
      requiresPhoto: row.requiresPhoto,
      requiresAttachment: row.requiresAttachment,
      openSubtasks,
      ...fileEvidenceOf(files.map((f) => f.kind)),
    });
    if (missing.length > 0)
      throw new TaskInputError(
        "evidence_missing",
        missing,
        openSubtasks > 0 ? openSubtasks : undefined,
      );
    patch.completedAt = now.toISOString();
    patch.completedByStaffMemberId = actor.staffMemberId;
    // A finished task always sits in Erledigt; the manual-move override has served its purpose.
    patch.boardColumn = null;
  }
  // Reopening a finished subtask needs an open parent (a done parent has no open subtasks).
  if (isOpenStatus(to) && !isOpenStatus(row.status) && row.parentTaskId) {
    const [parent] = await tx
      .select({ status: task.status })
      .from(task)
      .where(eq(task.id, row.parentTaskId));
    if (parent && !isOpenStatus(parent.status))
      throw new TaskInputError("invalid_parent", [
        parent.status === "cancelled" ? "parent_cancelled" : "parent_closed",
      ]);
  }
  return { patch, note: to === "done" ? note : null };
}

/** Subtasks of a task that are still open (the done gate). */
export async function openSubtaskCount(tx: Tx, taskId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(task)
    .where(and(eq(task.parentTaskId, taskId), inArray(task.status, [...OPEN_STATUSES])));
  return row?.n ?? 0;
}

/**
 * After a subtask was finished: its parent, when that is still open and has no open subtask left (the UI then
 * offers "Hauptaufgabe auch erledigen?", D2-11). Null otherwise.
 */
export async function parentReadyAfter(
  tx: Tx,
  row: Pick<TaskRow, "parentTaskId">,
  to: TaskStatusKey,
): Promise<{ id: string; title: string } | null> {
  if (!row.parentTaskId || (to !== "done" && to !== "skipped")) return null;
  const [parent] = await tx
    .select({ id: task.id, title: task.title, status: task.status })
    .from(task)
    .where(eq(task.id, row.parentTaskId));
  if (!parent || !isOpenStatus(parent.status)) return null;
  if ((await openSubtaskCount(tx, parent.id)) > 0) return null;
  return { id: parent.id, title: parent.title };
}

/**
 * Sets the status. `waiting_external` / `blocked` take an optional reason, `skipped` needs one, `done`
 * enforces the evidence the template asked for (see `missingEvidence`).
 */
export async function setTaskStatus(
  actor: Actor,
  taskId: string,
  to: TaskStatusKey,
  input: StatusInput = {},
  at?: TaskClock,
): Promise<TaskChange & ParentReady & { from: TaskStatusKey }> {
  need(actor, "write");
  const { now } = clock(at);
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    // Done already: marking it done again changes nothing, who and when stay (AU18, like `moveTask`).
    if (to === "done" && row.status === "done")
      return { changed: false, auditId: null, from: row.status, parentReady: null };
    const before = stateOf(row);
    const { patch, note } = await statusPatch(tx, actor, row, to, input, now);
    const after = { ...before, ...patch };
    const diff = stateDiff(before, after);
    if (diff.keys.length === 0)
      return { changed: false, auditId: null, from: row.status, parentReady: null };

    await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
    const auditId = await writeAudit(tx, actor, "task.status", row.id, {
      from: row.status,
      to,
      before: diff.before,
      after: diff.after,
      ...(note ? { note } : {}),
    });
    return {
      changed: true,
      auditId,
      from: row.status,
      parentReady: await parentReadyAfter(tx, row, to),
    };
  });
}

/** Audit reason of an application task that closed because its permit is applied for / granted. */
export const PERMIT_COVERED_REASON = "Genehmigung beantragt/erteilt";

/**
 * Completes open tasks automatically, in the given order, because something outside the task list finished them
 * (a permit applied for, "Markt planen" planning the dates). Same state change and audit entry as
 * `setTaskStatus(…, "done")` (undoable like it, `auto: true` with `reason` and the `extra` fields), inside the
 * caller's transaction and without the task-scope check: the trigger is the actor's business, not the task
 * list's. A task that needs evidence (photo, open sub-steps) stays open. Returns the ids that were completed.
 */
export async function completeTasksAuto(
  tx: Tx,
  actor: Pick<Actor, "id" | "staffMemberId">,
  taskIds: readonly string[],
  reason: string,
  extra: Record<string, unknown> = {},
  at?: TaskClock,
): Promise<string[]> {
  if (taskIds.length === 0) return [];
  const { now } = clock(at);
  const found = await tx
    .select()
    .from(task)
    .where(and(inArray(task.id, [...taskIds]), inArray(task.status, [...OPEN_STATUSES])))
    .orderBy(task.id)
    .for("update");
  const byId = new Map(found.map((r) => [r.id, r]));
  const completed: string[] = [];
  for (const id of new Set(taskIds)) {
    const row = byId.get(id);
    if (!row) continue;
    const before = stateOf(row);
    let patch: Partial<TaskState>;
    try {
      ({ patch } = await statusPatch(tx, actor, row, "done", {}, now));
    } catch (error) {
      if (error instanceof TaskInputError && error.code === "evidence_missing") continue;
      throw error;
    }
    const diff = stateDiff(before, { ...before, ...patch });
    await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
    await writeAudit(tx, actor, "task.status", row.id, {
      from: row.status,
      to: "done",
      before: diff.before,
      after: diff.after,
      auto: true,
      reason,
      ...extra,
    });
    completed.push(row.id);
  }
  return completed;
}

// ---------------------------------------------------------------------------------------------
// cleanup of past markets

/**
 * "Aufräumen": skips the leftovers of past markets (last day more than 7 days ago, already due or undated,
 * `isPastMarketLeftover`) in one
 * transaction. `eventIds` limits it to those markets (a market that is not past, or other open tasks, are
 * never touched); omitted = every past market. One `task.status` audit entry per task, so each is
 * undoable; the returned `auditIds` feed {@link undoTaskChanges} (the undo toast).
 */
export async function skipPastEventTasks(
  actor: Actor,
  eventIds?: string[],
  at?: TaskClock,
): Promise<{ skipped: number; auditIds: string[] }> {
  need(actor, "write");
  const { now, today } = clock(at);
  if (eventIds) for (const id of eventIds) checkId(id, "invalid_event");
  if (eventIds && eventIds.length === 0) return { skipped: 0, auditIds: [] };
  return db.transaction(async (tx) => {
    const ids = await tx
      .select({ id: task.id })
      .from(task)
      .innerJoin(event, eq(event.id, task.eventId))
      .where(
        and(
          deadlineScope(actor),
          inArray(task.status, [...OPEN_STATUSES]),
          lt(event.endsOn, pastEventCutoff(today)),
          // Only leftovers: follow-up work due today or later stays open (`isPastMarketLeftover`).
          or(isNull(task.dueAt), lt(task.dueAt, resolveRelativeDue(today, 0, "00:00"))),
          eventIds ? inArray(task.eventId, eventIds) : undefined,
        ),
      );
    // The subtasks of a skipped task are left over as well (one audit entry each, so each is undoable); a
    // subtask on its own (somebody's own item) is skipped as listed. Subtasks go first: their parent follows.
    const listed = new Set(ids.map((r) => r.id));
    const subtasks =
      ids.length === 0
        ? []
        : await tx
            .select({ id: task.id })
            .from(task)
            .where(
              and(
                inArray(task.parentTaskId, [...listed]),
                inArray(task.status, [...OPEN_STATUSES]),
              ),
            );
    const order = [...subtasks.filter((r) => !listed.has(r.id)), ...ids];
    const auditIds: string[] = [];
    let skipped = 0;
    for (const { id } of order) {
      // Lock each task and look again: it may have been finished or skipped since the list was read.
      const row = await loadTask(tx, actor, id);
      if (!isOpenStatus(row.status)) continue;
      if (listed.has(row.id)) skipped += 1;
      const before = stateOf(row);
      const { patch } = await statusPatch(
        tx,
        actor,
        row,
        "skipped",
        { reason: PAST_EVENT_SKIP_REASON },
        now,
      );
      const diff = stateDiff(before, { ...before, ...patch });
      await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
      auditIds.push(
        await writeAudit(tx, actor, "task.status", row.id, {
          from: row.status,
          to: "skipped",
          before: diff.before,
          after: diff.after,
          cleanup: "past_event",
        }),
      );
    }
    return { skipped, auditIds };
  });
}
