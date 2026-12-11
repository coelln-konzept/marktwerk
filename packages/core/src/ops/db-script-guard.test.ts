import { describe, expect, it } from "vitest";
import { checkDbScriptTarget, normalizeDbHost, parseDbScriptAllowlist } from "./db-script-guard";

const SUPABASE =
  "postgresql://postgres.abc123:secret@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";
const NEON =
  "postgres://marktwerk_app:secret@ep-cool-feather-123.eu-central-1.aws.neon.tech/marktwerk?sslmode=verify-full";

function check(env: Record<string, string | undefined>) {
  return checkDbScriptTarget(env);
}

function reason(env: Record<string, string | undefined>): string {
  const result = check(env);
  if (result.ok) throw new Error(`expected a refusal, got ${result.target.label}`);
  return result.reason;
}

describe("normalizeDbHost", () => {
  it("lower-cases and strips IPv6 brackets", () => {
    expect(normalizeDbHost(" LocalHost ")).toBe("localhost");
    expect(normalizeDbHost("[::1]")).toBe("::1");
  });
});

describe("parseDbScriptAllowlist", () => {
  it("reads hosts and user@host entries, case-insensitive host", () => {
    expect(
      parseDbScriptAllowlist(" Db.Example.test , postgres.abc123@AWS-0.pooler.supabase.com,,"),
    ).toEqual([
      { host: "db.example.test", user: null },
      { host: "aws-0.pooler.supabase.com", user: "postgres.abc123" },
    ]);
  });

  it("is empty when unset", () => {
    expect(parseDbScriptAllowlist(undefined)).toEqual([]);
    expect(parseDbScriptAllowlist("")).toEqual([]);
  });

  it("accepts IPv6 addresses with and without brackets", () => {
    expect(parseDbScriptAllowlist("[fd00::5],fd00::6")).toEqual([
      { host: "fd00::5", user: null },
      { host: "fd00::6", user: null },
    ]);
  });

  it("refuses URLs, ports and an empty user", () => {
    expect(() => parseDbScriptAllowlist("postgres://db.example.test")).toThrow(/not a URL/);
    expect(() => parseDbScriptAllowlist("db.example.test:5432")).toThrow(/port/);
    expect(() => parseDbScriptAllowlist("[fd00::5]:5432")).toThrow(/port/);
    expect(() => parseDbScriptAllowlist("@db.example.test")).toThrow(/user/);
    expect(() => parseDbScriptAllowlist("user@")).toThrow(/host/);
  });
});

describe("checkDbScriptTarget", () => {
  it("allows local databases, with or without a port, both schemes", () => {
    for (const url of [
      "postgres://marktwerk:marktwerk@localhost:5432/marktwerk",
      "postgresql://marktwerk:marktwerk@localhost/marktwerk",
      "postgres://marktwerk:marktwerk@127.0.0.1:5433/marktwerk",
      "postgres://marktwerk:marktwerk@[::1]:5432/marktwerk",
      "postgres://marktwerk:marktwerk@LOCALHOST:5432/marktwerk",
    ]) {
      const result = check({ DATABASE_URL: url });
      expect(result.ok, url).toBe(true);
      if (result.ok) expect(result.target.local).toBe(true);
    }
  });

  it("allows a Unix socket given as ?host=", () => {
    const result = check({ DATABASE_URL: "postgres:///marktwerk?host=/var/run/postgresql" });
    expect(result.ok && result.target.local).toBe(true);
  });

  it("returns the URL to use, its label and user", () => {
    const result = check({ DATABASE_URL: "postgres://marktwerk:pw@localhost:5433/marktwerk" });
    expect(result).toEqual({
      ok: true,
      target: {
        url: "postgres://marktwerk:pw@localhost:5433/marktwerk",
        host: "localhost",
        user: "marktwerk",
        database: "marktwerk",
        local: true,
        label: "localhost/marktwerk",
      },
    });
  });

  it("prefers DATABASE_MIGRATION_URL and falls back to DATABASE_URL when it is empty", () => {
    const remote = check({
      DATABASE_URL: "postgres://u@localhost/a",
      DATABASE_MIGRATION_URL: NEON,
    });
    expect(remote.ok).toBe(false);
    const local = check({ DATABASE_URL: "postgres://u@localhost/a", DATABASE_MIGRATION_URL: "" });
    expect(local.ok && local.target.label).toBe("localhost/a");
  });

  it("refuses a missing, malformed or non-Postgres URL", () => {
    expect(reason({})).toMatch(/DATABASE_URL is not set/);
    expect(reason({ DATABASE_URL: "  " })).toMatch(/not set/);
    expect(reason({ DATABASE_URL: "localhost:5432/marktwerk" })).toMatch(/postgres:\/\//);
    expect(reason({ DATABASE_URL: "not a url" })).toMatch(/not a valid URL/);
    expect(reason({ DATABASE_URL: "mysql://u:p@localhost/db" })).toMatch(/postgres:\/\//);
    expect(reason({ DATABASE_URL: "postgres:///marktwerk" })).toMatch(/no host/);
  });

  it("refuses an unknown remote host and never prints the password", () => {
    const why = reason({ DATABASE_URL: SUPABASE });
    expect(why).toMatch(/postgres\.abc123@aws-0-eu-central-1\.pooler\.supabase\.com/);
    expect(why).toMatch(/DB_SCRIPT_ALLOWED_HOSTS/);
    expect(why).not.toMatch(/secret/);
  });

  it("refuses a remote host hidden in ?host=", () => {
    expect(reason({ DATABASE_URL: "postgres://u:p@localhost/db?host=prod.example.com" })).toMatch(
      /prod\.example\.com/,
    );
  });

  it("allows a remote host on the allowlist, port and case ignored", () => {
    const result = check({
      DATABASE_URL: NEON,
      DB_SCRIPT_ALLOWED_HOSTS: "EP-cool-feather-123.eu-central-1.aws.neon.tech",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.target.local).toBe(false);
      expect(result.target.label).toBe("ep-cool-feather-123.eu-central-1.aws.neon.tech/marktwerk");
    }
  });

  it("matches user@host entries on the user too (shared pooler hosts)", () => {
    const host = "aws-0-eu-central-1.pooler.supabase.com";
    expect(
      check({
        DATABASE_MIGRATION_URL: SUPABASE,
        DB_SCRIPT_ALLOWED_HOSTS: `postgres.abc123@${host}`,
      }).ok,
    ).toBe(true);
    expect(
      check({
        DATABASE_MIGRATION_URL: SUPABASE,
        DB_SCRIPT_ALLOWED_HOSTS: `postgres.zzz999@${host}`,
      }).ok,
    ).toBe(false);
  });

  it("allows a remote IPv6 host on the allowlist", () => {
    const url = "postgres://u:p@[FD00::5]:5432/db";
    expect(check({ DATABASE_URL: url }).ok).toBe(false);
    expect(check({ DATABASE_URL: url, DB_SCRIPT_ALLOWED_HOSTS: "[fd00::5]" }).ok).toBe(true);
  });

  it("does not match a host by suffix or prefix", () => {
    expect(check({ DATABASE_URL: NEON, DB_SCRIPT_ALLOWED_HOSTS: "aws.neon.tech" }).ok).toBe(false);
    expect(check({ DATABASE_URL: "postgres://u@localhost.evil.test/db" }).ok).toBe(false);
  });

  it("refuses everything with APP_ENV=production, local and allowlisted hosts included", () => {
    expect(reason({ APP_ENV: "production", DATABASE_URL: "postgres://u@localhost/db" })).toMatch(
      /production/,
    );
    expect(
      reason({
        APP_ENV: " production ",
        DATABASE_URL: NEON,
        DB_SCRIPT_ALLOWED_HOSTS: "ep-cool-feather-123.eu-central-1.aws.neon.tech",
      }),
    ).toMatch(/production/);
    expect(reason({ APP_ENV: "production" })).toMatch(/production/);
  });

  it("refuses an invalid APP_ENV or allowlist instead of guessing", () => {
    expect(reason({ APP_ENV: "prod", DATABASE_URL: "postgres://u@localhost/db" })).toMatch(
      /APP_ENV/,
    );
    expect(reason({ DATABASE_URL: NEON, DB_SCRIPT_ALLOWED_HOSTS: "db:5432" })).toMatch(/port/);
  });

  it("allows local and preview APP_ENV", () => {
    expect(check({ APP_ENV: "preview", DATABASE_URL: "postgres://u@localhost/db" }).ok).toBe(true);
    expect(check({ APP_ENV: "local", DATABASE_URL: "postgres://u@localhost/db" }).ok).toBe(true);
  });
});
