import "server-only";
import { CLOSED_TASK_STATUSES, can } from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { dutyRole, event, eventDuty, staffMember, task } from "@marktwerk/db/schema";
import { and, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { auditTaskEffects } from "./task-effects";

export type EventDutyError = "not_found" | "invalid_role" | "invalid_staff" | "conflict";

export class EventDutyInputError extends Error {
  constructor(readonly code: EventDutyError) {
    super(code);
  }
}

/**
 * Who fills a duty role at one event (Team tab). `staffMemberId = null` leaves the role unassigned.
 * Only this event changes; the preset's default team stays as it is (templates never propagate).
 * Open tasks of that role that nobody assigned by hand follow the change (M2); `tasks` says how many.
 * `expected` (undo toast) makes the change apply only while the role still has that person, so a newer
 * change by someone else is not overwritten. Audited as "event.duty" with role and names as they were.
 */
export async function setEventDuty(
  actor: Actor,
  eventId: string,
  dutyRoleId: string,
  staffMemberId: string | null,
  expected?: string | null,
): Promise<{ changed: boolean; from: string | null; to: string | null; tasks: number }> {
  if (!can(actor.role, "event", "write")) forbidden();
  if (!isUuid(eventId)) throw new EventDutyInputError("not_found");
  if (!isUuid(dutyRoleId)) throw new EventDutyInputError("invalid_role");
  if (staffMemberId !== null && !isUuid(staffMemberId))
    throw new EventDutyInputError("invalid_staff");

  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ id: event.id })
      .from(event)
      .where(and(eq(event.id, eventId), isNull(event.archivedAt)))
      .for("update");
    if (!found) throw new EventDutyInputError("not_found");

    const [role] = await tx
      .select({
        id: dutyRole.id,
        key: dutyRole.key,
        nameDe: dutyRole.nameDe,
        nameEn: dutyRole.nameEn,
      })
      .from(dutyRole)
      .where(eq(dutyRole.id, dutyRoleId));
    if (!role) throw new EventDutyInputError("invalid_role");

    let toName: string | null = null;
    if (staffMemberId !== null) {
      const [person] = await tx
        .select({ name: staffMember.displayName })
        .from(staffMember)
        .where(
          and(
            eq(staffMember.id, staffMemberId),
            eq(staffMember.active, true),
            isNull(staffMember.archivedAt),
          ),
        );
      if (!person) throw new EventDutyInputError("invalid_staff");
      toName = person.name;
    }

    const [current] = await tx
      .select({ staffMemberId: eventDuty.staffMemberId, name: staffMember.displayName })
      .from(eventDuty)
      .innerJoin(staffMember, eq(staffMember.id, eventDuty.staffMemberId))
      .where(and(eq(eventDuty.eventId, eventId), eq(eventDuty.dutyRoleId, dutyRoleId)));
    const from = current?.staffMemberId ?? null;
    if (expected !== undefined && from !== expected) throw new EventDutyInputError("conflict");
    if (from === staffMemberId) return { changed: false, from, to: staffMemberId, tasks: 0 };

    const where = and(eq(eventDuty.eventId, eventId), eq(eventDuty.dutyRoleId, dutyRoleId));
    if (staffMemberId === null) await tx.delete(eventDuty).where(where);
    else if (from === null)
      await tx.insert(eventDuty).values({ eventId, dutyRoleId, staffMemberId });
    else await tx.update(eventDuty).set({ staffMemberId }).where(where);

    // M2: the open tasks of this role follow the person, except those somebody assigned by hand.
    const following = await tx
      .select({ id: task.id, assigneeId: task.assigneeId })
      .from(task)
      .where(
        and(
          eq(task.eventId, eventId),
          eq(task.dutyRoleId, dutyRoleId),
          eq(task.assigneeOverridden, false),
          notInArray(task.status, [...CLOSED_TASK_STATUSES]),
        ),
      )
      .orderBy(task.id)
      .for("update");
    const moved = following.length
      ? await tx
          .update(task)
          .set({ assigneeId: staffMemberId })
          .where(
            inArray(
              task.id,
              following.map((t) => t.id),
            ),
          )
          .returning({ id: task.id })
      : [];
    // Each task that changed hands says so in its Verlauf (AU27).
    await auditTaskEffects(
      tx,
      actor.id,
      "event_duty",
      following
        .filter((t) => t.assigneeId !== staffMemberId)
        .map((t) => ({
          taskId: t.id,
          before: { assigneeId: t.assigneeId },
          after: { assigneeId: staffMemberId },
        })),
      { eventId, role: role.key },
    );

    await audit(tx, actor.id, [
      {
        action: "event.duty",
        entityType: "event",
        entityId: eventId,
        diff: {
          role: role.key,
          roleDe: role.nameDe,
          roleEn: role.nameEn,
          from,
          fromName: current?.name ?? null,
          to: staffMemberId,
          toName,
          ...(moved.length > 0 ? { tasks: moved.length } : {}),
          ...(expected !== undefined ? { undo: true } : {}),
        },
      },
    ]);
    return { changed: true, from, to: staffMemberId, tasks: moved.length };
  });
}
