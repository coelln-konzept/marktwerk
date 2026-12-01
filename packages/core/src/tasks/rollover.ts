import { daysBetween } from "../dates/calendar";
import { BACKLOG_AFTER_DAYS } from "../deadlines/reminders";
import { isPastMarketLeftover } from "../events/past";
import { berlinDay, type TaskStatusKey } from "./board";
import { isSnoozed } from "./snooze";

/*
 * Carry-over ("Übertrag", data model "Carry-over"): an unfinished task whose due date has passed is
 * carried into the next day. The nightly job counts it every night; it tells the assignee once (first
 * carry-over) and the managers once (third carry-over), with the deadline sweep's filters (decision
 * 2026-12-01, Fahrplan AU16). All rules here are pure so the job can run any number of times.
 */

/** The manager is told when a task has been carried over this many times (decision: 3). */
export const ESCALATION_ROLLOVERS = 3;

/**
 * Statuses that are carried over: still to be done by us. A task waiting for somebody else
 * (`waiting_external`) is not carried over (decision 2026-12-01): its date passing is not the team's delay.
 */
export const ROLLOVER_STATUSES = ["todo", "in_progress", "blocked"] as const;

export type RolloverCandidate = {
  status: TaskStatusKey;
  dueAt: Date | null;
  lastRolledAt: Date | null;
};

/**
 * Overdue and unfinished (todo, in progress, blocked; not waiting for somebody else) and not yet counted
 * today. Counting once per Berlin calendar day makes the job idempotent: a second run on the same day does
 * nothing, and a day the job missed is counted once, not twice.
 */
export function isRolloverCandidate(task: RolloverCandidate, today: string): boolean {
  if (!(ROLLOVER_STATUSES as readonly string[]).includes(task.status) || !task.dueAt) return false;
  if (berlinDay(task.dueAt) >= today) return false;
  return !task.lastRolledAt || berlinDay(task.lastRolledAt) < today;
}

/** The assignee is told once, on the first carry-over (not every night after that). */
export function shouldNotifyRollover(newCount: number): boolean {
  return newCount === 1;
}

/** The manager is told exactly when the count reaches the threshold (not every night after that). */
export function shouldEscalate(newCount: number): boolean {
  return newCount === ESCALATION_ROLLOVERS;
}

export type RolloverNoticeSubject = {
  /** `task.source`; a permit's own task (`permit`) is left to the permit's reminders. */
  source: string;
  dueAt: Date;
  /** `task.snoozed_until` (`YYYY-MM-DD`). */
  snoozedUntil: string | null;
  /** Last day of the task's event (`YYYY-MM-DD`), null for a task without an event. */
  eventEndsOn: string | null;
};

/**
 * A carried-over task notifies (assignee or managers) only where the deadline sweep would remind about it:
 * not for a permit's own task (`source = permit`, e.g. "… beantragen": the permit's reminders, the
 * Genehmigungen badge and the digest cover it; decision 2026-12-01, AU16 follow-up), not while snoozed,
 * not as a leftover of a market that is over (`isPastMarketLeftover`), and not once it is
 * more than `BACKLOG_AFTER_DAYS` overdue (left to the digest and the cleanup). It is still counted.
 */
export function isRolloverNoticeSuppressed(t: RolloverNoticeSubject, today: string): boolean {
  if (t.source === "permit") return true;
  if (isSnoozed(t, today)) return true;
  const dueOn = berlinDay(t.dueAt);
  if (isPastMarketLeftover(t.eventEndsOn, dueOn, today)) return true;
  return daysBetween(dueOn, today) > BACKLOG_AFTER_DAYS;
}

export function rolloverDedupeKey(taskId: string, count: number): string {
  return `task:${taskId}:rolled-over:${count}`;
}

export function escalationDedupeKey(taskId: string, count: number): string {
  return `task:${taskId}:escalated:${count}`;
}
