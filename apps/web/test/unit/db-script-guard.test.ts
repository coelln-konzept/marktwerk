import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * `pnpm db:wipe` / `pnpm db:seed` refuse production and unknown hosts before they connect (Fahrplan AU33). The rules
 * are unit-tested in @marktwerk/core (ops/db-script-guard.test.ts); this runs the real scripts. The hosts below do not
 * exist (`.invalid`) and nothing listens on the local port, so a script that got past the guard would fail with a
 * connection error instead of the guard's message.
 */
const webDir = fileURLToPath(new URL("../..", import.meta.url));

function run(script: string, args: string[], env: Record<string, string>) {
  const result = spawnSync(process.execPath, ["--import", "tsx", `scripts/${script}`, ...args], {
    cwd: webDir,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      DATABASE_URL: "",
      DATABASE_MIGRATION_URL: "",
      APP_ENV: "",
      DB_SCRIPT_ALLOWED_HOSTS: "",
      SYNTHETIC_REFERENCE_DATE: "",
      ...env,
    },
  });
  return { status: result.status, stderr: result.stderr };
}

const REMOTE = "postgres://marktwerk:secret@db.prod.example.invalid:5432/marktwerk";
const LOCAL_NOTHING_LISTENS = "postgres://marktwerk:secret@127.0.0.1:1/marktwerk";

describe("db scripts refuse production and unknown hosts before connecting", () => {
  it("db:wipe -- --yes refuses a remote DATABASE_MIGRATION_URL that is not allowlisted", () => {
    const { status, stderr } = run("wipe.ts", ["--yes"], { DATABASE_MIGRATION_URL: REMOTE });
    expect(status).toBe(1);
    expect(stderr).toContain(
      "db:wipe refused: marktwerk@db.prod.example.invalid is not a local database",
    );
    expect(stderr).not.toContain("secret");
  }, 60_000);

  it("db:seed refuses APP_ENV=production even for a local database", () => {
    const { status, stderr } = run("seed-today.ts", [], {
      APP_ENV: "production",
      DATABASE_URL: LOCAL_NOTHING_LISTENS,
    });
    expect(status).toBe(1);
    expect(stderr).toContain("db:seed refused: APP_ENV is production");
    expect(stderr).not.toMatch(/ECONNREFUSED/);
  }, 60_000);

  it("db:seed refuses a remote DATABASE_URL, also with a reference date (no pre-check query)", () => {
    const { status, stderr } = run("seed-today.ts", [], {
      DATABASE_URL: REMOTE,
      SYNTHETIC_REFERENCE_DATE: "2026-11-13",
    });
    expect(status).toBe(1);
    expect(stderr).toContain("db:seed refused:");
    expect(stderr).not.toMatch(/ENOTFOUND|EAI_AGAIN/);
  }, 60_000);
});
