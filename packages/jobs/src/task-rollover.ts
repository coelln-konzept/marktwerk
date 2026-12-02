import {
  businessDate,
  escalatedText,
  escalationDedupeKey,
  isOwnWorkItem,
  isRolloverNoticeSuppressed,
  OPEN_STATUSES,
  ROLLOVER_STATUSES,
  resolveRelativeDue,
  rolledOverText,
  rolloverDedupeKey,
  shouldEscalate,
  shouldNotifyRollover,
  taskLink,
} from "@marktwerk/core";
import {
  type Database,
  escalationLog,
  event,
  insertNotifications,
  parentIsOpen,
  staffMember,
  task,
  user,
} from "@marktwerk/db";
import { and, eq, inArray, isNotNull, isNull, lt, notExists, or, type SQL, sql } from "drizzle-orm";

/** Open statuses that are not carried over (waiting for somebody else): only their column override lapses. */
const OPEN_NOT_ROLLED = OPEN_STATUSES.filter(
  (s) => !(ROLLOVER_STATUSES as readonly string[]).includes(s),
);

/**
 * Carry-over ("Übertrag"), nightly at 00:05 Europe/Berlin (data model "Carry-over"): every unfinished
 * task (todo, in progress, blocked) whose due day has passed gets `rollover_count + 1` and `last_rolled_at`,
 * and its manual column override lapses. A task waiting for somebody else (`waiting_external`) is not
 * counted; only its column override lapses (decision 2026-12-01, Fahrplan AU16).
 *
 * Notices (decision 2026-12-01): the assignee is told once, on the first carry-over (`rolled_over`, count 1),
 * and the managers once, when the count reaches 3 (`escalated`, recipients: login role `manager`, plus an
 * `escalation_log` row). No nightly repeats. Both use the deadline sweep's filters
 * (`isRolloverNoticeSuppressed`): nothing for a permit's own task (`source = permit`, left to the permit's
 * reminders; decision 2026-12-01, AU16 follow-up), while the task is snoozed, for leftovers of a market that is over,
 * or once the task is more than 30 days overdue. Such a task is still counted, and a notice it missed is
 * not sent later.
 *
 * Idempotent: a task is counted at most once per Berlin calendar day (the UPDATE only matches tasks
 * not yet rolled today), and notifications carry a dedupe key per task and count, so a second run the
 * same day, or a late one, changes nothing. Tasks of cancelled or archived events are left alone.
 * Subtasks (ADR 0021) roll over too while their parent is open, but only somebody's own items notify: a subtask
 * tells its assignee only when the parent is somebody else's, and never escalates (that goes through the parent).
 * The rules themselves (`ROLLOVER_STATUSES`, `shouldNotifyRollover`, `shouldEscalate`,
 * `isRolloverNoticeSuppressed`) are in @marktwerk/core.
 */
export async function taskRollover(
  db: Database,
  now: Date = new Date(),
): Promise<{ rolled: number; notified: number; escalated: number }> {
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

    // The manual-move override only lasts until the due date passes, for waiting tasks too.
    await tx
      .update(task)
      .set({ boardColumn: null })
      .where(and(inArray(task.status, OPEN_NOT_ROLLED), isNotNull(task.boardColumn), overdue));

    const rolled = await tx
      .update(task)
      .set({
        rolloverCount: sql`${task.rolloverCount} + 1`,
        lastRolledAt: now,
        boardColumn: null,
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
        title: task.title,
        eventId: task.eventId,
        assigneeId: task.assigneeId,
        count: task.rolloverCount,
        parentTaskId: task.parentTaskId,
        dueAt: task.dueAt,
        snoozedUntil: task.snoozedUntil,
        source: task.source,
      });
    if (rolled.length === 0) return { rolled: 0, notified: 0, escalated: 0 };

    // Whose subtask: a subtask counts as its assignee's own item only when the parent is somebody else's.
    const parentIds = [...new Set(rolled.flatMap((r) => (r.parentTaskId ? [r.parentTaskId] : [])))];
    const parentAssignee = new Map(
      (parentIds.length
        ? await tx
            .select({ id: task.id, assigneeId: task.assigneeId })
            .from(task)
            .where(inArray(task.id, parentIds))
        : []
      ).map((p) => [p.id, p.assigneeId]),
    );
    const ownItem = (r: (typeof rolled)[number]) =>
      isOwnWorkItem({
        parentTaskId: r.parentTaskId,
        assigneeId: r.assigneeId,
        parentAssigneeId: r.parentTaskId ? (parentAssignee.get(r.parentTaskId) ?? null) : null,
      });

    const eventIds = [...new Set(rolled.flatMap((r) => (r.eventId ? [r.eventId] : [])))];
    const people = [...new Set(rolled.flatMap((r) => (r.assigneeId ? [r.assigneeId] : [])))];
    const [events, staff, managers] = await Promise.all([
      eventIds.length
        ? tx
            .select({ id: event.id, name: event.name, endsOn: event.endsOn })
            .from(event)
            .where(inArray(event.id, eventIds))
        : [],
      people.length
        ? tx
            .select({ id: staffMember.id, name: staffMember.displayName })
            .from(staffMember)
            .where(inArray(staffMember.id, people))
        : [],
      tx
        .select({ id: staffMember.id })
        .from(staffMember)
        .innerJoin(user, eq(user.id, staffMember.userId))
        .where(
          and(
            eq(user.role, "manager"),
            eq(staffMember.active, true),
            isNull(staffMember.archivedAt),
          ),
        ),
    ]);
    const eventName = new Map(events.map((e) => [e.id, e.name]));
    const eventEndsOn = new Map(events.map((e) => [e.id, e.endsOn]));
    // The deadline sweep's filters: a permit's own task, snoozed, leftover of a past market, more than 30 days overdue.
    const quiet = (r: (typeof rolled)[number]) =>
      !r.dueAt ||
      isRolloverNoticeSuppressed(
        {
          source: r.source,
          dueAt: r.dueAt,
          snoozedUntil: r.snoozedUntil,
          eventEndsOn: r.eventId ? (eventEndsOn.get(r.eventId) ?? null) : null,
        },
        today,
      );
    const staffName = new Map(staff.map((s) => [s.id, s.name]));
    const subject = (r: (typeof rolled)[number]) => ({
      title: r.title,
      eventName: r.eventId ? (eventName.get(r.eventId) ?? null) : null,
    });

    const notified = await insertNotifications(
      tx,
      rolled.flatMap((r) => {
        // Once per task: on its first carry-over only.
        if (!r.assigneeId || !ownItem(r) || !shouldNotifyRollover(r.count) || quiet(r)) return [];
        const text = rolledOverText(subject(r), r.count);
        return [
          {
            recipientStaffMemberId: r.assigneeId,
            reason: "rolled_over" as const,
            severity: "info" as const,
            subjectType: "task",
            subjectId: r.id,
            title: text.title,
            body: text.body,
            link: taskLink(r.id, r.eventId),
            dedupeKey: rolloverDedupeKey(r.id, r.count),
          },
        ];
      }),
    );

    const escalating = rolled.filter(
      (r) => r.parentTaskId === null && shouldEscalate(r.count) && !quiet(r),
    );
    let escalated = 0;
    if (escalating.length > 0 && managers.length > 0) {
      escalated = await insertNotifications(
        tx,
        escalating.flatMap((r) => {
          const text = escalatedText(
            subject(r),
            r.count,
            r.assigneeId ? (staffName.get(r.assigneeId) ?? null) : null,
          );
          return managers.map((m) => ({
            recipientStaffMemberId: m.id,
            reason: "escalated" as const,
            severity: "warning" as const,
            subjectType: "task",
            subjectId: r.id,
            title: text.title,
            body: text.body,
            link: taskLink(r.id, r.eventId),
            dedupeKey: escalationDedupeKey(r.id, r.count),
          }));
        }),
      );
      await tx
        .insert(escalationLog)
        .values(
          escalating.flatMap((r) =>
            managers.map((m) => ({
              subjectType: "task",
              subjectId: r.id,
              level: 2,
              escalatedToStaffMemberId: m.id,
              reason: `rollover:${r.count}`,
              dedupeKey: `${escalationDedupeKey(r.id, r.count)}:${m.id}`,
            })),
          ),
        )
        .onConflictDoNothing({ target: escalationLog.dedupeKey });
    }
    console.log(
      `[task-rollover] ${today}: ${rolled.length} carried over, ${notified} assignees and ${escalated} managers notified`,
    );
    return { rolled: rolled.length, notified, escalated };
  });
}
