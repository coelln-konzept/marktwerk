import "server-only";
import { type InitialLetter, LETTERS } from "@marktwerk/core/text/letter";
import { isUuid } from "@marktwerk/core/text/uuid";
import { vendor } from "@marktwerk/db/schema";
import { and, asc, desc, eq, type SQL, sql } from "drizzle-orm";
import { escapeLike, foldText } from "@/lib/search-query";
import { db } from "../db";
import { foldSql } from "../search-fold";

/** Vendor categories as stored in `vendor.categories`; labels live in the `vendors` namespace. */
export const VENDOR_CATEGORIES = [
  "antik",
  "trödel",
  "kleidung",
  "bücher_medien",
  "haushalt",
  "kinder",
  "design_handmade",
  "food",
] as const;
export type VendorCategory = (typeof VENDOR_CATEGORIES)[number];

/** Rows per page; equal to the shared `<Pager>`'s `PAGE_SIZE`, which draws the page links. */
export const VENDOR_PAGE_SIZE = 50;

/** Sortable columns of the Aussteller list (`?sortierung=`, like Kontakte); the default is the name. */
export const VENDOR_SORTS = ["name", "ort", "stamm"] as const;
export type VendorSort = (typeof VENDOR_SORTS)[number];

export function isVendorSort(value: string | undefined): value is VendorSort {
  return (VENDOR_SORTS as readonly string[]).includes(value ?? "");
}

export type VendorFilters = {
  q?: string;
  category?: string;
  regular?: boolean;
  car?: boolean;
  /** A–Z selector (CF9-7): only vendors whose display name files under this letter. */
  letter?: InitialLetter;
};

/** Same folding as the command palette search (`foldText` / `foldSql`): "koln" finds "Köln", "muller" "Müller". */
function foldQuery(q: string): string {
  return escapeLike(foldText(q));
}

const LETTER_FROM = "äöüßéèêëáàâãåóòôõíìîïúùûýÿçñşŞšŠčČžŽśŚćĆğĞńŃłŁřŘťŤďĎňŇýÝźŹżŻąĄęĘőŐűŰ";
const LETTER_TO = "aouseeeeaaaaaooooiiiiuuuyycnsssscczzssccggnnllrrttddnnyyzzzzaaeeoouu";
/** Whitespace, quotes and brackets skipped before the first letter (as in core's `initialLetter`). */
const LETTER_LEADING = "^[\\s\"'„“”‚‘’«»‹›`´()\\[\\]]+";

/**
 * SQL twin of `initialLetter` in packages/core: skip leading whitespace, quotes and brackets, fold the first
 * character (umlauts, accents) and upper-case it; "A"–"Z" or "#". The vendor list is paged, so the letter
 * has to be decided in the database, not on a loaded page.
 */
function letterOf(column: unknown) {
  const first = sql`upper(translate(lower(substr(regexp_replace(${column}, ${LETTER_LEADING}, ''), 1, 1)), ${LETTER_FROM}, ${LETTER_TO}))`;
  return sql<string>`(case when ${first} ~ '^[A-Z]$' then ${first} else '#' end)`;
}

function whereFor(f: VendorFilters, withCategory = true, withLetter = true) {
  const parts = [];
  const q = f.q?.trim();
  if (q) {
    const like = `%${foldQuery(q)}%`;
    parts.push(
      sql`(${foldSql(vendor.displayName)} like ${like} or ${foldSql(sql`coalesce(${vendor.companyName}, '')`)} like ${like} or ${foldSql(sql`coalesce(${vendor.city}, '')`)} like ${like} or ${foldSql(sql`coalesce(${vendor.email}, '')`)} like ${like})`,
    );
  }
  if (withCategory && f.category) parts.push(sql`${f.category} = any(${vendor.categories})`);
  if (f.regular) parts.push(eq(vendor.isRegular, true));
  if (f.car) parts.push(eq(vendor.hasCar, true));
  if (withLetter && f.letter) parts.push(sql`${letterOf(vendor.displayName)} = ${f.letter}`);
  return and(...parts);
}

const listColumns = {
  id: vendor.id,
  displayName: vendor.displayName,
  companyName: vendor.companyName,
  kind: vendor.kind,
  categories: vendor.categories,
  city: vendor.city,
  defaultLengthCm: vendor.defaultLengthCm,
  hasCar: vendor.hasCar,
  carLengthCm: vendor.carLengthCm,
  isRegular: vendor.isRegular,
  regularSpot: vendor.regularSpot,
  newsletterConsent: vendor.newsletterConsent,
  createdOn: vendor.createdOn,
};

/**
 * The ORDER BY for a sort. Ties keep the name order. Ort: vendors without a town go last in both
 * directions, so a descending sort doesn't start with blanks. Stamm: ascending puts the
 * Stammaussteller first (by Stammplatz), descending the others.
 */
function orderFor(by: VendorSort, dir: "asc" | "desc"): SQL[] {
  const name = [asc(sql`lower(${vendor.displayName})`), asc(vendor.legacyId)];
  const way = dir === "desc" ? desc : asc;
  if (by === "ort") {
    const city = sql`nullif(btrim(${vendor.city}), '')`;
    return [asc(sql`${city} is null`), way(sql`lower(${city})`), ...name];
  }
  if (by === "stamm") {
    return [
      dir === "desc" ? asc(vendor.isRegular) : desc(vendor.isRegular),
      asc(sql`nullif(btrim(${vendor.regularSpot}), '') is null`),
      asc(sql`lower(${vendor.regularSpot})`),
      ...name,
    ];
  }
  return dir === "desc" ? [desc(sql`lower(${vendor.displayName})`), desc(vendor.legacyId)] : name;
}

/** One page of vendors in the chosen order (name by default), plus the total for the current filters. */
export async function listVendors(
  filters: VendorFilters,
  page: number,
  sort: { by: VendorSort; dir: "asc" | "desc" } = { by: "name", dir: "asc" },
) {
  const where = whereFor(filters);
  const [rows, [totalRow]] = await Promise.all([
    db
      .select(listColumns)
      .from(vendor)
      .where(where)
      .orderBy(...orderFor(sort.by, sort.dir))
      .limit(VENDOR_PAGE_SIZE)
      .offset((page - 1) * VENDOR_PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(vendor).where(where),
  ]);
  return { rows, total: totalRow?.n ?? 0 };
}

/** Counts per category for the chips: other filters apply, the category filter itself does not. */
export async function countByCategory(filters: VendorFilters) {
  const perCategory = Object.fromEntries(
    VENDOR_CATEGORIES.map((c) => [
      c,
      sql<number>`(count(*) filter (where ${c} = any(${vendor.categories})))::int`,
    ]),
  ) as Record<VendorCategory, SQL<number>>;
  const [row] = await db
    .select({ total: sql<number>`count(*)::int`, ...perCategory })
    .from(vendor)
    .where(whereFor(filters, false));
  const { total, ...byCategory } = row ?? { total: 0 };
  return {
    total: Number(total),
    byCategory: Object.fromEntries(
      Object.entries(byCategory).map(([k, v]) => [k, Number(v)]),
    ) as Record<string, number>,
  };
}

/**
 * The letters ("A"–"Z", "#") that have vendors under the other filters; the letter filter itself does not
 * apply, so the selector keeps showing where else one could go.
 */
export async function listVendorLetters(filters: VendorFilters): Promise<InitialLetter[]> {
  const letter = letterOf(vendor.displayName);
  const rows = await db
    .selectDistinct({ letter })
    .from(vendor)
    .where(whereFor(filters, true, false));
  const present = new Set(rows.map((r) => r.letter));
  return [...LETTERS, "#" as const].filter((l) => present.has(l));
}

/** Number of imported vendors, unfiltered (page header). */
export async function countVendors(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(vendor);
  return row?.n ?? 0;
}

export async function getVendor(id: string) {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(vendor).where(eq(vendor.id, id)).limit(1);
  return row ?? null;
}
