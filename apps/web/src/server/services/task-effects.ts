import "server-only";
import { auditLog } from "@marktwerk/db/schema";
import type { db } from "../db";

type Tx = Pick<typeof db, "insert">;

/**
 * What changed a task as a side effect of another change (AU27): the task's Verlauf says why. One value per
 * service path that touches tasks it was not asked to change. The permit causes (`permit_status`, `permit`,
 * `permit_condition`, `permit_archive`) are gone with permit tasks (ADR 0026); old Verlauf entries still carry them.
 */
export type TaskEffectCause =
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

/** Status changes of a set of tasks as effects (same `to` for all). */
export const statusEffects = (
  rows: readonly { id: string; from: string }[],
  to: string,
): TaskEffect[] =>
  rows
    .filter((r) => r.from !== to)
    .map((r) => ({ taskId: r.id, before: { status: r.from }, after: { status: to } }));
