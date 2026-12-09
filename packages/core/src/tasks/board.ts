import { addDays, daysBetween } from "../dates/calendar";
import { DEFAULT_TIME_ZONE, resolveRelativeDue } from "../dates/relative";

/*
 * Task list rules shared by the event's Checkliste and the due lists (UX concept §5/§7). The global Kanban board
 * and its columns are retired (decision 2026-12-08).
 * Pure: the caller passes `today` as a business date in Europe/Berlin, so tests never depend on
 * the machine's clock or time zone.
 */

export const TASK_STATUSES = [
  "todo",
  "in_progress",
  "waiting_external",
  "blocked",
  "done",
  "skipped",
  "cancelled",
] as const;
export type TaskStatusKey = (typeof TASK_STATUSES)[number];

/** Work that still has to happen (counts for workload, carry-over and the "Heute" column). */
export const OPEN_STATUSES = ["todo", "in_progress", "waiting_external", "blocked"] as const;

export function isOpenStatus(status: TaskStatusKey): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status);
}

/** Done tasks and skipped ones live in the "Erledigt" column (cancelled ones are not shown at all). */
export function isFinishedStatus(status: TaskStatusKey): boolean {
  return status === "done" || status === "skipped";
}

/** How long finished tasks stay listed in "Erledigt". */
export const DONE_VISIBLE_DAYS = 14;

/** Wall-clock time `HH:mm` of an instant in the company's time zone. */
export function berlinTime(instant: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
}

/** Default time of day for a due date that is set by hand (matches the template default). */
export const DEFAULT_DUE_TIME = "09:00";

/**
 * The instant for a due date typed in by hand. Keeps the wall-clock time the task had (so a move
 * from Tuesday to Friday stays "09:00" across a DST change), otherwise 09:00.
 */
export function dueAtForDate(dueOn: string, previous: Date | null): Date {
  const time = previous ? berlinTime(previous) : DEFAULT_DUE_TIME;
  return resolveRelativeDue(dueOn, 0, time);
}

export type Dueness =
  | { kind: "none" }
  | { kind: "overdue"; days: number }
  | { kind: "today" }
  | { kind: "soon"; days: number }
  | { kind: "later"; days: number };

/** Due-ness for the card line (UX concept §7): Fällig in n T · Heute · Überfällig; "soon" = within 7 days. */
export function dueness(dueOn: string | null, today: string): Dueness {
  if (dueOn === null) return { kind: "none" };
  const days = daysBetween(today, dueOn);
  if (days < 0) return { kind: "overdue", days: -days };
  if (days === 0) return { kind: "today" };
  return days <= 7 ? { kind: "soon", days } : { kind: "later", days };
}

/** First day on which a finished task is still listed in "Erledigt" (14 days back). */
export function doneVisibleSince(today: string): string {
  return addDays(today, -DONE_VISIBLE_DAYS);
}

type Orderable = { boardSort: number; dueAt: Date | null; createdAt: Date; id: string };

/** Ordering shared by every list of cards: manual order first, then due date, then creation. */
export function compareCards(a: Orderable, b: Orderable): number {
  if (a.boardSort !== b.boardSort) return a.boardSort - b.boardSort;
  const ad = a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const bd = b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY;
  if (ad !== bd) return ad < bd ? -1 : 1;
  const ac = a.createdAt.getTime();
  const bc = b.createdAt.getTime();
  if (ac !== bc) return ac < bc ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** True when a task is due after the last day of its event (follow-up work: Abbau, Abrechnung, Nachbereitung). */
export function isAfterEvent(
  dueOn: string | null,
  eventEndsOn: string | null | undefined,
): boolean {
  return Boolean(eventEndsOn && dueOn && dueOn > eventEndsOn);
}

/**
 * Cards of an open column of one event: by due date (no date last), follow-up tasks (due after the event)
 * behind all the others; the incoming order (template order) breaks ties. Does not mutate `list`.
 */
export function sortColumnByDue<T extends { dueOn: string | null }>(
  list: readonly T[],
  eventEndsOn?: string | null,
): T[] {
  return list
    .map((card, index) => ({ card, index }))
    .sort((a, b) => {
      const after =
        Number(isAfterEvent(a.card.dueOn, eventEndsOn)) -
        Number(isAfterEvent(b.card.dueOn, eventEndsOn));
      if (after !== 0) return after;
      const ad = a.card.dueOn ?? "9999-99-99";
      const bd = b.card.dueOn ?? "9999-99-99";
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.index - b.index;
    })
    .map((x) => x.card);
}
