import "server-only";
import {
  businessDate,
  can,
  canRejectPermit,
  canTransitionPermit,
  isUnfiled,
  livePermitStatus,
  PERMIT_STATUSES,
  type PermitDates,
  type PermitStatus,
  permitCoversApplication,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { auditLog, event, eventPermit, permit, task } from "@marktwerk/db/schema";
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { type AutoConfirmSource, autoConfirmEvents } from "./event-lifecycle";
import {
  assertPermitDates,
  checkedDate,
  checkedText,
  lockPermit,
  MAX_REFERENCE,
  OPEN_TASK,
  PermitInputError,
  type Tx,
} from "./permits";
import { auditTaskEffects, statusEffects } from "./task-effects";
import { completeTasksForPermit } from "./task-status";

// ---------------------------------------------------------------------------------------------
// Status flow

export type PermitStatusState = {
  status: PermitStatus;
  appliedAt: string | null;
  grantedAt: string | null;
  /** Set when the step also wrote these fields (beantragt / genehmigt with details); undo restores them. */
  expectedDecisionOn?: string | null;
  referenceNo?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  /** Set when the step cleared or wrote it ("Abgelehnt", applying again); undo restores it. */
  rejectedOn?: string | null;
};

/**
 * What a person enters with a step (UX-017, UX-048): "Beantragt am" and "Entscheidung erwartet bis" when
 * marking it applied; Aktenzeichen, "Erteilt am" and the validity when marking it granted. A field left
 * out keeps its value; null / "" clears it (an empty expected decision = the answer is not watched).
 * "Beantragt am" cannot be cleared this way: a filed permit has an application date (UX-008), so an empty
 * one counts as left out.
 */
export type PermitStepDetails = {
  appliedAt?: string | null;
  expectedDecisionOn?: string | null;
  referenceNo?: string | null;
  grantedAt?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
};

const STEP_FIELDS: Partial<Record<PermitStatus, readonly (keyof PermitStepDetails)[]>> = {
  applied: ["appliedAt", "expectedDecisionOn"],
  granted: ["referenceNo", "grantedAt", "validFrom", "validUntil"],
};

export const isPermitStatus = (value: unknown): value is PermitStatus =>
  typeof value === "string" && (PERMIT_STATUSES as readonly string[]).includes(value);

/**
 * Re-evaluates the events a permit belongs to after it was granted or set "nicht nötig" (AU20, 2026-12-01: both
 * count as held; see `autoConfirmEvents`).
 */
async function autoConfirmEventsOfPermit(
  tx: Tx,
  actor: Pick<Actor, "id" | "staffMemberId">,
  permitId: string,
  source: AutoConfirmSource,
) {
  const linked = await tx
    .select({ eventId: eventPermit.eventId })
    .from(eventPermit)
    .where(eq(eventPermit.permitId, permitId));
  await autoConfirmEvents(
    tx,
    actor,
    linked.map((l) => l.eventId),
    source,
  );
}

/**
 * Moves a permit along its flow (Fehlt → Beantragt → Erteilt; nicht nötig; superseded). Marking it applied /
 * granted stamps today into `applied_at` / `granted_at` if empty and completes the open "beantragen" task;
 * not_required / superseded cancel it. Applying again after a rejection clears `rejected_on`. Granted and "nicht
 * nötig" re-run the auto-confirm of its dates (AU20). Returns what the undo toast needs (previous state, the tasks
 * that were closed). Audited as "permit.status". The retired values (`preparing`, `rejected`) are never written.
 */
export async function setPermitStatus(
  actor: Actor,
  id: string,
  to: string,
  details: PermitStepDetails = {},
): Promise<{
  changed: boolean;
  previous: PermitStatusState;
  closedTaskIds: string[];
}> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitStatus(to)) throw new PermitInputError("invalid_status");
  // Only the fields that belong to this step; anything else is ignored.
  const step: PermitStepDetails = {};
  for (const key of STEP_FIELDS[to] ?? []) {
    if (!(key in details)) continue;
    step[key] =
      key === "referenceNo"
        ? checkedText(details.referenceNo, MAX_REFERENCE)
        : checkedDate(details[key]);
  }
  if (to === "applied" && step.appliedAt === null) delete step.appliedAt;
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    const previous: PermitStatusState = {
      status: current.status,
      appliedAt: current.appliedAt,
      grantedAt: current.grantedAt,
    };
    for (const key of Object.keys(step) as (keyof PermitStepDetails)[])
      (previous as Record<string, unknown>)[key] = current[key];
    if (current.status === to) return { changed: false, previous, closedTaskIds: [] };
    if (!canTransitionPermit(current.status, to)) throw new PermitInputError("invalid_transition");

    const today = businessDate();
    const set: Partial<typeof permit.$inferInsert> = { status: to, ...step };
    // Today is the application date only when it is filed now: a step back from "Genehmigt" to
    // "Beantragt" must not invent one (UX-008).
    if (
      to === "applied" &&
      !("appliedAt" in step) &&
      !current.appliedAt &&
      isUnfiled(current.status)
    )
      set.appliedAt = today;
    // Applied for again: the "abgelehnt am" hint is over.
    if (to === "applied" && current.rejectedOn !== null) {
      set.rejectedOn = null;
      previous.rejectedOn = current.rejectedOn;
    }
    if (to === "granted" && !("grantedAt" in step) && !current.grantedAt) set.grantedAt = today;
    // Back from "Genehmigt": the permit was not granted after all, "Erteilt am" would be stale (a
    // replaced permit keeps it: it was granted). Undo writes `previous.grantedAt` back.
    if (current.status === "granted" && to !== "granted" && to !== "superseded")
      set.grantedAt = null;
    assertPermitDates({ ...current, ...(set as PermitDates) }, Object.keys(set));
    await tx.update(permit).set(set).where(eq(permit.id, id));

    let closedTaskIds: string[] = [];
    if (permitCoversApplication(to)) {
      // The template tasks that apply for this permit ("Marktgenehmigung beantragen") are done as well.
      const linked = await tx
        .select({ id: task.id })
        .from(task)
        .where(
          and(
            eq(task.permitId, id),
            eq(task.source, "template"),
            inArray(task.status, [...OPEN_TASK]),
          ),
        );
      closedTaskIds = await completeTasksForPermit(
        tx,
        actor,
        id,
        linked.map((t) => t.id),
      );
    }
    if (to === "applied" || to === "granted" || to === "not_required" || to === "superseded") {
      const done = to === "applied" || to === "granted";
      const own = await tx
        .select({ id: task.id, from: task.status })
        .from(task)
        .where(
          and(
            eq(task.permitId, id),
            eq(task.source, "permit"),
            inArray(task.status, [...OPEN_TASK]),
          ),
        )
        .orderBy(task.id)
        .for("update");
      if (own.length > 0)
        await tx
          .update(task)
          .set(
            done
              ? {
                  status: "done",
                  completedAt: new Date(),
                  completedByStaffMemberId: actor.staffMemberId,
                }
              : { status: "cancelled" },
          )
          .where(
            inArray(
              task.id,
              own.map((t) => t.id),
            ),
          );
      // The permit's own tasks say in their Verlauf why they closed (AU27).
      await auditTaskEffects(
        tx,
        actor.id,
        "permit_status",
        statusEffects(own, done ? "done" : "cancelled"),
        { permitId: id },
      );
      closedTaskIds = [...closedTaskIds, ...own.map((t) => t.id)];
    }
    await audit(tx, actor.id, [
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id,
        diff: {
          from: current.status,
          to,
          closedTaskIds,
          ...(Object.keys(step).length > 0 ? { details: step } : {}),
          // What the undo toast writes back (AU11: never taken from the client).
          previous,
        },
      },
    ]);
    if (to === "granted" || to === "not_required")
      await autoConfirmEventsOfPermit(tx, actor, id, "permit_status");
    return { changed: true, previous, closedTaskIds };
  });
}

/**
 * Undo of `setPermitStatus` / `rejectPermit` (toast): reads the previous state and the tasks that were closed from
 * the newest status entry of the permit (AU11: the client only names the permit and the status it expects). Only
 * while that entry produced the status the permit still has (nobody changed it since) and is not itself an undo;
 * otherwise `conflict`. Entries from before AU11 carry no `previous` and are not undoable.
 */
export async function restorePermitStatus(
  actor: Actor,
  id: string,
  expected: string,
): Promise<{ changed: boolean }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitStatus(expected)) throw new PermitInputError("invalid_status");
  if (!isUuid(id)) throw new PermitInputError("not_found");
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    if (current.status !== expected) throw new PermitInputError("conflict");
    const [last] = await tx
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "permit"),
          eq(auditLog.entityId, id),
          inArray(auditLog.action, ["permit.status", "permit.reject"]),
        ),
      )
      .orderBy(desc(auditLog.at), desc(auditLog.id))
      .limit(1);
    const diff = (last?.diff ?? null) as {
      to?: unknown;
      undo?: unknown;
      previous?: PermitStatusState;
      closedTaskIds?: unknown;
    } | null;
    if (
      !diff ||
      diff.to !== expected ||
      diff.undo === true ||
      !diff.previous ||
      !isPermitStatus(diff.previous.status)
    )
      throw new PermitInputError("conflict");
    const closedTaskIds = Array.isArray(diff.closedTaskIds)
      ? diff.closedTaskIds.filter((v): v is string => typeof v === "string")
      : [];
    return writeRestore(tx, actor, id, current.status, diff.previous, closedTaskIds);
  });
}

/**
 * Writes `previous` (server-side values only: an audit entry or the permit itself) back and reopens the tasks that
 * were closed with the step. Audited as "permit.status" with `undo`.
 */
async function writeRestore(
  tx: Tx,
  actor: Actor,
  id: string,
  from: PermitStatus,
  previous: PermitStatusState,
  closedTaskIds: string[],
): Promise<{ changed: boolean }> {
  // An old log entry may name a retired value: it is written as what it means now (Fehlt).
  const status = livePermitStatus(previous.status);
  const restore: Partial<typeof permit.$inferInsert> = {
    status,
    appliedAt: checkedDate(previous.appliedAt),
    grantedAt: checkedDate(previous.grantedAt),
  };
  // The fields the step wrote as well (beantragt / genehmigt with details).
  if ("expectedDecisionOn" in previous)
    restore.expectedDecisionOn = checkedDate(previous.expectedDecisionOn);
  if ("validFrom" in previous) restore.validFrom = checkedDate(previous.validFrom);
  if ("validUntil" in previous) restore.validUntil = checkedDate(previous.validUntil);
  if ("referenceNo" in previous)
    restore.referenceNo = checkedText(previous.referenceNo, MAX_REFERENCE);
  if ("rejectedOn" in previous) restore.rejectedOn = checkedDate(previous.rejectedOn);
  await tx.update(permit).set(restore).where(eq(permit.id, id));
  const ids = closedTaskIds.filter(isUuid);
  let reopened: string[] = [];
  if (ids.length > 0) {
    const rows = await tx
      .select({ id: task.id, from: task.status })
      .from(task)
      .where(
        and(
          inArray(task.id, ids),
          eq(task.permitId, id),
          or(eq(task.status, "done"), eq(task.status, "cancelled")),
          // Tasks of a cancelled event stay cancelled with it (cancel cascade); tasks without an event are unaffected.
          or(
            isNull(task.eventId),
            notInArray(
              task.eventId,
              tx.select({ id: event.id }).from(event).where(eq(event.status, "cancelled")),
            ),
          ),
        ),
      )
      .orderBy(task.id)
      .for("update");
    reopened = rows.map((r) => r.id);
    if (reopened.length > 0)
      await tx
        .update(task)
        .set({ status: "todo", completedAt: null, completedByStaffMemberId: null })
        .where(inArray(task.id, reopened));
    await auditTaskEffects(tx, actor.id, "permit_status", statusEffects(rows, "todo"), {
      permitId: id,
    });
  }
  await audit(tx, actor.id, [
    {
      action: "permit.status",
      entityType: "permit",
      entityId: id,
      diff: { from, to: status, undo: true, reopenedTaskIds: reopened },
    },
  ]);
  if (status === "granted" || status === "not_required")
    await autoConfirmEventsOfPermit(tx, actor, id, "permit_status");
  return { changed: true };
}

/**
 * Makes a superseded permit valid again ("Ersetzt" clicked by mistake, handwritten notes 2026-11): back to
 * the status it had before (granted, or Fehlt for a formerly rejected one; read from the audit log) with the tasks that were
 * cancelled with it reopened. The same write as the undo toast, so it works after the toast has gone.
 */
export async function reinstatePermit(
  actor: Actor,
  id: string,
): Promise<{ changed: boolean; status: PermitStatus; closedTaskIds: string[] }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  const [current] = await db
    .select({ status: permit.status, appliedAt: permit.appliedAt, grantedAt: permit.grantedAt })
    .from(permit)
    .where(eq(permit.id, id));
  if (!current) throw new PermitInputError("not_found");
  if (current.status !== "superseded") throw new PermitInputError("conflict");
  const [last] = await db
    .select({ diff: auditLog.diff })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.action, "permit.status"),
        eq(auditLog.entityId, id),
        sql`${auditLog.diff}->>'to' = 'superseded'`,
      ),
    )
    .orderBy(desc(auditLog.at))
    .limit(1);
  const diff = (last?.diff ?? {}) as { from?: unknown; closedTaskIds?: unknown };
  // Without a log entry (superseded by a renewal), the permit was held: back to "Genehmigt".
  const status: PermitStatus =
    isPermitStatus(diff.from) && diff.from !== "superseded" ? diff.from : "granted";
  const closedTaskIds = Array.isArray(diff.closedTaskIds)
    ? diff.closedTaskIds.filter((v): v is string => typeof v === "string")
    : [];
  const result = await db.transaction(async (tx) => {
    const locked = await lockPermit(tx, id);
    if (locked.status !== "superseded") throw new PermitInputError("conflict");
    return writeRestore(
      tx,
      actor,
      id,
      "superseded",
      { status, appliedAt: locked.appliedAt, grantedAt: locked.grantedAt },
      closedTaskIds,
    );
  });
  return { ...result, status, closedTaskIds };
}

/**
 * "Abgelehnt" (the "…" menu, product owner 2026-12-01): the authority turned a filed permit down. It goes back to
 * Fehlt (`not_started`) with `rejected_on` = today, so it counts as missing again and shows "abgelehnt am …" until it
 * is applied for again (`setPermitStatus` to applied clears it). The application date and the expected decision
 * belonged to the rejected application and are cleared; the undo toast writes them back through
 * `restorePermitStatus` (expected status `not_started`). Tasks stay as they are. Audited as "permit.reject".
 */
export async function rejectPermit(
  actor: Actor,
  id: string,
): Promise<{ changed: true; previous: PermitStatusState; closedTaskIds: string[] }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    if (!canRejectPermit(current.status)) throw new PermitInputError("invalid_transition");
    const rejectedOn = businessDate();
    const previous: PermitStatusState = {
      status: current.status,
      appliedAt: current.appliedAt,
      grantedAt: current.grantedAt,
      expectedDecisionOn: current.expectedDecisionOn,
      rejectedOn: current.rejectedOn,
    };
    await tx
      .update(permit)
      .set({ status: "not_started", rejectedOn, appliedAt: null, expectedDecisionOn: null })
      .where(eq(permit.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit.reject",
        entityType: "permit",
        entityId: id,
        diff: {
          from: current.status,
          to: "not_started",
          rejectedOn,
          appliedAt: current.appliedAt,
          expectedDecisionOn: current.expectedDecisionOn,
          previous,
        },
      },
    ]);
    return { changed: true, previous, closedTaskIds: [] };
  });
}
