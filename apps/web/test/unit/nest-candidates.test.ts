import type { TaskStatusKey } from "@marktwerk/core";
import { describe, expect, it } from "vitest";
import { nestProblemOf, parentCandidates } from "@/components/board/nesting";

/**
 * "Unteraufgabe von …" in the Checkliste row menu (SIM5, the non-drag path of drag-to-nest, ADR 0021): which
 * tasks the parent picker offers. The pick then goes through the same `setParent` action as a drop, whose service
 * path and undo are covered in test/integration/subtasks.test.ts.
 */

const EVENT = "event-1";
const t = (
  id: string,
  over: Partial<{
    title: string;
    dueOn: string | null;
    status: TaskStatusKey;
    parentId: string | null;
    eventId: string | null;
  }> = {},
) => ({
  id,
  title: over.title ?? id,
  dueOn: over.dueOn ?? null,
  status: over.status ?? "todo",
  parentId: over.parentId ?? null,
  eventId: over.eventId === undefined ? EVENT : over.eventId,
});

describe("parentCandidates (row menu → Unteraufgabe von …)", () => {
  it("offers the open tasks of the same event, soonest due first, undated last, then by title", () => {
    const task = t("x", { title: "Plakate" });
    const board = [
      t("x", { title: "Plakate" }),
      t("b", { title: "Werbung", dueOn: "2026-11-10" }),
      t("a", { title: "Amt", dueOn: "2026-11-01" }),
      t("u2", { title: "Zelt" }),
      t("u1", { title: "Aufbau" }),
      t("done", { title: "Fertig", status: "done" }),
      t("gone", { title: "Gelöscht", status: "cancelled" }),
      t("other", { title: "Woanders", eventId: "event-2" }),
    ];
    expect(parentCandidates(task, board, false).map((c) => c.id)).toEqual(["a", "b", "u1", "u2"]);
  });

  it("leaves out the current parent and offers the others, so a subtask can move", () => {
    const sub = t("s", { parentId: "a" });
    const board = [t("a"), t("b")];
    expect(parentCandidates(sub, board, false).map((c) => c.id)).toEqual(["b"]);
  });

  it("offers nothing for a task with subtasks of its own (one level only)", () => {
    expect(parentCandidates(t("x"), [t("a"), t("b")], true)).toEqual([]);
  });

  it("never offers a subtask as the parent", () => {
    const board = [t("a"), t("s", { parentId: "a" })];
    expect(parentCandidates(t("x"), board, false).map((c) => c.id)).toEqual(["a"]);
  });

  it("agrees with the drop rule for every candidate", () => {
    const task = t("x");
    const board = [t("a"), t("b", { status: "waiting_external" }), t("c", { status: "skipped" })];
    for (const c of parentCandidates(task, board, false)) {
      expect(nestProblemOf(task, c, false)).toBeNull();
    }
    // A finished task can go under a finished one (only an open task needs an open parent).
    const finished = t("y", { status: "done" });
    expect(parentCandidates(finished, board, false).map((c) => c.id)).toContain("c");
  });
});
