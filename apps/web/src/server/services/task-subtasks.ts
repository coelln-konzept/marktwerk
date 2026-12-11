import "server-only";
import {
  isOpenStatus,
  type NestingProblem,
  nestingProblem,
  OPEN_STATUSES,
  type TaskStatusKey,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { task } from "@marktwerk/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import { visibleTasks } from "../task-scope";
import {
  checkId,
  loadTask,
  need,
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
// subtasks (ADR 0021)

/** Subtasks a delete cancelled (and a restore reopened) with their parent: id and the status before. */
export type SubtaskChange = { id: string; from: TaskStatusKey };

export type ParentRow = Pick<
  TaskRow,
  "id" | "title" | "eventId" | "parentTaskId" | "status" | "checklistId" | "phase" | "category"
>;

/** The parent row, locked (no scope check: the caller checked the task and the nesting rules decide). */
export async function lockedParent(tx: Tx, parentId: string): Promise<ParentRow | null> {
  const [parent] = await tx
    .select({
      id: task.id,
      title: task.title,
      eventId: task.eventId,
      parentTaskId: task.parentTaskId,
      status: task.status,
      checklistId: task.checklistId,
      phase: task.phase,
      category: task.category,
    })
    .from(task)
    .where(eq(task.id, parentId))
    .for("update");
  return parent ?? null;
}

export async function nestingProblemOf(
  tx: Tx,
  row: Pick<TaskRow, "id" | "eventId">,
  status: TaskStatusKey,
  parent: ParentRow,
): Promise<NestingProblem | null> {
  const [child] = await tx
    .select({ id: task.id })
    .from(task)
    .where(eq(task.parentTaskId, row.id))
    .limit(1);
  return nestingProblem({
    taskId: row.id,
    taskEventId: row.eventId,
    taskHasSubtasks: child !== undefined,
    taskOpen: isOpenStatus(status),
    parent,
  });
}

/** A parent the actor can see, locked; `invalid_parent` ("not_found") otherwise. */
export async function visibleParent(tx: Tx, actor: Actor, parentId: string): Promise<ParentRow> {
  checkId(parentId, "invalid_parent");
  const [visible] = await tx
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.id, parentId), visibleTasks(actor)));
  const parent = visible ? await lockedParent(tx, parentId) : null;
  if (!parent) throw new TaskInputError("invalid_parent", ["not_found"]);
  return parent;
}

/**
 * Nesting by drag in the Checkliste (ADR 0021; drag-only, decided 2026-12-11) and its undo: the one path that
 * nests a task under another (`parentId`) or lifts it out (`null`). One level only, inside one event, never under
 * a deleted or finished parent while the task is open (`nestingProblem`; `invalid_parent` with the problem as
 * detail). The parent must be visible to the actor too. Audited as `task.parent`, undoable.
 */
export async function setTaskParent(
  actor: Actor,
  taskId: string,
  parentId: string | null,
): Promise<TaskChange & { parentTitle: string | null }> {
  need(actor, "write");
  if (parentId !== null) checkId(parentId, "invalid_parent");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    if (row.parentTaskId === parentId) return { changed: false, auditId: null, parentTitle: null };
    let parentTitle: string | null = null;
    if (parentId !== null) {
      const parent = await visibleParent(tx, actor, parentId);
      const problem = await nestingProblemOf(tx, row, row.status, parent);
      if (problem) throw new TaskInputError("invalid_parent", [problem]);
      parentTitle = parent.title;
    }
    const before = stateOf(row);
    const after: TaskState = { ...before, parentTaskId: parentId };
    await tx.update(task).set({ parentTaskId: parentId }).where(eq(task.id, row.id));
    const fromTitle = row.parentTaskId
      ? ((await tx.select({ title: task.title }).from(task).where(eq(task.id, row.parentTaskId)))[0]
          ?.title ?? null)
      : null;
    const auditId = await writeAudit(tx, actor, "task.parent", row.id, {
      ...stateDiff(before, after),
      fromTitle,
      toTitle: parentTitle,
    });
    return { changed: true, auditId, parentTitle };
  });
}

/** Cancels the open subtasks of a deleted parent; returns them with their previous status (for the audit). */
export async function cancelOpenSubtasks(tx: Tx, parentId: string): Promise<SubtaskChange[]> {
  const open = await tx
    .select({ id: task.id, from: task.status })
    .from(task)
    .where(and(eq(task.parentTaskId, parentId), inArray(task.status, [...OPEN_STATUSES])))
    .orderBy(task.id)
    .for("update");
  if (open.length > 0)
    await tx
      .update(task)
      .set({ status: "cancelled" })
      .where(
        inArray(
          task.id,
          open.map((o) => o.id),
        ),
      );
  return open;
}

/** Puts recorded subtasks back to their status, those still cancelled and still under this parent. */
export async function reopenSubtasks(
  tx: Tx,
  parentId: string,
  subtasks: SubtaskChange[],
): Promise<SubtaskChange[]> {
  const reopened: SubtaskChange[] = [];
  for (const s of subtasks) {
    if (!isUuid(s.id) || !isOpenStatus(s.from)) continue;
    const [row] = await tx
      .update(task)
      .set({ status: s.from })
      .where(and(eq(task.id, s.id), eq(task.parentTaskId, parentId), eq(task.status, "cancelled")))
      .returning({ id: task.id });
    if (row) reopened.push(s);
  }
  return reopened;
}

/** Cancels recorded subtasks again (undo of a restore), those still open and under this parent. */
export async function cancelSubtasks(tx: Tx, parentId: string, subtasks: SubtaskChange[]) {
  const ids = subtasks.map((s) => s.id).filter((id) => isUuid(id));
  if (ids.length === 0) return;
  await tx
    .update(task)
    .set({ status: "cancelled" })
    .where(
      and(
        inArray(task.id, ids),
        eq(task.parentTaskId, parentId),
        inArray(task.status, [...OPEN_STATUSES]),
      ),
    );
}
