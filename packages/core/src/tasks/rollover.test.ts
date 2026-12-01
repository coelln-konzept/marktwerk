import { describe, expect, it } from "vitest";
import {
  ESCALATION_ROLLOVERS,
  escalationDedupeKey,
  isRolloverCandidate,
  isRolloverNoticeSuppressed,
  ROLLOVER_STATUSES,
  rolloverDedupeKey,
  shouldEscalate,
  shouldNotifyRollover,
} from "./rollover";

const TODAY = "2026-10-21";
const base = {
  status: "todo" as const,
  dueAt: new Date("2026-10-20T07:00:00Z"),
  lastRolledAt: null,
};

describe("isRolloverCandidate", () => {
  it("carries over open tasks whose due day has passed", () => {
    expect(isRolloverCandidate(base, TODAY)).toBe(true);
    for (const status of ["in_progress", "blocked"] as const)
      expect(isRolloverCandidate({ ...base, status }, TODAY)).toBe(true);
  });

  it("does not carry over a task waiting for somebody else (decision 2026-12-01)", () => {
    expect(ROLLOVER_STATUSES).not.toContain("waiting_external");
    expect(isRolloverCandidate({ ...base, status: "waiting_external" }, TODAY)).toBe(false);
  });

  it("leaves tasks due today or later alone", () => {
    expect(isRolloverCandidate({ ...base, dueAt: new Date("2026-10-21T07:00:00Z") }, TODAY)).toBe(
      false,
    );
    expect(isRolloverCandidate({ ...base, dueAt: new Date("2026-10-30T07:00:00Z") }, TODAY)).toBe(
      false,
    );
  });

  it("uses the Berlin day: due 00:30 today Berlin is not yet overdue", () => {
    expect(isRolloverCandidate({ ...base, dueAt: new Date("2026-10-20T22:30:00Z") }, TODAY)).toBe(
      false,
    );
    expect(isRolloverCandidate({ ...base, dueAt: new Date("2026-10-19T22:30:00Z") }, TODAY)).toBe(
      true,
    );
  });

  it("ignores finished tasks and tasks without a due date", () => {
    for (const status of ["done", "skipped", "cancelled"] as const)
      expect(isRolloverCandidate({ ...base, status }, TODAY)).toBe(false);
    expect(isRolloverCandidate({ ...base, dueAt: null }, TODAY)).toBe(false);
  });

  it("counts once per Berlin day, so a second run changes nothing", () => {
    // rolled at 00:05 Berlin today (= 22:05Z yesterday)
    expect(
      isRolloverCandidate({ ...base, lastRolledAt: new Date("2026-10-20T22:05:00Z") }, TODAY),
    ).toBe(false);
    // rolled yesterday → counts again today
    expect(
      isRolloverCandidate({ ...base, lastRolledAt: new Date("2026-10-19T22:05:00Z") }, TODAY),
    ).toBe(true);
  });
});

describe("notices", () => {
  it("tells the assignee once, on the first carry-over", () => {
    expect(shouldNotifyRollover(1)).toBe(true);
    for (const n of [0, 2, 3, 4, 10]) expect(shouldNotifyRollover(n)).toBe(false);
  });

  // due 2026-10-20 09:00 Berlin; a current event (ends after today)
  const subject = {
    source: "template",
    dueAt: new Date("2026-10-20T07:00:00Z"),
    snoozedUntil: null,
    eventEndsOn: "2026-11-14",
  };

  it("lets a plain overdue task notify, with or without an event", () => {
    expect(isRolloverNoticeSuppressed(subject, TODAY)).toBe(false);
    expect(isRolloverNoticeSuppressed({ ...subject, eventEndsOn: null }, TODAY)).toBe(false);
  });

  it("stays quiet for a permit's own task, like the deadline sweep (decision 2026-12-01)", () => {
    expect(isRolloverNoticeSuppressed({ ...subject, source: "permit" }, TODAY)).toBe(true);
    // Only the permit's own task: tasks from a permit's conditions or other sources still notify.
    for (const source of ["manual", "template", "permit_condition", "obligation"])
      expect(isRolloverNoticeSuppressed({ ...subject, source }, TODAY)).toBe(false);
  });

  it("stays quiet while the task is snoozed, and is back on the snooze date", () => {
    expect(isRolloverNoticeSuppressed({ ...subject, snoozedUntil: "2026-10-22" }, TODAY)).toBe(
      true,
    );
    expect(isRolloverNoticeSuppressed({ ...subject, snoozedUntil: TODAY }, TODAY)).toBe(false);
    expect(isRolloverNoticeSuppressed({ ...subject, snoozedUntil: "2026-10-19" }, TODAY)).toBe(
      false,
    );
  });

  it("stays quiet for leftovers of a market that ended more than 7 days ago", () => {
    // 7 days ago is still current, 8 days ago is past
    expect(isRolloverNoticeSuppressed({ ...subject, eventEndsOn: "2026-10-14" }, TODAY)).toBe(
      false,
    );
    expect(isRolloverNoticeSuppressed({ ...subject, eventEndsOn: "2026-10-13" }, TODAY)).toBe(true);
  });

  it("stays quiet once the task is more than 30 days overdue (Berlin days, across DST)", () => {
    // due 2026-09-21 (CEST), today 2026-10-21: exactly 30 days
    const thirty = { ...subject, dueAt: new Date("2026-09-21T07:00:00Z") };
    expect(isRolloverNoticeSuppressed(thirty, TODAY)).toBe(false);
    const thirtyOne = { ...subject, dueAt: new Date("2026-09-20T07:00:00Z") };
    expect(isRolloverNoticeSuppressed(thirtyOne, TODAY)).toBe(true);
    // over the October switch to CET: due 2026-10-01 00:30 Berlin (= 2026-09-30 22:30Z), today 2026-10-31
    const acrossDst = { ...subject, dueAt: new Date("2026-09-30T22:30:00Z") };
    expect(isRolloverNoticeSuppressed(acrossDst, "2026-10-31")).toBe(false);
    expect(isRolloverNoticeSuppressed(acrossDst, "2026-11-01")).toBe(true);
  });
});

describe("escalation", () => {
  it("tells the manager when the count reaches 3, not before and not every night after", () => {
    expect(ESCALATION_ROLLOVERS).toBe(3);
    expect(shouldEscalate(2)).toBe(false);
    expect(shouldEscalate(3)).toBe(true);
    expect(shouldEscalate(4)).toBe(false);
  });

  it("derives deterministic dedupe keys per task and count", () => {
    expect(rolloverDedupeKey("t1", 2)).toBe("task:t1:rolled-over:2");
    expect(escalationDedupeKey("t1", 3)).toBe("task:t1:escalated:3");
    expect(rolloverDedupeKey("t1", 2)).not.toBe(rolloverDedupeKey("t1", 3));
  });
});
