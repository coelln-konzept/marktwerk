import { daysBetween } from "../dates/calendar";
import { PERMIT_HORIZON_DEFAULT_DAYS, permitUrgency } from "../deadlines/permit-horizon";
import {
  type EventPermitInput,
  isAnswerOverdue,
  isHeld,
  PERMIT_CRITICAL_DAYS,
  type PermitDisplayState,
  permitEndsBeforeEvent,
  permitStateForEvent,
} from "./status";

/**
 * When a permit needs the office, judged by its apply-by date (product owner, 2026-10-29: replaces the
 * "market within 6 months" rule). One definition for the sidebar badge, the "Jetzt zu tun" chip of the
 * Genehmigungen page and the split of its list. Pure; dates are Berlin `YYYY-MM-DD`.
 *
 * - `overdue`: the application should have been filed already (apply-by passed), or the permit was
 *   ran out: act now.
 * - `apply_now`: the apply-by date falls within the company's `permit_horizon_days` (or is unknown).
 * - `not_due`: still to be applied for, but later than the horizon ("noch nicht fällig"): no badge.
 *
 * A granted permit that ends before an upcoming date it is required for is missing for that date (AU14,
 * `permitEndsBeforeEvent`): with `endsBeforeUpcoming` it is `apply_now` (a new permit is needed), whatever the
 * horizon, as the missing counts of that date count it.
 */
export type PermitActionTier = "overdue" | "apply_now" | "not_due";

/**
 * The tier of a permit that still needs something from the office, null for every other state (granted,
 * applied for, not needed, history). A permit without an apply-by date counts as `apply_now`: nobody can
 * say it is not due yet.
 */
export function permitActionTier(
  permit: { state: PermitDisplayState; applyBy: string | null; endsBeforeUpcoming?: boolean },
  today: string,
  horizonDays: number,
): PermitActionTier | null {
  switch (permit.state) {
    case "granted":
    case "expiring":
      return permit.endsBeforeUpcoming ? "apply_now" : null;
    case "expired":
      return "overdue";
    case "not_due":
      return "not_due";
    case "missing": {
      if (permit.applyBy === null) return "apply_now";
      const urgency = permitUrgency(permit.applyBy, today, horizonDays);
      if (urgency === null) return "not_due";
      return urgency === "overdue" ? "overdue" : "apply_now";
    }
    default:
      return null;
  }
}

/**
 * The state the logbook shows (list, matrix, drawer):
 * - a permit not started yet whose apply-by date lies beyond the horizon is "Noch nicht fällig"
 *   (neutral), not "Fehlt" (red). Product owner, 2026-11-10: with realistic data most next-season
 *   permits are simply not due yet.
 * - a filed permit whose expected decision date has passed is "Antwort überfällig" (`isAnswerOverdue`,
 *   research 10); pass `answer` with the permit's `expectedDecisionOn` and today for it.
 * Everything else keeps its state.
 */
export function logbookDisplayState(
  state: PermitDisplayState,
  tier: PermitActionTier | null,
  answer?: { expectedDecisionOn: string | null; today: string },
): PermitDisplayState {
  if (state === "missing" && tier === "not_due") return "not_due";
  if (
    state === "applied" &&
    answer &&
    isAnswerOverdue(
      { status: "applied", expectedDecisionOn: answer.expectedDecisionOn },
      answer.today,
    )
  )
    return "answer_overdue";
  return state;
}

/** Does the permit count for the badge and the "Jetzt zu tun" chip: overdue or due within the horizon. */
export function permitNeedsActionNow(
  permit: { state: PermitDisplayState; applyBy: string | null },
  today: string,
  horizonDays: number,
): boolean {
  const tier = permitActionTier(permit, today, horizonDays);
  return tier === "overdue" || tier === "apply_now";
}

/**
 * Does a required permit count as "fehlt" for one event (Was fehlt, the readiness chip, "1 Genehmigung
 * fehlt")? Only if the office has to act, the same reading as `eventPermitHealth`:
 * - not in hand for the event (not granted, or granted but ending before the first day), and
 * - expired, or the market is within `PERMIT_CRITICAL_DAYS` days, or
 * - not filed yet with the apply-by date passed or within the permit horizon (`permitNeedsActionNow`), or
 * - filed (Beantragt) but the expected decision date has passed.
 * A filed permit that is just waiting for the authority, and one whose apply-by date lies beyond the
 * horizon, are not missing yet (product owner, 2026-10-29).
 */
export function permitNeedsActionForEvent(
  permit: EventPermitInput,
  event: { startsOn: string; endsOn?: string },
  today: string,
  horizonDays: number = PERMIT_HORIZON_DEFAULT_DAYS,
): boolean {
  if (!permit.required || permit.status === "not_required" || permit.status === "superseded")
    return false;
  // Granted, but over before the first day: missing for this date, whatever the horizon says (AU14).
  if (permitEndsBeforeEvent(permit, event.startsOn)) return true;
  const state = permitStateForEvent(
    permit,
    { startsOn: event.startsOn, endsOn: event.endsOn ?? event.startsOn },
    today,
  );
  if (isHeld(state)) return false;
  if (daysBetween(today, event.startsOn) <= PERMIT_CRITICAL_DAYS) return true;
  switch (state) {
    case "expired":
      return true;
    case "applied":
      return isAnswerOverdue(permit, today);
    case "missing":
      return permitNeedsActionNow({ state, applyBy: permit.applyBy }, today, horizonDays);
    default:
      return false;
  }
}
