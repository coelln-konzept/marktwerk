import { addDays } from "../dates/calendar";
import { resolveRelativeDue } from "../dates/relative";
import { permitCoversSeveralEvents } from "./apply-task";
import { applyByFor, monthDayIn } from "./coverage";
import type { PermitCadence } from "./status";

/**
 * Season permits (ADR 0024, amended 2026-11-26, Fahrplan SAI8). A requirement whose cadence covers several dates
 * (`per_season`, `per_year`, `multi_year`, `standing`) gets one permit per Ort and season, with its own "… beantragen"
 * task. **Planning the dates creates it**: the logbook fill makes it with the first date of that season at the Ort and
 * links the later ones (there is no nightly job any more). Its apply-by stays fixed in the calendar before the season
 * starts ({@link fillApplyBy}). Pure; dates are `YYYY-MM-DD`, month-days `MM-DD`.
 */

/** First day of a market season: the markets start in March (ADR 0024). The one place this month-day lives. */
export const SEASON_START_MD = "03-01";

/** Clock time of a deadline that is only a day ("bis 30.11."): the end of that day, as the logbook fill uses it. */
export const PERMIT_DEADLINE_TIME = "23:59";

export function seasonStartOf(season: number): string {
  return monthDayIn(season, SEASON_START_MD);
}

export type SeasonPermitRequirement = {
  cadence: PermitCadence;
  leadTimeDays: number;
  submissionWindowStartMd: string | null;
  submissionWindowEndMd: string | null;
};

/**
 * Apply-by of a season's permit, fixed in the calendar (whatever its dates are):
 * - with a submission window (the authority collects applications e.g. 01.10.–30.11.) that ends **on or before**
 *   the season start (1 March): the end of the last such window (a window may wrap the year end; one bound alone
 *   means the start / end of the year, as in `applyByFor`);
 * - with a window that is **open on the season start and goes on after it** (e.g. 01.02.–30.04.; AU15, product
 *   owner 2026-12-01, option A): the day before the season start minus the lead time, but never before that window
 *   opened. "That window" is the one around the season start: 01.02.2027 for 01.02.–30.04. and season 2027,
 *   01.11.2026 for a window 01.11.–30.04. that wraps the year end. A window opening on the season start itself
 *   gives the season start. Before, such a window gave the end of the previous year's window (30.04.2026 for
 *   season 2027), overdue the day the permit was made;
 * - otherwise `leadTimeDays` before the season start.
 */
export function seasonPermitApplyBy(req: SeasonPermitRequirement, season: number): string {
  const start = seasonStartOf(season);
  const lead = Math.max(0, req.leadTimeDays);
  if (!req.submissionWindowStartMd && !req.submissionWindowEndMd) return addDays(start, -lead);
  const startMd = req.submissionWindowStartMd ?? "01-01";
  const endMd = req.submissionWindowEndMd ?? "12-31";
  const wraps = endMd < startMd;
  const windows: { open: string; close: string }[] = [];
  for (let y = season - 2; y <= season; y++)
    windows.push({ open: monthDayIn(y, startMd), close: monthDayIn(wraps ? y + 1 : y, endMd) });
  const around = windows.find((w) => w.open <= start && start < w.close);
  if (around) {
    const candidate = addDays(start, -1 - lead);
    return candidate < around.open ? around.open : candidate;
  }
  return (
    windows
      .map((w) => w.close)
      .filter((end) => end <= start)
      .at(-1) ?? addDays(start, -lead)
  );
}

/**
 * Apply-by of the permit a new date makes (logbook fill). A permit covering several dates, for a season that has not
 * started on `today` (1 March): the season's calendar deadline ({@link seasonPermitApplyBy}); for a date before the
 * season start (January, February) the date's own one when that is earlier. Otherwise (a per-date permit, or a date added while its
 * season is running): the date's own deadline, lead time before its first day respecting the submission window
 * (`applyByFor`).
 */
export function fillApplyBy(
  req: SeasonPermitRequirement,
  eventStartsOn: string,
  eventSeason: number,
  today: string,
): string {
  const own = applyByFor(eventStartsOn, req.leadTimeDays, {
    startMd: req.submissionWindowStartMd,
    endMd: req.submissionWindowEndMd,
  });
  if (!permitCoversSeveralEvents(req.cadence) || today >= seasonStartOf(eventSeason)) return own;
  const season = seasonPermitApplyBy(req, eventSeason);
  return eventStartsOn < seasonStartOf(eventSeason) && own < season ? own : season;
}

/** One date a permit covers, for {@link movedApplyBy}: its id, first day and season. */
export type PermitDate = { id: string; startsOn: string; season: number };

/**
 * "Antrag bis" after a date moved (UX-D3, product owner 2026-12-01): what the logbook fill would give the permit for
 * its dates after the move, the earliest of their own apply-by dates ({@link fillApplyBy}). A permit covering several
 * dates only changes when its earliest date is the one that moved (before or after the move) and the rule gives a
 * different value. Null when the apply-by stays (also when `moved` is not one of `dates`). The caller leaves out filed
 * permits, hand-edited apply-by dates and permits without a requirement (no rule to follow). Pure.
 */
export function movedApplyBy(input: {
  requirement: SeasonPermitRequirement;
  applyBy: string | null;
  /** The permit's dates before the move (`moved` among them, with its old day). */
  dates: readonly PermitDate[];
  /** The moved date with its new first day and season. */
  moved: PermitDate;
  today: string;
}): string | null {
  const { requirement, applyBy, dates, moved, today } = input;
  if (!dates.some((d) => d.id === moved.id)) return null;
  const after = dates.map((d) => (d.id === moved.id ? moved : d));
  if (permitCoversSeveralEvents(requirement.cadence)) {
    const first = (list: readonly PermitDate[]) =>
      list.reduce((min, d) => (d.startsOn < min ? d.startsOn : min), list[0]?.startsOn ?? "");
    const wasFirst = dates.find((d) => d.id === moved.id)?.startsOn === first(dates);
    if (!wasFirst && moved.startsOn !== first(after)) return null;
  }
  const next = after
    .map((d) => fillApplyBy(requirement, d.startsOn, d.season, today))
    .reduce((min, day) => (day < min ? day : min));
  return next === applyBy ? null : next;
}

/** The "… beantragen" task's due instant for an apply-by day: the end of that day in the company's time zone. */
export function permitApplyDueAt(applyBy: string, timeZone?: string): Date {
  return resolveRelativeDue(applyBy, 0, PERMIT_DEADLINE_TIME, timeZone);
}

/** The title of a permit's own apply task (task text is data in German, like the template items). */
export function permitApplyTaskTitle(requirementTitle: string): string {
  return `${requirementTitle} beantragen`;
}
