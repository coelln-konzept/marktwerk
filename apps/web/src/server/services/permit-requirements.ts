import "server-only";
import {
  businessDate,
  can,
  isMonthDay,
  isVenueNeedType,
  MAX_MONEY_CENTS,
  type PermitCadence,
  planVenueNeeds,
  VENUE_NEED_DEFAULTS,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  contact,
  event,
  eventType,
  type PermitDeliverables,
  permitCadence,
  permitCategory,
  permitRequirement,
  permitType,
  venue,
} from "@marktwerk/db/schema";
import { and, eq, gte, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { fillLogbookForEvents } from "./permit-logbook";
import { checkedDeliverables, PermitInputError, type Tx } from "./permits";

type RequirementRow = typeof permitRequirement.$inferSelect;

const MAX_TITLE = 200;
const MAX_NOTES = 4000;
const MAX_LEAD_TIME_DAYS = 730;
/** The same limit the form parses the typische Gebühr with (`parseMoneyCents`). */
const MAX_FEE_CENTS = MAX_MONEY_CENTS;

export type RequirementInput = {
  category: (typeof permitCategory.enumValues)[number];
  permitType: (typeof permitType.enumValues)[number];
  title: string;
  /** Narrows the requirement to one event type; null = every event at the venue. */
  eventTypeId: string | null;
  authorityContactId: string | null;
  cadence: PermitCadence;
  leadTimeDays: number;
  submissionWindowStartMd: string | null;
  submissionWindowEndMd: string | null;
  expectedDecisionMd: string | null;
  typicalFeeCents: number | null;
  deliverables: PermitDeliverables;
  notes: string | null;
};

function toInput(row: RequirementRow): RequirementInput {
  return {
    category: row.category,
    permitType: row.permitType,
    title: row.title,
    eventTypeId: row.eventTypeId,
    authorityContactId: row.authorityContactId,
    cadence: row.cadence,
    leadTimeDays: row.leadTimeDays,
    submissionWindowStartMd: row.submissionWindowStartMd,
    submissionWindowEndMd: row.submissionWindowEndMd,
    expectedDecisionMd: row.expectedDecisionMd,
    typicalFeeCents: row.typicalFeeCents,
    deliverables: row.deliverables,
    notes: row.notes,
  };
}

/** An optional "MM-DD"; a day the month does not have (31.02.) fails with the field's own code. */
const optionalMonthDay = (
  value: unknown,
  code: "invalid_window_start" | "invalid_window_end" | "invalid_decision_day",
): string | null => {
  if (value === null || value === undefined || value === "") return null;
  if (!isMonthDay(value)) throw new PermitInputError(code);
  return value;
};

async function checked(tx: Tx, input: RequirementInput): Promise<RequirementInput> {
  const title = typeof input.title === "string" ? input.title.trim().replace(/\s+/g, " ") : "";
  if (title === "" || title.length > MAX_TITLE) throw new PermitInputError("invalid_title");
  if (!permitCategory.enumValues.includes(input.category))
    throw new PermitInputError("invalid_category");
  if (!permitType.enumValues.includes(input.permitType)) throw new PermitInputError("invalid_type");
  if (!permitCadence.enumValues.includes(input.cadence))
    throw new PermitInputError("invalid_cadence");
  if (
    !Number.isInteger(input.leadTimeDays) ||
    input.leadTimeDays < 0 ||
    input.leadTimeDays > MAX_LEAD_TIME_DAYS
  )
    throw new PermitInputError("invalid_lead_time");
  const fee = input.typicalFeeCents;
  if (fee !== null && (!Number.isSafeInteger(fee) || fee < 0 || fee > MAX_FEE_CENTS))
    throw new PermitInputError("invalid_fee");
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > MAX_NOTES) throw new PermitInputError("invalid_text");
  // An Antragsfenster has both ends or none (UX audit UX-008).
  const windowStart = optionalMonthDay(input.submissionWindowStartMd, "invalid_window_start");
  const windowEnd = optionalMonthDay(input.submissionWindowEndMd, "invalid_window_end");
  if (windowStart === null && windowEnd !== null)
    throw new PermitInputError("incomplete_window_start");
  if (windowStart !== null && windowEnd === null)
    throw new PermitInputError("incomplete_window_end");

  let eventTypeId: string | null = null;
  if (input.eventTypeId) {
    const [type] = isUuid(input.eventTypeId)
      ? await tx
          .select({ id: eventType.id })
          .from(eventType)
          .where(and(eq(eventType.id, input.eventTypeId), isNull(eventType.archivedAt)))
      : [];
    if (!type) throw new PermitInputError("invalid_event_type");
    eventTypeId = type.id;
  }
  let authorityContactId: string | null = null;
  if (input.authorityContactId) {
    const [found] = isUuid(input.authorityContactId)
      ? await tx
          .select({ id: contact.id })
          .from(contact)
          .where(and(eq(contact.id, input.authorityContactId), isNull(contact.archivedAt)))
      : [];
    if (!found) throw new PermitInputError("invalid_contact");
    authorityContactId = found.id;
  }
  return {
    category: input.category,
    permitType: input.permitType,
    title,
    eventTypeId,
    authorityContactId,
    cadence: input.cadence,
    leadTimeDays: input.leadTimeDays,
    submissionWindowStartMd: windowStart,
    submissionWindowEndMd: windowEnd,
    expectedDecisionMd: optionalMonthDay(input.expectedDecisionMd, "invalid_decision_day"),
    typicalFeeCents: fee,
    deliverables: checkedDeliverables(input.deliverables ?? {}),
    notes: notes === "" ? null : notes,
  };
}

async function lockRequirement(tx: Tx, id: string, includeArchived = false) {
  if (!isUuid(id)) throw new PermitInputError("not_found");
  const [row] = await tx
    .select()
    .from(permitRequirement)
    .where(
      includeArchived
        ? eq(permitRequirement.id, id)
        : and(eq(permitRequirement.id, id), isNull(permitRequirement.archivedAt)),
    )
    .for("update");
  if (!row) throw new PermitInputError("not_found");
  return row;
}

/**
 * New permit requirement ("blueprint") for a venue. Only events created from now on pick it up
 * automatically; `applyRequirementToUpcomingEvents` does it for the ones that exist already.
 * Audited as "permit_requirement.create".
 */
export async function createRequirement(
  actor: Actor,
  venueId: string,
  input: RequirementInput,
): Promise<{ id: string }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  return db.transaction(async (tx) => {
    const [place] = isUuid(venueId)
      ? await tx
          .select({ id: venue.id })
          .from(venue)
          .where(and(eq(venue.id, venueId), isNull(venue.archivedAt)))
      : [];
    if (!place) throw new PermitInputError("invalid_venue");
    const values = await checked(tx, input);
    const [row] = await tx
      .insert(permitRequirement)
      .values({ venueId: place.id, ...values })
      .returning({ id: permitRequirement.id });
    if (!row) throw new Error("insert failed");
    await audit(tx, actor.id, [
      {
        action: "permit_requirement.create",
        entityType: "permit_requirement",
        entityId: row.id,
        diff: { venueId: place.id, ...values },
      },
    ]);
    return row;
  });
}

/**
 * Edits a requirement. Permits that were created from it keep their own dates; the blueprint only
 * shapes what is created next. Returns the previous values for the undo toast (`undo: true`).
 * Audited as "permit_requirement.update" with {field: {from, to}}.
 */
export async function updateRequirement(
  actor: Actor,
  id: string,
  input: RequirementInput,
  options: { undo?: boolean } = {},
): Promise<{ changed: boolean; previous: RequirementInput }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockRequirement(tx, id);
    const values = await checked(tx, input);
    const previous = toInput(current);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(values) as (keyof RequirementInput)[]) {
      if (JSON.stringify(previous[key]) !== JSON.stringify(values[key]))
        changes[key] = { from: previous[key], to: values[key] };
    }
    if (Object.keys(changes).length === 0) return { changed: false, previous };
    await tx.update(permitRequirement).set(values).where(eq(permitRequirement.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit_requirement.update",
        entityType: "permit_requirement",
        entityId: id,
        diff: { changes, ...(options.undo ? { undo: true } : {}) },
      },
    ]);
    return { changed: true, previous };
  });
}

/** Removes a requirement from the venue (soft delete; permits made from it stay). */
export async function archiveRequirement(actor: Actor, id: string): Promise<{ title: string }> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockRequirement(tx, id);
    await tx
      .update(permitRequirement)
      .set({ archivedAt: new Date() })
      .where(eq(permitRequirement.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit_requirement.archive",
        entityType: "permit_requirement",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
    return { title: current.title };
  });
}

/** Undo of `archiveRequirement`. One that is not archived is left as it is (nothing written, AU27). */
export async function restoreRequirement(actor: Actor, id: string): Promise<{ title: string }> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockRequirement(tx, id, true);
    if (!current.archivedAt) return { title: current.title };
    await tx
      .update(permitRequirement)
      .set({ archivedAt: null })
      .where(eq(permitRequirement.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit_requirement.restore",
        entityType: "permit_requirement",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
    return { title: current.title };
  });
}

/**
 * Runs the logbook fill for the venue's upcoming events (not cancelled): attaches covering permits and
 * creates the missing ones. Idempotent. Returns how many permits and tasks were created.
 */
export async function applyRequirementsToUpcomingEvents(
  actor: Actor,
  venueId: string,
): Promise<{ events: number; permits: number; linked: number; tasks: number }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(venueId)) throw new PermitInputError("invalid_venue");
  return db.transaction(async (tx) => {
    const upcoming = await tx
      .select({ id: event.id })
      .from(event)
      .where(
        and(
          eq(event.venueId, venueId),
          isNull(event.archivedAt),
          ne(event.status, "cancelled"),
          gte(event.endsOn, businessDate()),
        ),
      );
    const fill = await fillLogbookForEvents(
      tx,
      upcoming.map((e) => e.id),
      actor,
    );
    return {
      events: upcoming.length,
      permits: fill.createdPermits.length,
      linked: fill.linked,
      tasks: fill.tasks,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// "Was braucht dieser Ort?" (Fahrplan R30)

/** What `setVenueNeeds` changed: the requirements it made and the ones it removed (for the undo toast). */
export type VenueNeedsChange = { created: string[]; archived: string[] };

async function lockLiveVenue(tx: Tx, venueId: string) {
  const [place] = isUuid(venueId)
    ? await tx
        .select({ id: venue.id })
        .from(venue)
        .where(and(eq(venue.id, venueId), isNull(venue.archivedAt)))
        .for("update")
    : [];
  if (!place) throw new PermitInputError("invalid_venue");
  return place;
}

/**
 * The dialog "Was braucht dieser Ort?" (product owner 2026-11-13, Fahrplan R30): sets the Ort's permit requirements
 * from the ticked permit types (core `VENUE_NEED_TYPES`). A ticked type without a live requirement gets one with the
 * defaults (`VENUE_NEED_DEFAULTS`: title, category, cadence, lead time; the rest is filled in on the requirement
 * form); the requirements of an unticked need type are removed (archived, like "Entfernen"). Types the dialog
 * does not offer are never touched (core `planVenueNeeds`). Like a new requirement, it shapes the events created
 * from now on; existing ones get it through "Auf kommende Veranstaltungen anwenden". Audited as
 * "permit_requirement.create" / ".archive" with `source: "venue_needs"`.
 */
export async function setVenueNeeds(
  actor: Actor,
  venueId: string,
  wanted: readonly string[],
): Promise<VenueNeedsChange> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!Array.isArray(wanted) || !wanted.every(isVenueNeedType))
    throw new PermitInputError("invalid_type");
  return db.transaction(async (tx) => {
    const place = await lockLiveVenue(tx, venueId);
    const current = await tx
      .select({
        id: permitRequirement.id,
        permitType: permitRequirement.permitType,
        title: permitRequirement.title,
      })
      .from(permitRequirement)
      .where(and(eq(permitRequirement.venueId, place.id), isNull(permitRequirement.archivedAt)));
    const plan = planVenueNeeds(current, wanted);
    // Removing a requirement is "Entfernen", which needs the delete grant.
    if (plan.archive.length > 0 && !can(actor.role, "permit", "delete")) forbidden();

    const created: { id: string; values: typeof permitRequirement.$inferInsert }[] = [];
    for (const type of plan.create) {
      const values = { venueId: place.id, permitType: type, ...VENUE_NEED_DEFAULTS[type] };
      const [row] = await tx
        .insert(permitRequirement)
        .values(values)
        .returning({ id: permitRequirement.id });
      if (!row) throw new Error("insert failed");
      created.push({ id: row.id, values });
    }
    const archived = plan.archive.map((r) => r.id);
    if (archived.length > 0)
      await tx
        .update(permitRequirement)
        .set({ archivedAt: new Date() })
        .where(inArray(permitRequirement.id, archived));
    await audit(tx, actor.id, [
      ...created.map(({ id, values }) => ({
        action: "permit_requirement.create",
        entityType: "permit_requirement",
        entityId: id,
        diff: { ...values, source: "venue_needs" },
      })),
      ...plan.archive.map((r) => ({
        action: "permit_requirement.archive",
        entityType: "permit_requirement",
        entityId: r.id,
        diff: { title: r.title, source: "venue_needs" },
      })),
    ]);
    return { created: created.map((c) => c.id), archived };
  });
}

/**
 * Undo of `setVenueNeeds` (the toast's "Rückgängig"): removes the requirements it made and brings back the ones it
 * removed, as far as they still belong to the Ort and are in that state. Audited with `undo: true`.
 */
export async function undoVenueNeeds(
  actor: Actor,
  venueId: string,
  change: VenueNeedsChange,
): Promise<{ changed: number }> {
  if (!can(actor.role, "permit", "write") || !can(actor.role, "permit", "delete")) forbidden();
  const ids = (list: unknown) =>
    Array.isArray(list)
      ? list.filter((id): id is string => typeof id === "string" && isUuid(id))
      : [];
  const created = ids(change?.created);
  const archived = ids(change?.archived);
  return db.transaction(async (tx) => {
    const place = await lockLiveVenue(tx, venueId);
    const removed =
      created.length === 0
        ? []
        : await tx
            .update(permitRequirement)
            .set({ archivedAt: new Date() })
            .where(
              and(
                inArray(permitRequirement.id, created),
                eq(permitRequirement.venueId, place.id),
                isNull(permitRequirement.archivedAt),
              ),
            )
            .returning({ id: permitRequirement.id, title: permitRequirement.title });
    const restored =
      archived.length === 0
        ? []
        : await tx
            .update(permitRequirement)
            .set({ archivedAt: null })
            .where(
              and(
                inArray(permitRequirement.id, archived),
                eq(permitRequirement.venueId, place.id),
                isNotNull(permitRequirement.archivedAt),
              ),
            )
            .returning({ id: permitRequirement.id, title: permitRequirement.title });
    await audit(tx, actor.id, [
      ...removed.map((r) => ({
        action: "permit_requirement.archive",
        entityType: "permit_requirement",
        entityId: r.id,
        diff: { title: r.title, source: "venue_needs", undo: true },
      })),
      ...restored.map((r) => ({
        action: "permit_requirement.restore",
        entityType: "permit_requirement",
        entityId: r.id,
        diff: { title: r.title, source: "venue_needs", undo: true },
      })),
    ]);
    return { changed: removed.length + restored.length };
  });
}
