import type { THSort } from "@/components/ui/table";
import { hrefWith, param } from "@/lib/url";

export type SortDir = "asc" | "desc";

/**
 * Column sorting of an Archiv list, in the URL like the other lists (UX-055): `?sortierung=<key>` (left out for
 * the default column) and `&richtung=ab|auf` (left out when it is the column's own first direction). Dates and
 * seasons start newest first, names A–Z. A header click on the current column turns the direction around, on
 * another column it starts that column in its first direction. Sorting starts again on page 1.
 */
export function archiveSort<K extends string>(
  path: string,
  sp: Record<string, string | string[] | undefined>,
  {
    keys,
    fallback,
    newestFirst,
  }: {
    keys: readonly K[];
    /** The column the list is sorted by without `?sortierung=`. */
    fallback: K;
    /** Columns that start descending (dates, seasons). */
    newestFirst: readonly K[];
  },
): { key: K; dir: SortDir; sortBy: (key: K) => THSort; hidden: Record<string, string> } {
  const raw = param(sp.sortierung);
  const key = (keys as readonly string[]).includes(raw ?? "") ? (raw as K) : fallback;
  const first = (k: K): SortDir => (newestFirst.includes(k) ? "desc" : "asc");
  const richtung = param(sp.richtung);
  const dir: SortDir = richtung === "ab" ? "desc" : richtung === "auf" ? "asc" : first(key);
  const toParam = (k: K, d: SortDir) => (d === first(k) ? undefined : d === "desc" ? "ab" : "auf");
  const sortBy = (k: K): THSort => {
    const next: SortDir = k === key ? (dir === "asc" ? "desc" : "asc") : first(k);
    return {
      href: hrefWith(path, sp, {
        sortierung: k === fallback ? undefined : k,
        richtung: toParam(k, next),
        seite: undefined,
      }),
      dir: k === key ? dir : null,
    };
  };
  // For filter forms (a GET submit keeps only the form's fields).
  const hidden: Record<string, string> = {};
  if (key !== fallback) hidden.sortierung = key;
  const r = toParam(key, dir);
  if (r) hidden.richtung = r;
  return { key, dir, sortBy, hidden };
}
