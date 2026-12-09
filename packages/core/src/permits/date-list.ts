/**
 * Formats covered Termine of a permit or season bundle into clean plain text
 * ready to paste into an email to a city authority or service provider (ADR 0026).
 */

export type CopyDateEvent = {
  startsOn: string;
  endsOn: string;
};

export type CopyDateGroup = {
  marketName: string;
  dates: readonly CopyDateEvent[];
};

const WEEKDAYS_DE = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"] as const;

function weekdayDe(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return WEEKDAYS_DE[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? "";
}

function ddmmyyyy(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

export function formatEventDateRangeDe(ev: CopyDateEvent): string {
  if (ev.startsOn === ev.endsOn) {
    return `${weekdayDe(ev.startsOn)}, ${ddmmyyyy(ev.startsOn)}`;
  }
  const [sy, sm, sd] = ev.startsOn.split("-");
  const [ey, em, ed] = ev.endsOn.split("-");
  const range =
    sy === ey && sm === em
      ? `${sd}.–${ed}.${em}.${ey}`
      : sy === ey
        ? `${sd}.${sm}.–${ed}.${em}.${ey}`
        : `${ddmmyyyy(ev.startsOn)}–${ddmmyyyy(ev.endsOn)}`;
  return `${weekdayDe(ev.startsOn)}–${weekdayDe(ev.endsOn)}, ${range}`;
}

/**
 * Builds a clean German plain-text summary of dates for one market or multiple markets (season bundle).
 */
export function formatPermitDatesForClipboard(
  title: string,
  season: number | null,
  groups: readonly CopyDateGroup[],
): string {
  const nonEmpty = groups.filter((g) => g.dates.length > 0);
  if (nonEmpty.length === 0) return "";
  const heading = season ? `${title} (${season})` : title;
  if (nonEmpty.length === 1) {
    const g = nonEmpty[0] as CopyDateGroup;
    const lines = g.dates.map((d) => `- ${formatEventDateRangeDe(d)}`);
    return `${heading} – ${g.marketName}:\n${lines.join("\n")}`;
  }
  const sections = nonEmpty.map((g) => {
    const lines = g.dates.map((d) => `  - ${formatEventDateRangeDe(d)}`);
    return `${g.marketName}:\n${lines.join("\n")}`;
  });
  return `${heading}:\n\n${sections.join("\n\n")}`;
}
