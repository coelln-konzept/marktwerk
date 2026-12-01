import { daysBetween } from "../dates/calendar";
import { PERMIT_HORIZON_DEFAULT_DAYS, permitUrgency } from "../deadlines/permit-horizon";
import type { HealthLevel } from "../events/health";

/**
 * Permit workflow and the derived states of the logbook (UX concept §7: Fehlt · Beantragt · Genehmigt · Läuft ab ·
 * Abgelaufen · Nicht nötig). Pure; the database enum is `permit_status`.
 *
 * Product owner, 2026-12-01 ("Permit statuses"): a person picks **Fehlt · Beantragt · Erteilt** only. The enum keeps
 * `preparing` and `rejected`, but nothing writes them any more (migration 0030 moved the rows to `not_started`; a
 * rejection is an action that records `permit.rejected_on` and goes back to Fehlt). `superseded` stays internal.
 */
export const PERMIT_STATUSES = [
  "not_started",
  "preparing",
  "applied",
  "granted",
  "rejected",
  "not_required",
  "superseded",
] as const;
export type PermitStatus = (typeof PERMIT_STATUSES)[number];

/** Enum values the app no longer writes (2026-12-01). A transition, an undo or a restore never produces them. */
export const RETIRED_PERMIT_STATUSES = ["preparing", "rejected"] as const;
export type RetiredPermitStatus = (typeof RETIRED_PERMIT_STATUSES)[number];

export function isRetiredPermitStatus(status: PermitStatus): status is RetiredPermitStatus {
  return (RETIRED_PERMIT_STATUSES as readonly PermitStatus[]).includes(status);
}

/** The status a retired value stands for today: both mean "Fehlt". Every other status is itself. */
export function livePermitStatus(status: PermitStatus): PermitStatus {
  return isRetiredPermitStatus(status) ? "not_started" : status;
}

/** Not filed yet ("Fehlt"): the sweep reminds about `apply_by`; counted by the badge, the Übersicht and the digest. */
export const UNFILED_PERMIT_STATUSES = ["not_started"] as const satisfies readonly PermitStatus[];

/** Not final yet: the office still has to file it, or waits for the authority. */
export const OPEN_PERMIT_STATUSES = [
  "not_started",
  "applied",
] as const satisfies readonly PermitStatus[];

/** Open, or held (the reminder jobs also watch a granted permit's validity). */
export const WATCHED_PERMIT_STATUSES = [
  ...OPEN_PERMIT_STATUSES,
  "granted",
] as const satisfies readonly PermitStatus[];

/** When several permits cover an event, the one furthest along wins ("granted" first). */
export const PERMIT_COVER_PREFERENCE: readonly PermitStatus[] = [
  "granted",
  "applied",
  "not_started",
  "not_required",
];

/** Rank in `PERMIT_COVER_PREFERENCE`; anything else (superseded) goes last. A retired value ranks as Fehlt. */
export function permitCoverRank(status: PermitStatus): number {
  const rank = PERMIT_COVER_PREFERENCE.indexOf(livePermitStatus(status));
  return rank === -1 ? PERMIT_COVER_PREFERENCE.length : rank;
}

/** The kinds of permit (the database enum `permit_type`). */
export const PERMIT_TYPES = [
  "market_permit",
  "market_fixing",
  "water",
  "signage",
  "no_parking",
  "toilets",
  "landowner_ok",
  "gema",
  "safety_concept",
  "traffic_order",
  "catering",
  "insurance",
  "other",
] as const;
export type PermitTypeKey = (typeof PERMIT_TYPES)[number];

export const PERMIT_CADENCES = [
  "per_event",
  "per_season",
  "per_year",
  "multi_year",
  "standing",
] as const;
export type PermitCadence = (typeof PERMIT_CADENCES)[number];

/**
 * Where a permit may go next. `granted` can be reached without applying (a permit that is simply held),
 * `applied` can go back to Fehlt (the rejection is its own action that records `rejected_on`), `not_required` can
 * be undone ("Doch nötig"). `superseded` is final: the renewal replaces it. No transition leads to a retired value;
 * a row that still had one (none after migration 0030) can only move on.
 */
export const PERMIT_TRANSITIONS: Record<PermitStatus, readonly PermitStatus[]> = {
  not_started: ["applied", "granted", "not_required"],
  applied: ["not_started", "granted", "not_required"],
  granted: ["superseded", "applied"],
  not_required: ["not_started"],
  superseded: [],
  preparing: ["not_started", "applied", "granted", "not_required"],
  rejected: ["not_started", "applied", "not_required", "superseded"],
};

export function canTransitionPermit(from: PermitStatus, to: PermitStatus): boolean {
  return PERMIT_TRANSITIONS[from].includes(to);
}

/** "Abgelehnt" (the "…" menu): only a filed permit can be rejected; it goes back to Fehlt with `rejected_on`. */
export function canRejectPermit(status: PermitStatus): boolean {
  return status === "applied";
}

/** The main road of a permit (the drawer's stepper, the picker): Fehlt · Beantragt · Erteilt. */
export const PERMIT_FLOW_STEPS = ["not_started", "applied", "granted"] as const;
const FLOW_ORDER: Partial<Record<PermitStatus, number>> = Object.fromEntries(
  PERMIT_FLOW_STEPS.map((s, i) => [s, i]),
);

/**
 * The allowed next steps sorted for the buttons of the drawer: the nearest step forward is the one primary
 * action; jumping further ahead is a quiet secondary one; going back a step, "Nicht nötig" and "Ersetzt" go into
 * the "…" menu, and so does the way back of a "nicht nötig" permit ("Doch nötig"). The emphasis is never on a
 * backward step. A retired status counts every step of the road as forward.
 */
export function splitPermitTransitions(status: PermitStatus): {
  primary: PermitStatus | null;
  secondary: PermitStatus[];
  menu: PermitStatus[];
} {
  const next = PERMIT_TRANSITIONS[status];
  if (status === "not_required") return { primary: null, secondary: [], menu: [...next] };
  const current = FLOW_ORDER[status] ?? -1;
  const order = (s: PermitStatus) => FLOW_ORDER[s];
  const forward = next
    .filter((to) => (order(to) ?? -1) > current)
    .sort((a, b) => (order(a) as number) - (order(b) as number));
  const backward = next.filter((to) => (order(to) ?? Number.POSITIVE_INFINITY) < current);
  // "Ersetzt" happens with a renewal, not as the next step: it waits in the menu next to "nicht nötig".
  const quiet = (to: PermitStatus) => to === "not_required" || to === "superseded";
  const outcomes = next.filter((to) => order(to) === undefined && !quiet(to));
  return {
    primary: forward[0] ?? null,
    secondary: [...forward.slice(1), ...outcomes],
    menu: [...backward, ...next.filter(quiet)],
  };
}

/** Statuses in which the application is still to be filed (the sweep reminds about `apply_by`). */
export function isUnfiled(status: PermitStatus): boolean {
  return (UNFILED_PERMIT_STATUSES as readonly PermitStatus[]).includes(livePermitStatus(status));
}

/** Not final yet: the office still has to do something or wait for the authority. */
export function isOpenPermit(status: PermitStatus): boolean {
  return (OPEN_PERMIT_STATUSES as readonly PermitStatus[]).includes(livePermitStatus(status));
}

export const PERMIT_EXPIRY_WARNING_DAYS = 60;

export type PermitDisplayState =
  | "missing"
  /**
   * Logbook only: not started, but its apply-by date lies beyond the permit horizon ("Noch nicht fällig",
   * product owner 2026-11-10). Set by `logbookDisplayState`; "Fehlt" is kept for permits that are due.
   */
  | "not_due"
  | "applied"
  /**
   * Logbook only: filed (Beantragt), but the date the authority was expected to decide has passed
   * ("Antwort überfällig", research 10): time to chase the authority. Set by `logbookDisplayState`
   * (`isAnswerOverdue`).
   */
  | "answer_overdue"
  | "granted"
  | "expiring"
  | "expired"
  | "not_required"
  /** Ran out, but only markets that are over were covered: history, not a warning (`isPermitHistory`). */
  | "past"
  | "superseded";

type StateInput = { status: PermitStatus; validUntil: string | null };

/** The label a person sees: derived from the status plus the validity (granted, but running out / out). */
export function permitDisplayState(
  permit: StateInput,
  today: string,
  warnDays: number = PERMIT_EXPIRY_WARNING_DAYS,
): PermitDisplayState {
  switch (permit.status) {
    case "not_started":
    case "preparing":
    case "rejected":
      // Retired values (none after migration 0030) read as what they are now: Fehlt.
      return "missing";
    case "applied":
      return "applied";
    case "not_required":
      return "not_required";
    case "superseded":
      return "superseded";
    case "granted": {
      if (!permit.validUntil) return "granted";
      const left = daysBetween(today, permit.validUntil);
      if (left < 0) return "expired";
      return left <= warnDays ? "expiring" : "granted";
    }
  }
}

/**
 * A granted permit that ends before the date starts (AU14, product owner 2026-12-01): it is **missing** for that
 * date, wherever a permit is judged for a date (state, health, missing counts, permit line, badge, Übersicht, digest,
 * auto-confirm). Dates are Berlin `YYYY-MM-DD`; a permit without an end date never ends before a date.
 */
export function permitEndsBeforeEvent(
  permit: { status: PermitStatus; validUntil: string | null },
  eventStartsOn: string,
): boolean {
  return (
    livePermitStatus(permit.status) === "granted" &&
    permit.validUntil !== null &&
    permit.validUntil < eventStartsOn
  );
}

/**
 * The state of a permit for one event. Same as `permitDisplayState`, except that
 * - a granted permit that ends before the event's first day is "missing" for that event
 *   ({@link permitEndsBeforeEvent}, AU14), whatever its own state ("Genehmigt", "Läuft ab", "Abgelaufen") says;
 * - a granted permit whose validity reaches the event's last day is simply "granted" for that event: "Läuft ab"
 *   (and "Abgelaufen" after the market is over) says something about the permit, not about this market.
 * A permit that ends during the event (after its first day, before its last) keeps the permit-wide state.
 */
export function permitStateForEvent(
  permit: { status: PermitStatus; validUntil: string | null },
  event: { startsOn: string; endsOn: string },
  today: string,
  warnDays: number = PERMIT_EXPIRY_WARNING_DAYS,
): PermitDisplayState {
  if (permitEndsBeforeEvent(permit, event.startsOn)) return "missing";
  const state = permitDisplayState(permit, today, warnDays);
  if (
    permit.status === "granted" &&
    (state === "expiring" || state === "expired") &&
    permit.validUntil !== null &&
    permit.validUntil >= event.endsOn
  )
    return "granted";
  return state;
}

/** Held = counts as "we have it" (the event may happen). */
export function isHeld(state: PermitDisplayState): boolean {
  return state === "granted" || state === "expiring" || state === "not_required";
}

/** Sort key for "the worst first": what needs attention most comes first in a matrix cell. */
export const DISPLAY_STATE_SEVERITY: Record<PermitDisplayState, number> = {
  expired: 0,
  missing: 1,
  // Chasing the authority comes right after "Fehlt": it needs the office, but the application is in.
  answer_overdue: 2,
  not_due: 3,
  applied: 4,
  expiring: 5,
  granted: 6,
  not_required: 7,
  past: 8,
  superseded: 9,
};

/**
 * "Antwort überfällig": the permit is filed (Beantragt) and the date the authority was expected to decide
 * (`permit.expected_decision_on`, filled from the requirement's usual decision day) lies before today. On
 * the expected day itself it is still just waiting; without an expected date it never is overdue. One
 * rule for the logbook state, the event health and "Was fehlt". Dates are Berlin `YYYY-MM-DD`.
 */
export function isAnswerOverdue(
  permit: { status: PermitStatus; expectedDecisionOn?: string | null },
  today: string,
): boolean {
  return (
    permit.status === "applied" &&
    permit.expectedDecisionOn != null &&
    permit.expectedDecisionOn < today
  );
}

/**
 * Filed (Beantragt) without a date the authority is expected to decide by: nothing tells the office when
 * to chase, so the drawer and the list say "Antwort wird nicht überwacht" (UX audit UX-017).
 */
export function isAnswerUnwatched(permit: {
  status: PermitStatus;
  expectedDecisionOn?: string | null;
}): boolean {
  return permit.status === "applied" && permit.expectedDecisionOn == null;
}

/** The dates of a permit that must fit together (`permitDateIssues`). */
export type PermitDates = {
  appliedAt?: string | null;
  expectedDecisionOn?: string | null;
  grantedAt?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
};
export type PermitDateField = keyof PermitDates;
export type PermitDateIssueCode =
  | "applied_in_future"
  | "decision_before_applied"
  | "granted_before_applied"
  | "granted_in_future"
  | "invalid_period";
export type PermitDateIssue = { code: PermitDateIssueCode; field: PermitDateField };

/**
 * Dates of one permit that contradict each other or today (UX audit UX-008): applied in the future, a
 * decision expected before the application, granted before it was applied for or in the future, valid
 * until before valid from. Each issue names the field to mark. `only` limits the check to issues that
 * touch the given fields (the ones a person just changed), so an old inconsistency never blocks an
 * unrelated edit. Dates are Berlin `YYYY-MM-DD`; a missing date never is an issue.
 */
export function permitDateIssues(
  dates: PermitDates,
  today: string,
  only?: readonly PermitDateField[],
): PermitDateIssue[] {
  const { appliedAt, expectedDecisionOn, grantedAt, validFrom, validUntil } = dates;
  const touched = (...fields: PermitDateField[]) =>
    only === undefined || fields.some((f) => only.includes(f));
  const issues: PermitDateIssue[] = [];
  if (appliedAt && appliedAt > today && touched("appliedAt"))
    issues.push({ code: "applied_in_future", field: "appliedAt" });
  if (
    appliedAt &&
    expectedDecisionOn &&
    expectedDecisionOn < appliedAt &&
    touched("appliedAt", "expectedDecisionOn")
  )
    issues.push({ code: "decision_before_applied", field: "expectedDecisionOn" });
  if (appliedAt && grantedAt && grantedAt < appliedAt && touched("appliedAt", "grantedAt"))
    issues.push({ code: "granted_before_applied", field: "grantedAt" });
  if (grantedAt && grantedAt > today && touched("grantedAt"))
    issues.push({ code: "granted_in_future", field: "grantedAt" });
  if (validFrom && validUntil && validUntil < validFrom && touched("validFrom", "validUntil"))
    issues.push({ code: "invalid_period", field: "validUntil" });
  return issues;
}

/** Within this many days of the event a permit that is not granted yet is critical. */
export const PERMIT_CRITICAL_DAYS = 14;

export type EventPermitInput = {
  status: PermitStatus;
  applyBy: string | null;
  validUntil: string | null;
  /** event_permit.required; false = not applicable for this event. */
  required: boolean;
  /** When the authority is expected to decide; only read for applied permits. */
  expectedDecisionOn?: string | null;
};

/**
 * Permit dimension of an event's health: ok when nothing needs the office, warn while something is
 * actionable, critical when something is expired, a granted permit ends before the event starts (AU14), the
 * application is overdue, or the market
 * is within `PERMIT_CRITICAL_DAYS` and a required permit is still not in hand. Null when the event needs
 * no permit at all (nothing to track).
 *
 * Only permits somebody can act on make an event "Achtung" (2026-10-29): one that is filed (Beantragt)
 * and whose expected decision has not passed yet is just waiting, and one that is not filed but whose
 * apply-by date lies beyond the company's permit horizon is "noch nicht fällig". Both keep the event
 * "ok" until the market is close.
 */
export function eventPermitHealth(
  permits: readonly EventPermitInput[],
  eventStartsOn: string,
  today: string,
  eventEndsOn: string = eventStartsOn,
  horizonDays: number = PERMIT_HORIZON_DEFAULT_DAYS,
): HealthLevel | null {
  const relevant = permits.filter((p) => p.required && p.status !== "not_required");
  if (relevant.length === 0) return permits.length > 0 ? "ok" : null;
  const close = daysBetween(today, eventStartsOn) <= PERMIT_CRITICAL_DAYS;
  let level: HealthLevel = "ok";
  for (const p of relevant) {
    // Granted, but over before the event starts: missing for it, and that is critical (AU14).
    if (permitEndsBeforeEvent(p, eventStartsOn)) return "critical";
    const state = permitStateForEvent(p, { startsOn: eventStartsOn, endsOn: eventEndsOn }, today);
    if (state === "granted") continue;
    if (state === "expiring") {
      // Still valid on the first day, but runs out during the event.
      level = "warn";
      continue;
    }
    if (state === "expired") return "critical";
    if (state === "superseded") continue;
    const overdue = isUnfiled(p.status) && p.applyBy !== null && p.applyBy < today;
    if (overdue || close) return "critical";
    if (p.status === "applied") {
      // Waiting for the authority is fine until the expected decision has passed.
      if (isAnswerOverdue(p, today)) level = "warn";
      continue;
    }
    // Not filed yet: actionable once the apply-by date is within the horizon (or unknown).
    if (p.applyBy === null || permitUrgency(p.applyBy, today, horizonDays) !== null) level = "warn";
  }
  return level;
}
