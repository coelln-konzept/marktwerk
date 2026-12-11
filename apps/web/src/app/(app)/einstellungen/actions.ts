"use server";

import { refresh } from "next/cache";
import { getActor } from "@/server/actor";
import {
  type CompanyField,
  type CompanySettingsInput,
  type SettingsFieldError,
  SettingsInputError,
  updateCompanySettings,
} from "@/server/services/settings";
import {
  banUser,
  type CreateLoginInput,
  changeUserRole,
  createLogin,
  linkStaffMember,
  setLoginPassword,
  UserInputError,
  unbanUser,
} from "@/server/services/users";
import { getCurrentSessionId, requirePermission } from "@/server/session";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; fields?: Partial<Record<CompanyField, SettingsFieldError>> };

/** Company data (owner only, `settings:manage`). Field errors come back per field. */
export async function saveCompanySettings(
  input: CompanySettingsInput,
): Promise<ActionResult<{ changed: boolean }>> {
  await requirePermission("settings", "manage");
  const actor = await getActor();
  try {
    const data = await updateCompanySettings(actor, input);
    refresh();
    return { ok: true, data: { changed: data.changed } };
  } catch (error) {
    if (error instanceof SettingsInputError)
      return { ok: false, error: "invalid_fields", fields: error.fields };
    throw error;
  }
}

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    const data = await work();
    refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof UserInputError) {
      // The page may show outdated data (e.g. someone else changed the same login); make it current.
      refresh();
      return { ok: false, error: error.code };
    }
    throw error;
  }
}

export async function setUserRole(userId: string, role: string) {
  await requirePermission("user", "manage");
  const actor = await getActor();
  return run(() => changeUserRole(actor, userId, role));
}

export async function deactivateUser(userId: string) {
  await requirePermission("user", "manage");
  const actor = await getActor();
  return run(() => banUser(actor, userId));
}

export async function reactivateUser(userId: string) {
  await requirePermission("user", "manage");
  const actor = await getActor();
  return run(() => unbanUser(actor, userId));
}

export async function setUserStaffLink(userId: string, staffMemberId: string | null) {
  await requirePermission("user", "manage");
  const actor = await getActor();
  return run(() => linkStaffMember(actor, userId, staffMemberId));
}

/** A new login with an initial password (owner only). The password is never logged or audited. */
export async function createUserLogin(input: CreateLoginInput) {
  await requirePermission("user", "manage");
  const actor = await getActor();
  return run(() => createLogin(actor, input));
}

/**
 * A new password for a login. Ends that login's sessions; your own current session stays when you set
 * your own password.
 */
export async function setUserPassword(userId: string, password: string) {
  await requirePermission("user", "manage");
  const actor = await getActor();
  const keepSessionId = await getCurrentSessionId();
  return run(() => setLoginPassword(actor, userId, password, { keepSessionId }));
}
