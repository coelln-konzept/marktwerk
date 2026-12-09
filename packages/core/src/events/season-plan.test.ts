import { describe, expect, it } from "vitest";
import { addDays, daysBetween, eachDay, isoDate, isoWeek, weekday } from "../dates/calendar";
import {
  dateInSameWeek,
  isoWeekKey,
  isoWeekMonday,
  isoWeeksInYear,
  latestSeasonBefore,
  moveToSeason,
  proposeSeasonDates,
} from "./season-plan";

describe("ISO week helpers", () => {
  it("knows the years with 53 weeks", () => {
    expect(isoWeeksInYear(2020)).toBe(53);
    expect(isoWeeksInYear(2026)).toBe(53);
    expect(isoWeeksInYear(2032)).toBe(53);
    expect(isoWeeksInYear(2025)).toBe(52);
    expect(isoWeeksInYear(2027)).toBe(52);
    expect(isoWeeksInYear(2028)).toBe(52);
  });

  it("finds the Monday of a week, also when week 1 starts in December", () => {
    expect(isoWeekMonday(2026, 1)).toBe("2025-12-29");
    expect(isoWeekMonday(2026, 53)).toBe("2026-12-28");
    expect(isoWeekMonday(2027, 1)).toBe("2027-01-04");
    expect(isoWeekMonday(2027, 18)).toBe("2027-05-03");
  });

  it("keys a day by its week-year and week", () => {
    expect(isoWeekKey("2025-12-29")).toBe("2026-W01");
    expect(isoWeekKey("2027-01-03")).toBe("2026-W53");
    expect(isoWeekKey("2027-05-09")).toBe("2027-W18");
  });
});

describe("moveToSeason: same weekday, same KW where possible", () => {
  it("moves a Sunday to the Sunday of the same week next year", () => {
    expect(moveToSeason("2026-05-03", 2027)).toBe("2027-05-09"); // KW 18 both
    expect(moveToSeason("2026-10-03", 2027)).toBe("2027-10-09"); // Saturday, KW 40
  });

  it("moves over several years (and back)", () => {
    expect(moveToSeason("2025-05-04", 2027)).toBe("2027-05-09"); // KW 18
    expect(moveToSeason("2027-05-09", 2026)).toBe("2026-05-03");
  });

  it("folds week 53 into week 52 in a year without one", () => {
    // Thursday 31.12.2026 is KW 53; 2027 has 52 weeks.
    expect(moveToSeason("2026-12-31", 2027)).toBe("2027-12-30");
    expect(isoWeek("2027-12-30").week).toBe(52);
    // Into a 53-week year the week stays the same (KW 52 → KW 52).
    expect(moveToSeason("2025-12-28", 2026)).toBe("2026-12-27");
  });

  it("stays inside the season at the turn of the year", () => {
    // Monday 29.12.2025 belongs to KW 1 of 2026; its KW 1 one year on starts in 2027, outside the season.
    expect(moveToSeason("2025-12-29", 2026)).toBe("2026-12-28");
    // Friday 1.1.2027 is KW 53 of 2026: KW 52 of 2027 ends on 31.12.2027, so the next Friday in 2028.
    expect(moveToSeason("2027-01-01", 2028)).toBe("2028-01-07");
    // Sunday 3.1.2027 (KW 53 of 2026) → Sunday 2.1.2028 (KW 52 of 2027), still in the 2028 season.
    expect(moveToSeason("2027-01-03", 2028)).toBe("2028-01-02");
  });

  it("handles leap days", () => {
    const moved = moveToSeason("2028-02-29", 2029); // Tuesday
    expect(weekday(moved)).toBe(2);
    expect(isoWeek(moved).week).toBe(isoWeek("2028-02-29").week);
    expect(moveToSeason("2027-03-01", 2028)).toBe("2028-02-28"); // Monday KW 9 → Monday KW 9
  });

  it("is plain date arithmetic: DST weekends move like any other", () => {
    // 29.03.2026 and 25.10.2026 are the Sundays the clocks change; nothing shifts by a day.
    expect(moveToSeason("2026-03-29", 2027)).toBe("2027-04-04"); // KW 13
    expect(moveToSeason("2026-10-25", 2027)).toBe("2027-10-31"); // KW 43
  });

  it("always keeps the weekday, the season and stays within a week of the same calendar day", () => {
    for (const day of eachDay("2024-12-20", "2033-01-10")) {
      const year = Number(day.slice(0, 4));
      for (const season of [year + 1, year + 2]) {
        const moved = moveToSeason(day, season);
        expect(weekday(moved), `${day} → ${season}`).toBe(weekday(day));
        expect(Number(moved.slice(0, 4)), `${day} → ${season}`).toBe(season);
        const month = Number(day.slice(5, 7));
        const dom = Math.min(Number(day.slice(8, 10)), month === 2 ? 28 : 31);
        const anniversary = isoDate(season, month, dom);
        expect(Math.abs(daysBetween(anniversary, moved)), `${day} → ${season}`).toBeLessThanOrEqual(
          7,
        );
        // Same KW whenever that day of that week exists inside the target season (else the nearest day wins).
        const from = isoWeek(day);
        const targetIsoYear = from.year + season - year;
        const sameWeek = addDays(
          isoWeekMonday(targetIsoYear, Math.min(from.week, isoWeeksInYear(targetIsoYear))),
          (weekday(day) + 6) % 7,
        );
        if (sameWeek.startsWith(`${season}-`)) expect(moved, `${day} → ${season}`).toBe(sameWeek);
      }
    }
  });
});

describe("latestSeasonBefore", () => {
  it("takes the latest season with dates before the target", () => {
    expect(latestSeasonBefore([2025, 2026, 2027], 2027)).toBe(2026);
    expect(latestSeasonBefore([2024, 2028], 2027)).toBe(2024);
    expect(latestSeasonBefore([2027, 2028], 2027)).toBeNull();
    expect(latestSeasonBefore([], 2027)).toBeNull();
  });
});

describe("proposeSeasonDates", () => {
  it("moves every source date, keeps its length and sorts the proposals", () => {
    const plan = proposeSeasonDates(
      [
        { startsOn: "2026-06-07", endsOn: "2026-06-07" },
        { startsOn: "2026-05-02", endsOn: "2026-05-03" },
      ],
      2027,
      [],
    );
    expect(plan.skipped).toEqual([]);
    expect(plan.proposals).toEqual([
      { fromStartsOn: "2026-05-02", startsOn: "2027-05-08", durationDays: 2 },
      { fromStartsOn: "2026-06-07", startsOn: "2027-06-13", durationDays: 1 },
    ]);
  });

  it("skips a date when the market already has one in that week (so it can run again)", () => {
    const plan = proposeSeasonDates(
      [
        { startsOn: "2026-05-03", endsOn: "2026-05-03" },
        { startsOn: "2026-06-07", endsOn: "2026-06-07" },
      ],
      2027,
      // Saturday of KW 18 (the proposal is Sunday 9.5.): same week, so skipped.
      [{ startsOn: "2027-05-08" }],
    );
    expect(plan.proposals.map((p) => p.startsOn)).toEqual(["2027-06-13"]);
    expect(plan.skipped).toEqual([
      {
        fromStartsOn: "2026-05-03",
        startsOn: "2027-05-09",
        durationDays: 1,
        existingStartsOn: "2027-05-08",
      },
    ]);
    // A second run after creating everything proposes nothing.
    const again = proposeSeasonDates(
      [
        { startsOn: "2026-05-03", endsOn: "2026-05-03" },
        { startsOn: "2026-06-07", endsOn: "2026-06-07" },
      ],
      2027,
      [{ startsOn: "2027-05-09" }, { startsOn: "2027-06-13" }],
    );
    expect(again.proposals).toEqual([]);
    expect(again.skipped).toHaveLength(2);
  });

  it("a date in the neighbouring week does not block", () => {
    const plan = proposeSeasonDates([{ startsOn: "2026-05-03", endsOn: "2026-05-03" }], 2027, [
      { startsOn: addDays("2027-05-09", 1) }, // Monday of KW 19
    ]);
    expect(plan.proposals.map((p) => p.startsOn)).toEqual(["2027-05-09"]);
  });

  it("gives one proposal when week 52 and 53 fold onto the same day", () => {
    const plan = proposeSeasonDates(
      [
        { startsOn: "2026-12-24", endsOn: "2026-12-24" }, // Thursday KW 52
        { startsOn: "2026-12-31", endsOn: "2026-12-31" }, // Thursday KW 53
      ],
      2027,
      [],
    );
    expect(plan.proposals.map((p) => p.startsOn)).toEqual(["2027-12-30"]);
  });

  it("checks weeks across the turn of the year by their KW", () => {
    expect(dateInSameWeek("2027-01-03", [{ startsOn: "2026-12-28" }])).toBe("2026-12-28");
    expect(dateInSameWeek("2027-01-04", [{ startsOn: "2027-01-03" }])).toBeNull();
  });
});
