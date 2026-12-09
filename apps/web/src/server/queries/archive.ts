import "server-only";
import { can, type PermitStatus } from "@marktwerk/core";
import {
  appointment,
  auditLog,
  checklist,
  checklistTemplate,
  contact,
  document,
  event,
  eventPreset,
  expense,
  installment,
  locationAgreement,
  marketPermitBlueprint,
  nextTimeNote,
  notification,
  obligation,
  obligationCompletion,
  payable,
  permit,
  staffMember,
  task,
  templateVersion,
  user,
  vehicle,
  vehicleIssue,
  venue,
  venueRow,
  zone,
} from "@marktwerk/db/schema";
import {
  aliasedTable,
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";
import { isModuleHidden } from "@/lib/modules";
import { foldText } from "@/lib/search-query";
import type { Actor } from "../actor";
import { db } from "../db";
import { foldSql } from "../search-fold";
import { DOCUMENT_LINK_KEYS, type DocumentLinkKey, documentLinkScope } from "../services/documents";
import { canReadDocuments, canWriteDocuments } from "./documents";

/*
 * The Archiv's sections beyond past events (decision 2026-11-03): every document, the company-wide activity and
 * old permits. Each list is paged in SQL (`limit`/`offset`) and returns the total for the pager.
 */

export type Paged<T> = { rows: T[]; total: number };
/** A page of a list with the page actually shown (a link past the end shows the last page). */
export type PagedAt<T> = Paged<T> & { page: number };

/**
 * One page and the total in one round trip (rows and count side by side). Only a page past the end, from an
 * old link or a list that shrank, fetches again: the last page.
 */
async function pagedRows<T>(
  rowsAt: (offset: number) => PromiseLike<T[]>,
  total: PromiseLike<number>,
  page: number,
  size: number,
): Promise<PagedAt<T>> {
  const asked = Math.max(1, Math.trunc(page) || 1);
  const [rows, n] = await Promise.all([rowsAt((asked - 1) * size), total]);
  const last = Math.max(1, Math.ceil(n / size));
  if (asked <= last) return { rows, total: n, page: asked };
  return { rows: await rowsAt((last - 1) * size), total: n, page: last };
}

const like = (q: string) => `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

// ---------------------------------------------------------------------------------------------
// Dokumente

/** Link columns of hidden modules stay out (their records have no screen to open). */
const HIDDEN_LINKS: Partial<Record<DocumentLinkKey, () => boolean>> = {
  payableId: () => isModuleHidden("finance"),
  installmentId: () => isModuleHidden("finance"),
  expenseId: () => isModuleHidden("finance"),
  employmentContractId: () => isModuleHidden("team"),
  payrollPeriodId: () => isModuleHidden("team"),
};

const taskEvent = aliasedTable(event, "task_event");
const archivedBy = aliasedTable(staffMember, "archived_by");
/** The vehicle of a defect a photo hangs on (`vehicle` itself is the document's own vehicle link). */
const issueVehicle = aliasedTable(vehicle, "issue_vehicle");

/** The event a document belongs to: its own, or that of its task. */
const ownerEventId = sql`coalesce(${document.eventId}, ${task.eventId})`;
/** The Markt (event preset) of that event. */
const ownerPresetId = sql`coalesce(${event.presetId}, ${taskEvent.presetId})`;
/**
 * The year a document is filed under: the season of its event (so the papers of Nippes 2025 stay 2025 even
 * when uploaded in January), else the permit's season, else the year it was uploaded (Berlin time).
 */
const documentYear = sql<number>`coalesce(${event.season}, ${taskEvent.season}, ${permit.season}, extract(year from ${document.createdAt} at time zone 'Europe/Berlin')::int)`;

/** The documents the actor may read at all (role grants, hidden modules, field users' row scope). */
function readableDocuments(actor: Actor): { where: (SQL | undefined)[]; writable: SQL } | null {
  const readable = DOCUMENT_LINK_KEYS.filter(
    (key) => canReadDocuments(actor, key) && !HIDDEN_LINKS[key]?.(),
  );
  if (readable.length === 0) return null;
  const where: (SQL | undefined)[] = [
    or(...readable.map((key) => sql`${document[key]} is not null`)),
  ];
  const scoped = readable.flatMap((key) => {
    const scope = documentLinkScope(actor, key, document[key]);
    return scope ? [or(isNull(document[key]), scope)] : [];
  });
  if (scoped.length > 0) {
    const unreadable = DOCUMENT_LINK_KEYS.filter((key) => !readable.includes(key));
    where.push(...unreadable.map((key) => isNull(document[key])), ...scoped);
  }
  // Removing and restoring need the write grant of every link (the service checks it again).
  const unwritable = DOCUMENT_LINK_KEYS.filter((key) => !canWriteDocuments(actor, key));
  const writable =
    unwritable.length === 0
      ? sql`true`
      : sql`(${and(...unwritable.map((key) => isNull(document[key])))})`;
  return { where, writable };
}

/**
 * The owner records of a document, for search, filters and "Gehört zu". Keeps the caller's select type: the
 * selected columns of these tables are declared nullable where they are read.
 */
function withOwners<T extends PgSelect>(query: T): T {
  return query
    .leftJoin(task, eq(task.id, document.taskId))
    .leftJoin(event, eq(event.id, document.eventId))
    .leftJoin(taskEvent, eq(taskEvent.id, task.eventId))
    .leftJoin(eventPreset, sql`${eventPreset.id} = ${ownerPresetId}`)
    .leftJoin(permit, eq(permit.id, document.permitId))
    .leftJoin(venue, eq(venue.id, document.venueId))
    .leftJoin(vehicle, eq(vehicle.id, document.vehicleId))
    .leftJoin(vehicleIssue, eq(vehicleIssue.id, document.vehicleIssueId))
    .leftJoin(issueVehicle, eq(issueVehicle.id, vehicleIssue.vehicleId))
    .leftJoin(obligationCompletion, eq(obligationCompletion.id, document.obligationCompletionId))
    .leftJoin(obligation, eq(obligation.id, obligationCompletion.obligationId)) as unknown as T;
}

export type ArchiveDocumentFilters = {
  q?: string;
  kind?: string;
  /** Markt (event preset) id. */
  presetId?: string;
  year?: number;
  /** The removed documents instead of the live ones (to restore them). */
  removed?: boolean;
  page: number;
  size: number;
};

/**
 * Every document the person may read, newest first, with what it belongs to (event with its dates, permit,
 * venue, task, vehicle …). `q` searches word by word, umlauts folded, in the file name, the description and
 * the names of what it belongs to (event, Markt, task, permit, Ort, vehicle and plate): "Nippes Vertrag" finds
 * the contract of the Nippes market. `kind`, `presetId` (Markt) and `year` (see `documentYear`) narrow it.
 * `removed` lists the removed documents instead, newest removal first, for "Wiederherstellen".
 * Field users get the download's rule (`readDocument`): every link of the document must be one they may read, and
 * its event or task one they can see (`documentLinkScope`). Office roles see every document of a readable kind.
 */
export async function listArchiveDocuments(
  actor: Actor,
  filters: ArchiveDocumentFilters,
): Promise<Paged<ArchiveDocument>> {
  const scope = readableDocuments(actor);
  if (!scope) return { rows: [], total: 0 };
  const where = [
    ...scope.where,
    filters.removed ? isNotNull(document.archivedAt) : isNull(document.archivedAt),
  ];
  const words = (filters.q ?? "")
    .split(/\s+/)
    .filter((w) => w !== "")
    .slice(0, 6);
  for (const word of words) {
    const pattern = like(foldText(word));
    where.push(
      or(
        ...[
          document.fileName,
          document.caption,
          event.name,
          taskEvent.name,
          eventPreset.name,
          task.title,
          permit.title,
          venue.name,
          vehicle.name,
          vehicle.plate,
          vehicleIssue.title,
          issueVehicle.name,
          issueVehicle.plate,
          obligation.title,
        ].map((column) => sql`${foldSql(column)} like ${pattern}`),
      ),
    );
  }
  if (filters.kind) where.push(sql`${document.kind}::text = ${filters.kind}`);
  if (filters.presetId) where.push(sql`${ownerPresetId} = ${filters.presetId}`);
  if (filters.year) where.push(sql`${documentYear} = ${filters.year}`);
  const condition = and(...where);

  const [rows, [totals]] = await Promise.all([
    withOwners(
      db
        .select({
          id: document.id,
          kind: document.kind,
          fileName: document.fileName,
          sizeBytes: document.sizeBytes,
          caption: document.caption,
          createdAt: document.createdAt,
          uploadedByName: staffMember.displayName,
          archivedAt: document.archivedAt,
          archivedByName: archivedBy.displayName,
          canWrite: sql<boolean>`${scope.writable}`,
          eventId: sql<string | null>`${ownerEventId}`,
          eventName: sql<string | null>`coalesce(${event.name}, ${taskEvent.name})`,
          eventStartsOn: sql<
            string | null
          >`coalesce(${event.startsOn}, ${taskEvent.startsOn})::text`,
          eventEndsOn: sql<string | null>`coalesce(${event.endsOn}, ${taskEvent.endsOn})::text`,
          presetName: eventPreset.name,
          permitId: document.permitId,
          permitTitle: permit.title,
          permitSeason: permit.season,
          venueId: document.venueId,
          venueName: venue.name,
          taskId: document.taskId,
          taskTitle: task.title,
          vehicleId: document.vehicleId,
          vehicleName: vehicle.name,
          issueVehicleId: vehicleIssue.vehicleId,
          issueVehicleName: issueVehicle.name,
          issueTitle: vehicleIssue.title,
          obligationId: obligationCompletion.obligationId,
          obligationTitle: obligation.title,
          completionDoneOn: obligationCompletion.doneOn,
        })
        .from(document)
        .leftJoin(staffMember, eq(staffMember.id, document.uploadedByStaffMemberId))
        .leftJoin(archivedBy, eq(archivedBy.id, document.archivedByStaffMemberId))
        .$dynamic(),
    )
      .where(condition)
      .orderBy(
        ...(filters.removed ? [desc(document.archivedAt)] : []),
        desc(document.createdAt),
        desc(document.id),
      )
      .limit(filters.size)
      .offset((filters.page - 1) * filters.size),
    withOwners(db.select({ n: count() }).from(document).$dynamic()).where(condition),
  ]);
  return {
    rows: rows.map((r) => ({
      ...r,
      canWrite: r.canWrite === true,
      createdAt: r.createdAt.toISOString(),
      archivedAt: r.archivedAt?.toISOString() ?? null,
    })),
    total: totals?.n ?? 0,
  };
}

/**
 * The choices of the Markt and Jahr filters: only Märkte and years that have documents the person may read in
 * the list shown (live ones, or the removed ones with `removed`), so no choice leads to an empty list.
 */
export async function archiveDocumentFacets(
  actor: Actor,
  { removed = false }: { removed?: boolean } = {},
): Promise<{ presets: { id: string; name: string }[]; years: number[] }> {
  const scope = readableDocuments(actor);
  if (!scope) return { presets: [], years: [] };
  const condition = and(
    ...scope.where,
    removed ? isNotNull(document.archivedAt) : isNull(document.archivedAt),
  );
  const [presets, years] = await Promise.all([
    withOwners(
      db
        .selectDistinct({ presetId: eventPreset.id, presetName: eventPreset.name })
        .from(document)
        .$dynamic(),
    ).where(and(condition, isNotNull(eventPreset.id))),
    withOwners(db.selectDistinct({ year: documentYear }).from(document).$dynamic()).where(
      condition,
    ),
  ]);
  return {
    presets: presets
      .map((p) => ({ id: String(p.presetId), name: String(p.presetName) }))
      .sort((a, b) => a.name.localeCompare(b.name, "de")),
    years: years.map((y) => Number(y.year)).sort((a, b) => b - a),
  };
}

export type ArchiveDocument = {
  id: string;
  kind: string;
  fileName: string;
  sizeBytes: number;
  caption: string | null;
  createdAt: string;
  uploadedByName: string | null;
  /** Set on removed documents (`removed: true`). */
  archivedAt: string | null;
  archivedByName: string | null;
  /** Whether the person may remove or restore it (write grant of every link). */
  canWrite: boolean;
  eventId: string | null;
  eventName: string | null;
  eventStartsOn: string | null;
  eventEndsOn: string | null;
  presetName: string | null;
  permitId: string | null;
  permitTitle: string | null;
  permitSeason: number | null;
  venueId: string | null;
  venueName: string | null;
  taskId: string | null;
  taskTitle: string | null;
  vehicleId: string | null;
  vehicleName: string | null;
  /** A photo of a vehicle defect: the vehicle's page shows the defect. */
  issueVehicleId: string | null;
  issueVehicleName: string | null;
  issueTitle: string | null;
  /** A proof of a Pflicht's completion: the Pflicht's page lists it in the history. */
  obligationId: string | null;
  obligationTitle: string | null;
  completionDoneOn: string | null;
};

// ---------------------------------------------------------------------------------------------
// Aktivität

/** Areas to filter the activity by (the audit entry's entity type). */
export const ACTIVITY_AREAS = [
  "event",
  "task",
  "permit",
  "document",
  "template",
  "venue",
  "contact",
  "company",
  "appointment",
] as const;
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];
const AREA_TYPES: Record<ActivityArea, string[]> = {
  event: ["event", "checklist"],
  task: ["task"],
  permit: ["permit", "market_permit_blueprint", "permit_starter_item", "season_bundle_template"],
  document: ["document"],
  // A "Notiz fürs nächste Mal" belongs to a Markt (its page is /vorlagen/<id>); "event_season" entries are the
  // history of the Saison records removed by ADR 0024 (no link any more).
  template: [
    "event_preset",
    "event_season",
    "next_time_note",
    "checklist_template",
    "template_version",
  ],
  venue: ["venue", "zone", "row", "location_agreement"],
  contact: ["contact"],
  company: ["vehicle", "vehicle_issue", "obligation"],
  appointment: ["appointment"],
};

/** What an entry was about: a name and, when there is a page for it, a link. */
export type ActivityTarget = { label: string; href?: string };

export type ActivityEntry = {
  id: string;
  at: string;
  action: string;
  entityType: string;
  entityId: string | null;
  diff: unknown;
  actorName: string | null;
  taskTitle: string | null;
  taskEventId: string | null;
  permitTitle: string | null;
  eventName: string | null;
  /** The record's current name, else a name the entry itself carries (file name, title); null when neither. */
  target: ActivityTarget | null;
};

type Named = { id: string; label: string | null; href?: string };

/**
 * Per entity type: the names (and pages) of the given records, in one query each. Only the types on the page
 * are asked for. Records of hidden modules get a name but no link.
 */
const TARGETS: Record<string, (ids: string[]) => Promise<Named[]>> = {
  contact: async (ids) =>
    (
      await db
        .select({ id: contact.id, label: contact.name })
        .from(contact)
        .where(inArray(contact.id, ids))
    ).map((r) => ({ ...r, href: `/kontakte?vorschau=${r.id}` })),
  venue: async (ids) =>
    (
      await db.select({ id: venue.id, label: venue.name }).from(venue).where(inArray(venue.id, ids))
    ).map((r) => ({ ...r, href: `/orte/${r.id}` })),
  zone: async (ids) =>
    (
      await db
        .select({ id: zone.id, zone: zone.name, venue: venue.name, venueId: zone.venueId })
        .from(zone)
        .innerJoin(venue, eq(venue.id, zone.venueId))
        .where(inArray(zone.id, ids))
    ).map((r) => ({ id: r.id, label: `${r.venue} · ${r.zone}`, href: `/orte/${r.venueId}` })),
  row: async (ids) =>
    (
      await db
        .select({ id: venueRow.id, row: venueRow.label, venue: venue.name, venueId: zone.venueId })
        .from(venueRow)
        .innerJoin(zone, eq(zone.id, venueRow.zoneId))
        .innerJoin(venue, eq(venue.id, zone.venueId))
        .where(inArray(venueRow.id, ids))
    ).map((r) => ({ id: r.id, label: `${r.venue} · ${r.row}`, href: `/orte/${r.venueId}` })),
  location_agreement: async (ids) =>
    (
      await db
        .select({ id: locationAgreement.id, label: venue.name, venueId: locationAgreement.venueId })
        .from(locationAgreement)
        .innerJoin(venue, eq(venue.id, locationAgreement.venueId))
        .where(inArray(locationAgreement.id, ids))
    ).map((r) => ({ id: r.id, label: r.label, href: `/orte/${r.venueId}` })),
  market_permit_blueprint: async (ids) =>
    (
      await db
        .select({
          id: marketPermitBlueprint.id,
          label: marketPermitBlueprint.title,
          presetId: marketPermitBlueprint.presetId,
        })
        .from(marketPermitBlueprint)
        .where(inArray(marketPermitBlueprint.id, ids))
    ).map((r) => ({
      id: r.id,
      label: r.label,
      href: `/vorlagen/${r.presetId}`,
    })),
  vehicle: async (ids) =>
    (
      await db
        .select({ id: vehicle.id, label: vehicle.name })
        .from(vehicle)
        .where(inArray(vehicle.id, ids))
    ).map((r) => ({ ...r, href: `/firma/fahrzeuge/${r.id}` })),
  vehicle_issue: async (ids) =>
    (
      await db
        .select({ id: vehicleIssue.id, title: vehicleIssue.title, vehicle: vehicle.name })
        .from(vehicleIssue)
        .innerJoin(vehicle, eq(vehicle.id, vehicleIssue.vehicleId))
        .where(inArray(vehicleIssue.id, ids))
    ).map((r) => ({ id: r.id, label: `${r.vehicle}: ${r.title}`, href: "/firma/maengel" })),
  obligation: async (ids) =>
    (
      await db
        .select({ id: obligation.id, label: obligation.title })
        .from(obligation)
        .where(inArray(obligation.id, ids))
    ).map((r) => ({ ...r, href: `/firma/pflichten/${r.id}` })),
  appointment: async (ids) =>
    (
      await db
        .select({ id: appointment.id, label: appointment.title })
        .from(appointment)
        .where(inArray(appointment.id, ids))
    ).map((r) => ({ ...r, href: `/kalender?vorschau=besprechung:${r.id}` })),
  event_preset: async (ids) =>
    (
      await db
        .select({ id: eventPreset.id, label: eventPreset.name })
        .from(eventPreset)
        .where(inArray(eventPreset.id, ids))
    ).map((r) => ({ ...r, href: `/vorlagen/${r.id}` })),
  checklist_template: async (ids) =>
    (
      await db
        .select({ id: checklistTemplate.id, label: checklistTemplate.name })
        .from(checklistTemplate)
        .where(inArray(checklistTemplate.id, ids))
    ).map((r) => ({ ...r, href: `/vorlagen/ablauf/${r.id}` })),
  template_version: async (ids) =>
    (
      await db
        .select({
          id: templateVersion.id,
          label: checklistTemplate.name,
          templateId: templateVersion.templateId,
        })
        .from(templateVersion)
        .innerJoin(checklistTemplate, eq(checklistTemplate.id, templateVersion.templateId))
        .where(inArray(templateVersion.id, ids))
    ).map((r) => ({ id: r.id, label: r.label, href: `/vorlagen/ablauf/${r.templateId}` })),
  next_time_note: async (ids) =>
    (
      await db
        .select({ id: nextTimeNote.id, label: eventPreset.name, presetId: nextTimeNote.presetId })
        .from(nextTimeNote)
        .innerJoin(eventPreset, eq(eventPreset.id, nextTimeNote.presetId))
        .where(inArray(nextTimeNote.id, ids))
    ).map((r) => ({ id: r.id, label: r.label, href: `/vorlagen/${r.presetId}` })),
  checklist: async (ids) =>
    (
      await db
        .select({ id: checklist.id, label: checklist.name, eventId: checklist.eventId })
        .from(checklist)
        .where(inArray(checklist.id, ids))
    ).map((r) => ({
      id: r.id,
      label: r.label,
      href: r.eventId ? `/veranstaltungen/${r.eventId}` : undefined,
    })),
  document: async (ids) =>
    db
      .select({ id: document.id, label: document.fileName })
      .from(document)
      .where(inArray(document.id, ids)),
  payable: async (ids) =>
    (
      await db
        .select({ id: payable.id, label: payable.title })
        .from(payable)
        .where(inArray(payable.id, ids))
    ).map((r) => ({
      ...r,
      href: isModuleHidden("finance") ? undefined : `/finanzen/posten/${r.id}`,
    })),
  installment: async (ids) =>
    (
      await db
        .select({ id: installment.id, label: payable.title, payableId: installment.payableId })
        .from(installment)
        .innerJoin(payable, eq(payable.id, installment.payableId))
        .where(inArray(installment.id, ids))
    ).map((r) => ({
      id: r.id,
      label: r.label,
      href: isModuleHidden("finance") ? undefined : `/finanzen/posten/${r.payableId}`,
    })),
  expense: async (ids) =>
    db
      .select({ id: expense.id, label: expense.description })
      .from(expense)
      .where(inArray(expense.id, ids)),
  user: async (ids) =>
    (
      await db.select({ id: user.id, label: user.name }).from(user).where(inArray(user.id, ids))
    ).map((r) => ({ ...r, href: "/einstellungen/benutzer" })),
  staff_member: async (ids) =>
    db
      .select({ id: staffMember.id, label: staffMember.displayName })
      .from(staffMember)
      .where(inArray(staffMember.id, ids)),
  notification: async (ids) =>
    db
      .select({ id: notification.id, label: notification.title })
      .from(notification)
      .where(inArray(notification.id, ids)),
};

type Diff = {
  fileName?: unknown;
  title?: unknown;
  name?: unknown;
  label?: unknown;
  description?: unknown;
  changes?: { name?: { to?: unknown }; title?: { to?: unknown }; fileName?: { to?: unknown } };
};

/** A name the entry carries itself, for records that are gone or have no name column. */
function nameFromDiff(diff: unknown): string | null {
  const d = (diff && typeof diff === "object" ? diff : {}) as Diff;
  for (const value of [
    d.changes?.fileName?.to,
    d.changes?.name?.to,
    d.changes?.title?.to,
    d.fileName,
    d.title,
    d.name,
    d.label,
    d.description,
  ])
    if (typeof value === "string" && value.trim() !== "") return value;
  return null;
}

type ActivityRow = Omit<ActivityEntry, "target" | "at"> & { at: Date };

/**
 * The id of the record an entry is about. User ids are text, so entries about a user keep it in the diff
 * (`entity_id` is a uuid column).
 */
function recordId(r: ActivityRow): string | null {
  if (r.entityId) return r.entityId;
  const userId = (r.diff as { userId?: unknown } | null)?.userId;
  return r.entityType === "user" && typeof userId === "string" ? userId : null;
}

/** Fills `target` for a page of entries (task, permit and event come with the main query). */
async function withTargets(rows: ActivityRow[]): Promise<ActivityEntry[]> {
  const idsByType = new Map<string, Set<string>>();
  for (const r of rows) {
    const id = recordId(r);
    if (!id || !TARGETS[r.entityType]) continue;
    const set = idsByType.get(r.entityType) ?? new Set<string>();
    set.add(id);
    idsByType.set(r.entityType, set);
  }
  const found = new Map<string, ActivityTarget>();
  await Promise.all(
    [...idsByType].map(async ([type, ids]) => {
      const resolve = TARGETS[type];
      if (!resolve) return;
      for (const n of await resolve([...ids]))
        if (n.label) found.set(`${type}:${n.id}`, { label: n.label, href: n.href });
    }),
  );
  return rows.map((r) => {
    let target: ActivityTarget | null = null;
    if (r.taskTitle)
      target = {
        label: r.taskTitle,
        href: r.taskEventId ? `/veranstaltungen/${r.taskEventId}?aufgabe=${r.entityId}` : undefined,
      };
    else if (r.permitTitle)
      target = { label: r.permitTitle, href: `/genehmigungen?genehmigung=${r.entityId}` };
    else if (r.eventName) target = { label: r.eventName, href: `/veranstaltungen/${r.entityId}` };
    else target = found.get(`${r.entityType}:${recordId(r)}`) ?? null;
    if (!target) {
      const label = nameFromDiff(r.diff);
      target = label ? { label } : null;
    }
    return { ...r, at: r.at.toISOString(), target };
  });
}

/** The pseudo actor of the activity filter for entries without a person (jobs, imports). */
export const SYSTEM_ACTOR = "system";

export const ACTIVITY_SORTS = ["wann", "wer"] as const;
export type ActivitySort = (typeof ACTIVITY_SORTS)[number];

export type ActivityFilters = {
  area?: ActivityArea;
  /** Words, each found in who did it, the task, permit or event, or the entry itself (names it carries). */
  q?: string;
  /** A user id, or `SYSTEM_ACTOR` for entries without a person. */
  actorId?: string;
  /** Calendar days in Berlin ("YYYY-MM-DD"), both included. */
  from?: string;
  to?: string;
  sort?: { by: ActivitySort; dir: "asc" | "desc" };
  page: number;
  size: number;
};

const activityActorName = sql<string | null>`coalesce(${staffMember.displayName}, ${user.name})`;
/** The text values an entry carries (file names, titles, old and new values), without the JSON keys. */
const diffStrings = sql`jsonb_path_query_array(${auditLog.diff}, 'strict $.** ? (@.type() == "string")')::text`;

/** Who did it and the task, permit or event an entry is about (search, sort and the list itself). */
function withActivityJoins<T extends PgSelect>(query: T): T {
  return query
    .leftJoin(user, eq(user.id, auditLog.actorId))
    .leftJoin(staffMember, eq(staffMember.userId, auditLog.actorId))
    .leftJoin(task, and(eq(auditLog.entityType, "task"), eq(task.id, auditLog.entityId)))
    .leftJoin(permit, and(eq(auditLog.entityType, "permit"), eq(permit.id, auditLog.entityId)))
    .leftJoin(
      event,
      and(eq(auditLog.entityType, "event"), eq(event.id, auditLog.entityId)),
    ) as unknown as T;
}

/**
 * The company-wide activity: every audit entry, newest first, with who did it and what it was about (the
 * record's name and page, see `TARGETS`). Owner and manager only (`audit:read`). `area` narrows to one kind
 * of record, `actorId` to one person, `from`/`to` to Berlin days; `q` searches word by word, umlauts folded.
 * Sorted by time or by person (then newest first).
 */
export async function listActivity(
  actor: Actor,
  filters: ActivityFilters,
): Promise<PagedAt<ActivityEntry>> {
  if (!can(actor.role, "audit", "read")) return { rows: [], total: 0, page: 1 };
  const where: (SQL | undefined)[] = [];
  if (filters.area) where.push(inArray(auditLog.entityType, AREA_TYPES[filters.area]));
  if (filters.actorId === SYSTEM_ACTOR) where.push(isNull(auditLog.actorId));
  else if (filters.actorId) where.push(eq(auditLog.actorId, filters.actorId));
  // Day bounds as instants, so the index on `at` still applies.
  if (filters.from)
    where.push(
      sql`${auditLog.at} >= (${filters.from}::date)::timestamp at time zone 'Europe/Berlin'`,
    );
  if (filters.to)
    where.push(
      sql`${auditLog.at} < (${filters.to}::date + 1)::timestamp at time zone 'Europe/Berlin'`,
    );
  const words = (filters.q ?? "")
    .split(/\s+/)
    .filter((w) => w !== "")
    .slice(0, 6);
  for (const word of words) {
    const pattern = like(foldText(word));
    where.push(
      or(
        ...[activityActorName, task.title, permit.title, event.name, diffStrings].map(
          (column) => sql`${foldSql(column)} like ${pattern}`,
        ),
      ),
    );
  }
  const condition = and(...where);
  const dir = sql.raw(filters.sort?.dir === "asc" ? "asc" : "desc");
  const order =
    filters.sort?.by === "wer"
      ? [sql`${activityActorName} ${dir} nulls last`, desc(auditLog.at), desc(auditLog.id)]
      : [sql`${auditLog.at} ${dir}`, sql`${auditLog.id} ${dir}`];

  const result = await pagedRows(
    (offset) =>
      withActivityJoins(
        db
          .select({
            id: auditLog.id,
            at: auditLog.at,
            action: auditLog.action,
            entityType: auditLog.entityType,
            entityId: auditLog.entityId,
            diff: auditLog.diff,
            actorName: activityActorName,
            taskTitle: task.title,
            taskEventId: task.eventId,
            permitTitle: permit.title,
            eventName: event.name,
          })
          .from(auditLog)
          .$dynamic(),
      )
        .where(condition)
        .orderBy(...order)
        .limit(filters.size)
        .offset(offset),
    // The count needs the joins only for a search (they never add rows).
    (words.length > 0
      ? withActivityJoins(db.select({ n: count() }).from(auditLog).$dynamic())
      : db.select({ n: count() }).from(auditLog).$dynamic()
    )
      .where(condition)
      .then(([r]) => r?.n ?? 0),
    filters.page,
    filters.size,
  );
  return { ...result, rows: await withTargets(result.rows) };
}

/** The people in the activity (for its "Wer" filter), A–Z. Owner and manager only. */
export async function listActivityActors(actor: Actor): Promise<{ id: string; name: string }[]> {
  if (!can(actor.role, "audit", "read")) return [];
  const rows = await db
    .select({ id: user.id, name: sql<string>`coalesce(${staffMember.displayName}, ${user.name})` })
    .from(user)
    .leftJoin(staffMember, eq(staffMember.userId, user.id))
    .where(exists(db.select({ one: sql`1` }).from(auditLog).where(eq(auditLog.actorId, user.id))));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "de"));
}

// ---------------------------------------------------------------------------------------------
// Alte Genehmigungen

export type OldPermit = {
  id: string;
  title: string;
  category: "city" | "external";
  status: PermitStatus;
  season: number | null;
  marketName: string | null;
  referenceNo: string | null;
  validUntil: string | null;
  /** Archived by hand or by an undone run; the drawer here can restore it (decided 2026-12-08). */
  archived: boolean;
};

export const OLD_PERMIT_SORTS = ["gueltig", "genehmigung", "markt", "status", "saison"] as const;
export type OldPermitSort = (typeof OLD_PERMIT_SORTS)[number];
export const PERMIT_CATEGORIES = ["city", "external"] as const;
export type PermitCategory = (typeof PERMIT_CATEGORIES)[number];

export type OldPermitFilters = {
  q?: string;
  category?: PermitCategory;
  season?: number;
  sort?: { by: OldPermitSort; dir: "asc" | "desc" };
  page: number;
  size: number;
};

/** Archived, not needed, or granted and run out (valid until before `today`). */
const oldPermit = (today: string) =>
  or(
    isNotNull(permit.archivedAt),
    eq(permit.status, "not_required"),
    and(eq(permit.status, "granted"), lt(permit.validUntil, today)),
  );

const permitSearch = (q: string | undefined) => {
  if (!q) return undefined;
  const pattern = like(q);
  return or(
    ilike(permit.title, pattern),
    ilike(eventPreset.name, pattern),
    ilike(permit.referenceNo, pattern),
  );
};

/**
 * Permits that are history: archived, not needed, or granted and run out (valid until before today).
 * Newest validity first unless sorted by another column; `q` searches title, market and reference number,
 * `category` and `season` narrow it.
 */
export async function listOldPermits(
  actor: Actor,
  today: string,
  filters: OldPermitFilters,
): Promise<PagedAt<OldPermit>> {
  if (!can(actor.role, "permit", "read")) return { rows: [], total: 0, page: 1 };
  const condition = and(
    oldPermit(today),
    permitSearch(filters.q),
    filters.category ? eq(permit.category, filters.category) : undefined,
    filters.season ? eq(permit.season, filters.season) : undefined,
  );
  const dir = sql.raw(filters.sort?.dir === "asc" ? "asc" : "desc");
  const validity = sql`coalesce(${permit.validUntil}, (${permit.archivedAt} at time zone 'Europe/Berlin')::date)`;
  const by = filters.sort?.by ?? "gueltig";
  const first =
    by === "genehmigung"
      ? sql`lower(${permit.title}) ${dir}`
      : by === "markt"
        ? sql`lower(${eventPreset.name}) ${dir} nulls last`
        : by === "status"
          ? sql`${permit.status} ${dir}`
          : by === "saison"
            ? sql`${permit.season} ${dir} nulls last`
            : sql`${validity} ${dir} nulls last`;
  return pagedRows(
    (offset) =>
      db
        .select({
          id: permit.id,
          title: permit.title,
          category: permit.category,
          status: permit.status,
          season: permit.season,
          marketName: eventPreset.name,
          referenceNo: permit.referenceNo,
          validUntil: permit.validUntil,
          archived: sql<boolean>`${permit.archivedAt} is not null`,
        })
        .from(permit)
        .leftJoin(eventPreset, eq(eventPreset.id, permit.presetId))
        .where(condition)
        .orderBy(
          first,
          sql`${validity} desc nulls last`,
          desc(permit.season),
          asc(permit.title),
          desc(permit.id),
        )
        .limit(filters.size)
        .offset(offset),
    db
      .select({ n: count() })
      .from(permit)
      .leftJoin(eventPreset, eq(eventPreset.id, permit.presetId))
      .where(condition)
      .then(([r]) => r?.n ?? 0),
    filters.page,
    filters.size,
  );
}

/**
 * The choices of the Alte Genehmigungen filters for a search: the seasons with old permits (newest first) and
 * how many there are per category in the chosen season, so a chip shows what it leads to.
 */
export async function oldPermitFacets(
  actor: Actor,
  today: string,
  { q, season }: { q?: string; season?: number },
): Promise<{ seasons: number[]; categories: Record<PermitCategory, number> }> {
  const categories: Record<PermitCategory, number> = { city: 0, external: 0 };
  if (!can(actor.role, "permit", "read")) return { seasons: [], categories };
  const groups = await db
    .select({ category: permit.category, season: permit.season, n: count() })
    .from(permit)
    .leftJoin(eventPreset, eq(eventPreset.id, permit.presetId))
    .where(and(oldPermit(today), permitSearch(q)))
    .groupBy(permit.category, permit.season);
  const seasons = new Set<number>();
  for (const g of groups) if (g.season !== null) seasons.add(g.season);
  // A season without old permits (old link) counts as no season, as the list treats it.
  const inSeason = season && seasons.has(season) ? season : undefined;
  for (const g of groups) if (!inSeason || g.season === inSeason) categories[g.category] += g.n;
  return { seasons: [...seasons].sort((a, b) => b - a), categories };
}
