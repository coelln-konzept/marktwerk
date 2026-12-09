/**
 * Parsing of what the office types into the Firma forms. Pure functions: a value that isn't usable gives null
 * (the form shows its error), an empty field is handled by the caller before it gets here.
 */

/**
 * A whole number as typed in Germany: "90000", "90.000", "90 000", "90.000 km" -> 90000. A dot only counts as a
 * thousands separator (groups of exactly three digits); decimals and signs are rejected.
 */
export function parseWholeNumber(input: string): number | null {
  const s = input.replace(/\s|km|kg/gi, "");
  if (!/^\d+$/.test(s) && !/^\d{1,3}(\.\d{3})+$/.test(s)) return null;
  const value = Number(s.replace(/\./g, ""));
  return Number.isSafeInteger(value) ? value : null;
}

/** Upper bound for what one completion may cost (1.000.000 €), well above the 10.000 € of event prices. */
export const MAX_COST_CENTS = 100_000_000;
