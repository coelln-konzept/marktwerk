"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/server/actor";
import {
  archivePermit,
  type CreatePermitInput,
  createPermit,
  markPermitDatesNotified,
  PermitInputError,
  type PermitStatusState,
  type PermitStepDetails,
  restorePermit,
  restorePermitStatus,
  setPermitStatus,
  type UpdatePermitInput,
  updatePermit,
} from "@/server/services/permits";
import { requirePermission } from "@/server/session";

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; field?: string };

function revalidatePermitViews(eventId?: string | null) {
  revalidatePath("/genehmigungen");
  revalidatePath("/");
  revalidatePath("/archiv/genehmigungen");
  if (eventId) revalidatePath(`/veranstaltungen/${eventId}/genehmigungen`);
}

function handleError(error: unknown): { ok: false; code: string; field?: string } {
  if (error instanceof PermitInputError) {
    return { ok: false, code: error.code, field: error.field };
  }
  throw error;
}

export async function createPermitAction(
  input: CreatePermitInput,
): Promise<ActionResult<{ id: string }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    const created = await createPermit(actor, input);
    revalidatePermitViews(input.eventId);
    return { ok: true, data: created };
  } catch (error) {
    return handleError(error);
  }
}

export async function updatePermitAction(
  id: string,
  input: UpdatePermitInput,
  eventId?: string | null,
): Promise<ActionResult<null>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    await updatePermit(actor, id, input);
    revalidatePermitViews(eventId);
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function setPermitStatusAction(
  id: string,
  to: string,
  details?: PermitStepDetails,
  eventId?: string | null,
): Promise<ActionResult<{ changed: boolean; previous: PermitStatusState }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    const res = await setPermitStatus(actor, id, to, details);
    revalidatePermitViews(eventId);
    return { ok: true, data: res };
  } catch (error) {
    return handleError(error);
  }
}

/** Undo toast of a status step: the server reads what to write back from the audit entry (AU11). */
export async function restorePermitStatusAction(
  id: string,
  expected: string,
  eventId?: string | null,
): Promise<ActionResult<null>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    await restorePermitStatus(actor, id, expected);
    revalidatePermitViews(eventId);
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function markPermitDatesNotifiedAction(
  id: string,
  eventId?: string | null,
): Promise<ActionResult<null>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    await markPermitDatesNotified(actor, id);
    revalidatePermitViews(eventId);
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function archivePermitAction(
  id: string,
  eventId?: string | null,
): Promise<ActionResult<null>> {
  await requirePermission("permit", "delete");
  const actor = await getActor();
  try {
    await archivePermit(actor, id);
    revalidatePermitViews(eventId);
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function restorePermitAction(id: string): Promise<ActionResult<null>> {
  await requirePermission("permit", "delete");
  const actor = await getActor();
  try {
    await restorePermit(actor, id);
    revalidatePermitViews();
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}
