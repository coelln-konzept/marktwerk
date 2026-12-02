import { describe, expect, it } from "vitest";
import { isUuid, UUID_PATTERN } from "./uuid";

const V4 = "3f2b8c1e-9d4a-4f6b-8e2c-1a7d5b9c0e3f";

describe("isUuid", () => {
  it("accepts a v4 and a v7 UUID", () => {
    expect(isUuid(V4)).toBe(true);
    expect(isUuid("019adf3c-7e21-7c4a-9b5d-2f8e6a1c3d7b")).toBe(true);
  });

  it("ignores case", () => {
    expect(isUuid(V4.toUpperCase())).toBe(true);
  });

  it("rejects hyphens in the wrong places", () => {
    expect(isUuid("3f2b8c1e9-d4a-4f6b-8e2c-1a7d5b9c0e3f")).toBe(false);
    expect(isUuid("3f2b8c1e-9d4a4f6b-8e2c-1a7d-5b9c0e3f")).toBe(false);
  });

  it("rejects 36 hyphens and other 36-character strings", () => {
    expect(isUuid("-".repeat(36))).toBe(false);
    expect(isUuid("3f2b8c1e-9d4a-4f6b-8e2c-1a7d5b9c0e3g")).toBe(false);
  });

  it("rejects empty, padded and too long values", () => {
    expect(isUuid("")).toBe(false);
    expect(isUuid(` ${V4}`)).toBe(false);
    expect(isUuid(`${V4}0`)).toBe(false);
    expect(isUuid(`${V4}\n`)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isUuid(undefined)).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(42)).toBe(false);
    expect(isUuid([V4])).toBe(false);
    expect(isUuid({})).toBe(false);
  });

  it("exposes the shape for larger patterns", () => {
    expect(new RegExp(`^/x/(${UUID_PATTERN})$`).exec(`/x/${V4}`)?.[1]).toBe(V4);
    expect(new RegExp(`^${UUID_PATTERN}$`).test("-".repeat(36))).toBe(false);
  });
});
