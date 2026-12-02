import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/server/db";

afterAll(async () => {
  await db.$client.end();
});

describe("migration 0017: times → Zeitplan", () => {
  it("leaves no helper function behind", async () => {
    const { rows } = await db.execute(
      sql`select 1 from pg_proc where proname = 'schedule_from_times'`,
    );
    expect(rows).toHaveLength(0);
  });
});
