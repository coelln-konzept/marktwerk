"use server";

import { can, isIsoDate, type TaskStatusKey } from "@marktwerk/core";
import { refresh } from "next/cache";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { assignTask, snoozeTask, unsnoozeTask } from "@/server/services/task-board";
import {
  createTask,
  type EffortFeedback,
  type NewTask,
  setEffortFeedback,
  type TaskPatch,
  updateTask,
} from "@/server/services/task-edit";
import { setTaskStatus } from "@/server/services/task-status";
import { setTaskParent } from "@/server/services/task-subtasks";
import { deleteTask, restoreTask, undoTaskChange } from "@/server/services/task-undo";
import { TaskInputError } from "@/server/services/tasks";
import { requirePermission } from "@/server/session";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; detail?: string[]; count?: number };

/**
 * How a list the task leaves once done (Übersicht, Was fehlt, Benachrichtigungen) calls a status change:
 * `refresh: false` keeps the page as it is, so the ticked row stays visible, crossed out with an inline
 * "Rückgängig" (UX-D1); the list refreshes itself once that window has passed (`JustDoneProvider`).
 */
export type PageRefresh = { refresh?: boolean };

/**
 * Runs a service call, turns its input errors into results and refreshes the page data afterwards (unless
 * `refresh: false`, see {@link PageRefresh}).
 */
async function run<T>(
  call: () => Promise<T>,
  { refresh: refreshPage = true }: PageRefresh = {},
): Promise<ActionResult<T>> {
  try {
    const data = await call();
    if (refreshPage) refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof TaskInputError) {
      // The page may be showing an outdated card; make it current again.
      if (["conflict", "not_found", "invalid_state"].includes(error.code)) refresh();
      return {
        ok: false,
        error: error.code,
        detail: error.detail,
        ...(error.count !== undefined ? { count: error.count } : {}),
      };
    }
    throw error;
  }
}

/** Card menu "Zuweisen an…" (null = niemand). */
export async function assignCard(taskId: string, staffMemberId: string | null) {
  await requirePermission("task", "assign");
  const actor = await getActor();
  return run(() => assignTask(actor, taskId, staffMemberId));
}

export async function setStatus(
  taskId: string,
  status: TaskStatusKey,
  input: { reason?: string | null; note?: string | null } = {},
  options: PageRefresh = {},
) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => setTaskStatus(actor, taskId, status, input), options);
}

/** "Löschen" in the task drawer and the card menu (UT2-13); the toast offers undo. */
export async function deleteCard(taskId: string) {
  await requirePermission("task", "delete");
  const actor = await getActor();
  return run(() => deleteTask(actor, taskId));
}

/** "Wiederherstellen" of a deleted task in the Verlauf. */
export async function restoreCard(taskId: string) {
  await requirePermission("task", "delete");
  const actor = await getActor();
  return run(() => restoreTask(actor, taskId));
}

/** Undo toast of an assignment, status change, snooze or nesting. */
export async function undoChange(auditId: string, options: PageRefresh = {}) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => undoTaskChange(actor, auditId), options);
}

export async function editTask(taskId: string, patch: TaskPatch) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => updateTask(actor, taskId, patch));
}

export async function giveEffortFeedback(taskId: string, feedback: EffortFeedback | null) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => setEffortFeedback(actor, taskId, feedback));
}

/** "Unteraufgabe hinzufügen" in the task drawer (ADR 0021). */
export async function newSubtask(parentId: string, title: string) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => createTask(actor, { title, parentId }));
}

/** "Unteraufgabe von…" / "Aus Hauptaufgabe lösen" (null), later the drag in the Checkliste (ADR 0021). */
export async function setParent(taskId: string, parentId: string | null) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => setTaskParent(actor, taskId, parentId));
}

/** "Zurückstellen": hides the task from the due lists until `until` (`YYYY-MM-DD`, after today). */
export async function snoozeCard(taskId: string, until: string) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => snoozeTask(actor, taskId, until));
}

/** "Zurückstellung aufheben". */
export async function unsnoozeCard(taskId: string) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => unsnoozeTask(actor, taskId));
}

/** "+ Aufgabe": a manual task on an event or without one. */
export async function makeTask(input: NewTask) {
  await requirePermission("task", "write");
  const actor = await getActor();
  return run(() => createTask(actor, input));
}

/**
 * The contacts the task drawer's picker offers (Fahrplan R24), loaded when "Kontakt wählen" / "Ändern" opens it:
 * live contacts only, plus whether the picker may create one in place (`contact:write`).
 */
export async function loadTaskContactOptions() {
  const user = await requirePermission("contact", "read");
  const contacts = await listContactOptions();
  return {
    ok: true as const,
    data: {
      options: contacts.map((c) => ({ id: c.id, name: c.name, kind: c.kind, city: c.city })),
      canCreate: can(user.role, "contact", "write"),
    },
  };
}

/** Most tasks one bulk action in the Checkliste may touch (a whole checklist is well below this). */
const BATCH_LIMIT = 300;

type BatchResult = ActionResult<{ updated: number; failed: number }>;

/**
 * Runs `apply` for every selected task of a Checkliste bulk action ("Erledigt", "Zurückstellen",
 * "Kategorie ändern"), one service call each, so every task keeps its own audit entry and permission
 * check. Fails as a whole (`invalid_input`) for a malformed selection, and with `nothing_changed` when no
 * task could be updated; partial failures are counted for the toast.
 */
async function runBatch(
  taskIds: unknown,
  apply: (actor: Awaited<ReturnType<typeof getActor>>, id: string) => Promise<boolean>,
): Promise<BatchResult> {
  await requirePermission("task", "write");
  if (
    !Array.isArray(taskIds) ||
    taskIds.length === 0 ||
    taskIds.length > BATCH_LIMIT ||
    !taskIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= 64)
  )
    return { ok: false, error: "invalid_input" };
  const actor = await getActor();
  let updated = 0;
  let failed = 0;
  for (const id of new Set(taskIds as string[])) {
    try {
      if (await apply(actor, id)) updated += 1;
    } catch (error) {
      if (!(error instanceof TaskInputError)) throw error;
      failed += 1;
    }
  }
  if (updated > 0) refresh();
  if (updated === 0 && failed > 0) return { ok: false, error: "nothing_changed", count: failed };
  return { ok: true, data: { updated, failed } };
}

/** Checkliste bulk "Erledigt". */
export async function batchTaskDoneAction(taskIds: string[]): Promise<BatchResult> {
  return runBatch(taskIds, async (actor, id) => {
    await setTaskStatus(actor, id, "done");
    return true;
  });
}

/** Checkliste bulk "Zurückstellen" until `until` (`YYYY-MM-DD`; the service checks it lies ahead). */
export async function batchTaskSnoozeAction(
  taskIds: string[],
  until: string,
): Promise<BatchResult> {
  if (typeof until !== "string" || !isIsoDate(until)) return { ok: false, error: "invalid_input" };
  return runBatch(taskIds, async (actor, id) => (await snoozeTask(actor, id, until)).changed);
}

/** Checkliste bulk "Kategorie ändern" (top-level tasks; subtasks follow their parent's category). */
export async function batchTaskCategoryAction(
  taskIds: string[],
  category: NonNullable<TaskPatch["category"]>,
): Promise<BatchResult> {
  if (typeof category !== "string") return { ok: false, error: "invalid_input" };
  return runBatch(
    taskIds,
    async (actor, id) => (await updateTask(actor, id, { category })).changed,
  );
}
