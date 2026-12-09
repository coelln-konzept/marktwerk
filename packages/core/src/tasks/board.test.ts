import { describe, expect, it } from "vitest";
import {
  compareCards,
  doneVisibleSince,
  dueAtForDate,
  dueness,
  isAfterEvent,
  sortColumnByDue,
} from "./board";

// Wednesday 2026-10-21 (KW 43).
const TODAY = "2026-10-21";

describe("dueness", () => {
  it("describes how far away the due date is", () => {
    expect(dueness(null, TODAY)).toEqual({ kind: "none" });
    expect(dueness("2026-10-19", TODAY)).toEqual({ kind: "overdue", days: 2 });
    expect(dueness("2026-10-21", TODAY)).toEqual({ kind: "today" });
    expect(dueness("2026-10-28", TODAY)).toEqual({ kind: "soon", days: 7 });
    expect(dueness("2026-10-29", TODAY)).toEqual({ kind: "later", days: 8 });
  });
});

describe("doneVisibleSince", () => {
  it("lists finished tasks for 14 days", () => {
    expect(doneVisibleSince("2026-10-21")).toBe("2026-10-07");
    expect(doneVisibleSince("2026-01-05")).toBe("2025-12-22");
  });
});

describe("dueAtForDate", () => {
  it("defaults to 09:00 Berlin time", () => {
    expect(dueAtForDate("2026-10-21", null).toISOString()).toBe("2026-10-21T07:00:00.000Z");
    expect(dueAtForDate("2026-12-01", null).toISOString()).toBe("2026-12-01T08:00:00.000Z");
  });

  it("keeps the wall-clock time of the previous due instant across DST", () => {
    const previous = new Date("2026-03-27T13:30:00Z"); // 14:30 CET
    expect(dueAtForDate("2026-03-30", previous).toISOString()).toBe("2026-03-30T12:30:00.000Z"); // 14:30 CEST
  });
});

describe("compareCards", () => {
  const card = (id: string, boardSort: number, dueAt: string | null, createdAt = "2026-01-01") => ({
    id,
    boardSort,
    dueAt: dueAt ? new Date(dueAt) : null,
    createdAt: new Date(createdAt),
  });
  it("orders by manual sort, then due date (undated last), then creation", () => {
    const list = [
      card("d", 0, null),
      card("c", 0, "2026-10-22T07:00:00Z"),
      card("b", 0, "2026-10-21T07:00:00Z", "2026-02-01"),
      card("a", 0, "2026-10-21T07:00:00Z", "2026-01-01"),
      card("z", -5, "2026-12-01T07:00:00Z"),
    ];
    expect(list.sort(compareCards).map((c) => c.id)).toEqual(["z", "a", "b", "c", "d"]);
  });
});

describe("isAfterEvent / sortColumnByDue", () => {
  it("flags tasks due after the last event day only", () => {
    expect(isAfterEvent("2026-10-26", "2026-10-25")).toBe(true);
    expect(isAfterEvent("2026-10-25", "2026-10-25")).toBe(false);
    expect(isAfterEvent(null, "2026-10-25")).toBe(false);
    expect(isAfterEvent("2026-10-26", null)).toBe(false);
  });
  it("sorts by due date, undated and follow-up tasks last, ties keep the template order", () => {
    const list = [
      { id: "post", dueOn: "2026-10-27" },
      { id: "none", dueOn: null },
      { id: "late", dueOn: "2026-10-24" },
      { id: "early-b", dueOn: "2026-10-22" },
      { id: "early-a", dueOn: "2026-10-22" },
    ];
    expect(sortColumnByDue(list, "2026-10-25").map((c) => c.id)).toEqual([
      "early-b",
      "early-a",
      "late",
      "none",
      "post",
    ]);
    // without an event end the follow-up flag does not apply
    expect(sortColumnByDue(list).map((c) => c.id)).toEqual([
      "early-b",
      "early-a",
      "late",
      "post",
      "none",
    ]);
    expect(list[0]?.id).toBe("post");
  });
});
