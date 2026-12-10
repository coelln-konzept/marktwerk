import { describe, expect, it } from "vitest";
import { isLockedArea, lockedAreaRewrites } from "@/lib/modules";

/** Hidden modules lead to the one "noch nicht freigeschaltet" page (UX-D7). */
describe("locked areas", () => {
  it("locks /aussteller and its sub-routes while booking is hidden (SIM1)", () => {
    const rewrites = lockedAreaRewrites({ booking: true });
    expect(rewrites).toContainEqual({
      source: "/aussteller",
      destination: "/nicht-freigeschaltet/aussteller",
    });
    expect(rewrites).toContainEqual({
      source: "/aussteller/:path*",
      destination: "/nicht-freigeschaltet/aussteller",
    });
    expect(isLockedArea("aussteller", { booking: true })).toBe(true);
  });

  it("opens /aussteller again once booking is visible", () => {
    const rewrites = lockedAreaRewrites({ booking: false });
    expect(rewrites.some((r) => r.source.startsWith("/aussteller"))).toBe(false);
    expect(isLockedArea("aussteller", { booking: false })).toBe(false);
  });
});
