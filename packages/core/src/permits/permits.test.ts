import { describe, expect, it } from "vitest";
import {
  computeApplyBy,
  isMonthDay,
  marketSeasonPermitCovers,
  monthDayIn,
  starterItemPreselected,
} from "./coverage";
import { formatEventDateRangeDe, formatPermitDatesForClipboard } from "./date-list";
import {
  canTransitionPermit,
  eventPermitHealth,
  isAnswerOverdue,
  isPermitActionable,
  isPermitExpired,
  isPermitExpiring,
  isPermitHeld,
  isPermitOverdue,
  permitDateIssues,
  permitEndsBeforeEvent,
  splitPermitTransitions,
} from "./status";

describe("permit status & transitions", () => {
  it("allows clean 3-step transitions and not_required toggles", () => {
    expect(canTransitionPermit("open", "applied")).toBe(true);
    expect(canTransitionPermit("open", "granted")).toBe(true);
    expect(canTransitionPermit("open", "not_required")).toBe(true);
    expect(canTransitionPermit("applied", "granted")).toBe(true);
    expect(canTransitionPermit("applied", "open")).toBe(true);
    expect(canTransitionPermit("granted", "applied")).toBe(true);
    expect(canTransitionPermit("not_required", "open")).toBe(true);
    expect(canTransitionPermit("not_required", "granted")).toBe(false);
  });

  it("splits transitions into primary, secondary, and menu", () => {
    expect(splitPermitTransitions("open")).toEqual({
      primary: "applied",
      secondary: ["granted"],
      menu: ["not_required"],
    });
    expect(splitPermitTransitions("applied")).toEqual({
      primary: "granted",
      secondary: [],
      menu: ["open", "not_required"],
    });
    expect(splitPermitTransitions("granted")).toEqual({
      primary: null,
      secondary: [],
      menu: ["applied", "open"],
    });
    expect(splitPermitTransitions("not_required")).toEqual({
      primary: null,
      secondary: [],
      menu: ["open"],
    });
  });

  it("computes overdue, answer overdue, expiry, and actionability", () => {
    const today = "2027-03-10";
    expect(isPermitOverdue({ status: "open", applyBy: "2027-03-09" }, today)).toBe(true);
    expect(isPermitOverdue({ status: "open", applyBy: "2027-03-10" }, today)).toBe(false);
    expect(isAnswerOverdue({ status: "applied", expectedDecisionOn: "2027-03-09" }, today)).toBe(
      true,
    );
    expect(isPermitExpired({ status: "granted", validUntil: "2027-03-09" }, today)).toBe(true);
    expect(isPermitExpiring({ status: "granted", validUntil: "2027-04-01" }, today, 60)).toBe(true);
    expect(isPermitHeld({ status: "granted", validUntil: "2027-12-31" }, today, "2027-06-01")).toBe(
      true,
    );
    expect(
      permitEndsBeforeEvent({ status: "granted", validUntil: "2027-05-01" }, "2027-06-01"),
    ).toBe(true);
    expect(
      isPermitActionable(
        { status: "granted", validUntil: "2027-12-31", datesChangedAt: "2027-03-10T10:00:00Z" },
        today,
      ),
    ).toBe(true);
    expect(isPermitActionable({ status: "granted", validUntil: "2027-12-31" }, today)).toBe(false);
  });

  it("validates contradictory permit dates", () => {
    expect(
      permitDateIssues(
        {
          appliedAt: "2027-03-15",
          grantedAt: "2027-03-10",
          validFrom: "2027-05-01",
          validUntil: "2027-04-01",
        },
        "2027-03-12",
      ).map((i) => i.code),
    ).toEqual(["applied_in_future", "granted_before_applied", "invalid_period"]);
  });

  it("computes event permit health", () => {
    const today = "2027-03-01";
    expect(eventPermitHealth([], "2027-06-01", today)).toBeNull();
    expect(
      eventPermitHealth(
        [{ status: "granted", applyBy: null, validUntil: "2027-12-31" }],
        "2027-06-01",
        today,
      ),
    ).toBe("ok");
    expect(
      eventPermitHealth(
        [
          {
            status: "granted",
            applyBy: null,
            validUntil: "2027-12-31",
            datesChangedAt: new Date(),
          },
        ],
        "2027-06-01",
        today,
      ),
    ).toBe("warn");
    expect(
      eventPermitHealth(
        [{ status: "open", applyBy: "2027-02-01", validUntil: null }],
        "2027-06-01",
        today,
      ),
    ).toBe("critical");
  });
});

describe("permit coverage & starter defaults", () => {
  it("validates month-days and computes applyBy", () => {
    expect(isMonthDay("11-30")).toBe(true);
    expect(isMonthDay("02-31")).toBe(false);
    expect(monthDayIn(2027, "02-29")).toBe("2027-02-28");
    expect(computeApplyBy("2027-04-11", 180, null)).toBe("2026-10-13");
    expect(computeApplyBy("2027-04-11", 180, "11-30")).toBe("2026-11-30");
    expect(computeApplyBy("2027-12-10", 180, "11-30")).toBe("2027-11-30");
  });

  it("checks multi-year coverage and starter defaults", () => {
    expect(
      marketSeasonPermitCovers({ season: 2026, status: "granted", validUntil: "2029-12-31" }, 2027),
    ).toBe(true);
    expect(
      marketSeasonPermitCovers({ season: 2026, status: "granted", validUntil: "2026-12-31" }, 2027),
    ).toBe(false);
    expect(starterItemPreselected("all", "private")).toBe(true);
    expect(starterItemPreselected("municipal", "private")).toBe(false);
    expect(starterItemPreselected("private", "private")).toBe(true);
    expect(starterItemPreselected("none", "municipal")).toBe(false);
  });
});

describe("clipboard date formatter", () => {
  it("formats single-day and multi-day ranges cleanly in German", () => {
    expect(formatEventDateRangeDe({ startsOn: "2027-04-11", endsOn: "2027-04-11" })).toBe(
      "So, 11.04.2027",
    );
    expect(formatEventDateRangeDe({ startsOn: "2027-03-27", endsOn: "2027-03-29" })).toBe(
      "Sa–Mo, 27.–29.03.2027",
    );
    const bundle = formatPermitDatesForClipboard("Toiletten", 2027, [
      { marketName: "Altstadt", dates: [{ startsOn: "2027-03-27", endsOn: "2027-03-29" }] },
      { marketName: "Riehler Gürtel", dates: [{ startsOn: "2027-04-11", endsOn: "2027-04-11" }] },
    ]);
    expect(bundle).toContain("Toiletten (2027):");
    expect(bundle).toContain("Altstadt:\n  - Sa–Mo, 27.–29.03.2027");
    expect(bundle).toContain("Riehler Gürtel:\n  - So, 11.04.2027");
  });
});
