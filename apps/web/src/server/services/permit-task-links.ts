import "server-only";
import {
  permitCoverRank,
  permitCoversApplication,
  permitTypesAppliedFor as permitTypesAppliedForCore,
} from "@marktwerk/core";
import {
  eventPermit,
  permit,
  permitRequirement,
  type permitType,
  task,
  templateItem,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Actor } from "../actor";
import type { Tx } from "./permits";
import { completeTasksForPermit } from "./task-status";

/**
 * The permit type a task applies for: its template item's, else its own `task.permit_type` (a task without an item
 * that was copied from one: an unlinked copy of an Einzeltermin, a task imported from another date; TV15).
 */
const applyingType = sql<PermitTypeValue | null>`coalesce(${templateItem.permitType}, ${task.permitType})`;

type PermitTypeValue = (typeof permitType.enumValues)[number];

/**
 * Tasks of these events that apply for a permit type and are still free: not linked to a permit, not deleted.
 * Template tasks, and tasks copied from a template item (they keep its permit type); earliest due first.
 */
export async function freeApplyingTasks(tx: Tx, eventIds: readonly string[]) {
  const rows = await tx
    .select({ id: task.id, eventId: task.eventId, permitType: applyingType })
    .from(task)
    .leftJoin(templateItem, eq(templateItem.id, task.templateItemId))
    .where(
      and(
        inArray(task.eventId, [...eventIds]),
        inArray(task.source, ["template", "manual"]),
        isNull(task.permitId),
        isNotNull(applyingType),
        ne(task.status, "cancelled"),
      ),
    )
    .orderBy(asc(task.dueAt), asc(task.id));
  return rows.flatMap((r) => (r.permitType ? [{ ...r, permitType: r.permitType }] : []));
}

/**
 * The per-date permits of these events (a permit covering several dates has its own apply task, ADR 0024): the ones
 * a template task can apply for.
 */
async function perDatePermits(tx: Tx, eventIds: readonly string[]) {
  return tx
    .select({
      permitId: permit.id,
      permitType: permit.permitType,
      status: permit.status,
      createdAt: permit.createdAt,
      eventId: eventPermit.eventId,
      required: eventPermit.required,
    })
    .from(eventPermit)
    .innerJoin(permit, eq(permit.id, eventPermit.permitId))
    .leftJoin(permitRequirement, eq(permitRequirement.id, permit.requirementId))
    .where(
      and(
        inArray(eventPermit.eventId, [...eventIds]),
        isNull(permit.archivedAt),
        ne(permit.status, "superseded"),
        or(isNull(permit.requirementId), eq(permitRequirement.cadence, "per_event")),
      ),
    );
}

/** Of these permits, the ones that have a task applying for them already (own "… beantragen" or a linked task). */
async function permitsWithApplyingTask(
  tx: Tx,
  permits: readonly { permitId: string }[],
): Promise<Set<string>> {
  const ids = [...new Set(permits.map((p) => p.permitId))];
  if (ids.length === 0) return new Set();
  const rows = await tx
    .select({ permitId: task.permitId })
    .from(task)
    .where(and(inArray(task.permitId, ids), ne(task.status, "cancelled")));
  return new Set(rows.flatMap((r) => (r.permitId ? [r.permitId] : [])));
}

/**
 * The permit types this date needs no further apply task for: each of its per-date permits of the type has a task
 * applying for it. "Aufgaben importieren…" shows an item or task naming such a type as already there, so an import
 * never gives a permit a second apply task (TV15).
 */
export async function permitTypesAppliedFor(tx: Tx, eventId: string): Promise<Set<string>> {
  const permits = await perDatePermits(tx, [eventId]);
  return permitTypesAppliedForCore(permits, await permitsWithApplyingTask(tx, permits));
}

/**
 * THE one place that links template tasks to permits (UX pass 2026-10-22): a task whose template item names
 * a permit type (`template_item.permit_type`, e.g. "Halteverbot beantragen" → no_parking) gets
 * `task.permit_id` = the event's per-date permit of that type (required permits first, then the one that is
 * furthest along). A task copied from such an item without the link (an Einzeltermin's unlinked copy, a task
 * imported from another date) carries the type itself (`task.permit_type`) and is linked the same way (TV15). Called after instantiation, the logbook fill, linking a permit to events and applying
 * requirements to existing events. Idempotent; tasks that already carry a permit are left alone.
 *
 * ADR 0024: a template task only applies for a `per_event` permit (or a hand-made one without a requirement,
 * linked to its event). A permit covering several dates is applied for once per Ort and season through its own
 * "… beantragen" task, so template tasks are never linked to it: such an item (e.g. an old "Marktgenehmigung
 * beantragen" in a template) simply stays a plain task of its date.
 *
 * One task applies for a permit, never two: a permit that already has one (its own "… beantragen" task, or a
 * template task linked before) takes no second, and of several template tasks naming its type only the earliest due
 * is linked. The others stay plain tasks. So an item added to a template later, or a hand-made permit linked to
 * several dates, never gives a permit a second applying task.
 *
 * With an `actor`, open tasks whose permit is applied for / granted are completed right away (audited as
 * "task.status", reason "Genehmigung beantragt/erteilt"). Returns the number of linked tasks and the completed ones.
 */
export async function linkPermitTasks(
  tx: Tx,
  eventIds: readonly string[],
  actor?: Pick<Actor, "id"> & { staffMemberId?: string | null },
): Promise<{ linked: number; completedTaskIds: string[] }> {
  const result = { linked: 0, completedTaskIds: [] as string[] };
  const ids = [...new Set(eventIds)];
  if (ids.length === 0) return result;
  const open = await freeApplyingTasks(tx, ids);
  if (open.length === 0) return result;

  const candidates = await perDatePermits(tx, ids);
  const rank = (c: (typeof candidates)[number]) =>
    (c.required && c.status !== "not_required" ? 0 : 100) + permitCoverRank(c.status);
  const taken = await permitsWithApplyingTask(tx, candidates);

  const byPermit = new Map<string, string[]>();
  for (const t of open) {
    const best = candidates
      .filter((c) => c.eventId === t.eventId && c.permitType === t.permitType)
      .sort((a, b) => rank(a) - rank(b) || a.createdAt.getTime() - b.createdAt.getTime())[0];
    if (!best || taken.has(best.permitId)) continue;
    taken.add(best.permitId);
    byPermit.set(best.permitId, [t.id]);
  }

  for (const [permitId, taskIds] of byPermit) {
    await tx.update(task).set({ permitId }).where(inArray(task.id, taskIds));
    result.linked += taskIds.length;
  }
  if (!actor) return result;

  const statusOf = new Map(candidates.map((c) => [c.permitId, c.status]));
  for (const [permitId, taskIds] of byPermit) {
    const status = statusOf.get(permitId);
    if (!status || !permitCoversApplication(status)) continue;
    result.completedTaskIds.push(
      ...(await completeTasksForPermit(
        tx,
        { id: actor.id, staffMemberId: actor.staffMemberId ?? null },
        permitId,
        taskIds,
      )),
    );
  }
  return result;
}
