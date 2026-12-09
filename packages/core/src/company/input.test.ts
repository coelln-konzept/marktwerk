import { describe, expect, it } from "vitest";
import { parseWholeNumber } from "./input";

describe("parseWholeNumber", () => {
  it("reads plain and German-formatted whole numbers", () => {
    expect(parseWholeNumber("90000")).toBe(90_000);
    expect(parseWholeNumber("90.000")).toBe(90_000);
    expect(parseWholeNumber("1.234.567")).toBe(1_234_567);
    expect(parseWholeNumber(" 90 000 km ")).toBe(90_000);
    expect(parseWholeNumber("3500 kg")).toBe(3500);
    expect(parseWholeNumber("0")).toBe(0);
  });

  it("rejects decimals, signs, odd separators and text", () => {
    for (const bad of ["", "9,5", "9.5", "-5", "+5", "1.23", "1.2345", "abc", "12a"])
      expect(parseWholeNumber(bad)).toBeNull();
  });
});
