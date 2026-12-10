import { businessDate } from "../dates/business-date";
import { daysBetween } from "../dates/calendar";
import { BACKLOG_AFTER_DAYS } from "../deadlines/reminders";
import { isPastMarketLeftover } from "../events/past";
import { isSnoozed } from "./snooze";

/*
 * Carry-over ("Übertrag", data model "Carry-over"): an unfinished task whose due date has passed is
 * carried into the next day. The nightly job counts it every night and records an escalation once (third
 * carry-over), with the deadline sweep's filters (decision 2026-12-01, Fahrplan AU16). Since the notification
 * center was retired (2026-12-08, SIM3) it writes no notices; `shouldNotifyRollover` and `rolloverDedupeKey`
 * are kept for when outbound delivery comes back. All rules here are pure so the job can run any number of times.
 */

/** The manager is told when a task has been carried over this many times (decision: 3). */
export const ESCALATION_ROLLOVERS = 3;

/**
 * Statuses that are carried over: still to be done by us. A task waiting for somebody else
 * (`waiting_external`) is not carried over (decision 2026-12-01): its date passing is not the team's delay.
 */
export const ROLLOVER_STATUSES = ["todo", "in_progress", "blocked"] as const;

/** The assignee is told once, on the first carry-over (not every night after that). */
export function shouldNotifyRollover(newCount: number): boolean {
  return newCount === 1;
}

/** The manager is told exactly when the count reaches the threshold (not every night after that). */
export function shouldEscalate(newCount: number): boolean {
  return newCount === ESCALATION_ROLLOVERS;
}

export type RolloverNoticeSubject = {
  dueAt: Date;
  /** `task.snoozed_until` (`YYYY-MM-DD`). */
  snoozedUntil: string | null;
  /** Last day of the task's event (`YYYY-MM-DD`), null for a task without an event. */
  eventEndsOn: string | null;
};

/**
 * A carried-over task notifies (assignee or managers) only where the deadline sweep would remind about it:
 * not while snoozed, not as a leftover of a market that is over (`isPastMarketLeftover`), and not once it is
 * more than `BACKLOG_AFTER_DAYS` overdue (left to the digest and the cleanup). It is still counted.
 */
export function isRolloverNoticeSuppressed(t: RolloverNoticeSubject, today: string): boolean {
  if (isSnoozed(t, today)) return true;
  const dueOn = businessDate(t.dueAt);
  if (isPastMarketLeftover(t.eventEndsOn, dueOn, today)) return true;
  return daysBetween(dueOn, today) > BACKLOG_AFTER_DAYS;
}

export function rolloverDedupeKey(taskId: string, count: number): string {
  return `task:${taskId}:rolled-over:${count}`;
}

export function escalationDedupeKey(taskId: string, count: number): string {
  return `task:${taskId}:escalated:${count}`;
}
