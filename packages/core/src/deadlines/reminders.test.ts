import { describe, expect, it } from "vitest";
import { dueState, isEscalationDue, reminderDedupeKey } from "./reminders";

const due = new Date("2026-11-08T09:00:00Z");
const hoursBefore = (h: number) => new Date(due.getTime() - h * 3_600_000);

describe("dueState", () => {
  it("is none when far away", () => {
    expect(dueState(due, hoursBefore(24 * 10), [3, 1])).toEqual({ kind: "none" });
  });

  it("picks the closest crossed threshold", () => {
    expect(dueState(due, hoursBefore(24 * 2), [3, 1])).toEqual({ kind: "due_soon", daysBefore: 3 });
    expect(dueState(due, hoursBefore(5), [3, 1])).toEqual({ kind: "due_soon", daysBefore: 1 });
  });

  it("is overdue from the Berlin day after the due day on", () => {
    // due 2026-11-08 10:00 Berlin; the next Berlin day starts 2026-11-08T23:00Z
    expect(dueState(due, new Date("2026-11-08T23:00:00Z"), [3, 1])).toEqual({ kind: "overdue" });
  });

  it("is not overdue later on the due day itself (AU17)", () => {
    // due today 09:00 Berlin, checked at 09:07
    const nine = new Date("2026-11-08T08:00:00Z");
    const sevenPast = new Date("2026-11-08T08:07:00Z");
    expect(dueState(nine, sevenPast, [3, 1])).toEqual({ kind: "due_soon", daysBefore: 1 });
    // last minute of the Berlin day
    expect(dueState(nine, new Date("2026-11-08T22:59:00Z"), [3, 1])).toEqual({
      kind: "due_soon",
      daysBefore: 1,
    });
    expect(dueState(nine, sevenPast, [])).toEqual({ kind: "none" });
  });

  it("uses the Berlin day across DST (summer time, UTC+2)", () => {
    const summer = new Date("2026-07-10T21:30:00Z"); // 23:30 Berlin, 10.07.
    expect(dueState(summer, new Date("2026-07-10T21:45:00Z"), [1]).kind).toBe("due_soon");
    expect(dueState(summer, new Date("2026-07-10T22:00:00Z"), [1])).toEqual({ kind: "overdue" }); // 00:00, 11.07.
  });

  it("is never overdue for a waiting task", () => {
    expect(dueState(due, new Date("2026-11-12T09:00:00Z"), [3, 1], { waiting: true })).toEqual({
      kind: "none",
    });
    expect(dueState(due, hoursBefore(5), [3, 1], { waiting: true })).toEqual({
      kind: "due_soon",
      daysBefore: 1,
    });
  });
});

describe("isEscalationDue", () => {
  it("needs a full day past the due instant and a later Berlin day", () => {
    expect(isEscalationDue(due, new Date("2026-11-09T08:59:00Z"))).toBe(false);
    expect(isEscalationDue(due, new Date("2026-11-09T09:00:00Z"))).toBe(true);
  });

  it("does not escalate on the due day itself on a 25-hour day (DST end)", () => {
    // 25.10.2026 has 25 hours in Berlin; due 00:00 Berlin (24.10. 22:00Z), 24 h later is still 25.10. 23:00
    const midnight = new Date("2026-10-24T22:00:00Z");
    expect(isEscalationDue(midnight, new Date("2026-10-25T22:00:00Z"))).toBe(false);
    expect(isEscalationDue(midnight, new Date("2026-10-25T23:00:00Z"))).toBe(true);
  });
});

describe("reminderDedupeKey", () => {
  it("changes when the deadline moves", () => {
    const state = { kind: "due_soon", daysBefore: 3 } as const;
    const a = reminderDedupeKey("task", "t1", state, due);
    const b = reminderDedupeKey("task", "t1", state, new Date("2026-11-15T09:00:00Z"));
    expect(a).toBe("task:t1:due-3d:2026-11-08T09:00:00.000Z");
    expect(a).not.toBe(b);
  });
});
