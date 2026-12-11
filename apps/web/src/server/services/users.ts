import "server-only";
import { randomUUID } from "node:crypto";
import { can, isRole, type Role } from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { account, session, staffMember, user } from "@marktwerk/db/schema";
import { and, asc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { auth, PASSWORD_LENGTH } from "../auth";
import { db } from "../db";
import { audit } from "./audit";

/**
 * User administration (Einstellungen → Benutzer & Rollen). Owner only (`user:manage`).
 * Logins are never deleted, only deactivated (banned) and reactivated.
 *
 * Why direct table updates instead of `auth.api.setRole / banUser / unbanUser / createUser /
 * setUserPassword`: those endpoints run on Better Auth's own database handle and cannot join our
 * transaction, so the change and its audit entry could diverge (a role changed without an audit row,
 * or the reverse). We therefore write the same rows the admin plugin writes (`user.role`, `banned`,
 * `ban_reason`, `ban_expires`; a new `user` with its `credential` account) and, like `banUser`,
 * delete the user's sessions, all in one transaction with the audit entry. Passwords are hashed with
 * Better Auth's own configured hasher (`auth.$context` → `password.hash`), so sign-in verifies them
 * exactly like its own endpoints would. The plugin stays configured for the sign-in checks (banned
 * users cannot sign in) and `getCurrentUser()` reads role and ban state from the database on every
 * request, so changes take effect at once. `audit_log.entity_id` is a uuid but Better Auth ids are
 * free-form text, so the user id is always also in the diff and used as entity id only when it is a
 * uuid. Passwords never reach the audit log or any log line.
 */

export type UserError =
  | "not_found"
  | "invalid_role"
  | "last_owner"
  | "staff_not_found"
  | "staff_taken"
  | "invalid_name"
  | "invalid_email"
  | "email_taken"
  | "password_too_short"
  | "password_too_long";

export class UserInputError extends Error {
  constructor(readonly code: UserError) {
    super(code);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const entityIdOf = (userId: string) => (isUuid(userId) ? userId : null);

async function lockUser(tx: Tx, userId: string) {
  const [row] = await tx
    .select({ id: user.id, role: user.role, banned: user.banned })
    .from(user)
    .where(eq(user.id, userId))
    .for("update");
  if (!row) throw new UserInputError("not_found");
  return { id: row.id, role: row.role, banned: row.banned === true };
}

/**
 * The company must keep at least one active (not deactivated) owner. Locks all owner rows so two
 * concurrent demotions cannot both pass. Call before a change that removes `target` as an active owner.
 */
async function assertAnotherActiveOwner(tx: Tx, targetId: string) {
  const owners = await tx
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, "owner"), or(isNull(user.banned), eq(user.banned, false))))
    .for("update");
  if (!owners.some((o) => o.id !== targetId)) throw new UserInputError("last_owner");
}

const isActiveOwner = (u: { role: string; banned: boolean }) => u.role === "owner" && !u.banned;

/**
 * Locks the staff member and refuses one that is unknown or archived ("staff_not_found") or that
 * belongs to a login other than `userId` ("staff_taken").
 */
async function assertLinkableStaff(tx: Tx, staffMemberId: string, userId: string) {
  if (!isUuid(staffMemberId)) throw new UserInputError("staff_not_found");
  const [target] = await tx
    .select({ userId: staffMember.userId, archivedAt: staffMember.archivedAt })
    .from(staffMember)
    .where(eq(staffMember.id, staffMemberId))
    .for("update");
  if (!target || target.archivedAt) throw new UserInputError("staff_not_found");
  if (target.userId && target.userId !== userId) throw new UserInputError("staff_taken");
}

/** Better Auth's length rules (`server/auth.ts`); checked before hashing. */
function checkPassword(password: string) {
  if (password.length < PASSWORD_LENGTH.min) throw new UserInputError("password_too_short");
  if (password.length > PASSWORD_LENGTH.max) throw new UserInputError("password_too_long");
}

/** Hashes with the hasher Better Auth is configured with, so its sign-in can verify the password. */
async function hashPassword(password: string) {
  return (await auth.$context).password.hash(password);
}

/** Same shape check as Better Auth's admin `createUser` (one @, no spaces, a dot in the domain). */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 120;
const EMAIL_MAX = 254;

export type CreateLoginInput = {
  name: string;
  email: string;
  role: string;
  /** The initial password the owner hands over in person. Never stored in plain text or logged. */
  password: string;
  /** Optional link to an existing staff member (ADR 0012). */
  staffMemberId?: string | null;
};

/** How `createLogin` found the login's staff member (audited). */
export type LoginStaff = "chosen" | "matched_email" | "created";

/**
 * Creates a login (Better Auth `user` + `credential` account) with an initial password and its staff member
 * (decision 2026-12-11: every office login can be assigned tasks, also while Team is hidden). The staff
 * member is, in this order: the one chosen in the form ("Verknüpfte Person"); else an active, not archived
 * staff member without a login whose email is the same (no duplicate person); else a new, active one with
 * the login's name and email. The email is stored lower-case like Better Auth does and must not belong to
 * another login. Audit "user.create" {userId, name, email, role, staffMemberId, staff}: never the password.
 */
export async function createLogin(actor: Actor, input: CreateLoginInput) {
  if (!can(actor.role, "user", "manage")) forbidden();
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name === "" || name.length > NAME_MAX) throw new UserInputError("invalid_name");
  const email = input.email.trim().toLowerCase();
  if (email.length > EMAIL_MAX || !EMAIL.test(email)) throw new UserInputError("invalid_email");
  if (!isRole(input.role)) throw new UserInputError("invalid_role");
  const role: Role = input.role;
  checkPassword(input.password);
  const chosenStaffId = input.staffMemberId || null;
  // Hash before the transaction: it takes a moment and needs no lock.
  const passwordHash = await hashPassword(input.password);

  const userId = randomUUID();
  const create = db.transaction(async (tx) => {
    const [taken] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(sql`lower(${user.email})`, email));
    if (taken) throw new UserInputError("email_taken");
    if (chosenStaffId !== null) await assertLinkableStaff(tx, chosenStaffId, userId);

    await tx.insert(user).values({ id: userId, name, email, role });
    await tx.insert(account).values({
      id: randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });

    let staffMemberId: string;
    let staff: LoginStaff;
    if (chosenStaffId !== null) {
      staffMemberId = chosenStaffId;
      staff = "chosen";
      await tx.update(staffMember).set({ userId }).where(eq(staffMember.id, staffMemberId));
    } else {
      const [match] = await tx
        .select({ id: staffMember.id })
        .from(staffMember)
        .where(
          and(
            eq(sql`lower(btrim(${staffMember.email}))`, email),
            isNull(staffMember.userId),
            isNull(staffMember.archivedAt),
            eq(staffMember.active, true),
          ),
        )
        .orderBy(asc(staffMember.createdAt))
        .limit(1)
        .for("update");
      if (match) {
        staffMemberId = match.id;
        staff = "matched_email";
        await tx.update(staffMember).set({ userId }).where(eq(staffMember.id, staffMemberId));
      } else {
        // Same split as the greeting in `getActor()`: first word, then the rest.
        const [firstName = name, ...rest] = name.split(" ");
        const [created] = await tx
          .insert(staffMember)
          .values({
            displayName: name,
            firstName,
            lastName: rest.join(" "),
            email,
            userId,
            active: true,
          })
          .returning({ id: staffMember.id });
        if (!created) throw new Error("staff member insert returned no row");
        staffMemberId = created.id;
        staff = "created";
      }
    }

    await audit(tx, actor.id, [
      {
        action: "user.create",
        entityType: "user",
        entityId: userId,
        diff: { userId, name, email, role, staffMemberId, staff },
      },
    ]);
    return { id: userId, name, staffMemberId, staff };
  });
  // Two owners creating the same email at once: the unique index answers for the slower one.
  return create.catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new UserInputError("email_taken");
    throw error;
  });
}

/** Postgres unique_violation, also when wrapped by Drizzle (`cause`). */
function isUniqueViolation(error: unknown): boolean {
  for (let e = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}

/**
 * Sets a new password for a login (the owner resets a forgotten one and hands it over in person). Creates
 * the credential account when the login has none. Ends every session of that login, so whoever still has
 * the old password is signed out; when owners set their own password, `keepSessionId` (the session they
 * are using) stays. Audit "user.set_password" {userId, sessionsEnded}: never the password.
 */
export async function setLoginPassword(
  actor: Actor,
  userId: string,
  password: string,
  options: { keepSessionId?: string | null } = {},
) {
  if (!can(actor.role, "user", "manage")) forbidden();
  checkPassword(password);
  const passwordHash = await hashPassword(password);

  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const updated = await tx
      .update(account)
      .set({ password: passwordHash })
      .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
      .returning({ id: account.id });
    if (updated.length === 0) {
      await tx.insert(account).values({
        id: randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      });
    }
    const keep = userId === actor.id ? (options.keepSessionId ?? null) : null;
    const ended = await tx
      .delete(session)
      .where(
        keep ? and(eq(session.userId, userId), ne(session.id, keep)) : eq(session.userId, userId),
      )
      .returning({ id: session.id });
    await audit(tx, actor.id, [
      {
        action: "user.set_password",
        entityType: "user",
        entityId: entityIdOf(userId),
        diff: { userId, sessionsEnded: ended.length },
      },
    ]);
    return { sessionsEnded: ended.length };
  });
}

/** Changes the permission role. Audit "user.role" {userId, from, to}. No-op when unchanged. */
export async function changeUserRole(actor: Actor, userId: string, role: string) {
  if (!can(actor.role, "user", "manage")) forbidden();
  if (!isRole(role)) throw new UserInputError("invalid_role");
  const to: Role = role;

  return db.transaction(async (tx) => {
    const current = await lockUser(tx, userId);
    if (current.role === to) return { changed: false as const, from: current.role, to };
    if (isActiveOwner(current)) await assertAnotherActiveOwner(tx, userId);
    await tx.update(user).set({ role: to }).where(eq(user.id, userId));
    await audit(tx, actor.id, [
      {
        action: "user.role",
        entityType: "user",
        entityId: entityIdOf(userId),
        diff: { userId, from: current.role, to },
      },
    ]);
    return { changed: true as const, from: current.role, to };
  });
}

/**
 * Deactivates a login (Better Auth "ban"): it can no longer sign in and its sessions end now.
 * Audit "user.ban" {userId}. No-op when already deactivated.
 */
export async function banUser(actor: Actor, userId: string) {
  if (!can(actor.role, "user", "manage")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockUser(tx, userId);
    if (current.banned) return { changed: false as const };
    if (isActiveOwner(current)) await assertAnotherActiveOwner(tx, userId);
    await tx
      .update(user)
      .set({ banned: true, banReason: null, banExpires: null })
      .where(eq(user.id, userId));
    await tx.delete(session).where(eq(session.userId, userId));
    await audit(tx, actor.id, [
      {
        action: "user.ban",
        entityType: "user",
        entityId: entityIdOf(userId),
        diff: { userId },
      },
    ]);
    return { changed: true as const };
  });
}

/** Reactivates a deactivated login. Audit "user.unban" {userId}. No-op when not deactivated. */
export async function unbanUser(actor: Actor, userId: string) {
  if (!can(actor.role, "user", "manage")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockUser(tx, userId);
    if (!current.banned) return { changed: false as const };
    await tx
      .update(user)
      .set({ banned: false, banReason: null, banExpires: null })
      .where(eq(user.id, userId));
    await audit(tx, actor.id, [
      {
        action: "user.unban",
        entityType: "user",
        entityId: entityIdOf(userId),
        diff: { userId },
      },
    ]);
    return { changed: true as const };
  });
}

/**
 * Links a login to a staff member (ADR 0012: 1:1, optional) or removes the link (`staffMemberId` null).
 * A login that is already linked to someone else is re-linked in the same step; a staff member who
 * belongs to another login is refused ("staff_taken"). Archived staff members cannot be linked.
 * Audit "user.link_staff" {userId, from, to} with staff member ids.
 */
export async function linkStaffMember(actor: Actor, userId: string, staffMemberId: string | null) {
  if (!can(actor.role, "user", "manage")) forbidden();
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const [linked] = await tx
      .select({ id: staffMember.id })
      .from(staffMember)
      .where(eq(staffMember.userId, userId))
      .for("update");
    const from = linked?.id ?? null;
    if (from === staffMemberId) return { changed: false as const, from, to: staffMemberId };

    if (staffMemberId !== null) await assertLinkableStaff(tx, staffMemberId, userId);

    // Free the old link first: staff_member.user_id is unique.
    if (from) {
      await tx.update(staffMember).set({ userId: null }).where(eq(staffMember.id, from));
    }
    if (staffMemberId !== null) {
      await tx.update(staffMember).set({ userId }).where(eq(staffMember.id, staffMemberId));
    }
    await audit(tx, actor.id, [
      {
        action: "user.link_staff",
        entityType: "user",
        entityId: entityIdOf(userId),
        diff: { userId, from, to: staffMemberId },
      },
    ]);
    return { changed: true as const, from, to: staffMemberId };
  });
}
