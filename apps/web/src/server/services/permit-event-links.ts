import "server-only";
import { can } from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { event, eventPermit, task } from "@marktwerk/db/schema";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { autoConfirmEvents } from "./event-lifecycle";
import { linkPermitTasks } from "./permit-task-links";
import { lockPermit, PermitInputError } from "./permits";

// ---------------------------------------------------------------------------------------------
// Which events a permit covers

/**
 * Adds events to a permit (e.g. one more event of the season). Archived and cancelled events are refused.
 * `relinkTaskIds` is the undo of `unlinkEventFromPermit`: those tasks of the added dates get the permit back.
 */
export async function linkEventsToPermit(
  actor: Actor,
  permitId: string,
  eventIds: string[],
  relinkTaskIds: string[] = [],
): Promise<{ added: number }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (
    !Array.isArray(eventIds) ||
    eventIds.length === 0 ||
    eventIds.length > 100 ||
    !eventIds.every(isUuid)
  )
    throw new PermitInputError("invalid_event");
  const relink = Array.isArray(relinkTaskIds) ? relinkTaskIds.filter(isUuid).slice(0, 200) : [];
  return db.transaction(async (tx) => {
    const p = await lockPermit(tx, permitId);
    const found = await tx
      .select({ id: event.id })
      .from(event)
      .where(
        and(inArray(event.id, eventIds), isNull(event.archivedAt), ne(event.status, "cancelled")),
      );
    if (found.length !== new Set(eventIds).size) throw new PermitInputError("invalid_event");
    const added = await tx
      .insert(eventPermit)
      .values(
        found.map((e) => ({ eventId: e.id, permitId, required: p.status !== "not_required" })),
      )
      .onConflictDoNothing()
      .returning({ eventId: eventPermit.eventId });
    if (added.length > 0) {
      const relinked =
        relink.length === 0
          ? []
          : await tx
              .update(task)
              .set({ permitId })
              .where(
                and(
                  inArray(task.id, relink),
                  isNull(task.permitId),
                  inArray(
                    task.eventId,
                    added.map((a) => a.eventId),
                  ),
                ),
              )
              .returning({ id: task.id });
      await audit(tx, actor.id, [
        {
          action: "permit.link",
          entityType: "permit",
          entityId: permitId,
          diff: {
            eventIds: added.map((a) => a.eventId),
            source: "manual",
            ...(relinked.length > 0 ? { relinkedTaskIds: relinked.map((t) => t.id) } : {}),
          },
        },
      ]);
      await linkPermitTasks(
        tx,
        added.map((a) => a.eventId),
        actor,
      );
      await autoConfirmEvents(
        tx,
        actor,
        added.map((a) => a.eventId),
        "permit_link",
      );
    }
    return { added: added.length };
  });
}

/**
 * Removes an event from a permit. The tasks of that date that were linked to the permit (a template task applying
 * for it, a per-date permit's own "… beantragen" task) lose the link (AU20, 2026-12-01): they no longer close with
 * the permit, and the date's lists stop showing the permit on them. Audited as "permit.unlink" with the tasks.
 */
export async function unlinkEventFromPermit(
  actor: Actor,
  permitId: string,
  eventId: string,
): Promise<{ removed: boolean; unlinkedTaskIds: string[] }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(eventId)) throw new PermitInputError("invalid_event");
  return db.transaction(async (tx) => {
    await lockPermit(tx, permitId);
    const removed = await tx
      .delete(eventPermit)
      .where(and(eq(eventPermit.permitId, permitId), eq(eventPermit.eventId, eventId)))
      .returning({ eventId: eventPermit.eventId });
    if (removed.length > 0) {
      const unlinked = await tx
        .update(task)
        .set({ permitId: null })
        .where(and(eq(task.permitId, permitId), eq(task.eventId, eventId)))
        .returning({ id: task.id });
      await audit(tx, actor.id, [
        {
          action: "permit.unlink",
          entityType: "permit",
          entityId: permitId,
          diff: {
            eventId,
            ...(unlinked.length > 0 ? { unlinkedTaskIds: unlinked.map((t) => t.id) } : {}),
          },
        },
      ]);
      return { removed: true, unlinkedTaskIds: unlinked.map((t) => t.id) };
    }
    return { removed: false, unlinkedTaskIds: [] };
  });
}

/** Whether one event needs this permit at all ("nicht nötig" for this event only). */
export async function setEventPermitRequired(
  actor: Actor,
  permitId: string,
  eventId: string,
  required: boolean,
): Promise<{ changed: boolean }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(eventId) || typeof required !== "boolean")
    throw new PermitInputError("invalid_event");
  return db.transaction(async (tx) => {
    await lockPermit(tx, permitId);
    const [row] = await tx
      .select()
      .from(eventPermit)
      .where(and(eq(eventPermit.permitId, permitId), eq(eventPermit.eventId, eventId)))
      .for("update");
    if (!row) throw new PermitInputError("invalid_event");
    if (row.required === required) return { changed: false };
    await tx
      .update(eventPermit)
      .set({ required })
      .where(and(eq(eventPermit.permitId, permitId), eq(eventPermit.eventId, eventId)));
    await audit(tx, actor.id, [
      {
        action: "permit.required",
        entityType: "permit",
        entityId: permitId,
        diff: { eventId, from: row.required, to: required },
      },
    ]);
    if (!required) await autoConfirmEvents(tx, actor, [eventId], "permit_required");
    return { changed: true };
  });
}
