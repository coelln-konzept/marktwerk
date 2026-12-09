/*
 * The one id check. Every record id is a UUID (8-4-4-4-12 hex digits). Ids arrive from URLs, form
 * fields and JSON; anything not shaped like a UUID is turned away before it reaches Postgres (which
 * would throw on a malformed `uuid` instead of finding nothing).
 */

/** The UUID shape as a regex source (lower-case hex), for embedding in larger patterns. */
export const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

const UUID = new RegExp(`^${UUID_PATTERN}$`, "i");

/** True if `value` is a string shaped like a UUID (8-4-4-4-12 hex digits, any case). */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
