"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/server/actor";
import {
  archiveSeasonBundleTemplate,
  archiveStarterItem,
  createSeasonBundleTemplate,
  createStarterItem,
  type SeasonBundleTemplateInput,
  type StarterItemInput,
  updateSeasonBundleTemplate,
  updateStarterItem,
} from "@/server/services/permit-blueprints";
import { PermitInputError } from "@/server/services/permits";
import { requirePermission } from "@/server/session";

export type SettingsPermitActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; code: string; field?: string };

function handleError(error: unknown): { ok: false; code: string; field?: string } {
  if (error instanceof PermitInputError) {
    return { ok: false, code: error.code, field: error.field };
  }
  throw error;
}

export async function createStarterItemAction(
  input: StarterItemInput,
): Promise<SettingsPermitActionResult<{ id: string }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    const created = await createStarterItem(actor, input);
    revalidatePath("/einstellungen/genehmigungen");
    revalidatePath("/vorlagen/neu");
    return { ok: true, data: created };
  } catch (error) {
    return handleError(error);
  }
}

export async function updateStarterItemAction(
  id: string,
  input: StarterItemInput,
): Promise<SettingsPermitActionResult> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    await updateStarterItem(actor, id, input);
    revalidatePath("/einstellungen/genehmigungen");
    revalidatePath("/vorlagen/neu");
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function archiveStarterItemAction(id: string): Promise<SettingsPermitActionResult> {
  await requirePermission("permit", "delete");
  const actor = await getActor();
  try {
    await archiveStarterItem(actor, id);
    revalidatePath("/einstellungen/genehmigungen");
    revalidatePath("/vorlagen/neu");
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function createBundleTemplateAction(
  input: SeasonBundleTemplateInput,
): Promise<SettingsPermitActionResult<{ id: string }>> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    const created = await createSeasonBundleTemplate(actor, input);
    revalidatePath("/einstellungen/genehmigungen");
    revalidatePath("/genehmigungen");
    return { ok: true, data: created };
  } catch (error) {
    return handleError(error);
  }
}

export async function updateBundleTemplateAction(
  id: string,
  input: SeasonBundleTemplateInput,
): Promise<SettingsPermitActionResult> {
  await requirePermission("permit", "write");
  const actor = await getActor();
  try {
    await updateSeasonBundleTemplate(actor, id, input);
    revalidatePath("/einstellungen/genehmigungen");
    revalidatePath("/genehmigungen");
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}

export async function archiveBundleTemplateAction(id: string): Promise<SettingsPermitActionResult> {
  await requirePermission("permit", "delete");
  const actor = await getActor();
  try {
    await archiveSeasonBundleTemplate(actor, id);
    revalidatePath("/einstellungen/genehmigungen");
    revalidatePath("/genehmigungen");
    return { ok: true, data: null };
  } catch (error) {
    return handleError(error);
  }
}
