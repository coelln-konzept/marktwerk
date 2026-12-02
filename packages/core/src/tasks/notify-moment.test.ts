import { describe, expect, it } from "vitest";
import { checkNotifySetting } from "./notify-moment";

const created = new Date("2026-03-01T10:00:00Z");

describe("checkNotifySetting", () => {
  it("accepts no channels and no timing", () =>
    expect(checkNotifySetting({ channels: [], timing: null, at: null }, false)).toBeNull());
  it("rejects a timing without channels", () =>
    expect(checkNotifySetting({ channels: [], timing: "due_day", at: null }, true)).toBe(
      "unexpected_timing",
    ));
  it("needs a timing once a channel is ticked", () =>
    expect(checkNotifySetting({ channels: ["email"], timing: null, at: null }, true)).toBe(
      "timing_required",
    ));
  it("needs a moment for custom", () =>
    expect(checkNotifySetting({ channels: ["email"], timing: "custom", at: null }, true)).toBe(
      "at_required",
    ));
  it("needs a due date for relative timings", () =>
    expect(
      checkNotifySetting({ channels: ["whatsapp"], timing: "before_1d", at: null }, false),
    ).toBe("due_required"));
  it("allows on_create without a due date", () =>
    expect(
      checkNotifySetting({ channels: ["email"], timing: "on_create", at: null }, false),
    ).toBeNull());
  it("rejects an at-moment for on_create", () =>
    expect(
      checkNotifySetting({ channels: ["email"], timing: "on_create", at: created }, false),
    ).toBe("unexpected_timing"));
  it("rejects a timing with an at-moment when channels are empty", () =>
    expect(checkNotifySetting({ channels: [], timing: "custom", at: created }, false)).toBe(
      "unexpected_timing",
    ));
  it("rejects an at-moment on a relative timing even when due exists", () =>
    expect(
      checkNotifySetting({ channels: ["email"], timing: "before_3d", at: created }, true),
    ).toBe("unexpected_timing"));
  it("custom needs no due date", () =>
    expect(
      checkNotifySetting({ channels: ["email"], timing: "custom", at: created }, false),
    ).toBeNull());
});
