/**
 * Month-day values of permit blueprints ("Antrag bis" each year, stored as `MM-DD`) shown and typed as the
 * German `DD.MM.`.
 */

/** `03-15` → `15.03.`; anything else is shown as stored. */
export function mdToGerman(md: string | null): string {
  if (!md) return "";
  const m = /^(\d{2})-(\d{2})$/.exec(md.trim());
  return m ? `${m[2]}.${m[1]}.` : md;
}

/** Accepts German `DD.MM.` (or `D.M.`) as well as `MM-DD` and normalizes to `MM-DD`; empty → null. */
export function germanToMd(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const de = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(s);
  if (de) {
    const day = de[1]?.padStart(2, "0");
    const month = de[2]?.padStart(2, "0");
    return `${month}-${day}`;
  }
  return s;
}
