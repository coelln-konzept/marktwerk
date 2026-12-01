import { describe, expect, it } from "vitest";
import {
  canRejectPermit,
  canTransitionPermit,
  DISPLAY_STATE_SEVERITY,
  eventPermitHealth,
  isAnswerOverdue,
  isAnswerUnwatched,
  isOpenPermit,
  isRetiredPermitStatus,
  isUnfiled,
  livePermitStatus,
  OPEN_PERMIT_STATUSES,
  PERMIT_COVER_PREFERENCE,
  PERMIT_FLOW_STEPS,
  PERMIT_STATUSES,
  PERMIT_TRANSITIONS,
  permitCoverRank,
  permitDateIssues,
  permitDisplayState,
  RETIRED_PERMIT_STATUSES,
  splitPermitTransitions,
  UNFILED_PERMIT_STATUSES,
  WATCHED_PERMIT_STATUSES,
} from "./status";

describe("permit transitions", () => {
  it("follows Fehlt → Beantragt → Erteilt", () => {
    expect(PERMIT_FLOW_STEPS).toEqual(["not_started", "applied", "granted"]);
    expect(canTransitionPermit("not_started", "applied")).toBe(true);
    expect(canTransitionPermit("applied", "granted")).toBe(true);
    expect(canTransitionPermit("applied", "not_started")).toBe(true);
    expect(canTransitionPermit("not_required", "not_started")).toBe(true);
  });

  it("does not allow leaving superseded", () => {
    expect(PERMIT_TRANSITIONS.superseded).toEqual([]);
  });

  // 2026-12-01: "In Vorbereitung" merged into Fehlt, "Abgelehnt" is an action (rejected_on). The enum keeps the
  // values, but no transition may ever produce them again.
  it("never produces preparing or rejected", () => {
    for (const from of PERMIT_STATUSES) {
      for (const retired of RETIRED_PERMIT_STATUSES) {
        expect(PERMIT_TRANSITIONS[from]).not.toContain(retired);
        expect(canTransitionPermit(from, retired)).toBe(false);
      }
      const { primary, secondary, menu } = splitPermitTransitions(from);
      for (const to of [primary, ...secondary, ...menu])
        expect(to === null || !isRetiredPermitStatus(to)).toBe(true);
    }
    for (const list of [
      PERMIT_FLOW_STEPS,
      UNFILED_PERMIT_STATUSES,
      OPEN_PERMIT_STATUSES,
      WATCHED_PERMIT_STATUSES,
      PERMIT_COVER_PREFERENCE,
    ])
      for (const status of list) expect(isRetiredPermitStatus(status)).toBe(false);
  });

  it("reads a leftover retired value as Fehlt", () => {
    expect(livePermitStatus("preparing")).toBe("not_started");
    expect(livePermitStatus("rejected")).toBe("not_started");
    expect(livePermitStatus("applied")).toBe("applied");
    expect(isUnfiled("preparing")).toBe(true);
    expect(isUnfiled("rejected")).toBe(true);
    expect(permitCoverRank("rejected")).toBe(permitCoverRank("not_started"));
    expect(permitCoverRank("granted")).toBeLessThan(permitCoverRank("applied"));
    expect(permitCoverRank("superseded")).toBe(PERMIT_COVER_PREFERENCE.length);
  });

  it("rejects only a filed permit", () => {
    expect(canRejectPermit("applied")).toBe(true);
    for (const status of PERMIT_STATUSES.filter((s) => s !== "applied"))
      expect(canRejectPermit(status)).toBe(false);
  });

  it("never lists a status as its own successor", () => {
    for (const status of PERMIT_STATUSES) {
      expect(PERMIT_TRANSITIONS[status]).not.toContain(status);
    }
  });

  it("knows which statuses are still to be filed or open", () => {
    expect(isUnfiled("not_started")).toBe(true);
    expect(isUnfiled("applied")).toBe(false);
    expect(isOpenPermit("applied")).toBe(true);
    expect(isOpenPermit("granted")).toBe(false);
    expect(isOpenPermit("not_required")).toBe(false);
    expect(UNFILED_PERMIT_STATUSES).toEqual(["not_started"]);
    expect(WATCHED_PERMIT_STATUSES).toEqual(["not_started", "applied", "granted"]);
  });
});

describe("permitDisplayState", () => {
  const today = "2027-01-10";
  it("maps the plain statuses", () => {
    expect(permitDisplayState({ status: "not_started", validUntil: null }, today)).toBe("missing");
    expect(permitDisplayState({ status: "not_started", validUntil: null }, today)).toBe("missing");
    expect(permitDisplayState({ status: "applied", validUntil: null }, today)).toBe("applied");
    expect(permitDisplayState({ status: "rejected", validUntil: null }, today)).toBe("missing");
  });

  it("derives expiring and expired from the validity of a granted permit", () => {
    expect(permitDisplayState({ status: "granted", validUntil: null }, today)).toBe("granted");
    expect(permitDisplayState({ status: "granted", validUntil: "2027-12-31" }, today)).toBe(
      "granted",
    );
    expect(permitDisplayState({ status: "granted", validUntil: "2027-03-01" }, today)).toBe(
      "expiring",
    );
    expect(permitDisplayState({ status: "granted", validUntil: "2027-01-10" }, today)).toBe(
      "expiring",
    );
    expect(permitDisplayState({ status: "granted", validUntil: "2027-01-09" }, today)).toBe(
      "expired",
    );
  });
});

describe("splitPermitTransitions", () => {
  it("makes the nearest forward step primary and never a backward step", () => {
    expect(splitPermitTransitions("not_started")).toEqual({
      primary: "applied",
      secondary: ["granted"],
      menu: ["not_required"],
    });
    expect(splitPermitTransitions("applied")).toEqual({
      primary: "granted",
      secondary: [],
      menu: ["not_started", "not_required"],
    });
  });

  it("shows no next step after granted: going back and replacing wait in the menu", () => {
    expect(splitPermitTransitions("granted")).toEqual({
      primary: null,
      secondary: [],
      menu: ["applied", "superseded"],
    });
  });

  it("puts the way back of a not-required permit into the menu (Doch nötig)", () => {
    expect(splitPermitTransitions("not_required")).toEqual({
      primary: null,
      secondary: [],
      menu: ["not_started"],
    });
    expect(splitPermitTransitions("superseded")).toEqual({
      primary: null,
      secondary: [],
      menu: [],
    });
  });

  it("covers every allowed transition exactly once", () => {
    for (const status of PERMIT_STATUSES) {
      const { primary, secondary, menu } = splitPermitTransitions(status);
      const all = [...(primary ? [primary] : []), ...secondary, ...menu];
      expect([...all].sort()).toEqual([...PERMIT_TRANSITIONS[status]].sort());
    }
  });
});

describe("eventPermitHealth", () => {
  const today = "2027-03-01";
  const granted = { status: "granted", applyBy: null, validUntil: null, required: true } as const;

  it("is null without any permit and ok when all are granted", () => {
    expect(eventPermitHealth([], "2027-05-02", today)).toBeNull();
    expect(eventPermitHealth([granted, granted], "2027-05-02", today)).toBe("ok");
  });

  it("ignores permits an event does not need", () => {
    const open = {
      status: "not_started",
      applyBy: "2027-01-01",
      validUntil: null,
      required: false,
    } as const;
    expect(eventPermitHealth([granted, open], "2027-05-02", today)).toBe("ok");
    const notRequired = { ...granted, status: "not_required" } as const;
    expect(eventPermitHealth([notRequired], "2027-05-02", today)).toBe("ok");
  });

  it("warns while a permit can be acted on and the event is far away", () => {
    // Not filed, apply-by within the 30-day horizon.
    const due = {
      status: "not_started",
      applyBy: "2027-03-15",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([granted, due], "2027-05-02", today)).toBe("warn");
    // Apply-by is today (horizon starts here) and exactly 30 days out (inclusive).
    expect(eventPermitHealth([{ ...due, applyBy: today }], "2027-05-02", today)).toBe("warn");
    expect(eventPermitHealth([{ ...due, applyBy: "2027-03-31" }], "2027-05-02", today)).toBe(
      "warn",
    );
    // No apply-by date: nobody can say it is not due.
    expect(eventPermitHealth([{ ...due, applyBy: null }], "2027-05-02", today)).toBe("warn");
  });

  it("stays ok for permits that are not due yet or already filed", () => {
    const later = {
      status: "not_started",
      applyBy: "2027-04-01", // 31 days out: beyond the horizon
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([granted, later], "2027-06-12", today)).toBe("ok");
    expect(eventPermitHealth([later], "2027-06-12", today, "2027-06-12", 60)).toBe("warn");
    const applied = {
      status: "applied",
      applyBy: "2027-02-01",
      expectedDecisionOn: "2027-03-15",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([granted, applied], "2027-05-02", today)).toBe("ok");
    // Decision expected today: not past yet.
    expect(
      eventPermitHealth([{ ...applied, expectedDecisionOn: today }], "2027-05-02", today),
    ).toBe("ok");
    // Applied without a known decision date is just waiting too.
    expect(eventPermitHealth([{ ...applied, expectedDecisionOn: null }], "2027-05-02", today)).toBe(
      "ok",
    );
  });

  it("warns once the expected decision of an applied permit has passed", () => {
    const late = {
      status: "applied",
      applyBy: "2027-01-10",
      expectedDecisionOn: "2027-02-28",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([late], "2027-05-02", today)).toBe("warn");
  });

  it("is critical within 14 days of the market for anything not in hand, filed or not", () => {
    const applied = {
      status: "applied",
      applyBy: "2027-02-01",
      expectedDecisionOn: "2027-03-15",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([applied], "2027-03-15", today)).toBe("critical"); // day 14
    expect(eventPermitHealth([applied], "2027-03-16", today)).toBe("ok"); // day 15
    const later = {
      status: "not_started",
      applyBy: "2027-09-01",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([later], "2027-03-10", today)).toBe("critical");
  });

  it("counts the horizon in calendar days across the DST change", () => {
    const due = {
      status: "not_started",
      applyBy: "2026-11-24", // 30 days after 25.10.2026, the day Berlin leaves DST
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([due], "2027-04-10", "2026-10-25")).toBe("warn");
    expect(eventPermitHealth([{ ...due, applyBy: "2026-11-25" }], "2027-04-10", "2026-10-25")).toBe(
      "ok",
    );
  });

  it("is critical when an application is overdue, expired or the event is close", () => {
    const overdue = {
      status: "not_started",
      applyBy: "2027-02-01",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([overdue], "2027-05-02", today)).toBe("critical");
    const expired = {
      status: "granted",
      applyBy: null,
      validUntil: "2027-02-01",
      required: true,
    } as const;
    expect(eventPermitHealth([expired], "2027-05-02", today)).toBe("critical");
    const pending = {
      status: "not_started",
      applyBy: "2027-03-20",
      validUntil: null,
      required: true,
    } as const;
    expect(eventPermitHealth([pending], "2027-03-10", today)).toBe("critical");
  });

  it("is ok when the permit runs out after the event's last day, warns when it ends within a multi-day event, critical if it ends before the start", () => {
    const expiring = {
      status: "granted",
      applyBy: null,
      validUntil: "2027-04-15",
      required: true,
    } as const;
    expect(eventPermitHealth([expiring], "2027-04-10", today)).toBe("ok");
    expect(eventPermitHealth([expiring], "2027-04-14", today, "2027-04-16")).toBe("warn");
    expect(eventPermitHealth([expiring], "2027-05-02", today)).toBe("critical");
  });
});

describe("isAnswerOverdue", () => {
  const applied = (expectedDecisionOn: string | null) => ({
    status: "applied" as const,
    expectedDecisionOn,
  });

  it("is overdue from the day after the expected decision, not on the day itself", () => {
    expect(isAnswerOverdue(applied("2026-11-12"), "2026-11-13")).toBe(true);
    expect(isAnswerOverdue(applied("2026-11-13"), "2026-11-13")).toBe(false);
    expect(isAnswerOverdue(applied("2026-11-14"), "2026-11-13")).toBe(false);
  });

  it("works across month, year and leap-day boundaries and around the DST switches", () => {
    expect(isAnswerOverdue(applied("2026-12-31"), "2027-01-01")).toBe(true);
    expect(isAnswerOverdue(applied("2027-01-01"), "2026-12-31")).toBe(false);
    expect(isAnswerOverdue(applied("2028-02-29"), "2028-03-01")).toBe(true);
    expect(isAnswerOverdue(applied("2026-10-31"), "2026-11-01")).toBe(true);
    // Berlin calendar days: the 23 h / 25 h days count as one day each.
    expect(isAnswerOverdue(applied("2027-03-28"), "2027-03-28")).toBe(false);
    expect(isAnswerOverdue(applied("2027-03-28"), "2027-03-29")).toBe(true);
    expect(isAnswerOverdue(applied("2026-10-25"), "2026-10-26")).toBe(true);
  });

  it("never without an expected decision date", () => {
    expect(isAnswerOverdue(applied(null), "2026-11-13")).toBe(false);
    expect(isAnswerOverdue({ status: "applied" }, "2026-11-13")).toBe(false);
  });

  it("only while filed: every other status has its own state", () => {
    for (const status of PERMIT_STATUSES.filter((s) => s !== "applied"))
      expect(isAnswerOverdue({ status, expectedDecisionOn: "2026-01-01" }, "2026-11-13")).toBe(
        false,
      );
  });
});

describe("DISPLAY_STATE_SEVERITY", () => {
  it("puts 'Antwort überfällig' after 'Fehlt' and before everything waiting or held", () => {
    const worstFirst = Object.entries(DISPLAY_STATE_SEVERITY)
      .sort(([, a], [, b]) => a - b)
      .map(([state]) => state);
    expect(worstFirst).toEqual([
      "expired",
      "missing",
      "answer_overdue",
      "not_due",
      "applied",
      "expiring",
      "granted",
      "not_required",
      "past",
      "superseded",
    ]);
  });
});

describe("isAnswerUnwatched", () => {
  it("is true only for a filed permit without an expected decision", () => {
    expect(isAnswerUnwatched({ status: "applied", expectedDecisionOn: null })).toBe(true);
    expect(isAnswerUnwatched({ status: "applied" })).toBe(true);
    expect(isAnswerUnwatched({ status: "applied", expectedDecisionOn: "2027-01-15" })).toBe(false);
    expect(isAnswerUnwatched({ status: "granted", expectedDecisionOn: null })).toBe(false);
    expect(isAnswerUnwatched({ status: "not_started", expectedDecisionOn: null })).toBe(false);
  });
});

describe("permitDateIssues", () => {
  const today = "2026-11-13";

  it("accepts consistent and missing dates", () => {
    expect(permitDateIssues({}, today)).toEqual([]);
    expect(
      permitDateIssues(
        {
          appliedAt: "2026-11-02",
          expectedDecisionOn: "2026-11-02",
          grantedAt: "2026-11-13",
          validFrom: "2027-01-01",
          validUntil: "2027-01-01",
        },
        today,
      ),
    ).toEqual([]);
  });

  it("refuses a decision or grant before the application", () => {
    expect(
      permitDateIssues({ appliedAt: "2026-11-13", expectedDecisionOn: "2026-11-01" }, today),
    ).toEqual([{ code: "decision_before_applied", field: "expectedDecisionOn" }]);
    expect(permitDateIssues({ appliedAt: "2026-11-02", grantedAt: "2026-10-01" }, today)).toEqual([
      { code: "granted_before_applied", field: "grantedAt" },
    ]);
  });

  it("refuses an application or grant in the future and an inverted validity", () => {
    expect(permitDateIssues({ appliedAt: "2026-11-14" }, today)).toEqual([
      { code: "applied_in_future", field: "appliedAt" },
    ]);
    expect(permitDateIssues({ grantedAt: "2026-12-01" }, today)).toEqual([
      { code: "granted_in_future", field: "grantedAt" },
    ]);
    expect(permitDateIssues({ validFrom: "2027-02-01", validUntil: "2027-01-31" }, today)).toEqual([
      { code: "invalid_period", field: "validUntil" },
    ]);
  });

  it("checks only issues touching the changed fields when asked to", () => {
    const old = { appliedAt: "2026-11-13", expectedDecisionOn: "2026-11-01" };
    expect(permitDateIssues({ ...old, validUntil: "2027-12-31" }, today, ["validUntil"])).toEqual(
      [],
    );
    expect(permitDateIssues(old, today, ["expectedDecisionOn"])).toHaveLength(1);
    expect(permitDateIssues(old, today, ["appliedAt"])).toHaveLength(1);
  });
});
