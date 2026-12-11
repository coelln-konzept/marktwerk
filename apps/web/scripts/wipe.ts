/**
 * `pnpm db:wipe -- --yes`: empties all app data except logins (see wipe-app-data.ts), then `pnpm db:seed` loads
 * the synthetic dataset again as of today. Destructive: refuses to run without `--yes`, with `APP_ENV=production`
 * and against a remote database that is not on `DB_SCRIPT_ALLOWED_HOSTS` (db-script-guard.ts, Fahrplan AU33).
 */
import { createDb } from "@marktwerk/db";
import { requireDbScriptTarget } from "./db-script-guard";
import { wipeAppData } from "./wipe-app-data";

const { url, label: target } = requireDbScriptTarget("db:wipe");

if (!process.argv.includes("--yes")) {
  console.error(`Refusing to wipe ${target} without --yes (pnpm db:wipe -- --yes).`);
  process.exit(1);
}

const db = createDb(url);
const count = await wipeAppData(db);
console.log(`✓ wiped ${count} tables on ${target}; logins kept`);
await db.$client.end();
