import "server-only";
import { notification } from "@marktwerk/db/schema";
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
