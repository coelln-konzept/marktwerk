import { describe, expect, it } from "vitest";
import { businessDate } from "../dates/business-date";
import { holidaysBetween } from "../dates/holidays";
import {
  catchUpDue,
  clockTime,
  dueDateFor,
  dueDateForNrw,
  dueInstantFor,
  hasOwnDueTime,
  holidayWindow,
  isBusinessDay,
  isCaughtUpDue,
  ownDueTime,
  taskDueInstant,
  wallClockTime,
  withDueTime,
} from "./due";

const nrw = (from: string, to: string) => holidaysBetween(from, to);

describe("dueDateFor, calendar days", () => {
  it("adds and subtracts calendar days, weekends and holidays included", () => {
    expect(dueDateFor("2026-11-08", 0, "calendar", new Set())).toBe("2026-11-08");
    expect(dueDateFor("2026-11-08", -30, "calendar", new Set())).toBe("2026-10-09");
    expect(dueDateFor("2026-11-08", 3, "calendar", new Set())).toBe("2026-11-11");
  });

  it("handles long negative offsets across a year boundary", () => {
    expect(dueDateFor("2026-06-07", -180, "calendar", new Set())).toBe("2025-12-09");
    expect(dueDateFor("2026-12-30", 5, "calendar", new Set())).toBe("2027-01-04");
  });

  it("is not influenced by DST changes (pure calendar arithmetic)", () => {
    // Clocks change on 2026-03-29 and 2026-10-25; the date arithmetic must not notice.
    expect(dueDateFor("2026-03-29", -1, "calendar", new Set())).toBe("2026-03-28");
    expect(dueDateFor("2026-03-28", 1, "calendar", new Set())).toBe("2026-03-29");
    expect(dueDateFor("2026-11-08", -14, "calendar", new Set())).toBe("2026-10-25");
    expect(dueDateFor("2026-10-24", 2, "calendar", new Set())).toBe("2026-10-26");
  });

  it("rejects fractional offsets and bad dates", () => {
    expect(() => dueDateFor("2026-11-08", 1.5, "calendar")).toThrow();
    expect(() => dueDateFor("2026-02-30", 1, "calendar")).toThrow();
  });
});

describe("dueDateFor, business days", () => {
  const none = new Set<string>();

  it("counts only Monday to Friday", () => {
    // 2026-11-08 is a Sunday.
    expect(dueDateFor("2026-11-08", -1, "business", none)).toBe("2026-11-06"); // Fri
    expect(dueDateFor("2026-11-08", -3, "business", none)).toBe("2026-11-04"); // Wed
    expect(dueDateFor("2026-11-09", -1, "business", none)).toBe("2026-11-06"); // Mon → Fri
    expect(dueDateFor("2026-11-06", 1, "business", none)).toBe("2026-11-09"); // Fri → Mon
    expect(dueDateFor("2026-11-06", 5, "business", none)).toBe("2026-11-13");
  });

  it("offset 0 keeps a working day and otherwise moves to the working day before", () => {
    expect(dueDateFor("2026-11-04", 0, "business", none)).toBe("2026-11-04");
    expect(dueDateFor("2026-11-08", 0, "business", none)).toBe("2026-11-06"); // Sunday → Friday
    expect(dueDateFor("2026-11-07", 0, "business", none)).toBe("2026-11-06"); // Saturday → Friday
  });

  it("steps over holidays when counting", () => {
    const holidays = nrw("2026-04-01", "2026-06-30");
    // Ascension Thursday 14.05.2026.
    expect(dueDateFor("2026-05-18", -1, "business", holidays)).toBe("2026-05-15");
    expect(dueDateFor("2026-05-18", -2, "business", holidays)).toBe("2026-05-13"); // skips Thu
    expect(dueDateFor("2026-05-12", 2, "business", holidays)).toBe("2026-05-15"); // Wed, (Thu), Fri
    // Calendar days ignore them.
    expect(dueDateFor("2026-05-18", -2, "calendar", holidays)).toBe("2026-05-16");
  });

  it("an offset landing on a holiday moves on to the next working day in that direction", () => {
    const holidays = nrw("2026-04-01", "2026-04-30");
    // Good Friday 03.04. and Easter Monday 06.04.2026: +1 working day after Thursday is Tuesday.
    expect(dueDateFor("2026-04-02", 1, "business", holidays)).toBe("2026-04-07");
    // ...and -1 working day before Tuesday 07.04. is Thursday 02.04.
    expect(dueDateFor("2026-04-07", -1, "business", holidays)).toBe("2026-04-02");
    // T on a holiday that is a weekday moves to the day before.
    expect(dueDateFor("2026-04-06", 0, "business", holidays)).toBe("2026-04-02");
  });

  it("reaches over the year boundary with the NRW calendar", () => {
    // 01.01.2027 is a Friday and New Year's Day.
    expect(dueDateForNrw("2027-01-04", -1, "business")).toBe("2026-12-31");
    expect(dueDateForNrw("2026-12-23", 3, "business")).toBe("2026-12-29"); // 24., (25., 26., 27.), 28., 29.
  });

  it("long business offsets stay inside the holiday window", () => {
    const { from, to } = holidayWindow("2026-06-07", -60);
    expect(from < "2026-03-01").toBe(true);
    expect(to > "2026-06-07").toBe(true);
    // 60 plain working days before Sunday 07.06.2026 would be Monday 16.03.; six weekday holidays
    // in between (03.04., 06.04., 01.05., 14.05., 25.05., 04.06.) push it back to Friday 06.03.
    expect(dueDateForNrw("2026-06-07", -60, "business")).toBe("2026-03-06");
  });

  it("negative and positive offsets are mirror images on a plain week", () => {
    expect(dueDateFor("2026-11-04", 2, "business", none)).toBe("2026-11-06");
    expect(dueDateFor("2026-11-06", -2, "business", none)).toBe("2026-11-04");
  });
});

describe("wallClockTime", () => {
  it("reads the Berlin wall clock in summer and winter", () => {
    expect(wallClockTime(new Date("2026-07-01T07:00:00.000Z"))).toBe("09:00");
    expect(wallClockTime(new Date("2026-12-01T08:00:00.000Z"))).toBe("09:00");
    expect(wallClockTime(new Date("2026-03-29T07:30:00.000Z"))).toBe("09:30");
    expect(wallClockTime(new Date("2026-10-24T22:15:00.000Z"))).toBe("00:15");
  });
});

describe("isBusinessDay", () => {
  it("is false on weekends and holidays", () => {
    const holidays = nrw("2026-05-01", "2026-05-31");
    expect(isBusinessDay("2026-05-14", holidays)).toBe(false); // Ascension
    expect(isBusinessDay("2026-05-16", holidays)).toBe(false); // Saturday
    expect(isBusinessDay("2026-05-18", holidays)).toBe(true);
  });
});

describe("due instants", () => {
  it("clockTime normalises Postgres times", () => {
    expect(clockTime("09:00:00")).toBe("09:00");
    expect(clockTime("9:05")).toBe("09:05");
    expect(clockTime("17:30:15.5")).toBe("17:30");
    expect(clockTime("24:00")).toBeNull();
    expect(clockTime(null)).toBeNull();
    expect(clockTime("abc")).toBeNull();
  });

  it("resolves the wall-clock time in Europe/Berlin, summer and winter time", () => {
    expect(dueInstantFor("2026-07-01", null, "09:00").toISOString()).toBe(
      "2026-07-01T07:00:00.000Z",
    );
    expect(dueInstantFor("2026-12-01", null, "09:00").toISOString()).toBe(
      "2026-12-01T08:00:00.000Z",
    );
    // Item time wins over the company default.
    expect(dueInstantFor("2026-12-01", "17:30:00", "09:00").toISOString()).toBe(
      "2026-12-01T16:30:00.000Z",
    );
  });

  it("keeps the local time on the days the clocks change", () => {
    expect(dueInstantFor("2026-03-28", null, "09:00").toISOString()).toBe(
      "2026-03-28T08:00:00.000Z",
    );
    expect(dueInstantFor("2026-03-29", null, "09:00").toISOString()).toBe(
      "2026-03-29T07:00:00.000Z",
    );
    expect(dueInstantFor("2026-10-24", null, "09:00").toISOString()).toBe(
      "2026-10-24T07:00:00.000Z",
    );
    expect(dueInstantFor("2026-10-25", null, "09:00").toISOString()).toBe(
      "2026-10-25T08:00:00.000Z",
    );
  });

  it("taskDueInstant needs the anchor; without it the task has no due date yet", () => {
    const anchors = new Map([["event_day", "2026-11-08"]]);
    const defaults = { defaultDueTime: "09:00" };
    const rule = { anchorKey: "event_day", offsetDays: -7, dayMode: "calendar" as const };
    expect(taskDueInstant(anchors, rule, new Set(), defaults)?.toISOString()).toBe(
      "2026-11-01T08:00:00.000Z",
    );
    expect(
      taskDueInstant(anchors, { ...rule, anchorKey: "permit_decision" }, new Set(), defaults),
    ).toBeNull();
    expect(taskDueInstant(anchors, { ...rule, anchorKey: null }, new Set(), defaults)).toBeNull();
    expect(taskDueInstant(anchors, { ...rule, offsetDays: null }, new Set(), defaults)).toBeNull();
  });
});

describe("catchUpDue (UX-D17: passed due dates become due today)", () => {
  const at = (iso: string) => Date.parse(iso);

  it("moves a due date before today to today, keeping the wall-clock time", () => {
    // 20.11.2026 14:30 Berlin (CET) → 02.12.2026 14:30 Berlin.
    expect(catchUpDue(at("2026-11-20T13:30:00Z"), "2026-12-02")).toEqual({
      dueAt: at("2026-12-02T13:30:00Z"),
      caughtUp: true,
    });
  });

  it("leaves today and later alone, even a time earlier today (passed = day before today)", () => {
    const earlierToday = at("2026-12-02T05:00:00Z"); // 06:00 Berlin
    expect(catchUpDue(earlierToday, "2026-12-02")).toEqual({
      dueAt: earlierToday,
      caughtUp: false,
    });
    const later = at("2026-12-10T08:00:00Z");
    expect(catchUpDue(later, "2026-12-02")).toEqual({ dueAt: later, caughtUp: false });
  });

  it("uses the Berlin day, not UTC", () => {
    // 01.12.2026 23:30 UTC is already 02.12. in Berlin: due today, not passed.
    expect(catchUpDue(at("2026-12-01T23:30:00Z"), "2026-12-02").caughtUp).toBe(false);
    // 01.12.2026 22:30 UTC is 23:30 on 01.12. in Berlin: passed.
    expect(catchUpDue(at("2026-12-01T22:30:00Z"), "2026-12-02")).toEqual({
      dueAt: at("2026-12-02T22:30:00Z"),
      caughtUp: true,
    });
  });

  it("keeps the local time across a DST change", () => {
    // 20.03.2026 09:00 CET (08:00Z) → 30.03.2026 09:00 CEST (07:00Z).
    expect(catchUpDue(at("2026-03-20T08:00:00Z"), "2026-03-30").dueAt).toBe(
      at("2026-03-30T07:00:00Z"),
    );
    // 20.10.2026 09:00 CEST (07:00Z) → 26.10.2026 09:00 CET (08:00Z).
    expect(catchUpDue(at("2026-10-20T07:00:00Z"), "2026-10-26").dueAt).toBe(
      at("2026-10-26T08:00:00Z"),
    );
  });

  it("leaves a task without due date alone", () => {
    expect(catchUpDue(null, "2026-12-02")).toEqual({ dueAt: null, caughtUp: false });
  });

  it("recognises a task that was caught up on the day it was created", () => {
    const item = at("2026-11-20T08:00:00Z");
    expect(isCaughtUpDue(at("2026-12-02T08:00:00Z"), "2026-12-02", item)).toBe(true);
    expect(isCaughtUpDue(at("2026-12-02T09:00:00Z"), "2026-12-02", item)).toBe(false);
    expect(isCaughtUpDue(item, "2026-11-15", item)).toBe(false);
    expect(isCaughtUpDue(null, "2026-12-02", item)).toBe(false);
  });
});

describe("own due time (R26a)", () => {
  it("hasOwnDueTime is false for the company default and true otherwise", () => {
    const nine = dueInstantFor("2026-12-01", null, "09:00");
    const eight = dueInstantFor("2026-12-01", "08:00", "09:00");
    expect(hasOwnDueTime(nine, "09:00")).toBe(false);
    expect(hasOwnDueTime(nine, "09:00:00")).toBe(false);
    expect(hasOwnDueTime(eight, "09:00")).toBe(true);
    // Another company default: 09:00 is then a time of its own, 08:00 is not.
    expect(hasOwnDueTime(nine, "08:00")).toBe(true);
    expect(hasOwnDueTime(eight, "08:00:00")).toBe(false);
    // An unusable default counts as 09:00.
    expect(hasOwnDueTime(nine, "")).toBe(false);
  });

  it("reads the Berlin wall clock in summer, winter and on the DST days", () => {
    for (const day of ["2026-03-28", "2026-03-29", "2026-07-01", "2026-10-25", "2026-12-01"]) {
      expect(ownDueTime(dueInstantFor(day, "08:00", "09:00"), "09:00")).toBe("08:00");
      expect(ownDueTime(dueInstantFor(day, null, "09:00"), "09:00")).toBeNull();
    }
    // 07:00 UTC is 09:00 in summer (the default) but 08:00 in winter.
    expect(ownDueTime(new Date("2026-07-01T07:00:00.000Z"), "09:00")).toBeNull();
    expect(ownDueTime(new Date("2026-12-01T07:00:00.000Z"), "09:00")).toBe("08:00");
    expect(ownDueTime(null, "09:00")).toBeNull();
  });

  it("withDueTime changes the time and keeps the Berlin day", () => {
    const due = dueInstantFor("2026-12-01", null, "09:00");
    expect(withDueTime(due, "08:00", "09:00").toISOString()).toBe("2026-12-01T07:00:00.000Z");
    expect(withDueTime(due, "23:30", "09:00").toISOString()).toBe("2026-12-01T22:30:00.000Z");
    expect(withDueTime(due, "00:15", "09:00").toISOString()).toBe("2026-11-30T23:15:00.000Z");
    // null = back to the company default.
    const early = dueInstantFor("2026-12-01", "07:00", "09:00");
    expect(withDueTime(early, null, "09:00").toISOString()).toBe(due.toISOString());
    // A due instant just after midnight Berlin (still the day before in UTC) keeps its Berlin day.
    expect(withDueTime(new Date("2026-11-30T23:30:00.000Z"), "08:00", "09:00").toISOString()).toBe(
      "2026-12-01T07:00:00.000Z",
    );
    expect(() => withDueTime(due, "25:00", "09:00")).toThrow();
  });

  it("withDueTime keeps the local time on the days the clocks change", () => {
    const spring = dueInstantFor("2026-03-29", null, "09:00");
    expect(withDueTime(spring, "08:00", "09:00").toISOString()).toBe("2026-03-29T06:00:00.000Z");
    expect(withDueTime(spring, "01:30", "09:00").toISOString()).toBe("2026-03-29T00:30:00.000Z");
    const autumn = dueInstantFor("2026-10-25", null, "09:00");
    expect(withDueTime(autumn, "08:00", "09:00").toISOString()).toBe("2026-10-25T07:00:00.000Z");
    expect(withDueTime(autumn, "04:00", "09:00").toISOString()).toBe("2026-10-25T03:00:00.000Z");
    // The skipped hour (02:30 does not exist on 29 March) still lands on that day.
    const gap = withDueTime(spring, "02:30", "09:00");
    expect(businessDate(gap)).toBe("2026-03-29");
  });

  it("an own time survives a date move across a DST change (wall clock read, put on the new day)", () => {
    const before = dueInstantFor("2026-03-27", "08:00", "09:00"); // winter time
    const moved = dueInstantFor("2026-04-03", wallClockTime(before), "09:00"); // summer time
    expect(ownDueTime(moved, "09:00")).toBe("08:00");
    expect(moved.toISOString()).toBe("2026-04-03T06:00:00.000Z");
  });
});
