import { isInEventDateRange } from "./date-range";
import type { EventStatus } from "./lifecycle";

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isClockTime(value: unknown): value is string {
  return typeof value === "string" && CLOCK.test(value);
}

/**
 * A time as typed ("5", "05", "530", "5:30", "5.30", "05:30 Uhr") → "HH:mm"; null if it isn't one.
 * Always 24-hour, independent of the browser's locale.
 */
export function normalizeClockTime(input: string): string | null {
  const s = input.trim().replace(/\s*uhr$/i, "");
  const match = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(s);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? "0");
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Upper bound for prices and fees typed in the office (10.000 €). */
export const MAX_PRICE_CENTS = 1_000_000;

/** An event can be moved to another date until it runs (decided 2026-10-21). */
export function canMoveEvent(status: EventStatus): boolean {
  return status === "draft" || status === "planned" || status === "confirmed";
}

/** A valid ISO date inside {@link eventDateRange} (the plannable years, UX-041; defined in ./date-range). */
export function isEventDateInRange(date: unknown, today: string): date is string {
  return typeof date === "string" && isInEventDateRange(date, today);
}

/** Already announced: moving it needs a word to vendors, so the preview warns. */
export function isAnnounced(status: EventStatus): boolean {
  return status === "planned" || status === "confirmed";
}

/**
 * The event is happening: it runs ("läuft") or today is one of its days (and it isn't a draft or cancelled).
 * Changes are still allowed then, but the UI asks for confirmation first (decided 2026-10-21).
 */
export function isHappening(
  event: { status: EventStatus; startsOn: string; endsOn: string },
  today: string,
): boolean {
  if (event.status === "live") return true;
  if (event.status === "draft" || event.status === "cancelled") return false;
  return event.startsOn <= today && today <= event.endsOn;
}
