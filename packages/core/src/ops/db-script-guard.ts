import { parseAppEnv } from "../mail/fence";

/**
 * Safety lock of the destructive database scripts `pnpm db:wipe` and `pnpm db:seed` (Fahrplan AU33). They run only
 * against a local database, or against a remote one that is named in `DB_SCRIPT_ALLOWED_HOSTS` (the deployed dev
 * database, a branch environment), and never with `APP_ENV=production`. The scripts check this before they connect.
 *
 * `DB_SCRIPT_ALLOWED_HOSTS`: comma-separated entries `host` or `user@host` (no scheme, no port, case-insensitive host).
 * Use `user@host` for a pooler host that many databases share (Supabase: `postgres.<project-ref>@aws-0-….pooler.supabase.com`):
 * there the host alone does not say which database it is.
 */

/** Hosts that are always this machine. */
export const LOCAL_DB_HOSTS = ["localhost", "127.0.0.1", "::1"] as const;

const PROTOCOLS = ["postgres:", "postgresql:"];

export type AllowedDbHost = { host: string; user: string | null };

export type DbScriptTarget = {
  /** The connection string the script must use (`DATABASE_MIGRATION_URL`, else `DATABASE_URL`). */
  url: string;
  /** Lower case, IPv6 without brackets; a socket directory for a Unix socket. */
  host: string;
  user: string;
  database: string;
  local: boolean;
  /** `host/database`, safe to print (no password). */
  label: string;
};

export type DbScriptCheck = { ok: true; target: DbScriptTarget } | { ok: false; reason: string };

/** `LocalHost` → `localhost`, `[::1]` → `::1`. */
export function normalizeDbHost(host: string): string {
  const h = host.trim().toLowerCase();
  return h.startsWith("[") && h.endsWith("]") ? h.slice(1, -1) : h;
}

/** Parses `DB_SCRIPT_ALLOWED_HOSTS`. Throws on an entry that is a URL, has a port or is empty around its `@`. */
export function parseDbScriptAllowlist(value: string | undefined): AllowedDbHost[] {
  const entries = (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return entries.map((entry) => {
    const invalid = (why: string) => new Error(`DB_SCRIPT_ALLOWED_HOSTS: "${entry}" ${why}`);
    if (entry.includes("/")) throw invalid("must be a host name, not a URL");
    const at = entry.lastIndexOf("@");
    const user = at >= 0 ? entry.slice(0, at) : null;
    const rawHost = entry.slice(at + 1);
    if (user === "") throw invalid("has no user before the @");
    const bracketed = rawHost.startsWith("[");
    // One colon outside brackets is `host:port`; two or more is a bare IPv6 address.
    if (!bracketed && rawHost.split(":").length === 2) throw invalid("must not contain a port");
    if (bracketed && !rawHost.endsWith("]")) throw invalid("must not contain a port");
    const host = normalizeDbHost(rawHost);
    if (host === "" || /\s/.test(host)) throw invalid("has no valid host");
    return { host, user };
  });
}

function matches(allowlist: readonly AllowedDbHost[], host: string, user: string): boolean {
  return allowlist.some(
    (entry) => entry.host === host && (entry.user === null || entry.user === user),
  );
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Decides whether `pnpm db:wipe` / `pnpm db:seed` may run with these environment variables. Pure: reads only `env`,
 * connects nowhere. A refusal reason never contains the password.
 */
export function checkDbScriptTarget(
  env: Readonly<Record<string, string | undefined>>,
): DbScriptCheck {
  const refuse = (reason: string): DbScriptCheck => ({ ok: false, reason });

  let appEnv: ReturnType<typeof parseAppEnv>;
  try {
    appEnv = parseAppEnv(env.APP_ENV);
  } catch (error) {
    return refuse((error as Error).message);
  }
  if (appEnv === "production")
    return refuse("APP_ENV is production: wipe and seed never run against a production database.");

  const url = env.DATABASE_MIGRATION_URL?.trim() || env.DATABASE_URL?.trim();
  if (!url) return refuse("DATABASE_URL is not set (nor DATABASE_MIGRATION_URL).");

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse("The database URL is not a valid URL.");
  }
  if (!PROTOCOLS.includes(parsed.protocol))
    return refuse(
      `The database URL must start with postgres:// or postgresql:// (got ${parsed.protocol}//).`,
    );

  // node-postgres lets a `?host=` parameter override the host part of the URL; a value starting with / is a socket.
  const hostParam = parsed.searchParams.get("host");
  const rawHost = hostParam ?? parsed.hostname;
  if (!rawHost.trim()) return refuse("The database URL names no host.");
  const socket = rawHost.startsWith("/");
  const host = socket ? rawHost : normalizeDbHost(rawHost);
  const user = decode(parsed.username);
  const database = decode(parsed.pathname.replace(/^\//, ""));
  const local = socket || (LOCAL_DB_HOSTS as readonly string[]).includes(host);
  const target: DbScriptTarget = { url, host, user, database, local, label: `${host}/${database}` };
  if (local) return { ok: true, target };

  let allowlist: AllowedDbHost[];
  try {
    allowlist = parseDbScriptAllowlist(env.DB_SCRIPT_ALLOWED_HOSTS);
  } catch (error) {
    return refuse((error as Error).message);
  }
  if (matches(allowlist, host, user)) return { ok: true, target };
  const who = user ? `${user}@${host}` : host;
  return refuse(
    `${who} is not a local database and not in DB_SCRIPT_ALLOWED_HOSTS. Only if it is a dev or preview ` +
      `database: allow it with DB_SCRIPT_ALLOWED_HOSTS=${who} (see docs/development/setup.md).`,
  );
}
