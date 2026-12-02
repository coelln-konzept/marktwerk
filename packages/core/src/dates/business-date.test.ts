import { describe, expect, it } from "vitest";
import { businessDate } from "./business-date";

const at = (iso: string) => new Date(iso);

describe("businessDate", () => {
  it("uses the Berlin calendar day, not UTC", () => {
    expect(businessDate(at("2026-10-30T22:30:00Z"))).toBe("2026-10-30");
    expect(businessDate(at("2026-10-31T23:30:00Z"))).toBe("2026-11-01");
    // Summer time: UTC+2.
    expect(businessDate(at("2026-07-14T22:30:00Z"))).toBe("2026-07-15");
    expect(businessDate(at("2026-06-30T22:30:00Z"))).toBe("2026-07-01");
    expect(businessDate(at("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
  });

  // Last Sunday of March 2026 (29th): 02:00 CET → 03:00 CEST at 01:00 UTC.
  it.each([
    ["2026-03-28T22:59:00Z", "2026-03-28"], // 23:59 CET on the 28th
    ["2026-03-28T23:00:00Z", "2026-03-29"], // 00:00 CET on the 29th
    ["2026-03-28T23:30:00Z", "2026-03-29"],
    ["2026-03-29T00:59:00Z", "2026-03-29"], // 01:59 CET, just before the switch
    ["2026-03-29T01:00:00Z", "2026-03-29"], // 03:00 CEST, just after
    ["2026-03-29T21:59:00Z", "2026-03-29"], // 23:59 CEST on the 29th
    ["2026-03-29T22:00:00Z", "2026-03-30"], // 00:00 CEST on the 30th
  ])("spring forward: %s is %s in Berlin", (iso, day) => {
    expect(businessDate(at(iso))).toBe(day);
  });

  // Last Sunday of October 2026 (25th): 03:00 CEST → 02:00 CET at 01:00 UTC.
  it.each([
    ["2026-10-24T21:59:00Z", "2026-10-24"], // 23:59 CEST on the 24th
    ["2026-10-24T22:00:00Z", "2026-10-25"], // 00:00 CEST on the 25th
    ["2026-10-24T22:30:00Z", "2026-10-25"],
    ["2026-10-25T00:30:00Z", "2026-10-25"], // 02:30 CEST, first pass
    ["2026-10-25T01:30:00Z", "2026-10-25"], // 02:30 CET, second pass
    ["2026-10-25T22:59:00Z", "2026-10-25"], // 23:59 CET on the 25th
    ["2026-10-25T23:00:00Z", "2026-10-26"], // 00:00 CET on the 26th
  ])("fall back: %s is %s in Berlin", (iso, day) => {
    expect(businessDate(at(iso))).toBe(day);
  });

  it("takes another time zone", () => {
    expect(businessDate(at("2026-10-24T22:30:00Z"), "UTC")).toBe("2026-10-24");
    expect(businessDate(at("2026-10-24T22:30:00Z"), "Europe/Berlin")).toBe("2026-10-25");
  });
});
