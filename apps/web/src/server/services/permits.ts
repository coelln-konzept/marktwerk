import "server-only";
import { createHash } from "node:crypto";
import {
  addDays,
  can,
  canRejectPermit,
  canTransitionPermit,
  expectedDecisionAfter,
  fillApplyBy,
  isIsoDate,
  isUnfiled,
  livePermitStatus,
  PERMIT_STATUSES,
  type PermitDateField,
  type PermitDateIssueCode,
  type PermitDates,
  type PermitStatus,
  permitApplyDueAt,
  permitApplyTaskTitle,
  permitCoverRank,
  permitCovers,
  permitCoversApplication,
  permitCoversSeveralEvents,
  permitDateIssues,
  permitInstanceTitle,
  permitTypesAppliedFor as permitTypesAppliedForCore,
  seasonFor,
} from "@marktwerk/core";
import { insertNotifications } from "@marktwerk/db";
import {
  auditLog,
  contact,
  dutyRole,
  event,
  eventDuty,
  eventPermit,
  type PermitDeliverables,
  permit,
  permitCategory,
  permitRequirement,
  permitType,
  staffMember,
  task,
  templateItem,
  venue,
} from "@marktwerk/db/schema";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { forbidden } from "next/navigation";
import { todayIn } from "@/lib/format";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { type AutoConfirmSource, autoConfirmEvents } from "./event-lifecycle";
import { completeTasksForPermit } from "./tasks";

export type PermitErrorCode =
  | "not_found"
  | "invalid_title"
  | "invalid_category"
  | "invalid_type"
  | "invalid_venue"
  | "invalid_contact"
  | "invalid_staff"
  | "invalid_season"
  | "invalid_date"
  | "invalid_period"
  | "invalid_text"
  | "invalid_conditions"
  | "invalid_deliverables"
  | "invalid_status"
  | "invalid_transition"
  | "invalid_event"
  | "invalid_requirement"
  | "invalid_lead_time"
  | "invalid_fee"
  | "invalid_window_start"
  | "invalid_window_end"
  | "invalid_decision_day"
  | "incomplete_window_start"
  | "incomplete_window_end"
  | PermitDateIssueCode
  | "invalid_cadence"
  | "invalid_event_type"
  | "conflict";

export class PermitInputError extends Error {
  constructor(readonly code: PermitErrorCode) {
    super(code);
  }
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type PermitRow = typeof permit.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TITLE = 200;
const MAX_REFERENCE = 100;
const MAX_NOTES = 4000;
const MAX_CONDITIONS = 30;
const MAX_CONDITION_LENGTH = 300;
const MAX_DELIVERABLE_KEYS = 20;

/** Tasks that are still to be done (the statuses before done / skipped / cancelled). */
const OPEN_TASK = ["todo", "in_progress", "waiting_external", "blocked"] as const;

const dueAtOf = (day: string) => permitApplyDueAt(day);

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
  today: string = todayIn(),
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
async function freeApplyingTasks(tx: Tx, eventIds: readonly string[]) {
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

// ---------------------------------------------------------------------------------------------
// Input checks

const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

function checkedDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isIsoDate(value)) throw new PermitInputError("invalid_date");
  return value;
}

/**
 * Throws the first date issue (`permitDateIssues`) that touches one of the `changed` fields, with the
 * issue's code so the form can mark the field. An undo only keeps the validity in order: it restores
 * what was there before, even an older inconsistency.
 */
function assertPermitDates(dates: PermitDates, changed: readonly string[], undo = false) {
  const fields = changed.filter((key): key is PermitDateField =>
    ["appliedAt", "expectedDecisionOn", "grantedAt", "validFrom", "validUntil"].includes(key),
  );
  if (fields.length === 0) return;
  const issue = permitDateIssues(dates, todayIn(), fields).find(
    (i) => !undo || i.code === "invalid_period",
  );
  if (issue) throw new PermitInputError(issue.code);
}

function checkedText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new PermitInputError("invalid_text");
  const text = value.trim();
  if (text.length > max) throw new PermitInputError("invalid_text");
  return text === "" ? null : text;
}

function checkedTitle(value: unknown): string {
  const title = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (title === "" || title.length > MAX_TITLE) throw new PermitInputError("invalid_title");
  return title;
}

function checkedConditions(value: unknown): string[] {
  if (!Array.isArray(value)) throw new PermitInputError("invalid_conditions");
  const list: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new PermitInputError("invalid_conditions");
    const text = item.trim().replace(/\s+/g, " ");
    if (text === "") continue;
    if (text.length > MAX_CONDITION_LENGTH) throw new PermitInputError("invalid_conditions");
    if (!list.includes(text)) list.push(text);
  }
  if (list.length > MAX_CONDITIONS) throw new PermitInputError("invalid_conditions");
  return list;
}

/** `{ stickers: 100 }`: keys of letters/digits/underscore, non-negative whole numbers. */
export function checkedDeliverables(value: unknown): PermitDeliverables {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new PermitInputError("invalid_deliverables");
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, v]) => v !== undefined && v !== null && v !== 0,
  );
  if (entries.length > MAX_DELIVERABLE_KEYS) throw new PermitInputError("invalid_deliverables");
  const out: PermitDeliverables = {};
  for (const [key, count] of entries) {
    if (!/^[a-z][a-zA-Z0-9_]{0,39}$/.test(key)) throw new PermitInputError("invalid_deliverables");
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || count > 1_000_000)
      throw new PermitInputError("invalid_deliverables");
    out[key] = count;
  }
  return out;
}

async function checkedContact(tx: Tx, value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  if (!isUuid(value)) throw new PermitInputError("invalid_contact");
  const [found] = await tx
    .select({ id: contact.id })
    .from(contact)
    .where(and(eq(contact.id, value), isNull(contact.archivedAt)));
  if (!found) throw new PermitInputError("invalid_contact");
  return found.id;
}

async function checkedStaff(tx: Tx, value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  if (!isUuid(value)) throw new PermitInputError("invalid_staff");
  const [found] = await tx
    .select({ id: staffMember.id })
    .from(staffMember)
    .where(and(eq(staffMember.id, value), isNull(staffMember.archivedAt)));
  if (!found) throw new PermitInputError("invalid_staff");
  return found.id;
}

async function lockPermit(tx: Tx, id: string, includeArchived = false): Promise<PermitRow> {
  if (!isUuid(id)) throw new PermitInputError("not_found");
  const [row] = await tx
    .select()
    .from(permit)
    .where(includeArchived ? eq(permit.id, id) : and(eq(permit.id, id), isNull(permit.archivedAt)))
    .for("update");
  if (!row) throw new PermitInputError("not_found");
  return row;
}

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
      await tx.insert(task).values(
        permitApplyTaskValues({
          permitId: row.id,
          requirementTitle: title,
          eventId: null,
          applyBy,
          dutyRoleId: role?.id ?? null,
          assigneeId: holder,
        }),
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
async function syncConditionTasks(tx: Tx, p: PermitRow, conditions: string[], today: string) {
  const existing = await tx
    .select({ id: task.id, key: task.templateStableKey, status: task.status })
    .from(task)
    .where(and(eq(task.permitId, p.id), eq(task.source, "permit_condition")));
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
    await tx.insert(task).values(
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
    );
  }
  const back = existing.filter((t) => t.key && wanted.has(t.key) && t.status === "cancelled");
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
  }
  const dropped = existing.filter(
    (t) => t.key && !wanted.has(t.key) && (OPEN_TASK as readonly string[]).includes(t.status),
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
  }
  return { created: created.length, cancelled: dropped.length, reopened: back.length };
}

/**
 * A permit still to apply for that gets an apply-by date later (made without one) gets its "… beantragen" task then
 * (AU19), as `createPermit` gives it one right away. Only when no task applies for it yet (its own, or a template task
 * linked to it; a cancelled one does not count). Assigned like the logbook fill does it: the responsible person, else
 * the "permits" duty holder.
 */
async function ensureApplyTask(tx: Tx, p: PermitRow, applyBy: string) {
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
  await tx.insert(task).values(
    permitApplyTaskValues({
      permitId: p.id,
      requirementTitle: req?.title ?? p.title,
      eventId: null,
      applyBy,
      dutyRoleId: role?.id ?? null,
      assigneeId: p.responsibleStaffMemberId ?? role?.defaultStaffMemberId ?? null,
    }),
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
      await tx
        .update(task)
        .set({ dueAt: applyBy ? dueAtOf(applyBy) : null })
        .where(
          and(
            eq(task.permitId, id),
            eq(task.source, "permit"),
            eq(task.dueOverridden, false),
            inArray(task.status, [...OPEN_TASK]),
          ),
        );
      if (applyBy) await ensureApplyTask(tx, updated, applyBy);
    }
    if ("responsibleStaffMemberId" in update) {
      await tx
        .update(task)
        .set({ assigneeId: updated.responsibleStaffMemberId })
        .where(
          and(
            eq(task.permitId, id),
            inArray(task.source, ["permit", "permit_condition"]),
            eq(task.assigneeOverridden, false),
            inArray(task.status, [...OPEN_TASK]),
          ),
        );
    }
    if ("conditions" in update)
      await syncConditionTasks(tx, updated, updated.conditions, todayIn());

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

    const today = todayIn();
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
      const closed = await tx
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
          and(
            eq(task.permitId, id),
            eq(task.source, "permit"),
            inArray(task.status, [...OPEN_TASK]),
          ),
        )
        .returning({ id: task.id });
      closedTaskIds = [...closedTaskIds, ...closed.map((t) => t.id)];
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
        },
      },
    ]);
    if (to === "granted" || to === "not_required")
      await autoConfirmEventsOfPermit(tx, actor, id, "permit_status");
    return { changed: true, previous, closedTaskIds };
  });
}

/**
 * Undo of `setPermitStatus`: only while the permit still has the status the toast was created for.
 * Writes the previous status and dates back and reopens the tasks that were closed with it.
 */
export async function restorePermitStatus(
  actor: Actor,
  id: string,
  expected: PermitStatus,
  previous: PermitStatusState,
  closedTaskIds: string[],
): Promise<{ changed: boolean }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitStatus(previous.status)) throw new PermitInputError("invalid_status");
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    if (current.status !== expected) throw new PermitInputError("conflict");
    // An old toast or log entry may name a retired value: it is written as what it means now (Fehlt).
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
        .update(task)
        .set({ status: "todo", completedAt: null, completedByStaffMemberId: null })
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
        .returning({ id: task.id });
      reopened = rows.map((r) => r.id);
    }
    await audit(tx, actor.id, [
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id,
        diff: { from: current.status, to: status, undo: true, reopenedTaskIds: reopened },
      },
    ]);
    if (status === "granted" || status === "not_required")
      await autoConfirmEventsOfPermit(tx, actor, id, "permit_status");
    return { changed: true };
  });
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
  const result = await restorePermitStatus(
    actor,
    id,
    "superseded",
    { status, appliedAt: current.appliedAt, grantedAt: current.grantedAt },
    closedTaskIds,
  );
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
    const rejectedOn = todayIn();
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
        },
      },
    ]);
    return { changed: true, previous, closedTaskIds: [] };
  });
}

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

// ---------------------------------------------------------------------------------------------
// Archive

/**
 * Removes a permit from the logbook (soft delete). Its own open tasks (the "… beantragen" task, the Auflagen) are
 * cancelled with it (AU20, as SAI7 does for a deleted date); restoring the permit reopens them in the status they
 * had (`reopenTasksOfArchive`). Tasks of a date that apply for it keep their link. Audited as "permit.archive" with
 * `cancelledTasks`.
 */
export async function archivePermit(
  actor: Actor,
  id: string,
): Promise<{ title: string; cancelledTaskIds: string[] }> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    await tx.update(permit).set({ archivedAt: new Date() }).where(eq(permit.id, id));
    const open = await tx
      .select({ id: task.id, status: task.status })
      .from(task)
      .where(
        and(
          eq(task.permitId, id),
          inArray(task.source, ["permit", "permit_condition"]),
          inArray(task.status, [...OPEN_TASK]),
        ),
      )
      .for("update");
    if (open.length > 0)
      await tx
        .update(task)
        .set({ status: "cancelled" })
        .where(
          inArray(
            task.id,
            open.map((t) => t.id),
          ),
        );
    await audit(tx, actor.id, [
      {
        action: "permit.archive",
        entityType: "permit",
        entityId: id,
        diff: {
          title: current.title,
          // `restorePermit` reopens these (the shape of SAI7 and migration 0027).
          ...(open.length > 0
            ? { cancelledTasks: open.map((t) => ({ id: t.id, from: t.status })) }
            : {}),
        },
      },
    ]);
    return { title: current.title, cancelledTaskIds: open.map((t) => t.id) };
  });
}

/**
 * The "… beantragen" tasks that went with the permit's last archiving when nobody had touched it (a deleted date,
 * SAI7, or migration 0027: `cancelledTasks` on that `permit.archive` entry) come back with it, in the status they
 * had, while they are still cancelled. Returns their ids.
 */
async function reopenTasksOfArchive(tx: Tx, permitId: string): Promise<string[]> {
  const [last] = await tx
    .select({ diff: auditLog.diff })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityType, "permit"),
        eq(auditLog.entityId, permitId),
        eq(auditLog.action, "permit.archive"),
      ),
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(1);
  const list = (last?.diff as { cancelledTasks?: unknown } | null)?.cancelledTasks;
  if (!Array.isArray(list)) return [];
  const reopened: string[] = [];
  for (const item of list) {
    const id = (item as { id?: unknown })?.id;
    const from = (item as { from?: unknown })?.from;
    if (typeof id !== "string" || !isUuid(id)) continue;
    const status = (OPEN_TASK as readonly unknown[]).includes(from)
      ? (from as (typeof OPEN_TASK)[number])
      : "todo";
    const rows = await tx
      .update(task)
      .set({ status })
      .where(and(eq(task.id, id), eq(task.permitId, permitId), eq(task.status, "cancelled")))
      .returning({ id: task.id });
    if (rows.length > 0) reopened.push(id);
  }
  return reopened;
}

/** Undo of `archivePermit`. */
export async function restorePermit(actor: Actor, id: string): Promise<{ title: string }> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id, true);
    await tx.update(permit).set({ archivedAt: null }).where(eq(permit.id, id));
    const reopened = await reopenTasksOfArchive(tx, id);
    await audit(tx, actor.id, [
      {
        action: "permit.restore",
        entityType: "permit",
        entityId: id,
        diff: {
          title: current.title,
          ...(reopened.length > 0 ? { reopenedTaskIds: reopened } : {}),
        },
      },
    ]);
    return { title: current.title };
  });
}
