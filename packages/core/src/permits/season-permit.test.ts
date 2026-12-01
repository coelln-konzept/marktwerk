import { describe, expect, it } from "vitest";
import {
  fillApplyBy,
  movedApplyBy,
  permitApplyDueAt,
  permitApplyTaskTitle,
  SEASON_START_MD,
  type SeasonPermitRequirement,
  seasonPermitApplyBy,
  seasonStartOf,
} from "./season-permit";

const lead = (
  leadTimeDays: number,
  cadence: SeasonPermitRequirement["cadence"] = "per_season",
) => ({
  cadence,
  leadTimeDays,
  submissionWindowStartMd: null,
  submissionWindowEndMd: null,
});
const windowed = (startMd: string | null, endMd: string | null, leadTimeDays = 180) => ({
  cadence: "per_season" as const,
  leadTimeDays,
  submissionWindowStartMd: startMd,
  submissionWindowEndMd: endMd,
});

describe("season start and apply-by (ADR 0024)", () => {
  it("starts every season on 1 March", () => {
    expect(SEASON_START_MD).toBe("03-01");
    expect(seasonStartOf(2027)).toBe("2027-03-01");
    expect(seasonStartOf(2028)).toBe("2028-03-01");
  });

  it("takes the lead time before the season start, across the year end and leap years", () => {
    expect(seasonPermitApplyBy(lead(180), 2027)).toBe("2026-09-02");
    // 2028 is a leap year: 29 February counts.
    expect(seasonPermitApplyBy(lead(1), 2028)).toBe("2028-02-29");
    expect(seasonPermitApplyBy(lead(1), 2027)).toBe("2027-02-28");
    expect(seasonPermitApplyBy(lead(0), 2027)).toBe("2027-03-01");
    expect(seasonPermitApplyBy(lead(-5), 2027)).toBe("2027-03-01");
    expect(seasonPermitApplyBy(lead(365), 2027)).toBe("2026-03-01");
  });

  it("takes the end of the last submission window before the season start", () => {
    // The city collects applications 01.10.–30.11. of the year before.
    expect(seasonPermitApplyBy(windowed("10-01", "11-30"), 2027)).toBe("2026-11-30");
    // A window wrapping the year end, closing in February (leap year: the 29th).
    expect(seasonPermitApplyBy(windowed("11-01", "02-29"), 2028)).toBe("2028-02-29");
    expect(seasonPermitApplyBy(windowed("11-01", "02-29"), 2027)).toBe("2027-02-28");
    // A window ending exactly on the season start still counts.
    expect(seasonPermitApplyBy(windowed("01-01", "03-01"), 2027)).toBe("2027-03-01");
    // One bound only: the other is the start / end of the year.
    expect(seasonPermitApplyBy(windowed("10-01", null), 2027)).toBe("2026-12-31");
    expect(seasonPermitApplyBy(windowed(null, "01-31"), 2027)).toBe("2027-01-31");
  });

  describe("AU15: a window open on the season start (option A, product owner 2026-12-01)", () => {
    it("takes the day before the season start minus the lead time, not last year's window", () => {
      // Before: 30.04.2026 for season 2027, overdue the day the permit was made.
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 0), 2027)).toBe("2027-02-28");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 1), 2027)).toBe("2027-02-27");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 10), 2027)).toBe("2027-02-18");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", -5), 2027)).toBe("2027-02-28");
    });

    it("counts 29 February in leap years", () => {
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 0), 2028)).toBe("2028-02-29");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 1), 2028)).toBe("2028-02-28");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 28), 2028)).toBe("2028-02-01");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 28), 2027)).toBe("2027-02-01");
    });

    it("never goes before the window opened", () => {
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 180), 2027)).toBe("2027-02-01");
      expect(seasonPermitApplyBy(windowed("02-01", "04-30", 29), 2027)).toBe("2027-02-01");
      // Only an end given: the window opens on 1 January.
      expect(seasonPermitApplyBy(windowed(null, "04-30", 180), 2027)).toBe("2027-01-01");
      // Only a start given: open until 31 December.
      expect(seasonPermitApplyBy(windowed("02-01", null, 0), 2027)).toBe("2027-02-28");
      // A window opening on the season start itself: the season start.
      expect(seasonPermitApplyBy(windowed("03-01", "05-31", 0), 2027)).toBe("2027-03-01");
      expect(seasonPermitApplyBy(windowed("03-01", "05-31", 90), 2027)).toBe("2027-03-01");
    });

    it("handles a window wrapping the year end: it opened in the year before", () => {
      expect(seasonPermitApplyBy(windowed("11-01", "04-30", 60), 2027)).toBe("2026-12-30");
      expect(seasonPermitApplyBy(windowed("11-01", "04-30", 180), 2027)).toBe("2026-11-01");
      expect(seasonPermitApplyBy(windowed("11-01", "04-30", 0), 2028)).toBe("2028-02-29");
      expect(seasonPermitApplyBy(windowed("12-01", "03-15", 30), 2027)).toBe("2027-01-29");
    });

    it("keeps today's rule for windows that end on or before the season start", () => {
      expect(seasonPermitApplyBy(windowed("01-01", "03-01", 0), 2027)).toBe("2027-03-01");
      expect(seasonPermitApplyBy(windowed("10-01", "11-30", 0), 2027)).toBe("2026-11-30");
      expect(seasonPermitApplyBy(windowed("11-01", "02-28", 0), 2027)).toBe("2027-02-28");
    });

    it("composes with fillApplyBy: planned in December, due in February of the season", () => {
      const req = windowed("02-01", "04-30", 14);
      expect(fillApplyBy(req, "2027-05-02", 2027, "2026-12-01")).toBe("2027-02-14");
      // A date before the season start keeps its own, earlier deadline (inside the window).
      expect(fillApplyBy(req, "2027-02-20", 2027, "2026-12-01")).toBe("2027-02-06");
      // Once the season runs, the date's own deadline.
      expect(fillApplyBy(req, "2027-06-06", 2027, "2027-03-02")).toBe("2027-04-30");
    });

    it("composes with movedApplyBy (UX-D3): a moved first date gets the new rule", () => {
      const req = windowed("02-01", "04-30", 14);
      const d = (id: string, startsOn: string) => ({
        id,
        startsOn,
        season: Number(startsOn.slice(0, 4)),
      });
      // A permit made before the fix still says 30.04.2026: moving its first date recomputes it.
      expect(
        movedApplyBy({
          requirement: req,
          applyBy: "2026-04-30",
          dates: [d("a", "2027-05-02"), d("b", "2027-06-06")],
          moved: d("a", "2027-05-09"),
          today: "2026-12-01",
        }),
      ).toBe("2027-02-14");
      // Already on the new rule: a move inside the season changes nothing.
      expect(
        movedApplyBy({
          requirement: req,
          applyBy: "2027-02-14",
          dates: [d("a", "2027-05-02"), d("b", "2027-06-06")],
          moved: d("a", "2027-05-09"),
          today: "2026-12-01",
        }),
      ).toBeNull();
    });
  });

  it("is due at the end of the apply-by day in Berlin, summer and winter time alike", () => {
    // Winter time (UTC+1), the last Sunday of October (DST ends), summer time (UTC+2), the last Sunday of March.
    expect(permitApplyDueAt("2026-11-30").toISOString()).toBe("2026-11-30T22:59:00.000Z");
    expect(permitApplyDueAt("2026-10-25").toISOString()).toBe("2026-10-25T22:59:00.000Z");
    expect(permitApplyDueAt("2026-09-02").toISOString()).toBe("2026-09-02T21:59:00.000Z");
    expect(permitApplyDueAt("2027-03-28").toISOString()).toBe("2027-03-28T21:59:00.000Z");
    expect(permitApplyTaskTitle("Festsetzung")).toBe("Festsetzung beantragen");
  });
});

describe("fillApplyBy: the apply-by of the permit a new date makes (SAI8)", () => {
  it("fixes a season permit in the calendar while its season has not started", () => {
    // Planned in September 2026 for May 2027: 180 days before 1 March, not before the date.
    expect(fillApplyBy(lead(180), "2027-05-02", 2027, "2026-09-01")).toBe("2026-09-02");
    expect(fillApplyBy(windowed("10-01", "11-30"), "2027-05-02", 2027, "2026-09-01")).toBe(
      "2026-11-30",
    );
    // Even when the calendar deadline has passed already: the date was planned late, the permit is overdue.
    expect(fillApplyBy(lead(180), "2027-05-02", 2027, "2026-12-01")).toBe("2026-09-02");
    for (const cadence of ["per_year", "multi_year", "standing"] as const)
      expect(fillApplyBy(lead(180, cadence), "2027-05-02", 2027, "2026-09-01")).toBe("2026-09-02");
  });

  it("takes the date's own deadline when that is earlier (a date before 1 March)", () => {
    expect(fillApplyBy(lead(60), "2027-01-17", 2027, "2026-09-01")).toBe("2026-11-18");
  });

  it("takes the date's own deadline once the season is running, and always for a per-date permit", () => {
    expect(fillApplyBy(lead(60), "2027-07-04", 2027, "2027-03-01")).toBe("2027-05-05");
    expect(fillApplyBy(lead(14, "per_event"), "2027-05-02", 2027, "2026-09-01")).toBe("2027-04-18");
  });
});

describe("movedApplyBy (UX-D3)", () => {
  const perDate = {
    cadence: "per_event" as const,
    leadTimeDays: 14,
    submissionWindowStartMd: null,
    submissionWindowEndMd: null,
  };
  const season = { ...perDate, cadence: "per_season" as const, leadTimeDays: 120 };
  const d = (id: string, startsOn: string) => ({
    id,
    startsOn,
    season: Number(startsOn.slice(0, 4)),
  });

  it("a per-date permit follows its date by the lead time", () => {
    expect(
      movedApplyBy({
        requirement: perDate,
        applyBy: "2027-04-18",
        dates: [d("a", "2027-05-02")],
        moved: d("a", "2027-05-09"),
        today: "2026-12-01",
      }),
    ).toBe("2027-04-25");
  });

  it("stays when the rule gives the same day, or the date is not the permit's", () => {
    expect(
      movedApplyBy({
        requirement: perDate,
        applyBy: "2027-04-18",
        dates: [d("a", "2027-05-02")],
        moved: d("a", "2027-05-02"),
        today: "2026-12-01",
      }),
    ).toBeNull();
    expect(
      movedApplyBy({
        requirement: perDate,
        applyBy: "2027-04-18",
        dates: [d("a", "2027-05-02")],
        moved: d("b", "2027-05-09"),
        today: "2026-12-01",
      }),
    ).toBeNull();
  });

  it("counts calendar days across the DST change", () => {
    // Berlin starts summer time on 28.03.2027.
    expect(
      movedApplyBy({
        requirement: perDate,
        applyBy: "2027-03-21",
        dates: [d("a", "2027-04-04")],
        moved: d("a", "2027-04-11"),
        today: "2026-12-01",
      }),
    ).toBe("2027-03-28");
  });

  it("a season permit keeps its calendar deadline when a date moves inside the season", () => {
    // Not started yet: 120 days before 1 March, whatever the dates.
    expect(
      movedApplyBy({
        requirement: season,
        applyBy: "2026-11-01",
        dates: [d("a", "2027-05-02"), d("b", "2027-06-06")],
        moved: d("a", "2027-05-09"),
        today: "2026-10-01",
      }),
    ).toBeNull();
  });

  it("a season permit only follows when its earliest date moved", () => {
    // During the season a date's own deadline counts: the earliest date decides.
    const dates = [d("a", "2027-05-02"), d("b", "2027-06-06")];
    const today = "2027-03-10";
    expect(
      movedApplyBy({
        requirement: season,
        applyBy: "2027-01-02",
        dates,
        moved: d("b", "2027-06-13"),
        today,
      }),
    ).toBeNull();
    expect(
      movedApplyBy({
        requirement: season,
        applyBy: "2027-01-02",
        dates,
        moved: d("a", "2027-05-09"),
        today,
      }),
    ).toBe("2027-01-09");
    // A later date moved before the earliest one: now it is the earliest.
    expect(
      movedApplyBy({
        requirement: season,
        applyBy: "2027-01-02",
        dates,
        moved: d("b", "2027-04-25"),
        today,
      }),
    ).toBe("2026-12-26");
    // The earliest moved behind another one: the other one's deadline counts now.
    expect(
      movedApplyBy({
        requirement: season,
        applyBy: "2027-01-02",
        dates,
        moved: d("a", "2027-07-04"),
        today,
      }),
    ).toBe("2027-02-06");
  });
});
