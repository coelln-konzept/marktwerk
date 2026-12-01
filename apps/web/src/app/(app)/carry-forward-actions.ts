"use server";

import { refresh } from "next/cache";
import { getActor } from "@/server/actor";
import {
  CarryForwardError,
  type CarryKind,
  type CarryResult,
  type CatchUp,
  carryTaskChangeForward,
  previousDateChanges,
  undoCarryForward,
} from "@/server/services/template-carry-forward";
import { requirePermission } from "@/server/session";

/**
 * "Auch für künftige Termine von <Markt>" (ADR 0025): the task drawer, "+ Aufgabe" and the delete toast carry a change
 * forward; "Markt planen" loads its catch-up list. Each starts with `requirePermission`; the service checks again.
 */
export type CarryActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(call: () => Promise<T>): Promise<CarryActionResult<T>> {
  try {
    const data = await call();
    refresh();
    return { ok: true, data };
  } catch (error) {
    if (error instanceof CarryForwardError) return { ok: false, error: error.code };
    throw error;
  }
}

/** Writes the task's change into the market's template and its later dates. */
export async function carryForwardAction(
  taskId: string,
  kind: CarryKind,
): Promise<CarryActionResult<CarryResult>> {
  await requirePermission("template", "write");
  const actor = await getActor();
  return run(() => carryTaskChangeForward(actor, taskId, kind));
}

/** The undo toast of a carry-forward. */
export async function undoCarryForwardAction(auditId: string) {
  await requirePermission("template", "write");
  const actor = await getActor();
  return run(() => undoCarryForward(actor, auditId));
}

/** "Markt planen", step 3: the previous date's changes that are not in the template (read-only). */
export async function loadCatchUpAction(
  presetId: string,
  firstDate: string,
): Promise<CarryActionResult<CatchUp | null>> {
  await requirePermission("event", "write");
  const actor = await getActor();
  try {
    return { ok: true, data: await previousDateChanges(actor, presetId, firstDate) };
  } catch (error) {
    if (error instanceof CarryForwardError) return { ok: false, error: error.code };
    throw error;
  }
}
