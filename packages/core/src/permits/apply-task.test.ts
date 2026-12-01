import { describe, expect, it } from "vitest";
import { permitCoversSeveralEvents, permitTypesAppliedFor } from "./apply-task";
import { PERMIT_CADENCES } from "./status";

describe("permitCoversSeveralEvents", () => {
  it("is false for single-event permits and permits without a requirement", () => {
    expect(PERMIT_CADENCES.filter(permitCoversSeveralEvents)).toEqual([
      "per_season",
      "per_year",
      "multi_year",
      "standing",
    ]);
    expect(permitCoversSeveralEvents(null)).toBe(false);
    expect(permitCoversSeveralEvents(undefined)).toBe(false);
  });
});

describe("permitTypesAppliedFor", () => {
  const water = { permitId: "w1", permitType: "water" };
  const market = { permitId: "m1", permitType: "market_permit" };

  it("is empty without permits", () => {
    expect(permitTypesAppliedFor([], new Set(["w1"]))).toEqual(new Set());
  });

  it("names a type once each of its permits has an applying task", () => {
    expect(permitTypesAppliedFor([water, market], new Set(["w1"]))).toEqual(new Set(["water"]));
    expect(permitTypesAppliedFor([water, market], new Set())).toEqual(new Set());
  });

  it("a second permit of the type without a task keeps the type free", () => {
    const second = { permitId: "w2", permitType: "water" };
    expect(permitTypesAppliedFor([water, second], new Set(["w1"]))).toEqual(new Set());
    expect(permitTypesAppliedFor([water, second], new Set(["w1", "w2"]))).toEqual(
      new Set(["water"]),
    );
  });
});
