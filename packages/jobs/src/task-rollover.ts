import {
  businessDate,
  escalationDedupeKey,
  isRolloverNoticeSuppressed,
  ROLLOVER_STATUSES,
  resolveRelativeDue,
  shouldEscalate,
} from "@marktwerk/core";
import { type Database, escalationLog, event, parentIsOpen, task } from "@marktwerk/db";
import { and, eq, inArray, isNull, lt, notExists, or, type SQL, sql } from "drizzle-orm";
import { escalationRecipients } from "./shared";

/**
 * Carry-over ("Übertrag"), nightly at 00:05 Europe/Berlin (data model "Carry-over"): every unfinished
 * task (todo, in progress, blocked) whose due day has passed gets `rollover_count + 1` and `last_rolled_at`.
 * A task waiting for somebody else (`waiting_external`) is not counted (decision 2026-12-01, Fahrplan AU16).
 *
 * Escalation record: when a top-level task's count reaches 3, one `escalation_log` row per escalation recipient
 * (`escalationRecipients`: the managers, else the owners). Not while the task is snoozed, for leftovers of a
 * market that is over, or once it is more than 30 days overdue (the deadline sweep's filters,
 * `isRolloverNoticeSuppressed`); such a task is still counted, and a missed escalation is not recorded later.
 * Subtasks (ADR 0021) roll over too while their parent is open, but never escalate (that goes through the parent).
 *
 * No `notification` rows (SIM3): the bell and the notification center were retired on 2026-12-08, so nothing
 * would show a "carried over" or "escalated" notice. The carry-over count itself shows on the task.
 *
 * Idempotent: a task is counted at most once per Berlin calendar day (the UPDATE only matches tasks
 * not yet rolled today), and escalation rows carry a dedupe key per task, count and recipient, so a second
 * run the same day, or a late one, changes nothing. Tasks of cancelled or archived events are left alone.
 * The rules themselves (`ROLLOVER_STATUSES`, `shouldEscalate`, `isRolloverNoticeSuppressed`) are in
 * @marktwerk/core.
 */
export async function taskRollover(
  db: Database,
  now: Date = new Date(),
): Promise<{ rolled: number; escalated: number }> {
  const today = businessDate(now);
  const todayStart = resolveRelativeDue(today, 0, "00:00");

  return db.transaction(async (tx) => {
    // Overdue, parent still open, event neither cancelled nor archived.
    const overdue = and(
      lt(task.dueAt, todayStart),
      parentIsOpen(),
      notExists(
        tx
          .select({ one: event.id })
          .from(event)
          .where(
            and(
              eq(event.id, task.eventId),
              or(eq(event.status, "cancelled"), sql`${event.archivedAt} is not null`),
            ),
          ),
      ),
    ) as SQL;

    const rolled = await tx
      .update(task)
      .set({
        rolloverCount: sql`${task.rolloverCount} + 1`,
        lastRolledAt: now,
      })
      .where(
        and(
          inArray(task.status, [...ROLLOVER_STATUSES]),
          or(isNull(task.lastRolledAt), lt(task.lastRolledAt, todayStart)),
          overdue,
        ),
      )
      .returning({
        id: task.id,
        eventId: task.eventId,
        count: task.rolloverCount,
        parentTaskId: task.parentTaskId,
        dueAt: task.dueAt,
        snoozedUntil: task.snoozedUntil,
      });
    if (rolled.length === 0) return { rolled: 0, escalated: 0 };

    const eventIds = [...new Set(rolled.flatMap((r) => (r.eventId ? [r.eventId] : [])))];
    const events = eventIds.length
      ? await tx
          .select({ id: event.id, endsOn: event.endsOn })
          .from(event)
          .where(inArray(event.id, eventIds))
      : [];
    const eventEndsOn = new Map(events.map((e) => [e.id, e.endsOn]));
    // The deadline sweep's filters: snoozed, leftover of a past market, more than 30 days overdue.
    const quiet = (r: (typeof rolled)[number]) =>
      !r.dueAt ||
      isRolloverNoticeSuppressed(
        {
          dueAt: r.dueAt,
          snoozedUntil: r.snoozedUntil,
          eventEndsOn: r.eventId ? (eventEndsOn.get(r.eventId) ?? null) : null,
        },
        today,
      );

    const escalating = rolled.filter(
      (r) => r.parentTaskId === null && shouldEscalate(r.count) && !quiet(r),
    );
    let escalated = 0;
    if (escalating.length > 0) {
      const recipients = await escalationRecipients(tx);
      const logRows = escalating.flatMap((r) =>
        recipients.map((m) => ({
          subjectType: "task",
          subjectId: r.id,
          level: 2,
          escalatedToStaffMemberId: m.id,
          reason: `rollover:${r.count}`,
          dedupeKey: `${escalationDedupeKey(r.id, r.count)}:${m.id}`,
        })),
      );
      if (logRows.length > 0) {
        const inserted = await tx
          .insert(escalationLog)
          .values(logRows)
          .onConflictDoNothing({ target: escalationLog.dedupeKey })
          .returning({ id: escalationLog.id });
        escalated = inserted.length;
      }
    }
    console.log(
      `[task-rollover] ${today}: ${rolled.length} carried over, ${escalated} escalations recorded`,
    );
    return { rolled: rolled.length, escalated };
  });
}
