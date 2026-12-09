"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/server/actor";
import {
  archiveMarketBlueprint,
  type BlueprintInput,
  createMarketBlueprint,
  updateMarketBlueprint,
} from "@/server/services/permit-blueprints";
import { PermitInputError } from "@/server/services/permits";
import { requirePermission } from "@/server/session";

export type BlueprintActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; code: string; field?: string };

function handleError(error: unknown): { ok: false; code: string; field?: string } {
  if (error instanceof PermitInputError) {
    return { ok: false, code: error.code, field: error.field };
  }
  throw error;
}

export async function createMarketBlueprintAction(
  presetId: string,
  input: BlueprintInput,
): Promise<BlueprintActionResult<{ id: string }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    const created = await createMarketBlueprint(actor, presetId, input);
    revalidatePath(`/vorlagen/${presetId}`);
    revalidatePath("/einstellungen/bibliothek");
    revalidatePath("/genehmigungen");
    return { ok: true, data: created };
  } catch (error) {
    return handleError(error);
  }
}

export async function updateMarketBlueprintAction(
  presetId: string,
  id: string,
  input: BlueprintInput,
): Promise<BlueprintActionResult> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    await updateMarketBlueprint(actor, id, input);
    revalidatePath(`/vorlagen/${presetId}`);
    revalidatePath("/einstellungen/bibliothek");
    revalidatePath("/genehmigungen");
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function archiveMarketBlueprintAction(
  presetId: string,
  id: string,
): Promise<BlueprintActionResult> {
  await requirePermission("permit", "delete");
  const actor = await getActor();
  try {
    await archiveMarketBlueprint(actor, id);
    revalidatePath(`/vorlagen/${presetId}`);
    revalidatePath("/einstellungen/bibliothek");
    revalidatePath("/genehmigungen");
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}
