import { addDays, daysInMonth, isoDate } from "../dates/calendar";
import type { VenueKindKey } from "../venues/name";
import type { PermitStarterDefault, PermitStatus } from "./status";

/**
 * Permit coverage & apply-by calculation (ADR 0026). Pure; dates are `YYYY-MM-DD`, month-days `MM-DD`.
 */

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** A real "MM-DD": the day exists in that month (31.02. does not; 29.02. does, in leap years). */
export function isMonthDay(value: unknown): value is string {
  if (typeof value !== "string" || !MONTH_DAY.test(value)) return false;
  const [month, day] = value.split("-").map(Number) as [number, number];
  return day <= daysInMonth(2000, month);
}

/** The date of a month-day in a year; 02-29 falls back to 28.02. in non-leap years. */
export function monthDayIn(year: number, md: string): string {
  const [month, day] = md.split("-").map(Number) as [number, number];
  return isoDate(year, month, Math.min(day, daysInMonth(year, month)));
}

/**
 * Computes the initial `applyBy` date for a new permit:
 * - If `applyByMd` is set (e.g. "11-30" for a city collecting applications by 30 Nov):
 *   returns the latest occurrence of that month-day on or before `earliestEventDay`.
 * - Otherwise: `earliestEventDay - leadTimeDays`.
 */
export function computeApplyBy(
  earliestEventDay: string,
  leadTimeDays: number,
  applyByMd?: string | null,
): string {
  if (applyByMd && isMonthDay(applyByMd)) {
    const year = Number(earliestEventDay.slice(0, 4));
    const sameYear = monthDayIn(year, applyByMd);
    return sameYear <= earliestEventDay ? sameYear : monthDayIn(year - 1, applyByMd);
  }
  return addDays(earliestEventDay, -Math.max(0, leadTimeDays));
}

/**
 * Whether a `market_season` permit already covers a target season:
 * - Either it belongs to that exact season (`permit.season === targetSeason`), OR
 * - It is a granted multi-year permit whose `validUntil` reaches at least `targetEndsOn`
 *   (or the end of `targetSeason` when no specific date is given).
 */
export function marketSeasonPermitCovers(
  permit: {
    season: number | null;
    status: PermitStatus;
    validUntil: string | null;
  },
  targetSeason: number,
  targetEndsOn?: string,
): boolean {
  if (permit.season === targetSeason) return true;
  if (permit.status === "granted" && permit.validUntil != null) {
    const bound = targetEndsOn ?? `${targetSeason}-12-31`;
    return permit.validUntil >= bound;
  }
  return false;
}

/** Whether a `permit_starter_item` should be pre-checked for a new Markt at a venue of `venueKind`. */
export function starterItemPreselected(
  defaultFor: PermitStarterDefault,
  venueKind: VenueKindKey,
): boolean {
  if (defaultFor === "all") return true;
  if (defaultFor === "municipal") return venueKind === "municipal";
  if (defaultFor === "private") return venueKind === "private";
  return false;
}
