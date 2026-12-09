/**
 * Reminder rules for the deadline sweep (see docs/architecture/data-model.md,
 * "Deadline sweep"). Everything here is pure, so the worker can run the sweep
 * repeatedly and idempotently.
 */

import { businessDate } from "../dates/business-date";

export type Priority = "low" | "normal" | "high" | "critical";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days before the due date at which a "due soon" reminder fires. */
export const DEFAULT_TASK_REMINDER_DAYS: Record<Priority, readonly number[]> = {
  low: [1],
  normal: [3, 1],
  high: [3, 1],
  critical: [7, 3, 1],
};

export const DEFAULT_PERMIT_APPLY_REMINDER_DAYS = [30, 14, 7] as const;
export const DEFAULT_PERMIT_EXPIRY_REMINDER_DAYS = [60, 30] as const;
export const DEFAULT_PERMIT_DECISION_REMINDER_DAYS = [7] as const;

/** An overdue critical item also reaches the manager after this many days (decision 2026-10-21). */
export const ESCALATION_AFTER_DAYS = 1;

/**
 * Overdue longer than this is backlog: the daily digest lists it, but the sweep stays quiet, so switching the
 * system on does not flood people (and the manager) with a notification per old item.
 */
export const BACKLOG_AFTER_DAYS = 30;

export type DueState =
  | { kind: "none" }
  | { kind: "due_soon"; daysBefore: number }
  | { kind: "overdue" };

/**
 * Which reminder (if any) applies right now. Returns the *closest* threshold
 * already crossed, so a task created 2 days before its deadline gets the
 * "3 days" reminder immediately rather than nothing.
 *
 * "Overdue" goes by the Berlin calendar day, like the lists (AU17): an item is overdue from the day after its
 * due day on, so a task due today 09:00 is still "due today" at 09:07 (it keeps the closest "due soon" stage).
 * A task that waits for somebody else (`waiting`, status `waiting_external`) is never overdue: past its due day
 * it gets no reminder at all (the lists show "wartet seit …").
 */
export function dueState(
  dueAt: Date,
  now: Date,
  reminderDays: readonly number[],
  options: { waiting?: boolean } = {},
): DueState {
  const msLeft = dueAt.getTime() - now.getTime();
  const sorted = [...reminderDays].sort((a, b) => a - b);
  if (msLeft < 0) {
    if (businessDate(dueAt) < businessDate(now))
      return options.waiting ? { kind: "none" } : { kind: "overdue" };
    // Past the due time, but still the due day: the closest "due soon" stage.
    return sorted.length > 0
      ? { kind: "due_soon", daysBefore: sorted[0] as number }
      : { kind: "none" };
  }
  const crossed = sorted.find((days) => msLeft <= days * DAY_MS);
  return crossed === undefined ? { kind: "none" } : { kind: "due_soon", daysBefore: crossed };
}

/**
 * Whether an overdue critical item reaches the manager now: overdue by the Berlin calendar day (AU17) and at
 * least `ESCALATION_AFTER_DAYS` past its due instant. Waiting tasks never escalate (callers leave them out).
 */
export function isEscalationDue(dueAt: Date, now: Date): boolean {
  if (businessDate(dueAt) >= businessDate(now)) return false;
  return now.getTime() - dueAt.getTime() >= ESCALATION_AFTER_DAYS * DAY_MS;
}

/**
 * Deterministic key, unique per (user, entity, reminder, deadline). Including
 * the deadline means moving a due date re-arms its reminders automatically.
 */
export function reminderDedupeKey(
  entity: "task" | "permit" | "permit_decision" | "permit_expiry",
  entityId: string,
  state: Exclude<DueState, { kind: "none" }>,
  dueAt: Date,
): string {
  const stage = state.kind === "overdue" ? "overdue" : `due-${state.daysBefore}d`;
  return `${entity}:${entityId}:${stage}:${dueAt.toISOString()}`;
}
