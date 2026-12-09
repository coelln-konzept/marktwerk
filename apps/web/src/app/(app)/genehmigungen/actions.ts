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

/** Batch status transition for multi-selected per-Termin permits in the PermitMatrix. */
export async function batchSetPermitStatusAction(
  ids: string[],
  to: string,
): Promise<ActionResult<{ updatedIds: string[]; skipped: number }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  const uniqueIds = [...new Set(ids)];
  const updatedIds: string[] = [];
  let skipped = 0;

  try {
    for (const id of uniqueIds) {
      try {
        const res = await setPermitStatus(actor, id, to);
        if (res.changed) updatedIds.push(id);
        else skipped += 1;
      } catch (err) {
        if (err instanceof PermitInputError) {
          skipped += 1;
        } else {
          throw err;
        }
      }
    }
    if (updatedIds.length > 0) revalidatePermitViews();
    return { ok: true, data: { updatedIds, skipped } };
  } catch (error) {
    return handleError(error);
  }
}

/** Undo toast for a batch status transition: restores every updated permit from its audit entry. */
export async function batchRestorePermitStatusAction(
  ids: string[],
  expected: string,
): Promise<ActionResult<{ restored: number; conflicts: number }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  let restored = 0;
  let conflicts = 0;

  try {
    for (const id of [...new Set(ids)]) {
      try {
        await restorePermitStatus(actor, id, expected);
        restored += 1;
      } catch (err) {
        if (err instanceof PermitInputError) {
          conflicts += 1;
        } else {
          throw err;
        }
      }
    }
    if (restored > 0) revalidatePermitViews();
    return { ok: true, data: { restored, conflicts } };
  } catch (error) {
    return handleError(error);
  }
}

/** Batch acknowledge date changes on multi-selected permits in the PermitMatrix. */
export async function batchMarkPermitDatesNotifiedAction(
  ids: string[],
): Promise<ActionResult<{ updatedCount: number }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  const uniqueIds = [...new Set(ids)];
  let updatedCount = 0;

  try {
    for (const id of uniqueIds) {
      try {
        await markPermitDatesNotified(actor, id);
        updatedCount += 1;
      } catch (err) {
        if (!(err instanceof PermitInputError)) throw err;
      }
    }
    if (updatedCount > 0) revalidatePermitViews();
    return { ok: true, data: { updatedCount } };
  } catch (error) {
    return handleError(error);
  }
}
