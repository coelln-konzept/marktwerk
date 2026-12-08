import "server-only";
import { createHash } from "node:crypto";
import {
  businessDate,
  expectedDecisionAfter,
  fillApplyBy,
  isUnfiled,
  permitApplyTaskTitle,
  permitCoverRank,
  permitCovers,
  permitCoversSeveralEvents,
  permitInstanceTitle,
  seasonFor,
} from "@marktwerk/core";
import { insertNotifications } from "@marktwerk/db";
import {
  dutyRole,
  event,
  eventDuty,
  eventPermit,
  permit,
  permitRequirement,
  task,
  venue,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../actor";
import { audit } from "./audit";
import { autoConfirmEvents } from "./event-lifecycle";
import { freeApplyingTasks, linkPermitTasks } from "./permit-task-links";
import { dueAtOf, OPEN_TASK, type PermitRow, type Tx } from "./permits";

// ---------------------------------------------------------------------------------------------
// Logbook fill (called by instantiateEvents)

export type FillResult = {
  /** Permit instances created because nothing existing covered the event. */
  createdPermits: string[];
  /** event_permit rows added (both for created and for existing permits). */
  linked: number;
  /** Tasks created for missing permits. */
  tasks: number;
};

/** The permit types template tasks name, by their event. */
function itemTypesBy(rows: (readonly [string | null, string | null])[]): Map<string, Set<string>> {
  const byOwner = new Map<string, Set<string>>();
  for (const [owner, type] of rows) {
    if (!owner || !type) continue;
    byOwner.set(owner, (byOwner.get(owner) ?? new Set()).add(type));
  }
  return byOwner;
}

/** The "… beantragen" task of a permit made by the system (task text is data in German, like template items). */
export function permitApplyTaskValues(input: {
  permitId: string;
  requirementTitle: string;
  /** Only for a per-date permit: the date it belongs to. A permit covering several dates has no event. */
  eventId: string | null;
  applyBy: string;
  dutyRoleId: string | null;
  assigneeId: string | null;
}) {
  return {
    eventId: input.eventId,
    permitId: input.permitId,
    source: "permit" as const,
    title: permitApplyTaskTitle(input.requirementTitle),
    phase: "pre" as const,
    category: "permits" as const,
    priority: "normal" as const,
    dutyRoleId: input.dutyRoleId,
    assigneeId: input.assigneeId,
    dueAt: dueAtOf(input.applyBy),
  };
}

/**
 * Logbook fill for new events (data model, "Generating events"): for each permit requirement of the
 * event's venue (narrowed by event type) attach an existing permit that covers the event (season, year,
 * multi-year or standing), or create a missing permit instance (`not_started`, `apply_by` from `fillApplyBy`:
 * event day minus lead time respecting the submission window, for a season permit the season's calendar deadline;
 * expected decision from the requirement) with one
 * task for it (`source = permit`, category permits, due at `apply_by`, assigned to the event's "permits"
 * duty holder). Idempotent: an event that already has a permit for a requirement is skipped. Runs inside
 * the caller's transaction; `actor` only decides whether the audit entries are written.
 *
 * ADR 0024: a permit covering several dates is one per Ort (requirement) and season, whatever market the dates
 * belong to (shared Orte are handled by hand); it always gets its own "… beantragen" task without an event, and
 * template tasks never apply for it. Planning the dates is what makes it (SAI8, no nightly job): the first date of
 * a season at the Ort creates it with the season's calendar apply-by (`fillApplyBy`), later dates link to it. Only a per-date permit leaves its application to a template task of that
 * event that names its type (`linkPermitTasks`), so no task applies twice for the same permit.
 */
export async function fillLogbookForEvents(
  tx: Tx,
  eventIds: string[],
  actor?: Pick<Actor, "id"> & { staffMemberId?: string | null },
  today: string = businessDate(),
): Promise<FillResult> {
  const result: FillResult = { createdPermits: [], linked: 0, tasks: 0 };
  if (eventIds.length === 0) return result;
  const events = await tx
    .select({
      id: event.id,
      venueId: event.venueId,
      eventTypeId: event.eventTypeId,
      startsOn: event.startsOn,
      endsOn: event.endsOn,
      season: event.season,
    })
    .from(event)
    .where(and(inArray(event.id, eventIds), isNull(event.archivedAt)))
    .orderBy(asc(event.startsOn), asc(event.id));
  if (events.length === 0) return result;

  // Two runs at one Ort at the same time (two tabs, a double click) would both find no season permit and both make
  // one (AU22). Locking the Orte first makes the second run wait and then see the first one's permits. NO KEY UPDATE:
  // the new events' foreign keys already hold KEY SHARE on these rows, which FOR UPDATE would deadlock against.
  const venueIds = [...new Set(events.map((e) => e.venueId))].sort();
  await tx
    .select({ id: venue.id })
    .from(venue)
    .where(inArray(venue.id, venueIds))
    .orderBy(venue.id)
    .for("no key update");

  const requirements = await tx
    .select()
    .from(permitRequirement)
    .where(
      and(
        inArray(permitRequirement.venueId, [...new Set(events.map((e) => e.venueId))]),
        isNull(permitRequirement.archivedAt),
      ),
    );
  if (requirements.length === 0) return result;

  const ids = events.map((e) => e.id);
  const [role] = await tx
    .select({ id: dutyRole.id, defaultStaffMemberId: dutyRole.defaultStaffMemberId })
    .from(dutyRole)
    .where(eq(dutyRole.key, "permits"));
  const holders = role
    ? await tx
        .select({ eventId: eventDuty.eventId, staffMemberId: eventDuty.staffMemberId })
        .from(eventDuty)
        .where(and(inArray(eventDuty.eventId, ids), eq(eventDuty.dutyRoleId, role.id)))
    : [];
  const holderOf = new Map(holders.map((h) => [h.eventId, h.staffMemberId]));
  const permits = await tx
    .select()
    .from(permit)
    .where(
      and(
        inArray(
          permit.requirementId,
          requirements.map((r) => r.id),
        ),
        isNull(permit.archivedAt),
      ),
    );
  const linkedRows = await tx
    .select({ eventId: eventPermit.eventId, permitId: eventPermit.permitId })
    .from(eventPermit)
    .where(inArray(eventPermit.eventId, ids));
  const linked = new Set(linkedRows.map((l) => `${l.eventId}:${l.permitId}`));

  const appliesTo = (req: (typeof requirements)[number], ev: (typeof events)[number]) =>
    req.venueId === ev.venueId && (!req.eventTypeId || req.eventTypeId === ev.eventTypeId);

  // Template tasks (and their unlinked or imported copies) that apply for a per-date permit of some type
  // ("Halteverbot beantragen"): they are linked to the permit afterwards, so the fill must not add a second
  // "beantragen" task for the same work. One that applies for another permit already is not free for this one.
  const templateCovered = itemTypesBy(
    (await freeApplyingTasks(tx, ids)).map((t) => [t.eventId, t.permitType] as const),
  );

  const linkedEvents = new Map<string, string[]>();
  const newTasks: { assignee: string | null; permitId: string }[] = [];

  async function link(p: PermitRow, eventId: string) {
    await tx
      .insert(eventPermit)
      .values({ eventId, permitId: p.id, required: p.status !== "not_required" })
      .onConflictDoNothing();
    linked.add(`${eventId}:${p.id}`);
    linkedEvents.set(p.id, [...(linkedEvents.get(p.id) ?? []), eventId]);
    result.linked += 1;
  }

  for (const ev of events) {
    for (const req of requirements) {
      if (!appliesTo(req, ev)) continue;
      const own = permits.filter((p) => p.requirementId === req.id);
      if (own.some((p) => linked.has(`${ev.id}:${p.id}`))) continue;

      const applyBy = fillApplyBy(req, ev.startsOn, ev.season, today);

      // The permit that is already held comes first.
      const covering = own
        .filter((p) => permitCovers(req.cadence, p, ev))
        .sort((a, b) => permitCoverRank(a.status) - permitCoverRank(b.status))[0];
      if (covering) {
        await link(covering, ev.id);
        // An earlier event joined a permit that is not filed yet: the deadline moves forward.
        if (
          isUnfiled(covering.status) &&
          (covering.applyBy === null || applyBy < covering.applyBy)
        ) {
          covering.applyBy = applyBy;
          await tx.update(permit).set({ applyBy }).where(eq(permit.id, covering.id));
          await tx
            .update(task)
            .set({ dueAt: dueAtOf(applyBy) })
            .where(
              and(
                eq(task.permitId, covering.id),
                eq(task.source, "permit"),
                eq(task.dueOverridden, false),
                inArray(task.status, [...OPEN_TASK]),
              ),
            );
        }
        continue;
      }

      const holder = holderOf.get(ev.id) ?? role?.defaultStaffMemberId ?? null;
      const [created] = await tx
        .insert(permit)
        .values({
          requirementId: req.id,
          venueId: req.venueId,
          season: seasonFor(req.cadence, ev.season),
          category: req.category,
          permitType: req.permitType,
          title: permitInstanceTitle(req.title, req.cadence, ev.startsOn),
          authorityContactId: req.authorityContactId,
          status: "not_started",
          applyBy,
          expectedDecisionOn: expectedDecisionAfter(applyBy, req.expectedDecisionMd),
          responsibleStaffMemberId: holder,
        })
        .returning();
      if (!created) throw new Error("insert failed");
      permits.push(created);
      result.createdPermits.push(created.id);
      await link(created, ev.id);
      const perDate = !permitCoversSeveralEvents(req.cadence);
      if (perDate && templateCovered.get(ev.id)?.has(req.permitType)) continue;
      await tx.insert(task).values(
        permitApplyTaskValues({
          permitId: created.id,
          requirementTitle: req.title,
          // A permit that covers several dates belongs to no single event; only per-date permits show on one.
          eventId: perDate ? ev.id : null,
          applyBy,
          dutyRoleId: role?.id ?? null,
          assigneeId: holder,
        }),
      );
      result.tasks += 1;
      newTasks.push({ assignee: holder, permitId: created.id });
    }
  }

  if (actor) {
    await audit(tx, actor.id, [
      ...result.createdPermits.map((id) => ({
        action: "permit.create",
        entityType: "permit",
        entityId: id,
        diff: { source: "logbook_fill", eventIds: linkedEvents.get(id) ?? [] },
      })),
      ...[...linkedEvents]
        .filter(([id]) => !result.createdPermits.includes(id))
        .map(([id, eventIds]) => ({
          action: "permit.link",
          entityType: "permit",
          entityId: id,
          diff: { source: "logbook_fill", eventIds },
        })),
    ]);
  }

  // Template tasks that apply for these permits get linked (and close when the permit is in already).
  await linkPermitTasks(tx, ids, actor);

  // Events whose required permits are all held already (an existing permit covers them) start confirmed.
  if (actor) {
    await autoConfirmEvents(
      tx,
      { id: actor.id, staffMemberId: actor.staffMemberId ?? null },
      ids,
      "logbook_fill",
    );
  }

  await notifyPermitTasks(tx, newTasks, "permit-fill");
  return result;
}

/** One grouped "assigned" notification per person for new "… beantragen" tasks instead of one per task. */
export async function notifyPermitTasks(
  tx: Tx,
  newTasks: readonly { assignee: string | null; permitId: string }[],
  dedupePrefix: string,
): Promise<void> {
  const byAssignee = new Map<string, string[]>();
  for (const t of newTasks) {
    if (t.assignee) byAssignee.set(t.assignee, [...(byAssignee.get(t.assignee) ?? []), t.permitId]);
  }
  await insertNotifications(
    tx,
    [...byAssignee].map(([staffMemberId, permitIds]) => ({
      recipientStaffMemberId: staffMemberId,
      reason: "assigned" as const,
      subjectType: "permit",
      subjectId: permitIds[0],
      title:
        permitIds.length === 1
          ? "Neue Aufgabe: Genehmigung beantragen"
          : `${permitIds.length} neue Aufgaben: Genehmigungen beantragen`,
      link: "/genehmigungen?fokus=fehlt",
      dedupeKey: `assigned:${dedupePrefix}:${createHash("sha1").update(permitIds.sort().join(",")).digest("hex").slice(0, 16)}`,
    })),
  );
}
