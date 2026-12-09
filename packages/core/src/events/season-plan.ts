import {
  addDays,
  daysBetween,
  daysInMonth,
  isoDate,
  isoWeek,
  mondayOf,
  weekday,
} from "../dates/calendar";

/*
 * "Saison planen" (UX-D16, decided 2026-12-01): next year's dates for every market at once. Each date of the
 * source season moves to the same weekday in the target season, in the same ISO week ("KW") where possible.
 * A proposal is skipped when the market already has a date in that week of the target season, so the run can be
 * repeated. Pure calendar arithmetic on "YYYY-MM-DD" days (UTC inside), so DST never matters.
 */

/** Number of ISO weeks of an ISO week-year: 53 when 28 December lies in week 53 (2026, 2032 …), else 52. */
export function isoWeeksInYear(year: number): 52 | 53 {
  return isoWeek(isoDate(year, 12, 28)).week === 53 ? 53 : 52;
}

/** Monday of ISO week `week` of the ISO week-year `year` (4 January is always in week 1). */
export function isoWeekMonday(year: number, week: number): string {
  return addDays(mondayOf(isoDate(year, 1, 4)), (week - 1) * 7);
}

/** "2027-W05": the ISO week a day lies in, with its week-year (29.12.2025 → "2026-W01"). */
export function isoWeekKey(date: string): string {
  const { year, week } = isoWeek(date);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/**
 * The same weekday in `season` (a calendar year): the same ISO week shifted by the difference of the seasons; week
 * 53 becomes week 52 in a year without one. At the turn of the year that week can lie outside the season (a
 * Monday 29 December is in week 1 of the next year); then the same weekday closest to the same calendar day inside
 * the season is taken instead.
 */
export function moveToSeason(date: string, season: number): string {
  const sourceSeason = Number(date.slice(0, 4));
  const { year, week } = isoWeek(date);
  const targetIsoYear = year + (season - sourceSeason);
  const targetWeek = Math.min(week, isoWeeksInYear(targetIsoYear));
  const moved = addDays(isoWeekMonday(targetIsoYear, targetWeek), (weekday(date) + 6) % 7);
  if (Number(moved.slice(0, 4)) === season) return moved;

  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const anniversary = isoDate(season, month, Math.min(day, daysInMonth(season, month)));
  const forward = (weekday(date) - weekday(anniversary) + 7) % 7;
  const nearest = addDays(anniversary, forward <= 3 ? forward : forward - 7);
  if (Number(nearest.slice(0, 4)) === season) return nearest;
  return addDays(nearest, nearest < anniversary ? 7 : -7);
}

/** The latest season before `target` that has dates (default source of "Saison planen"), or null. */
export function latestSeasonBefore(seasons: readonly number[], target: number): number | null {
  const earlier = seasons.filter((s) => s < target);
  return earlier.length === 0 ? null : Math.max(...earlier);
}

/** The start of an existing date of the market in the same ISO week as `startsOn`, or null. */
export function dateInSameWeek(
  startsOn: string,
  existing: readonly { startsOn: string }[],
): string | null {
  const key = isoWeekKey(startsOn);
  return existing.find((e) => isoWeekKey(e.startsOn) === key)?.startsOn ?? null;
}

export type SeasonSourceDate = { startsOn: string; endsOn: string };

/** A proposed date: where it comes from, its first day in the target season and its length. */
export type SeasonProposal = { fromStartsOn: string; startsOn: string; durationDays: number };

export type SeasonMarketPlan = {
  proposals: SeasonProposal[];
  /** Left out: the market already has a date in that week of the target season. */
  skipped: (SeasonProposal & { existingStartsOn: string })[];
};

/**
 * The proposal for one market: every source date moved to `season` (`moveToSeason`), keeping its length, oldest
 * first. A date whose week already holds one of the market's dates in the target season (`existing`) is skipped;
 * two source dates that land on the same day (week 53 folded into week 52) give one proposal.
 */
export function proposeSeasonDates(
  source: readonly SeasonSourceDate[],
  season: number,
  existing: readonly { startsOn: string }[],
): SeasonMarketPlan {
  const plan: SeasonMarketPlan = { proposals: [], skipped: [] };
  const seen = new Set<string>();
  const sorted = [...source].sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1));
  for (const date of sorted) {
    const startsOn = moveToSeason(date.startsOn, season);
    if (seen.has(startsOn)) continue;
    seen.add(startsOn);
    const proposal = {
      fromStartsOn: date.startsOn,
      startsOn,
      durationDays: Math.max(1, daysBetween(date.startsOn, date.endsOn) + 1),
    };
    const existingStartsOn = dateInSameWeek(startsOn, existing);
    if (existingStartsOn) plan.skipped.push({ ...proposal, existingStartsOn });
    else plan.proposals.push(proposal);
  }
  return plan;
}
