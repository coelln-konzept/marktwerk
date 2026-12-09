import "server-only";
import {
  businessDate,
  can,
  defaultAnchors,
  defaultSchedule,
  endsOnFor,
  groupConsecutiveDates,
  isInEventDateRange,
  isIsoDate,
  MAX_PRICE_CENTS,
  parseSchedule,
  type Schedule,
  type ScheduledEvent,
  type StaffingRow,
  validateSchedule,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  auditLog,
  type DefaultDuties,
  dutyRole,
  event,
  eventAnchor,
  eventDuty,
  eventPreset,
  eventType,
  venue,
} from "@marktwerk/db/schema";
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { resolveNotificationsAbout } from "./notification-cleanup";
import { archiveUntouchedRunPermits, ensurePermitsForNewEvents } from "./permit-sync";
import { createNeedsTx } from "./staffing";
import { instantiateTemplatesForEvents } from "./task-instantiation";
import { parseStartWith, resolveStartTemplate, type StartWith } from "./task-sources";
import { type CatchUpPick, carryInTx, cleanPicks } from "./template-carry-forward";

/** At most this many events per run (a full season of one preset is ~10). */
export const MAX_DATES_PER_RUN = 60;

/** "Saison planen" creates every market's dates in one run (at most 60 per market, see `planSeason`). */
export const MAX_SEASON_DATES = 400;

/** Events last 1 to 14 days (same limit as presets, db check event_preset_duration). */
export const MAX_EVENT_DAYS = 14;

const MAX_NAME_LENGTH = 120;

export class EventInputError extends Error {}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A scheduled event plus its market (preset), so "Markt planen" can spot dates that exist already. */
export type ScheduleContextEvent = ScheduledEvent & { presetId: string | null };

/** Existing (not cancelled, not archived) events in a date window, for conflict checks. */
export async function scheduledEventsBetween(
  from: string,
  to: string,
): Promise<ScheduleContextEvent[]> {
  return db
    .select({
      id: event.id,
      name: event.name,
      presetId: event.presetId,
      venueId: event.venueId,
      startsOn: event.startsOn,
      endsOn: event.endsOn,
    })
    .from(event)
    .where(
      and(
        isNull(event.archivedAt),
        ne(event.status, "cancelled"),
        lte(event.startsOn, to),
        gte(event.endsOn, from),
      ),
    );
}

export function validateDates(dates: string[]): string[] {
  const unique = [...new Set(dates)].sort();
  if (unique.length === 0) throw new EventInputError("no_dates");
  if (unique.length > MAX_DATES_PER_RUN) throw new EventInputError("too_many_dates");
  if (!unique.every(isIsoDate)) throw new EventInputError("invalid_date");
  return unique;
}

/**
 * `validateDates` plus the plannable years (`isInEventDateRange`, UX-041): "Markt planen" refuses a typo like
 * 9999 or 0001 the way the Einzeltermin does, before anything is written (AU22). Preview and creation share it.
 */
export function validatePlannableDates(dates: string[], today: string = businessDate()): string[] {
  const days = validateDates(dates);
  if (!days.every((d) => isInEventDateRange(d, today)))
    throw new EventInputError("date_out_of_range");
  return days;
}

/** Where a new event came from (audit `source`): "season" = a market's date made by "Saison planen". */
export type EventSource = "preset" | "manual" | "agreement" | "season";

/** What every new event is copied from: a preset, or the data typed for a single event. */
export type EventTemplate = {
  presetId: string | null;
  eventTypeId: string;
  venueId: string;
  name: string;
  durationDays: number;
  /** The Zeitplan every new event gets a copy of (ADR 0022). */
  schedule: Schedule;
  pricePerMCents: number;
  bookingFeeCents: number;
  /** duty_role.key → staff_member.id; empty for events without a preset. */
  defaultDuties: DefaultDuties;
  /** Personalbedarf every new event gets a copy of (shift allocator); empty for events without a preset. */
  staffing: StaffingRow[];
};

export type CreatedEvent = { id: string; startsOn: string };

/** A day to create an event on; with `durationDays` it overrides the template's length (merged days). */
export type EventDay = string | { startsOn: string; durationDays: number };

/**
 * THE one service path that creates events (CLAUDE.md, data model "Generating events"): copies type,
 * venue, Zeitplan and prices from the template, sets the named anchors and the default duties, all inside
 * the caller's transaction with an audit entry per event. Presets ("Markt planen", "Saison planen"), single events and location
 * agreements only differ in where the template comes from (and the audit `source`); nothing else may
 * insert into `event`. Warnings (holidays, weekend cap, venue already booked) never block; the office
 * decides in the preview.
 *
 * `days` must already be validated (`validateDates`); a day with its own `durationDays` (merged days in
 * "Markt planen") overrides the template's length. Extended in M2 (checklists + tasks from the
 * preset's published templates) and M3 (logbook fill).
 */
export async function instantiateEvents(
  tx: Tx,
  actor: Actor,
  template: EventTemplate,
  days: EventDay[],
  source: EventSource,
  links: {
    locationAgreementId?: string;
    /**
     * Einzeltermin "Starten mit …" (spec B1): the tasks are an unlinked one-off copy of this template's published
     * version instead of the market's templates (the event has no market).
     */
    startFromTemplateId?: string | null;
  } = {},
): Promise<CreatedEvent[]> {
  if (!can(actor.role, "event", "write")) forbidden();
  const hasDuties = Object.keys(template.defaultDuties).length > 0;
  const roles = hasDuties
    ? await tx.select({ id: dutyRole.id, key: dutyRole.key }).from(dutyRole)
    : [];
  const roleIdByKey = new Map(roles.map((r) => [r.key, r.id]));
  const created: CreatedEvent[] = [];
  for (const day of days) {
    const startsOn = typeof day === "string" ? day : day.startsOn;
    const durationDays = typeof day === "string" ? template.durationDays : day.durationDays;
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > MAX_EVENT_DAYS)
      throw new EventInputError("invalid_duration");
    const endsOn = endsOnFor(startsOn, durationDays);
    const [row] = await tx
      .insert(event)
      .values({
        presetId: template.presetId,
        locationAgreementId: links.locationAgreementId ?? null,
        eventTypeId: template.eventTypeId,
        venueId: template.venueId,
        name: template.name,
        season: Number(startsOn.slice(0, 4)),
        startsOn,
        endsOn,
        schedule: template.schedule.map((row) => ({ ...row })),
        status: "planned",
        pricePerMCents: template.pricePerMCents,
        bookingFeeCents: template.bookingFeeCents,
        staffing: template.staffing.map((row) => ({ ...row })),
      })
      .returning({ id: event.id });
    if (!row) throw new Error("insert failed");
    const anchors = defaultAnchors(startsOn, durationDays);
    await tx
      .insert(eventAnchor)
      .values(Object.entries(anchors).map(([key, date]) => ({ eventId: row.id, key, date })));
    const duties = Object.entries(template.defaultDuties).flatMap(([key, staffMemberId]) => {
      const dutyRoleId = roleIdByKey.get(key);
      return dutyRoleId ? [{ eventId: row.id, dutyRoleId, staffMemberId }] : [];
    });
    if (duties.length > 0) await tx.insert(eventDuty).values(duties);
    created.push({ id: row.id, startsOn });
  }
  // Shift allocator: the needs of the new days (one service path, same transaction).
  await createNeedsTx(
    tx,
    created.map((c, i) => {
      const day = days[i];
      const durationDays =
        typeof day === "string" || day === undefined ? template.durationDays : day.durationDays;
      return {
        id: c.id,
        startsOn: c.startsOn,
        durationDays,
        staffing: template.staffing,
        schedule: template.schedule,
      };
    }),
  );
  // M2: one checklist per template linked to the preset, with its tasks (one service path, same transaction);
  // an Einzeltermin started from a template gets an unlinked copy of it (spec B1).
  const instantiated = await instantiateTemplatesForEvents(
    tx,
    actor,
    created.map((c) => c.id),
    { sourceTemplateId: links.startFromTemplateId ?? null },
  );
  // M3: ensure market_season, per_event, and season_bundle permits exist and flag already-filed ones (ADR 0026).
  await ensurePermitsForNewEvents(
    tx,
    created.map((c) => c.id),
    actor,
  );
  await audit(
    tx,
    actor.id,
    created.map((c) => ({
      action: "event.create",
      entityType: "event",
      entityId: c.id,
      diff: {
        ...(template.presetId ? { presetId: template.presetId } : {}),
        ...(links.locationAgreementId ? { locationAgreementId: links.locationAgreementId } : {}),
        ...(instantiated.startedFrom ? { startedFrom: instantiated.startedFrom } : {}),
        startsOn: c.startsOn,
        source,
      },
    })),
  );
  return created;
}

/** Template from an active preset. */
export async function presetTemplate(presetId: string): Promise<EventTemplate> {
  const preset = isUuid(presetId)
    ? await db.query.eventPreset.findFirst({
        where: and(eq(eventPreset.id, presetId), isNull(eventPreset.archivedAt)),
      })
    : undefined;
  if (!preset?.active) throw new EventInputError("preset_not_found");
  return {
    presetId: preset.id,
    eventTypeId: preset.eventTypeId,
    venueId: preset.venueId,
    name: preset.name,
    durationDays: preset.durationDays,
    schedule: preset.schedule,
    pricePerMCents: preset.pricePerMCents,
    bookingFeeCents: preset.bookingFeeCents,
    defaultDuties: preset.defaultDuties,
    staffing: preset.staffing,
  };
}

/** Event data typed in the office ("Einzeltermin" and agreement dates without a preset). */
export type ManualEventInput = {
  name: string;
  eventTypeId: string;
  venueId: string;
  durationDays: number;
  /** The Zeitplan as edited; left out = the default Zeitplan of a new market (ADR 0022). */
  schedule?: Schedule;
  pricePerMCents: number;
  bookingFeeCents: number;
};

const validCents = (cents: unknown) =>
  typeof cents === "number" &&
  Number.isSafeInteger(cents) &&
  cents >= 0 &&
  cents <= MAX_PRICE_CENTS;

/** Validates typed event data and turns it into a template (no preset, no default duties). */
export async function manualTemplate(input: ManualEventInput): Promise<EventTemplate> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name === "" || name.length > MAX_NAME_LENGTH) throw new EventInputError("invalid_name");
  if (
    !Number.isInteger(input.durationDays) ||
    input.durationDays < 1 ||
    input.durationDays > MAX_EVENT_DAYS
  )
    throw new EventInputError("invalid_duration");
  const schedule = input.schedule === undefined ? defaultSchedule() : parseSchedule(input.schedule);
  if (!schedule || validateSchedule(schedule, input.durationDays).length > 0)
    throw new EventInputError("invalid_schedule");
  if (!validCents(input.pricePerMCents) || !validCents(input.bookingFeeCents))
    throw new EventInputError("invalid_price");

  const [type] = isUuid(input.eventTypeId)
    ? await db
        .select({ id: eventType.id })
        .from(eventType)
        .where(and(eq(eventType.id, input.eventTypeId), isNull(eventType.archivedAt)))
    : [];
  if (!type) throw new EventInputError("invalid_event_type");
  const [place] = isUuid(input.venueId)
    ? await db
        .select({ id: venue.id })
        .from(venue)
        .where(and(eq(venue.id, input.venueId), isNull(venue.archivedAt)))
    : [];
  if (!place) throw new EventInputError("invalid_venue");

  return {
    presetId: null,
    eventTypeId: type.id,
    venueId: place.id,
    name,
    durationDays: input.durationDays,
    schedule,
    pricePerMCents: input.pricePerMCents,
    bookingFeeCents: input.bookingFeeCents,
    defaultDuties: {},
    staffing: [],
  };
}

/**
 * Generation from a preset ("Aus Vorlage erzeugen"): one planned event per date, or with `merge` one event per
 * run of consecutive dates (Saturday + Sunday → one two-day event; never shorter than the preset). `carry`: the
 * changes ticked in the catch-up list (spec A3), carried into the market's template first (`carryInTx`, same
 * transaction), so the new dates are made from the updated template.
 */
export async function createEventsFromPreset(
  actor: Actor,
  presetId: string,
  dates: string[],
  options: { merge?: boolean; carry?: CatchUpPick[] } = {},
) {
  if (!can(actor.role, "event", "write")) forbidden();
  const days = validatePlannableDates(dates);
  const picks = cleanPicks(options.carry);
  if (picks.length > 0 && !can(actor.role, "template", "write")) forbidden();
  const template = await presetTemplate(presetId);
  const plan: EventDay[] = options.merge
    ? groupConsecutiveDates(days, template.durationDays, MAX_EVENT_DAYS)
    : days;
  return db.transaction(async (tx) => {
    for (const pick of picks) await carryInTx(tx, actor, pick.taskId, pick.kind, presetId);
    return instantiateEvents(tx, actor, template, plan, "preset");
  });
}

/**
 * Einzeltermin ("Neuer Einzeltermin"): one planned event, no preset, empty team. `startWith`
 * ("Starten mit", spec B1) picks where its tasks come from: a market's template, the event type's Typvorlage, the
 * Grundvorlage or none ("Leer", the default). The event stays without a market (`preset_id` null: no Kürzel, not
 * in the market's season, no carry-forward); its tasks are an unlinked copy made by the one instantiation path.
 */
export async function createManualEvent(
  actor: Actor,
  input: ManualEventInput & { startsOn: string; startWith?: StartWith },
): Promise<CreatedEvent> {
  if (!can(actor.role, "event", "write")) forbidden();
  const days = validateDates([input.startsOn]);
  // A typo like 9999 or 0001 would create an event nobody finds again (UX-041).
  if (!isInEventDateRange(input.startsOn, businessDate()))
    throw new EventInputError("date_out_of_range");
  const startWith =
    input.startWith === undefined ? { kind: "empty" as const } : parseStartWith(input.startWith);
  if (!startWith) throw new EventInputError("invalid_start");
  const template = await manualTemplate(input);
  const [created] = await db.transaction(async (tx) => {
    const source = await resolveStartTemplate(tx, startWith, template.eventTypeId);
    if (source === undefined) throw new EventInputError("invalid_start");
    return instantiateEvents(tx, actor, template, days, "manual", {
      startFromTemplateId: source?.templateId ?? null,
    });
  });
  if (!created) throw new Error("insert failed");
  return created;
}

/** Did this audit entry belong to the creation of the event (not to later work on it)? */
function isCreationEntry(entry: { action: string; diff: unknown }): boolean {
  if (entry.action === "event.create") return true;
  // Confirmed right away because existing permits already cover it (logbook fill, same transaction).
  const diff = (entry.diff ?? {}) as { auto?: boolean; source?: string };
  return entry.action === "event.status" && diff.auto === true && diff.source === "logbook_fill";
}

/**
 * What else the run made for the undone dates (AU21): the permits it created only for them and nobody touched since
 * are archived (`archiveUntouchedRunPermits`, restorable in the Archiv), and the notifications about those dates and
 * permits are marked done.
 */
async function undoRunLeftovers(tx: Tx, actor: Actor, eventIds: string[]) {
  if (eventIds.length === 0) return;
  const permitIds = await archiveUntouchedRunPermits(tx, actor.id, eventIds);
  await resolveNotificationsAbout(tx, "event", eventIds);
  await resolveNotificationsAbout(tx, "permit", permitIds);
}

/**
 * Undo of a generation run ("Rückgängig" toast): archives the events the run just created. Freshly
 * created events are recognised by their audit trail, not by status (new events start as "geplant", or
 * "bestätigt" if existing permits cover them): the event must have an `event.create` entry and nothing
 * else except its automatic confirmation at creation. Anything anyone changed since (status, notes,
 * dates, …) stays untouched. The permits, tasks and notifications the run made for the archived dates go with
 * them (`undoRunLeftovers`). Returns how many dates were undone; 0 = nothing (the UI says it is too late).
 */
export async function undoGeneratedEvents(actor: Actor, ids: string[]) {
  if (!can(actor.role, "event", "write")) forbidden();
  // A "Saison planen" run is undone as a whole, so up to its limit.
  if (ids.length === 0 || ids.length > MAX_SEASON_DATES)
    throw new EventInputError("invalid_selection");
  const wanted = [...new Set(ids.filter((id) => isUuid(id)))];
  return db.transaction(async (tx) => {
    if (wanted.length === 0) return 0;
    const rows = await tx
      .select({ id: event.id })
      .from(event)
      .where(and(inArray(event.id, wanted), isNull(event.archivedAt)))
      .orderBy(event.id)
      .for("update");
    if (rows.length === 0) return 0;
    const trail = await tx
      .select({ entityId: auditLog.entityId, action: auditLog.action, diff: auditLog.diff })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "event"),
          inArray(
            auditLog.entityId,
            rows.map((r) => r.id),
          ),
        ),
      );
    const untouched = rows.filter((r) => {
      const own = trail.filter((t) => t.entityId === r.id);
      return own.some((t) => t.action === "event.create") && own.every(isCreationEntry);
    });
    if (untouched.length === 0) return 0;
    const archived = await tx
      .update(event)
      .set({ archivedAt: new Date() })
      .where(
        inArray(
          event.id,
          untouched.map((u) => u.id),
        ),
      )
      .returning({ id: event.id });
    await audit(
      tx,
      actor.id,
      archived.map((a) => ({
        action: "event.archive",
        entityType: "event",
        entityId: a.id,
        diff: { reason: "undo" },
      })),
    );
    await undoRunLeftovers(
      tx,
      actor,
      archived.map((a) => a.id),
    );
    return archived.length;
  });
}
