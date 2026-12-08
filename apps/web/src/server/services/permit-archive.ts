import "server-only";
import { can } from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { auditLog, permit, task } from "@marktwerk/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { lockPermit, OPEN_TASK, type Tx } from "./permits";
import { auditTaskEffects, statusEffects } from "./task-effects";

// ---------------------------------------------------------------------------------------------
// Archive

/**
 * Removes a permit from the logbook (soft delete). Its own open tasks (the "… beantragen" task, the Auflagen) are
 * cancelled with it (AU20, as SAI7 does for a deleted date); restoring the permit reopens them in the status they
 * had (`reopenTasksOfArchive`). Tasks of a date that apply for it keep their link. Audited as "permit.archive" with
 * `cancelledTasks`.
 */
export async function archivePermit(
  actor: Actor,
  id: string,
): Promise<{ title: string; cancelledTaskIds: string[] }> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    await tx.update(permit).set({ archivedAt: new Date() }).where(eq(permit.id, id));
    const open = await tx
      .select({ id: task.id, status: task.status })
      .from(task)
      .where(
        and(
          eq(task.permitId, id),
          inArray(task.source, ["permit", "permit_condition"]),
          inArray(task.status, [...OPEN_TASK]),
        ),
      )
      .for("update");
    if (open.length > 0)
      await tx
        .update(task)
        .set({ status: "cancelled" })
        .where(
          inArray(
            task.id,
            open.map((t) => t.id),
          ),
        );
    await auditTaskEffects(
      tx,
      actor.id,
      "permit_archive",
      statusEffects(
        open.map((t) => ({ id: t.id, from: t.status })),
        "cancelled",
      ),
      { permitId: id },
    );
    await audit(tx, actor.id, [
      {
        action: "permit.archive",
        entityType: "permit",
        entityId: id,
        diff: {
          title: current.title,
          // `restorePermit` reopens these (the shape of SAI7 and migration 0027).
          ...(open.length > 0
            ? { cancelledTasks: open.map((t) => ({ id: t.id, from: t.status })) }
            : {}),
        },
      },
    ]);
    return { title: current.title, cancelledTaskIds: open.map((t) => t.id) };
  });
}

/**
 * The "… beantragen" tasks that went with the permit's last archiving when nobody had touched it (a deleted date,
 * SAI7, or migration 0027: `cancelledTasks` on that `permit.archive` entry) come back with it, in the status they
 * had, while they are still cancelled. Returns their ids.
 */
async function reopenTasksOfArchive(tx: Tx, actorId: string, permitId: string): Promise<string[]> {
  const [last] = await tx
    .select({ diff: auditLog.diff })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "permit"),
        eq(auditLog.entityId, permitId),
        eq(auditLog.action, "permit.archive"),
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(1);
  const list = (last?.diff as { cancelledTasks?: unknown } | null)?.cancelledTasks;
  if (!Array.isArray(list)) return [];
  const reopened: string[] = [];
  for (const item of list) {
    const id = (item as { id?: unknown })?.id;
    const from = (item as { from?: unknown })?.from;
    if (typeof id !== "string" || !isUuid(id)) continue;
    const status = (OPEN_TASK as readonly unknown[]).includes(from)
      ? (from as (typeof OPEN_TASK)[number])
      : "todo";
    const rows = await tx
      .update(task)
      .set({ status })
      .where(and(eq(task.id, id), eq(task.permitId, permitId), eq(task.status, "cancelled")))
      .returning({ id: task.id });
    if (rows.length === 0) continue;
    reopened.push(id);
    await auditTaskEffects(
      tx,
      actorId,
      "permit_archive",
      [{ taskId: id, before: { status: "cancelled" }, after: { status } }],
      { permitId },
    );
  }
  return reopened;
}

/** Undo of `archivePermit`. A permit that is not archived is left as it is (nothing written, AU27). */
export async function restorePermit(actor: Actor, id: string): Promise<{ title: string }> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id, true);
    if (!current.archivedAt) return { title: current.title };
    await tx.update(permit).set({ archivedAt: null }).where(eq(permit.id, id));
    const reopened = await reopenTasksOfArchive(tx, actor.id, id);
    await audit(tx, actor.id, [
      {
        action: "permit.restore",
        entityType: "permit",
        entityId: id,
        diff: {
          title: current.title,
          ...(reopened.length > 0 ? { reopenedTaskIds: reopened } : {}),
        },
      },
    ]);
    return { title: current.title };
  });
}
