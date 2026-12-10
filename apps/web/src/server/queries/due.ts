import type { PermitCategory, PermitStatus } from "@marktwerk/core";

/**
 * Shapes every module feeds into the Übersicht ("Heute fällig") and the Kalender (layers). Each module
 * exports `dueItems(actor, today)` and `calendarItems(actor, from, to)` from its own query file and
 * returns these types; `overview.ts` and `kalender.ts` merge them. Pure types and constants only, so this
 * file can be imported from client components too.
 */

export const DUE_KINDS = ["task", "permit", "installment", "hours", "issue", "obligation"] as const;
export type DueKind = (typeof DUE_KINDS)[number];

/**
 * `upcoming` is only used by permits: further out than a week but inside the company's permit horizon.
 * The Übersicht shows it as the group "Demnächst" of its section "Genehmigungen".
 * `waiting` is only used by tasks that wait for somebody else (status "Wartet") and are past their due date:
 * neutral, never counted as overdue ("wartet seit …").
 */
export const DUE_URGENCIES = ["overdue", "today", "soon", "upcoming", "waiting"] as const;
export type DueUrgency = (typeof DUE_URGENCIES)[number];

/** What a permit row is due for: filing, the authority's decision, or a validity ending before a date. */
export type DuePermitStep = "apply" | "decision" | "endsBefore";

export type DueItem = {
  kind: DueKind;
  id: string;
  title: string;
  /** `YYYY-MM-DD` */
  dueOn: string;
  /** Tasks only: own due time "HH:mm" (R26a), shown as "bis 08:00"; absent/null = none (most tasks). */
  dueTime?: string | null;
  /** `soon` = within the next 7 days; `upcoming` = permits beyond that (see DUE_URGENCIES). */
  urgency: DueUrgency;
  href: string;
  meta?: string;
  /** Permits: the step that is due, shown before `meta` (the Ort) as `overview.due.permitStep.*`. */
  permitStep?: DuePermitStep;
  /** Where the meta text links to (e.g. the task's event board). */
  metaHref?: string;
  eventId?: string | null;
  /** Event type key (`flea`, …) for the colour marker when items are grouped by event. */
  eventTypeKey?: string | null;
  /**
   * Market colour of the event's preset (`MARKET_COLORS` key), null = use the type marker.
   */
  eventColor?: string | null;
  /** Kernaufgabe: ranks first within its urgency group and gets the quiet key marker. */
  isKey?: boolean;
  /** First day of the event (`YYYY-MM-DD`); for a permit the next market that needs it. Orders "Überfällig". */
  eventStartsOn?: string | null;
  /** Permits can belong to several events (the upcoming ones they are required for). */
  eventIds?: string[];
  assigneeName?: string | null;
  /** Pflichten for the whole company (no vehicle, no Ort): the row says "Ganze Firma" where others name theirs. */
  companyWide?: boolean;
  /**
   * Tasks with subtasks (ADR 0021): progress, how many are still open (the tick then opens the drawer, R29) and
   * how many open ones are overdue (they flag the task).
   */
  subtasks?: { done: number; total: number; open: number; overdue: number };
  /**
   * Tasks with the status "Wartet" (somebody else has to act), whatever their urgency, and what they wait for
   * (`task.waiting_reason`). Set by the Übersicht (`getOverview`); the row says "Wartet auf <Grund>".
   */
  waiting?: { reason: string | null };
  /**
   * A season permit not filed yet (one per Ort and season, Fahrplan SAI8): "Saison-Anträge" lists it already, so
   * "Demnächst" (in the Übersicht's "Genehmigungen") leaves it out; Überfällig, Heute and Nächste Tage still show it.
   */
  seasonApplication?: boolean;
};

export const CALENDAR_LAYERS = [
  "tasks",
  "appointments",
  "permits",
  "shifts",
  "installments",
  "obligations",
] as const;
export type CalendarLayer = (typeof CALENDAR_LAYERS)[number];

/** What a permit entry of the Kalender is about: filing, the authority's decision, or the validity ending. */
export type CalendarPermitStep = "apply" | "decision" | "expires";

export type CalendarItem = {
  layer: CalendarLayer;
  id: string;
  /** `YYYY-MM-DD` */
  date: string;
  title: string;
  href: string;
  tone?: "ok" | "warn" | "critical" | "neutral";
  /** Permits layer: the permit's state as the logbook shows it (badge in the Kalender's Liste). */
  permitState?: PermitStatus;
  /** Permits layer: city vs external booking wording for the state badge. */
  permitCategory?: PermitCategory;
  /**
   * Permits layer: the step the entry is about. `title` is then the permit's own title; the Kalender shows the
   * step as `kalenderPage.permitKind.*` and orders by `kalenderPage.permitTitle.*`.
   */
  permitStep?: CalendarPermitStep;
  /** Permits layer: the Ort, shown before the title ("Ort · Genehmigung"). */
  meta?: string;
};
