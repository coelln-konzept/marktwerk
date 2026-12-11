/**
 * The one guard of `pnpm db:wipe` and `pnpm db:seed` (Fahrplan AU33): called first by wipe.ts, seed-today.ts and
 * seed.ts, before anything connects. Exits with code 1 for a production run (`APP_ENV=production`) or a remote
 * database that is not on `DB_SCRIPT_ALLOWED_HOSTS`. Rules: `checkDbScriptTarget` in @marktwerk/core.
 */
import { checkDbScriptTarget, type DbScriptTarget } from "@marktwerk/core";

export function requireDbScriptTarget(script: string): DbScriptTarget {
  const check = checkDbScriptTarget(process.env);
  if (!check.ok) {
    console.error(`${script} refused: ${check.reason}`);
    process.exit(1);
  }
  return check.target;
}
