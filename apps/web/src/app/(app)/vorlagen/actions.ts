"use server";

import { refresh } from "next/cache";
import { getActor } from "@/server/actor";
import {
  archivePreset,
  createPreset,
  type PresetInput,
  PresetInputError,
  restorePreset,
  updatePreset,
} from "@/server/services/presets";
import { requirePermission } from "@/server/session";

export type PresetActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; field?: string };

/** "Neue Vorlage": validated on the server; errors name the form field they belong to. */
export async function createPresetAction(
  input: PresetInput,
): Promise<PresetActionResult<{ id: string }>> {
  await requirePermission("template", "write");
  const actor = await getActor();
  try {
    const { id } = await createPreset(actor, input);
    refresh();
    return { ok: true, data: { id } };
  } catch (error) {
    if (error instanceof PresetInputError)
      return { ok: false, error: error.code, field: error.field };
    throw error;
  }
}

/**
 * "Vorlage bearbeiten": `expectedUpdatedAt` is the version the form was loaded with. Returns the saved
 * version, so a form that stays open after saving checks the next save against it.
 */
export async function updatePresetAction(
  id: string,
  input: PresetInput,
  expectedUpdatedAt: string,
): Promise<PresetActionResult<{ changed: boolean; updatedAt: string }>> {
  await requirePermission("template", "write");
  const actor = await getActor();
  try {
    const { changed, updatedAt } = await updatePreset(actor, id, input, expectedUpdatedAt);
    refresh();
    return { ok: true, data: { changed, updatedAt: updatedAt.toISOString() } };
  } catch (error) {
    if (error instanceof PresetInputError) {
      // Somebody else saved first or the preset is gone: show the current state next time.
      if (error.code === "conflict" || error.code === "not_found") refresh();
      return { ok: false, error: error.code, field: error.field };
    }
    throw error;
  }
}

/** Archive a market (soft-delete): hides it from active lists without affecting past events. */
export async function archivePresetAction(
  id: string,
): Promise<PresetActionResult<{ id: string; name: string }>> {
  await requirePermission("template", "delete");
  const actor = await getActor();
  try {
    const data = await archivePreset(actor, id);
    refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof PresetInputError) {
      if (error.code === "not_found") refresh();
      return { ok: false, error: error.code };
    }
    throw error;
  }
}

/** Restore a soft-archived market (Undo toast). */
export async function restorePresetAction(
  id: string,
): Promise<PresetActionResult<{ id: string; name: string }>> {
  await requirePermission("template", "delete");
  const actor = await getActor();
  try {
    const data = await restorePreset(actor, id);
    refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof PresetInputError) {
      if (error.code === "not_found") refresh();
      return { ok: false, error: error.code };
    }
    throw error;
  }
}
