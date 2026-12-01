import { type EventPermitInput, isHeld, permitStateForEvent } from "../permits/status";
import type { EventStatus } from "./lifecycle";

/**
 * Auto-confirmation (client decision 2026-10-22): a planned event becomes "bestätigt" on its own once
 * every required permit is granted or set "nicht nötig". Pure; the server evaluates it after each permit change.
 *
 * - Only `planned` events qualify (draft, cancelled and later states are never touched).
 * - At least one permit must be linked as required: an event without any stays planned ("noch nicht
 *   geklärt"), a person confirms it.
 * - Every required permit is either "nicht nötig" or held for the event: granted (also "expiring"), not
 *   expired and, if it has an end date, still valid on the first event day (`permitStateForEvent`, AU14).
 * - All required permits "nicht nötig" (none left to obtain) confirms like all granted (product owner
 *   2026-12-01, changes the template-chain build's assumed choice 11).
 * - There is deliberately no counterpart that moves an event back: a permit that is withdrawn or
 *   rejected later leaves the event confirmed; its health shows the missing permit.
 */
export function shouldAutoConfirm(
  event: { status: EventStatus; startsOn: string; endsOn?: string },
  permits: readonly EventPermitInput[],
  today: string,
): boolean {
  if (event.status !== "planned") return false;
  const required = permits.filter((p) => p.required);
  if (required.length === 0) return false;
  const dates = { startsOn: event.startsOn, endsOn: event.endsOn ?? event.startsOn };
  return required.every(
    (p) => p.status === "not_required" || isHeld(permitStateForEvent(p, dates, today)),
  );
}
