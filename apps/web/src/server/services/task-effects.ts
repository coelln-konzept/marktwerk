import "server-only";
import { auditLog } from "@marktwerk/db/schema";
import type { db } from "../db";

type Tx = Pick<typeof db, "insert">;

/**
 * What changed a task as a side effect of another change (AU27): the task's Verlauf says why. One value per
 * service path that touches tasks it was not asked to change.
 */
export type TaskEffectCause =
  /** A permit's status changed (its own tasks were closed or reopened). */
  | "permit_status"
  /** A permit was made or edited (its "… beantragen" task, apply-by date, responsible person). */
  | "permit"
  /** A permit's conditions (Auflagen) changed: their tasks were created, cancelled or reopened. */
  | "permit_condition"
  /** A permit was archived or restored. */
  | "permit_archive"
  /** An event's status changed (cancelled / reopened with it). */
  | "event_status"
  /** An event's team changed (the open tasks of the role follow the person). */
  | "event_duty"
  /** An event's days moved (open tasks follow their anchor). */
  | "anchor_shift"
  /** A newer template version was applied to the event. */
  | "template";

/** One task changed as a side effect: the fields that changed, before and after. */
export type TaskEffect = {
  taskId: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
};

/**
 * Writes one "task.effect" audit entry per changed task, inside the caller's transaction, so the change shows in the
 * task's Verlauf with its cause. `ref` names what caused it (permitId, eventId, …). Not undoable on its own: the undo
 * of the cause takes it back. Entries without a change are skipped.
 */
export async function auditTaskEffects(
  tx: Tx,
  actorId: string | null,
  cause: TaskEffectCause,
  effects: readonly TaskEffect[],
  ref: Record<string, unknown> = {},
): Promise<void> {
  const rows = effects.filter((e) => Object.keys(e.after).length > 0);
  if (rows.length === 0) return;
  await tx.insert(auditLog).values(
    rows.map((e) => ({
      actorId,
      action: "task.effect",
      entityType: "task",
      entityId: e.taskId,
      diff: { cause, before: e.before, after: e.after, ...ref },
    })),
  );
}

/**
 * One "task.create" entry per task a side effect created (a condition's task, a permit's "… beantragen" task), with
 * the cause, so the Verlauf says where it came from.
 */
export async function auditTasksCreated(
  tx: Tx,
  actorId: string | null,
  cause: TaskEffectCause,
  taskIds: readonly string[],
  ref: Record<string, unknown> = {},
): Promise<void> {
  if (taskIds.length === 0) return;
  await tx.insert(auditLog).values(
    taskIds.map((taskId) => ({
      actorId,
      action: "task.create",
      entityType: "task",
      entityId: taskId,
      diff: { cause, ...ref },
    })),
  );
}

/** Status changes of a set of tasks as effects (same `to` for all). */
export const statusEffects = (
  rows: readonly { id: string; from: string }[],
  to: string,
): TaskEffect[] =>
  rows
    .filter((r) => r.from !== to)
    .map((r) => ({ taskId: r.id, before: { status: r.from }, after: { status: to } }));
