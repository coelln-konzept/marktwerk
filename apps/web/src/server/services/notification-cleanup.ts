import "server-only";
import { escalationLog, notification, task } from "@marktwerk/db/schema";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { db } from "../db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Marks the open notifications about these records done (personal and company-wide), when the records
 * themselves went away: undone, archived or deleted. `notification.subject_id` has no foreign key (it spans many
 * tables), so the service that removes the record closes them, inside its transaction. Returns how many.
 */
export async function resolveNotificationsAbout(
  tx: Tx,
  subjectType: string,
  subjectIds: readonly string[],
  now: Date = new Date(),
): Promise<number> {
  const ids = [...new Set(subjectIds)];
  if (ids.length === 0) return 0;
  const rows = await tx
    .update(notification)
    .set({
      state: "done",
      snoozedUntil: null,
      readAt: sql`coalesce(${notification.readAt}, ${now})`,
    })
    .where(
      and(
        eq(notification.subjectType, subjectType),
        inArray(notification.subjectId, ids),
        ne(notification.state, "done"),
      ),
    )
    .returning({ id: notification.id });
  return rows.length;
}

/**
 * Removes the notifications (personal and company-wide, in any state) and escalation_log rows about records that
 * are deleted for good, so nothing links to a task or event that no longer exists (AU44). Neither table has a
 * foreign key on `subject_id`, so the deleting service calls this inside its transaction. The audit log keeps the
 * history. Returns how many rows of each went.
 */
export async function deleteNotificationsAbout(
  tx: Tx,
  subjectType: string,
  subjectIds: readonly string[],
): Promise<{ notifications: number; escalations: number }> {
  const ids = [...new Set(subjectIds)];
  if (ids.length === 0) return { notifications: 0, escalations: 0 };
  const notifications = await tx
    .delete(notification)
    .where(and(eq(notification.subjectType, subjectType), inArray(notification.subjectId, ids)))
    .returning({ id: notification.id });
  const escalations = await tx
    .delete(escalationLog)
    .where(and(eq(escalationLog.subjectType, subjectType), inArray(escalationLog.subjectId, ids)))
    .returning({ id: escalationLog.id });
  return { notifications: notifications.length, escalations: escalations.length };
}

/**
 * For `deleteEvent`, inside its transaction before the event row goes (AU44): the notifications and escalation rows
 * about the event and about its tasks (which the cascade deletes) are removed; those about the permits archived with
 * it (SAI7) and their cancelled tasks are marked done, since those records still exist and can be restored.
 */
export async function forgetNotificationsOfDeletedEvent(
  tx: Tx,
  eventId: string,
  archived: { permitIds: readonly string[]; cancelledTaskIds: readonly string[] },
): Promise<void> {
  const tasks = await tx.select({ id: task.id }).from(task).where(eq(task.eventId, eventId));
  await deleteNotificationsAbout(tx, "event", [eventId]);
  await deleteNotificationsAbout(
    tx,
    "task",
    tasks.map((t) => t.id),
  );
  await resolveNotificationsAbout(tx, "permit", archived.permitIds);
  await resolveNotificationsAbout(tx, "task", archived.cancelledTaskIds);
}
