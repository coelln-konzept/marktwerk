import { randomUUID } from "node:crypto";
import { account, rateLimit, user } from "@marktwerk/db/schema";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { resetDatabase } from "../helpers/fixtures";

// The throttle is off outside production builds; switch it on before env.ts is first read.
vi.hoisted(() => {
  process.env.AUTH_RATE_LIMIT = "on";
});

const { auth, SIGN_IN_RATE_LIMIT } = await import("@/server/auth");

const EMAIL = "throttle@test.local";
const PASSWORD = "a-long-test-password";

/** A sign-in through the HTTP handler, like the login form (`auth.api` calls skip the rate limiter). */
function signIn(ip: string, password: string) {
  return auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ email: EMAIL, password }),
    }),
  );
}

const counterOf = async (ip: string) =>
  (
    await db
      .select()
      .from(rateLimit)
      .where(eq(rateLimit.key, `${ip}|/sign-in/email`))
  )[0];

beforeEach(async () => {
  await resetDatabase();
  const id = randomUUID();
  await db.insert(user).values({ id, name: "Throttle", email: EMAIL, emailVerified: true });
  await db.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(PASSWORD),
  });
});

afterAll(async () => {
  await db.$client.end();
});

describe("login rate limit (step 66)", () => {
  it("throttles 20 wrong passwords in a row from one IP after the 10th", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++)
      statuses.push((await signIn("203.0.113.7", "wrong-password")).status);
    expect(SIGN_IN_RATE_LIMIT.max).toBe(10);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual(Array(10).fill(429));

    // Even the right password waits now, and the answer says for how long.
    const blocked = await signIn("203.0.113.7", PASSWORD);
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get("X-Retry-After"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(SIGN_IN_RATE_LIMIT.window);
  });

  it("counts per client IP", async () => {
    for (let i = 0; i < 11; i++) await signIn("203.0.113.7", "wrong-password");
    expect((await signIn("203.0.113.7", PASSWORD)).status).toBe(429);
    expect((await signIn("198.51.100.4", PASSWORD)).status).toBe(200);
  });

  it("keeps the counter in Postgres, so every server instance sees it", async () => {
    for (let i = 0; i < 11; i++) await signIn("203.0.113.7", "wrong-password");
    expect(await counterOf("203.0.113.7")).toMatchObject({ count: 10 });

    // Another instance (or this one after a cold start) reads the same row: once the window has passed, the
    // IP may try again.
    await db
      .update(rateLimit)
      .set({ lastRequest: Date.now() - (SIGN_IN_RATE_LIMIT.window + 1) * 1000 })
      .where(eq(rateLimit.key, "203.0.113.7|/sign-in/email"));
    expect((await signIn("203.0.113.7", PASSWORD)).status).toBe(200);
    expect(await counterOf("203.0.113.7")).toMatchObject({ count: 1 });
  });
});
