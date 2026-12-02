import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/**
 * TEST_DATABASE_URL from the root .env (e.g. when the local Postgres isn't on :5432), and nothing else of that
 * file: the tests must not pick up the developer's DATABASE_URL, mail or auth settings. A variable set in the
 * environment wins; without a root .env (CI) only the environment is used.
 */
function fromRootEnv(key: string): string | undefined {
  try {
    return parseEnv(readFileSync(new URL("../../../../.env", import.meta.url), "utf8"))[key];
  } catch {
    return undefined;
  }
}

/** Dedicated test database. Override with TEST_DATABASE_URL (the database name must end in `_test`). */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  fromRootEnv("TEST_DATABASE_URL") ??
  "postgres://marktwerk:marktwerk@localhost:5432/marktwerk_test";

export function assertTestDatabase(url: string) {
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!name.endsWith("_test"))
    throw new Error(
      `Refusing to run integration tests against "${name}": the name must end in _test`,
    );
  return name;
}
