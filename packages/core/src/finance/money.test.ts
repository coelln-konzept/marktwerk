import { describe, expect, it } from "vitest";
import { MAX_COST_CENTS } from "../company/input";
import { MAX_PRICE_CENTS } from "../events/details";
import { MAX_MONEY_CENTS } from "./installments";
import { parseMoneyCents } from "./money";

describe("parseMoneyCents", () => {
  it.each([
    ["12", 1200],
    ["12,5", 1250],
    ["12,50", 1250],
    ["12,50 €", 1250],
    ["€ 2,50", 250],
    ["12.50", 1250],
    ["1.500", 150_000],
    ["1.234,56", 123_456],
    ["1.234,5", 123_450],
    ["15.000,00 €", 1_500_000],
    ["2.700", 270_000],
    ["0,01", 1],
    ["0", 0],
  ])("%s → %i cents", (input, cents) => {
    expect(parseMoneyCents(input, MAX_MONEY_CENTS)).toBe(cents);
  });

  it.each(["", "   ", "€", "abc", "12a", "-5", "-0,50", "+5", "12,345", "1,2,3", "1,234", "12,"])(
    "rejects %j",
    (input) => {
      expect(parseMoneyCents(input, MAX_MONEY_CENTS)).toBeNull();
    },
  );

  it("rejects amounts above the caller's limit, inclusive at the limit", () => {
    expect(parseMoneyCents("10.000", MAX_PRICE_CENTS)).toBe(MAX_PRICE_CENTS);
    expect(parseMoneyCents("10000,01", MAX_PRICE_CENTS)).toBeNull();
    expect(parseMoneyCents("1.000.000", MAX_COST_CENTS)).toBe(MAX_COST_CENTS);
    expect(parseMoneyCents("1.000.001", MAX_COST_CENTS)).toBeNull();
    expect(parseMoneyCents("2.000.000,00", MAX_MONEY_CENTS)).toBeNull();
  });

  it("reads a permit requirement's typische Gebühr with German thousands dots (decided 2026-12-02)", () => {
    expect(parseMoneyCents("1.500", MAX_MONEY_CENTS)).toBe(150_000);
    expect(parseMoneyCents("1.500,50 €", MAX_MONEY_CENTS)).toBe(150_050);
  });

  it("defaults to the payable limit", () => {
    expect(parseMoneyCents("25.000,00")).toBe(2_500_000);
    expect(parseMoneyCents("1.000.001")).toBeNull();
  });
});
