import { describe, expect, it } from "vitest";
import { checkItemTree } from "./subtasks";
import {
  applyItemDiff,
  changedItemFields,
  type DiffItem,
  diffTemplateItems,
  itemDiffSize,
} from "./template-diff";

const item = (stableKey: string, patch: Partial<DiffItem> = {}): DiffItem => ({
  stableKey,
  title: `Aufgabe ${stableKey}`,
  description: null,
  phase: "pre",
  category: "general",
  anchorKey: "event_day",
  offsetDays: -7,
  dayMode: "calendar",
  dueTime: null,
  dutyRoleId: null,
  priority: "normal",
  estimateMinutes: 15,
  requiresPhoto: false,
  requiresNote: false,
  requiresAttachment: false,
  isKey: false,
  permitType: null,
  contactRole: null,
  approverDutyRoleId: null,
  parentKey: null,
  ownDue: false,
  condition: null,
  ...patch,
});

const keys = (list: { stableKey: string }[]) => list.map((i) => i.stableKey);

describe("changedItemFields", () => {
  it("names the differing fields and treats undefined contact role and condition key order as equal", () => {
    expect(changedItemFields(item("a"), item("a", { offsetDays: -10, title: "X" }))).toEqual([
      "title",
      "offsetDays",
    ]);
    expect(changedItemFields(item("a", { contactRole: undefined }), item("a"))).toEqual([]);
    expect(
      changedItemFields(
        item("a", { condition: { eventTypeKeys: ["flea"], venueIds: ["v"] } }),
        item("a", { condition: { venueIds: ["v"], eventTypeKeys: ["flea"] } }),
      ),
    ).toEqual([]);
  });
});

describe("diffTemplateItems", () => {
  const base = [item("a"), item("b"), item("c"), item("d")];

  it("adds items new in the source", () => {
    const diff = diffTemplateItems(base, [...base, item("e")], base);
    expect(keys(diff.add)).toEqual(["e"]);
    expect(diff.same).toBe(4);
    expect(itemDiffSize(diff)).toBe(1);
  });

  it("updates items changed only in the source", () => {
    const source = [item("a", { offsetDays: -14 }), item("b"), item("c"), item("d")];
    const diff = diffTemplateItems(base, source, base);
    expect(diff.update).toEqual([{ item: source[0], current: base[0], fields: ["offsetDays"] }]);
    expect(diff.conflict).toEqual([]);
  });

  it("keeps items changed in both (conflict) and the target's own changes", () => {
    const source = [item("a", { offsetDays: -14 }), item("b"), item("c"), item("d")];
    const target = [
      item("a", { title: "Im Markt" }),
      item("b", { priority: "high" }),
      item("c"),
      item("d"),
    ];
    const diff = diffTemplateItems(base, source, target);
    expect(diff.update).toEqual([]);
    expect(diff.conflict).toEqual([{ key: "a", title: "Im Markt", reason: "changed_both" }]);
    // b changed only in the market: nothing to do.
    expect(diff.same).toBe(3);
  });

  it("treats the same change on both sides as nothing to do", () => {
    const changed = item("a", { offsetDays: -14 });
    const diff = diffTemplateItems(base, [changed, ...base.slice(1)], [changed, ...base.slice(1)]);
    expect(itemDiffSize(diff)).toBe(0);
    expect(diff.conflict).toEqual([]);
  });

  it("offers removals of untouched items and keeps edited ones", () => {
    const source = [item("a"), item("b")];
    const target = [
      item("a"),
      item("b"),
      item("c"),
      item("d", { title: "Eigene Fassung" }),
      item("own"),
    ];
    const diff = diffTemplateItems(base, source, target);
    expect(keys(diff.remove)).toEqual(["c"]);
    expect(diff.conflict).toEqual([
      { key: "d", title: "Eigene Fassung", reason: "changed_in_target" },
    ]);
  });

  it("leaves an item the target deleted alone, and reports it when the source changed it", () => {
    const target = [item("a"), item("b"), item("c")];
    expect(itemDiffSize(diffTemplateItems(base, base, target))).toBe(0);
    const source = [item("a"), item("b"), item("c"), item("d", { offsetDays: 1 })];
    expect(diffTemplateItems(base, source, target).conflict).toEqual([
      { key: "d", title: "Aufgabe d", reason: "removed_in_target" },
    ]);
  });

  it("with a null base: differing items are kept, new ones added, nothing removed", () => {
    const source = [item("a", { offsetDays: -14 }), item("b"), item("new")];
    const target = [item("a"), item("b"), item("own")];
    const diff = diffTemplateItems(null, source, target);
    expect(keys(diff.add)).toEqual(["new"]);
    expect(diff.update).toEqual([]);
    expect(diff.remove).toEqual([]);
    expect(diff.conflict).toEqual([{ key: "a", title: "Aufgabe a", reason: "changed_both" }]);
    expect(diff.same).toBe(1);
  });

  it("adds a child with its new parent, and holds back one whose parent the target deleted", () => {
    const withParent = [...base, item("p"), item("p1", { parentKey: "p" })];
    const diff = diffTemplateItems(base, withParent, base);
    expect(keys(diff.add)).toEqual(["p", "p1"]);

    const source = [...base, item("d1", { parentKey: "d" })];
    const target = [item("a"), item("b"), item("c")];
    const held = diffTemplateItems(base, source, target);
    expect(held.add).toEqual([]);
    expect(held.conflict).toEqual([{ key: "d1", title: "Aufgabe d1", reason: "parent_missing" }]);
  });
});

describe("applyItemDiff", () => {
  const base = [item("a"), item("b"), item("c"), item("c1", { parentKey: "c" })];

  it("applies updates in place, places adds after their source neighbour, removes only picked keys", () => {
    const source = [item("a"), item("new"), item("b", { title: "B neu" })];
    const target = [item("own"), item("a"), item("b"), item("c"), item("c1", { parentKey: "c" })];
    const diff = diffTemplateItems(base, source, target);
    expect(keys(diff.remove)).toEqual(["c", "c1"]);

    const kept = applyItemDiff(source, target, diff, []);
    expect(keys(kept)).toEqual(["own", "a", "new", "b", "c", "c1"]);
    expect(kept.find((i) => i.stableKey === "b")?.title).toBe("B neu");

    // Removing the parent takes its child along; unknown keys are ignored.
    const removed = applyItemDiff(source, target, diff, ["c", "own"]);
    expect(keys(removed)).toEqual(["own", "a", "new", "b"]);
    expect(checkItemTree(removed)).toEqual([]);
  });

  it("puts an item without a preceding neighbour first", () => {
    const source = [item("first"), item("a")];
    const diff = diffTemplateItems([item("a")], source, [item("a")]);
    expect(keys(applyItemDiff(source, [item("a")], diff, []))).toEqual(["first", "a"]);
  });
});
