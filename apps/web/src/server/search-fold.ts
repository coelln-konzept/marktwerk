import "server-only";
import { type SQL, sql } from "drizzle-orm";

/**
 * SQL twin of `foldText` (`lib/search-query.ts`): umlauts and accents lose their marks, the ASCII spellings
 * fold the same way and ß/ss become one s, so "koln", "koeln" and "Köln" all find "Köln" and "strasse" finds
 * "Straße". List pages that search like the palette use this on their columns and `foldText` (or `tokenize`)
 * on the query. A leaf module, so the list queries can use it without importing `search-core` (which imports
 * them); `search-core` re-exports it.
 */
export function foldSql(column: SQL | unknown): SQL {
  return sql`replace(regexp_replace(translate(lower(${column}), 'äöüßéèêáàâóòôíìîúùûç', 'aouseeeaaaoooiiiuuuc'), '([aou])e', '\\1', 'g'), 'ss', 's')`;
}
