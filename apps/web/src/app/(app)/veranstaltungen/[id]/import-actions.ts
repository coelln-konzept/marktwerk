"use server";

import { refresh } from "next/cache";
import { getActor } from "@/server/actor";
import {
  type ImportPreview,
  type ImportSource,
  importTasks,
  previewTaskImport,
  TaskImportError,
  undoTaskImport,
} from "@/server/services/task-import";
import { requirePermission } from "@/server/session";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** "Aufgaben importieren…", steps 2 and 3: what the source offers for this date (read-only). */
export async function previewImportAction(
  eventId: string,
  source: ImportSource,
): Promise<Result<ImportPreview>> {
  await requirePermission("task", "write");
  const actor = await getActor();
  try {
    return { ok: true, data: await previewTaskImport(actor, eventId, source) };
  } catch (error) {
    if (error instanceof TaskImportError) return { ok: false, error: error.code };
    throw error;
  }
}

/** "Importieren": the ticked rows (their subtasks come along); the audit id is the undo handle. */
export async function importTasksAction(
  eventId: string,
  source: ImportSource,
  keys: string[],
): Promise<Result<{ created: number; auditId: string }>> {
  await requirePermission("task", "write");
  const actor = await getActor();
  try {
    const result = await importTasks(actor, eventId, source, keys);
    refresh();
    return { ok: true, data: { created: result.created, auditId: result.auditId } };
  } catch (error) {
    if (error instanceof TaskImportError) return { ok: false, error: error.code };
    throw error;
  }
}

/** The toast's "Rückgängig": cancels the imported tasks nobody touched since. */
export async function undoImportAction(auditId: string): Promise<Result<number>> {
  await requirePermission("task", "write");
  const actor = await getActor();
  try {
    const n = await undoTaskImport(actor, auditId);
    refresh();
    return { ok: true, data: n };
  } catch (error) {
    if (error instanceof TaskImportError) return { ok: false, error: error.code };
    throw error;
  }
}
