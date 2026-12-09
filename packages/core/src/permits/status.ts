import { daysBetween } from "../dates/calendar";
import { PERMIT_HORIZON_DEFAULT_DAYS, permitUrgency } from "../deadlines/permit-horizon";
import type { HealthLevel } from "../events/health";

/**
 * Permit workflow and state helpers (ADR 0026).
 * Pure domain logic; database enums live in `@marktwerk/db/schema`.
 */

export const PERMIT_CATEGORIES = ["city", "external"] as const;
export type PermitCategory = (typeof PERMIT_CATEGORIES)[number];

export const PERMIT_BLUEPRINT_SCOPES = ["per_season", "per_event"] as const;
export type PermitBlueprintScope = (typeof PERMIT_BLUEPRINT_SCOPES)[number];

export const PERMIT_STARTER_DEFAULTS = ["all", "municipal", "private", "none"] as const;
export type PermitStarterDefault = (typeof PERMIT_STARTER_DEFAULTS)[number];

export const PERMIT_SCOPES = ["market_season", "event", "season_bundle"] as const;
export type PermitScope = (typeof PERMIT_SCOPES)[number];

export const PERMIT_STATUSES = ["open", "applied", "granted", "not_required"] as const;
export type PermitStatus = (typeof PERMIT_STATUSES)[number];

/** The main 3-step road of a permit: Offen → Beantragt/Bestellt → Erteilt/Bestätigt. */
export const PERMIT_FLOW_STEPS = ["open", "applied", "granted"] as const;

export const PERMIT_TRANSITIONS: Record<PermitStatus, readonly PermitStatus[]> = {
  open: ["applied", "granted", "not_required"],
  applied: ["open", "granted", "not_required"],
  granted: ["applied", "open"],
  not_required: ["open"],
};

export function canTransitionPermit(from: PermitStatus, to: PermitStatus): boolean {
  return PERMIT_TRANSITIONS[from].includes(to);
}

const FLOW_ORDER: Partial<Record<PermitStatus, number>> = Object.fromEntries(
  PERMIT_FLOW_STEPS.map((s, i) => [s, i]),
);

/**
 * Splits allowed next transitions for the drawer stepper:
 * - primary: nearest step forward
 * - secondary: jumping further forward (e.g. open → granted)
 * - menu: backward steps & `not_required` ("Nicht nötig" / "Doch nötig")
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
  const quiet = next.filter((to) => to === "not_required");
  return {
    primary: forward[0] ?? null,
    secondary: forward.slice(1),
    menu: [...backward, ...quiet],
  };
}

export const PERMIT_EXPIRY_WARNING_DAYS = 60;
export const PERMIT_CRITICAL_DAYS = 14;

/** Held = counts as "we have it" (the event may happen). */
export function isPermitHeld(
  permit: { status: PermitStatus; validUntil?: string | null },
  today: string,
  eventEndsOn?: string,
): boolean {
  if (permit.status === "not_required") return true;
  if (permit.status !== "granted") return false;
  if (!permit.validUntil) return true;
  if (eventEndsOn) return permit.validUntil >= eventEndsOn;
  return permit.validUntil >= today;
}

/** Granted, but ends before the event starts → effectively missing for that event. */
export function permitEndsBeforeEvent(
  permit: { status: PermitStatus; validUntil?: string | null },
  eventStartsOn: string,
): boolean {
  return (
    permit.status === "granted" && permit.validUntil != null && permit.validUntil < eventStartsOn
  );
}

/** Open and apply-by deadline has passed. */
export function isPermitOverdue(
  permit: { status: PermitStatus; applyBy?: string | null },
  today: string,
): boolean {
  return permit.status === "open" && permit.applyBy != null && permit.applyBy < today;
}

/** Applied/ordered and expected decision date has passed → chase authority/provider. */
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

/** Granted and `validUntil` has passed. */
export function isPermitExpired(
  permit: { status: PermitStatus; validUntil?: string | null },
  today: string,
): boolean {
  return permit.status === "granted" && permit.validUntil != null && permit.validUntil < today;
}

/** Granted and `validUntil` is within `warnDays` (not yet expired). */
export function isPermitExpiring(
  permit: { status: PermitStatus; validUntil?: string | null },
  today: string,
  warnDays: number = PERMIT_EXPIRY_WARNING_DAYS,
): boolean {
  if (permit.status !== "granted" || !permit.validUntil) return false;
  const left = daysBetween(today, permit.validUntil);
  return left >= 0 && left <= warnDays;
}

/** Whether a permit needs attention right now (for Übersicht & "Handlungsbedarf" filter). */
export function isPermitActionable(
  permit: {
    status: PermitStatus;
    applyBy?: string | null;
    expectedDecisionOn?: string | null;
    validUntil?: string | null;
    datesChangedAt?: Date | string | null;
  },
  today: string,
  horizonDays: number = PERMIT_HORIZON_DEFAULT_DAYS,
): boolean {
  if (permit.datesChangedAt != null) return true;
  if (permit.status === "not_required") return false;
  if (permit.status === "open") {
    return permit.applyBy == null || permitUrgency(permit.applyBy, today, horizonDays) !== null;
  }
  if (permit.status === "applied") {
    return isAnswerOverdue(permit, today);
  }
  return isPermitExpired(permit, today) || isPermitExpiring(permit, today);
}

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

/** Dates of one permit that contradict each other or today (UX-008). */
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

export type EventPermitHealthInput = {
  status: PermitStatus;
  applyBy: string | null;
  expectedDecisionOn?: string | null;
  validUntil: string | null;
  datesChangedAt?: Date | string | null;
};

/**
 * Permit dimension of an event's health:
 * - null when the event has no permits at all
 * - critical when any permit is expired/ends before event, overdue, or still not granted within 14 days
 * - warn when any permit has `datesChangedAt`, answer overdue, or is open within horizon
 * - ok otherwise
 */
export function eventPermitHealth(
  permits: readonly EventPermitHealthInput[],
  eventStartsOn: string,
  today: string,
  eventEndsOn: string = eventStartsOn,
  horizonDays: number = PERMIT_HORIZON_DEFAULT_DAYS,
): HealthLevel | null {
  const relevant = permits.filter((p) => p.status !== "not_required");
  if (relevant.length === 0) return permits.length > 0 ? "ok" : null;
  const close = daysBetween(today, eventStartsOn) <= PERMIT_CRITICAL_DAYS;
  let level: HealthLevel = "ok";

  for (const p of relevant) {
    if (permitEndsBeforeEvent(p, eventStartsOn)) return "critical";
    if (p.status === "granted") {
      if (p.validUntil && p.validUntil < eventEndsOn) {
        level = "warn";
      }
      if (p.datesChangedAt != null) level = "warn";
      continue;
    }
    if (isPermitOverdue(p, today) || close) return "critical";
    if (p.status === "applied") {
      if (isAnswerOverdue(p, today) || p.datesChangedAt != null) level = "warn";
      continue;
    }
    // status === "open"
    if (p.applyBy === null || permitUrgency(p.applyBy, today, horizonDays) !== null) {
      level = "warn";
    }
  }
  return level;
}
