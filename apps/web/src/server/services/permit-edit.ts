import "server-only";
import { createHash } from "node:crypto";
import {
  addDays,
  businessDate,
  can,
  isUnfiled,
  type PermitDateField,
  type PermitDates,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  dutyRole,
  event,
  eventPermit,
  type PermitDeliverables,
  permit,
  permitCategory,
  permitRequirement,
  permitType,
  task,
  venue,
} from "@marktwerk/db/schema";
import { and, asc, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { permitApplyTaskValues } from "./permit-logbook";
import { linkPermitTasks } from "./permit-task-links";
import {
  assertPermitDates,
  checkedConditions,
  checkedContact,
  checkedDate,
  checkedDeliverables,
  checkedStaff,
  checkedText,
  checkedTitle,
  dueAtOf,
  lockPermit,
  MAX_NOTES,
  MAX_REFERENCE,
  OPEN_TASK,
  PermitInputError,
  type PermitRow,
  type Tx,
} from "./permits";
import { auditTaskEffects, auditTasksCreated, statusEffects } from "./task-effects";

// ---------------------------------------------------------------------------------------------
// Creating a permit by hand

export type NewPermitInput = {
  venueId: string;
  category: (typeof permitCategory.enumValues)[number];
  permitType: (typeof permitType.enumValues)[number];
  title: string;
  season: number | null;
  applyBy: string | null;
  /** Added from an event's Genehmigungen tab: linked to that event (same venue) in the same transaction. */
  eventId?: string | null;
};

/**
 * "Genehmigung anlegen": a permit that no requirement produced (a one-off, or something the venue's
 * blueprint does not know yet). Starts as `not_started`; with an apply-by date it also gets the task
 * "beantragen", so it cannot be forgotten. Audited as "permit.create".
 */
export async function createPermit(actor: Actor, input: NewPermitInput): Promise<{ id: string }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  const title = checkedTitle(input.title);
  if (!permitCategory.enumValues.includes(input.category))
    throw new PermitInputError("invalid_category");
  if (!permitType.enumValues.includes(input.permitType)) throw new PermitInputError("invalid_type");
  if (
    input.season !== null &&
    (!Number.isInteger(input.season) || input.season < 2000 || input.season > 2100)
  )
    throw new PermitInputError("invalid_season");
  const applyBy = checkedDate(input.applyBy);
  if (!isUuid(input.venueId)) throw new PermitInputError("invalid_venue");

  return db.transaction(async (tx) => {
    const [place] = await tx
      .select({ id: venue.id })
      .from(venue)
      .where(and(eq(venue.id, input.venueId), isNull(venue.archivedAt)));
    if (!place) throw new PermitInputError("invalid_venue");
    let eventId: string | null = null;
    if (input.eventId) {
      const [found] = isUuid(input.eventId)
        ? await tx
            .select({ id: event.id })
            .from(event)
            .where(
              and(
                eq(event.id, input.eventId),
                eq(event.venueId, place.id),
                isNull(event.archivedAt),
                ne(event.status, "cancelled"),
              ),
            )
        : [];
      if (!found) throw new PermitInputError("invalid_event");
      eventId = found.id;
    }
    const [role] = await tx
      .select({ id: dutyRole.id, defaultStaffMemberId: dutyRole.defaultStaffMemberId })
      .from(dutyRole)
      .where(eq(dutyRole.key, "permits"));
    const holder = role?.defaultStaffMemberId ?? null;
    const [row] = await tx
      .insert(permit)
      .values({
        venueId: place.id,
        season: input.season,
        category: input.category,
        permitType: input.permitType,
        title,
        applyBy,
        responsibleStaffMemberId: holder,
      })
      .returning({ id: permit.id });
    if (!row) throw new Error("insert failed");
    if (applyBy) {
      const created = await tx
        .insert(task)
        .values(
          permitApplyTaskValues({
            permitId: row.id,
            requirementTitle: title,
            eventId: null,
            applyBy,
            dutyRoleId: role?.id ?? null,
            assigneeId: holder,
          }),
        )
        .returning({ id: task.id });
      await auditTasksCreated(
        tx,
        actor.id,
        "permit",
        created.map((t) => t.id),
        { permitId: row.id },
      );
    }
    await audit(tx, actor.id, [
      {
        action: "permit.create",
        entityType: "permit",
        entityId: row.id,
        diff: {
          source: "manual",
          venueId: place.id,
          title,
          applyBy,
          ...(eventId ? { eventId } : {}),
        },
      },
    ]);
    if (eventId) {
      await tx.insert(eventPermit).values({ eventId, permitId: row.id, required: true });
      await linkPermitTasks(tx, [eventId], actor);
    }
    return row;
  });
}

// ---------------------------------------------------------------------------------------------
// Editing the fields of a permit

export type PermitPatch = Partial<{
  title: string;
  referenceNo: string | null;
  authorityContactId: string | null;
  season: number | null;
  applyBy: string | null;
  appliedAt: string | null;
  expectedDecisionOn: string | null;
  grantedAt: string | null;
  validFrom: string | null;
  validUntil: string | null;
  conditions: string[];
  deliverablesReceived: PermitDeliverables;
  responsibleStaffMemberId: string | null;
  notes: string | null;
  /**
   * Only honoured with `undo`: whether the apply-by was set by hand before the edit (`updatePermit` returns it in
   * `previous` when it marks a hand edit, so the undo toast writes it back).
   */
  applyByOverridden: boolean;
}>;

/** Equality of plain values and objects regardless of key order. */
function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .sort(([x], [y]) => x.localeCompare(y))
            .map(([k, val]) => [k, norm(val)]),
        )
      : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

async function normalizedPatch(tx: Tx, patch: PermitPatch): Promise<PermitPatch> {
  const out: PermitPatch = {};
  if ("title" in patch) out.title = checkedTitle(patch.title);
  if ("referenceNo" in patch) out.referenceNo = checkedText(patch.referenceNo, MAX_REFERENCE);
  if ("notes" in patch) out.notes = checkedText(patch.notes, MAX_NOTES);
  if ("authorityContactId" in patch)
    out.authorityContactId = await checkedContact(tx, patch.authorityContactId);
  if ("responsibleStaffMemberId" in patch)
    out.responsibleStaffMemberId = await checkedStaff(tx, patch.responsibleStaffMemberId);
  if ("season" in patch) {
    const season = patch.season ?? null;
    if (season !== null && (!Number.isInteger(season) || season < 2000 || season > 2100))
      throw new PermitInputError("invalid_season");
    out.season = season;
  }
  for (const key of [
    "applyBy",
    "appliedAt",
    "expectedDecisionOn",
    "grantedAt",
    "validFrom",
    "validUntil",
  ] as const) {
    if (key in patch) out[key] = checkedDate(patch[key]);
  }
  if ("conditions" in patch) out.conditions = checkedConditions(patch.conditions);
  if ("deliverablesReceived" in patch)
    out.deliverablesReceived = checkedDeliverables(patch.deliverablesReceived);
  return out;
}

/** Stable key of a condition's task: edits to other conditions never duplicate or lose it. */
export function conditionKey(permitId: string, text: string): string {
  return `permit_condition:${permitId}:${createHash("sha1").update(text).digest("hex").slice(0, 16)}`;
}

/**
 * Conditions (Auflagen) of a permit become tasks (`source = permit_condition`), one per condition.
 * Existing ones are kept, new ones created, open tasks of removed conditions cancelled. A condition that comes back
 * (the undo of its removal, or typed again) reopens its cancelled task instead of making a second one (AU19). Due the
 * day before the first upcoming event the permit covers (none → no due date).
 */
async function syncConditionTasks(
  tx: Tx,
  actorId: string,
  p: PermitRow,
  conditions: string[],
  today: string,
) {
  const existing = await tx
    .select({ id: task.id, key: task.templateStableKey, from: task.status })
    .from(task)
    .where(and(eq(task.permitId, p.id), eq(task.source, "permit_condition")))
    .orderBy(task.id)
    .for("update");
  const have = new Map(existing.map((t) => [t.key, t]));
  const wanted = new Map(conditions.map((text) => [conditionKey(p.id, text), text]));

  const [next] = await tx
    .select({ startsOn: event.startsOn })
    .from(eventPermit)
    .innerJoin(event, eq(event.id, eventPermit.eventId))
    .where(
      and(
        eq(eventPermit.permitId, p.id),
        eq(eventPermit.required, true),
        gte(event.startsOn, today),
        isNull(event.archivedAt),
        ne(event.status, "cancelled"),
      ),
    )
    .orderBy(asc(event.startsOn))
    .limit(1);
  const dueDay = next ? addDays(next.startsOn, -1) : null;
  const [role] = await tx
    .select({ id: dutyRole.id })
    .from(dutyRole)
    .where(eq(dutyRole.key, "permits"));

  const created = [...wanted].filter(([key]) => !have.has(key));
  if (created.length > 0) {
    const rows = await tx
      .insert(task)
      .values(
        created.map(([key, text]) => ({
          permitId: p.id,
          source: "permit_condition" as const,
          templateStableKey: key,
          title: text,
          phase: "pre" as const,
          category: "permits" as const,
          dutyRoleId: role?.id ?? null,
          assigneeId: p.responsibleStaffMemberId,
          dueAt: dueDay ? dueAtOf(dueDay) : null,
        })),
      )
      .returning({ id: task.id });
    // Each condition's task says where it came from (AU27).
    await auditTasksCreated(
      tx,
      actorId,
      "permit_condition",
      rows.map((r) => r.id),
      { permitId: p.id },
    );
  }
  const back = existing.filter((t) => t.key && wanted.has(t.key) && t.from === "cancelled");
  if (back.length > 0) {
    await tx
      .update(task)
      .set({ status: "todo", completedAt: null, completedByStaffMemberId: null })
      .where(
        inArray(
          task.id,
          back.map((t) => t.id),
        ),
      );
    await auditTaskEffects(tx, actorId, "permit_condition", statusEffects(back, "todo"), {
      permitId: p.id,
    });
  }
  const dropped = existing.filter(
    (t) => t.key && !wanted.has(t.key) && (OPEN_TASK as readonly string[]).includes(t.from),
  );
  if (dropped.length > 0) {
    await tx
      .update(task)
      .set({ status: "cancelled" })
      .where(
        inArray(
          task.id,
          dropped.map((t) => t.id),
        ),
      );
    await auditTaskEffects(tx, actorId, "permit_condition", statusEffects(dropped, "cancelled"), {
      permitId: p.id,
    });
  }
  return { created: created.length, cancelled: dropped.length, reopened: back.length };
}

/**
 * A permit still to apply for that gets an apply-by date later (made without one) gets its "… beantragen" task then
 * (AU19), as `createPermit` gives it one right away. Only when no task applies for it yet (its own, or a template task
 * linked to it; a cancelled one does not count). Assigned like the logbook fill does it: the responsible person, else
 * the "permits" duty holder.
 */
async function ensureApplyTask(tx: Tx, actorId: string, p: PermitRow, applyBy: string) {
  if (!isUnfiled(p.status)) return;
  const [applying] = await tx
    .select({ id: task.id })
    .from(task)
    .where(
      and(
        eq(task.permitId, p.id),
        inArray(task.source, ["permit", "template"]),
        ne(task.status, "cancelled"),
      ),
    )
    .limit(1);
  if (applying) return;
  const [role] = await tx
    .select({ id: dutyRole.id, defaultStaffMemberId: dutyRole.defaultStaffMemberId })
    .from(dutyRole)
    .where(eq(dutyRole.key, "permits"));
  const [req] = p.requirementId
    ? await tx
        .select({ title: permitRequirement.title })
        .from(permitRequirement)
        .where(eq(permitRequirement.id, p.requirementId))
    : [];
  const created = await tx
    .insert(task)
    .values(
      permitApplyTaskValues({
        permitId: p.id,
        requirementTitle: req?.title ?? p.title,
        eventId: null,
        applyBy,
        dutyRoleId: role?.id ?? null,
        assigneeId: p.responsibleStaffMemberId ?? role?.defaultStaffMemberId ?? null,
      }),
    )
    .returning({ id: task.id });
  await auditTasksCreated(
    tx,
    actorId,
    "permit",
    created.map((t) => t.id),
    { permitId: p.id },
  );
}

/**
 * Edits fields of a permit (reference number, dates, conditions, received deliverables, responsible
 * person, notes). Changing the apply-by date moves the open "beantragen" task, marks the date as set by hand (a moved
 * Termin no longer moves it, UX-D3) and gives a permit still to apply for that has no applying task one (AU19);
 * clearing it clears the task's due date. The responsible person is the assignee of the open permit tasks (unless
 * somebody assigned them by hand); new conditions become tasks. Returns the previous values of the changed fields, which an undo toast writes back with
 * `undo: true`. Audited as "permit.update" with {field: {from, to}}.
 */
export async function updatePermit(
  actor: Actor,
  id: string,
  patch: PermitPatch,
  options: { undo?: boolean } = {},
): Promise<{ changed: boolean; previous: PermitPatch }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    const next = await normalizedPatch(tx, patch);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const previous: Record<string, unknown> = {};
    const update: Record<string, unknown> = {};
    for (const key of Object.keys(next) as (keyof PermitPatch)[]) {
      if (sameJson(current[key], next[key])) continue;
      changes[key] = { from: current[key], to: next[key] };
      previous[key] = current[key];
      update[key] = next[key];
    }
    if (Object.keys(changes).length === 0) return { changed: false, previous: {} };
    // A person set "Antrag bis": a moved Termin leaves it alone from now on (UX-D3). The undo writes the mark back.
    if ("applyBy" in update) {
      if (!options.undo) {
        update.applyByOverridden = true;
        previous.applyByOverridden = current.applyByOverridden;
      } else if (typeof patch.applyByOverridden === "boolean")
        update.applyByOverridden = patch.applyByOverridden;
    }

    // Dates must fit together (UX-008). Only the changed fields are judged, so an old inconsistency
    // never blocks an unrelated edit; the undo toast writes back what was there before.
    assertPermitDates(
      { ...current, ...(update as PermitDates) },
      Object.keys(update) as PermitDateField[],
      options.undo === true,
    );

    const [updated] = await tx
      .update(permit)
      .set(update as Partial<typeof permit.$inferInsert>)
      .where(eq(permit.id, id))
      .returning();
    if (!updated) throw new Error("update failed");

    if ("applyBy" in update) {
      // The open "beantragen" task follows; a cleared date clears its due date (AU19).
      const applyBy = update.applyBy as string | null;
      const dueAt = applyBy ? dueAtOf(applyBy) : null;
      const following = await tx
        .select({ id: task.id, dueAt: task.dueAt })
        .from(task)
        .where(
          and(
            eq(task.permitId, id),
            eq(task.source, "permit"),
            eq(task.dueOverridden, false),
            inArray(task.status, [...OPEN_TASK]),
          ),
        )
        .orderBy(task.id)
        .for("update");
      if (following.length > 0)
        await tx
          .update(task)
          .set({ dueAt })
          .where(
            inArray(
              task.id,
              following.map((t) => t.id),
            ),
          );
      await auditTaskEffects(
        tx,
        actor.id,
        "permit",
        following
          .filter((t) => (t.dueAt?.getTime() ?? null) !== (dueAt?.getTime() ?? null))
          .map((t) => ({
            taskId: t.id,
            before: { dueAt: t.dueAt?.toISOString() ?? null },
            after: { dueAt: dueAt?.toISOString() ?? null },
          })),
        { permitId: id },
      );
      if (applyBy) await ensureApplyTask(tx, actor.id, updated, applyBy);
    }
    if ("responsibleStaffMemberId" in update) {
      const assigneeId = updated.responsibleStaffMemberId;
      const following = await tx
        .select({ id: task.id, assigneeId: task.assigneeId })
        .from(task)
        .where(
          and(
            eq(task.permitId, id),
            inArray(task.source, ["permit", "permit_condition"]),
            eq(task.assigneeOverridden, false),
            inArray(task.status, [...OPEN_TASK]),
          ),
        )
        .orderBy(task.id)
        .for("update");
      if (following.length > 0)
        await tx
          .update(task)
          .set({ assigneeId })
          .where(
            inArray(
              task.id,
              following.map((t) => t.id),
            ),
          );
      await auditTaskEffects(
        tx,
        actor.id,
        "permit",
        following
          .filter((t) => t.assigneeId !== assigneeId)
          .map((t) => ({
            taskId: t.id,
            before: { assigneeId: t.assigneeId },
            after: { assigneeId },
          })),
        { permitId: id },
      );
    }
    if ("conditions" in update)
      await syncConditionTasks(tx, actor.id, updated, updated.conditions, businessDate());

    await audit(tx, actor.id, [
      {
        action: "permit.update",
        entityType: "permit",
        entityId: id,
        diff: { changes, ...(options.undo ? { undo: true } : {}) },
      },
    ]);
    return { changed: true, previous: previous as PermitPatch };
  });
}
