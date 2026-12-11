import { randomUUID } from "node:crypto";
import { account, auditLog, session, staffMember, user } from "@marktwerk/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { getLogin } from "@/server/queries/settings";
import {
  type CreateLoginInput,
  createLogin,
  setLoginPassword,
  UserInputError,
} from "@/server/services/users";
import { createActor, resetDatabase } from "../helpers/fixtures";

/** Fahrplan 64: the owner creates logins and sets passwords in Einstellungen → Benutzer (no SMTP). */

let owner: Awaited<ReturnType<typeof createActor>>;

beforeEach(async () => {
  await resetDatabase();
  owner = await createActor("owner");
});

afterAll(async () => {
  await db.$client.end();
});

const PASSWORD = "start-passwort-42";
const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");
const codeOf = (error: unknown) => (error instanceof UserInputError ? error.code : error);
const audits = (action: string) => db.select().from(auditLog).where(eq(auditLog.action, action));
const userByEmail = async (email: string) =>
  (await db.select().from(user).where(eq(user.email, email)))[0];

/** Better Auth's own sign-in endpoint (outside a Next.js request it answers with a Response). */
const signIn = (email: string, password: string) =>
  auth.api.signInEmail({ body: { email, password }, asResponse: true });

const input = (over: Partial<CreateLoginInput> = {}): CreateLoginInput => ({
  name: "Mia Büro",
  email: "mia@test.local",
  role: "staff",
  password: PASSWORD,
  ...over,
});

async function makeStaff(name: string, over: Partial<typeof staffMember.$inferInsert> = {}) {
  const [row] = await db
    .insert(staffMember)
    .values({ displayName: name, firstName: name, lastName: "Test", ...over })
    .returning();
  if (!row) throw new Error("staff failed");
  return row;
}

describe("createLogin", () => {
  it("creates the login with a credential account; it signs in with Better Auth and gets a session", async () => {
    const created = await createLogin(owner, input({ role: "manager" }));
    expect(created).toEqual({ id: expect.any(String), name: "Mia Büro" });

    const row = await userByEmail("mia@test.local");
    expect(row).toMatchObject({ id: created.id, name: "Mia Büro", role: "manager", banned: false });
    const [credential] = await db.select().from(account).where(eq(account.userId, created.id));
    expect(credential).toMatchObject({ providerId: "credential", accountId: created.id });
    // Hashed by Better Auth, never stored as typed.
    expect(credential?.password).toBeTruthy();
    expect(credential?.password).not.toContain(PASSWORD);

    const response = await signIn("mia@test.local", PASSWORD);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: { id: string; role: string } };
    expect(body.user).toMatchObject({ id: created.id, role: "manager" });
    // The session cookie it set is a valid session for the new login (the login page then goes to "/").
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    const current = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(current?.user.id).toBe(created.id);
  });

  it("audits user.create with name, email, role and staff link, never the password", async () => {
    const anna = await makeStaff("Anna");
    const created = await createLogin(owner, input({ staffMemberId: anna.id }));
    const [entry] = await audits("user.create");
    expect(entry).toMatchObject({
      actorId: owner.id,
      entityType: "user",
      entityId: created.id,
      diff: {
        userId: created.id,
        name: "Mia Büro",
        email: "mia@test.local",
        role: "staff",
        staffMemberId: anna.id,
      },
    });
    expect(JSON.stringify(entry)).not.toContain(PASSWORD);
    const [linked] = await db.select().from(staffMember).where(eq(staffMember.id, anna.id));
    expect(linked?.userId).toBe(created.id);
  });

  it("trims the name and stores the email lower-case, so sign-in with any case works", async () => {
    await createLogin(owner, input({ name: "  Mia   Büro ", email: "  Mia@Test.LOCAL " }));
    expect(await userByEmail("mia@test.local")).toMatchObject({ name: "Mia Büro" });
    expect((await signIn("MIA@test.local", PASSWORD)).status).toBe(200);
  });

  it("refuses an email that another login has (any case) without writing", async () => {
    await createLogin(owner, input());
    expect(
      codeOf(await createLogin(owner, input({ email: "MIA@test.local" })).catch((e) => e)),
    ).toBe("email_taken");
    expect(await db.select().from(user).where(eq(user.email, "mia@test.local"))).toHaveLength(1);
    expect(await audits("user.create")).toHaveLength(1);
  });

  it.each([
    [{ name: "  " }, "invalid_name"],
    [{ name: "x".repeat(121) }, "invalid_name"],
    [{ email: "mia" }, "invalid_email"],
    [{ email: "mia@test" }, "invalid_email"],
    [{ email: "mia @test.local" }, "invalid_email"],
    [{ role: "admin" }, "invalid_role"],
    [{ password: "123456789" }, "password_too_short"],
    [{ password: "x".repeat(129) }, "password_too_long"],
    [{ staffMemberId: "nope" }, "staff_not_found"],
    [{ staffMemberId: randomUUID() }, "staff_not_found"],
  ] as const)("refuses %o with %s and writes nothing", async (over, code) => {
    expect(codeOf(await createLogin(owner, input(over)).catch((e) => e))).toBe(code);
    expect(await db.select().from(user)).toHaveLength(1); // only the owner
    expect(await db.select().from(account)).toHaveLength(0);
    expect(await audits("user.create")).toHaveLength(0);
  });

  it("refuses an archived staff member and one that belongs to another login", async () => {
    const old = await makeStaff("Alt", { archivedAt: new Date() });
    expect(codeOf(await createLogin(owner, input({ staffMemberId: old.id })).catch((e) => e))).toBe(
      "staff_not_found",
    );
    const taken = await makeStaff("Ben", { userId: owner.id });
    expect(
      codeOf(await createLogin(owner, input({ staffMemberId: taken.id })).catch((e) => e)),
    ).toBe("staff_taken");
    expect(await userByEmail("mia@test.local")).toBeUndefined();
  });

  it.each(["manager", "staff", "field"] as const)("is forbidden for %s", async (role) => {
    const actor = await createActor(role);
    expect(isForbidden(await createLogin(actor, input()).catch((e) => e))).toBe(true);
    expect(await userByEmail("mia@test.local")).toBeUndefined();
  });

  it("a deactivated new login is still refused at sign-in (ban check stays Better Auth's)", async () => {
    const created = await createLogin(owner, input());
    await db.update(user).set({ banned: true }).where(eq(user.id, created.id));
    expect((await signIn("mia@test.local", PASSWORD)).status).toBe(403);
  });
});

describe("setLoginPassword", () => {
  const NEW = "ein-neues-passwort-7";

  async function sessionsOf(userId: string) {
    return (await db.select().from(session).where(eq(session.userId, userId))).map((s) => s.id);
  }
  async function addSessions(userId: string, ids: string[]) {
    await db.insert(session).values(
      ids.map((id) => ({
        id,
        token: `token-${id}`,
        userId,
        expiresAt: new Date(Date.now() + 1e7),
      })),
    );
  }

  it("replaces the password, ends all sessions of that login and audits without the password", async () => {
    const { id } = await createLogin(owner, input());
    await addSessions(id, ["m1", "m2"]);
    await addSessions(owner.id, ["o1"]);

    expect(await setLoginPassword(owner, id, NEW, { keepSessionId: "m1" })).toEqual({
      sessionsEnded: 2,
    });
    // keepSessionId only applies to your own login.
    expect(await sessionsOf(id)).toEqual([]);
    expect(await sessionsOf(owner.id)).toEqual(["o1"]);

    expect((await signIn("mia@test.local", PASSWORD)).status).toBe(401);
    expect((await signIn("mia@test.local", NEW)).status).toBe(200);

    const [entry] = await audits("user.set_password");
    expect(entry).toMatchObject({
      actorId: owner.id,
      entityId: id,
      diff: { userId: id, sessionsEnded: 2 },
    });
    expect(JSON.stringify(entry)).not.toContain(NEW);
  });

  it("setting your own password keeps the session you are using and ends the others", async () => {
    await addSessions(owner.id, ["here", "phone"]);
    await setLoginPassword(owner, owner.id, NEW, { keepSessionId: "here" });
    expect(await sessionsOf(owner.id)).toEqual(["here"]);
  });

  it("creates the credential account for a login that has none", async () => {
    await db.update(user).set({ email: "owner@test.local" }).where(eq(user.id, owner.id));
    expect(await db.select().from(account).where(eq(account.userId, owner.id))).toHaveLength(0);
    await setLoginPassword(owner, owner.id, NEW);
    expect(await db.select().from(account).where(eq(account.userId, owner.id))).toHaveLength(1);
    expect((await signIn("owner@test.local", NEW)).status).toBe(200);
  });

  it("refuses short and long passwords and unknown logins without writing", async () => {
    const { id } = await createLogin(owner, input());
    await addSessions(id, ["m1"]);
    expect(codeOf(await setLoginPassword(owner, id, "kurz").catch((e) => e))).toBe(
      "password_too_short",
    );
    expect(codeOf(await setLoginPassword(owner, id, "x".repeat(129)).catch((e) => e))).toBe(
      "password_too_long",
    );
    expect(codeOf(await setLoginPassword(owner, randomUUID(), NEW).catch((e) => e))).toBe(
      "not_found",
    );
    expect(await sessionsOf(id)).toEqual(["m1"]);
    expect((await signIn("mia@test.local", PASSWORD)).status).toBe(200);
    expect(await audits("user.set_password")).toHaveLength(0);
  });

  it.each(["manager", "staff", "field"] as const)("is forbidden for %s", async (role) => {
    const { id } = await createLogin(owner, input());
    const actor = await createActor(role);
    expect(isForbidden(await setLoginPassword(actor, id, NEW).catch((e) => e))).toBe(true);
    expect((await signIn("mia@test.local", PASSWORD)).status).toBe(200);
  });
});

describe("getLogin", () => {
  it("returns name, email and ban state, or null", async () => {
    const { id } = await createLogin(owner, input());
    expect(await getLogin(id)).toEqual({
      id,
      name: "Mia Büro",
      email: "mia@test.local",
      banned: false,
    });
    expect(await getLogin("nope")).toBeNull();
  });
});
