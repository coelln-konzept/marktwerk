/*
 * THE instantiation path (CLAUDE.md: one service path): templates → checklists → tasks for events. Lives in
 * @marktwerk/jobs so web services ("Markt planen", propagation) and jobs can share it;
 * `apps/web/src/server/services/task-instantiation.ts` re-exports it.
 */
import {
  applicableItems,
  type ConditionFacts,
  type ContactContext,
  clockTime,
  contactForRole,
  DEFAULT_TIME_ZONE,
  holidaysBetween,
  holidayWindow,
  type ItemCondition,
  inheritedItem,
  type PlanItem,
  parentsFirst,
  taskDueInstant,
} from "@marktwerk/core";
import {
  checklist,
  checklistTemplate,
  contact,
  type Database,
  event,
  eventAnchor,
  eventDuty,
  eventPresetTemplate,
  eventType,
  permitRequirement,
  settings,
  task,
  templateItem,
  templateVersion,
  venue,
} from "@marktwerk/db";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { audit, type ServiceActor, type Tx } from "./audit";

/** Rows are written in chunks so a season of events does not build one gigantic statement. */
const CHUNK = 500;

export const chunks = <T>(rows: T[], size = CHUNK): T[][] => {
  const result: T[][] = [];
  for (let i = 0; i < rows.length; i += size) result.push(rows.slice(i, i + size));
  return result;
};

// ---------------------------------------------------------------------------------------------
// Company defaults and holidays

export type DueDefaults = { defaultDueTime: string; timeZone: string };

/** Default due time and time zone of the company (settings row; fallbacks if the row is missing). */
export async function loadDueDefaults(tx: Pick<Database, "select">): Promise<DueDefaults> {
  const [row] = await tx
    .select({ defaultDueTime: settings.defaultDueTime, timeZone: settings.timeZone })
    .from(settings)
    .where(eq(settings.id, 1));
  return {
    defaultDueTime: clockTime(row?.defaultDueTime) ?? "09:00",
    timeZone: row?.timeZone ?? DEFAULT_TIME_ZONE,
  };
}

/** NRW holidays for every anchor date, wide enough for the largest offset ("business" items need them). */
export function holidaysForAnchors(
  anchors: ReadonlyMap<string, string>,
  maxAbsOffset: number,
): Map<string, unknown> {
  const dates = [...anchors.values()].sort();
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return new Map();
  return holidaysBetween(
    holidayWindow(first, maxAbsOffset).from,
    holidayWindow(last, maxAbsOffset).to,
  );
}

// ---------------------------------------------------------------------------------------------
// Context: the event a checklist is made for, with anchors, duties and condition facts

/** An event: the anchors items are due relative to, the duty holders and the condition facts. */
export type EventContext = {
  id: string;
  name: string;
  presetId: string | null;
  startsOn: string;
  endsOn: string;
  facts: ConditionFacts;
  anchors: Map<string, string>;
  /** duty_role.id → staff_member.id */
  duties: Map<string, string>;
  /**
   * The Ort's contacts (owner, the Behörden of its permit requirements) for items with a default contact role
   * (Fahrplan R24). Absent (previews) = no contact is looked up.
   */
  contacts?: ContactContext;
};

/** Key of {@link loadContactContexts}: one Ort for one event type. */
export const contactContextKey = (venueId: string, eventTypeKey: string) =>
  `${venueId}|${eventTypeKey}`;

/**
 * What the Orte say about contacts (Fahrplan R24), per Ort and event type: the owner (live contact only, with its
 * kind) and the live permit requirements for that event type or for every type, event-type-specific ones first,
 * each with its Behörde when that is a live contact. Two queries, whatever the number of pairs. Used by the
 * instantiation (default contact roles) and the task drawer ("Vorschlag: …").
 */
export async function loadContactContexts(
  tx: Pick<Database, "select">,
  pairs: readonly { venueId: string; eventTypeKey: string }[],
): Promise<Map<string, ContactContext>> {
  const result = new Map<string, ContactContext>();
  const venueIds = [...new Set(pairs.map((p) => p.venueId))];
  if (venueIds.length === 0) return result;
  const owners = await tx
    .select({ venueId: venue.id, id: contact.id, kind: contact.kind })
    .from(venue)
    .innerJoin(contact, and(eq(contact.id, venue.landownerContactId), isNull(contact.archivedAt)))
    .where(inArray(venue.id, venueIds));
  const requirements = await tx
    .select({
      venueId: permitRequirement.venueId,
      eventTypeKey: eventType.key,
      permitType: permitRequirement.permitType,
      authorityId: contact.id,
    })
    .from(permitRequirement)
    .leftJoin(eventType, eq(eventType.id, permitRequirement.eventTypeId))
    .leftJoin(
      contact,
      and(eq(contact.id, permitRequirement.authorityContactId), isNull(contact.archivedAt)),
    )
    .where(and(inArray(permitRequirement.venueId, venueIds), isNull(permitRequirement.archivedAt)))
    // Event-type-specific requirements first, then the general ones; stable within.
    .orderBy(
      desc(isNotNull(permitRequirement.eventTypeId)),
      asc(permitRequirement.createdAt),
      asc(permitRequirement.id),
    );
  const ownerOf = new Map(owners.map((o) => [o.venueId, { id: o.id, kind: o.kind }]));
  for (const { venueId, eventTypeKey } of pairs) {
    result.set(contactContextKey(venueId, eventTypeKey), {
      venueOwner: ownerOf.get(venueId) ?? null,
      requirements: requirements
        .filter(
          (r) =>
            r.venueId === venueId && (r.eventTypeKey === null || r.eventTypeKey === eventTypeKey),
        )
        .map((r) => ({ permitType: r.permitType, authorityId: r.authorityId })),
    });
  }
  return result;
}

/** Adds the Ort's contacts to contexts (one lookup for all of them). */
async function withContacts<C extends EventContext>(tx: Tx, contexts: C[]): Promise<C[]> {
  const map = await loadContactContexts(
    tx,
    contexts.map((c) => c.facts),
  );
  return contexts.map((c) => ({
    ...c,
    contacts: map.get(contactContextKey(c.facts.venueId, c.facts.eventTypeKey)),
  }));
}

/** Everything instantiation needs to know about events, in the order of `ids`. */
export async function loadEventContexts(tx: Tx, ids: string[]): Promise<EventContext[]> {
  if (ids.length === 0) return [];
  // One after the other: a transaction has a single connection.
  const events = await tx
    .select({
      id: event.id,
      name: event.name,
      startsOn: event.startsOn,
      endsOn: event.endsOn,
      presetId: event.presetId,
      venueId: event.venueId,
      venueKind: venue.kind,
      eventTypeKey: eventType.key,
    })
    .from(event)
    .innerJoin(venue, eq(venue.id, event.venueId))
    .innerJoin(eventType, eq(eventType.id, event.eventTypeId))
    .where(inArray(event.id, ids));
  const anchors = await tx
    .select({ eventId: eventAnchor.eventId, key: eventAnchor.key, date: eventAnchor.date })
    .from(eventAnchor)
    .where(inArray(eventAnchor.eventId, ids));
  const duties = await tx
    .select({
      eventId: eventDuty.eventId,
      dutyRoleId: eventDuty.dutyRoleId,
      staffMemberId: eventDuty.staffMemberId,
    })
    .from(eventDuty)
    .where(inArray(eventDuty.eventId, ids));
  const anchorsOf = new Map<string, Map<string, string>>();
  for (const a of anchors) {
    const map = anchorsOf.get(a.eventId) ?? new Map<string, string>();
    map.set(a.key, a.date);
    anchorsOf.set(a.eventId, map);
  }
  const dutiesOf = new Map<string, Map<string, string>>();
  for (const d of duties) {
    const map = dutiesOf.get(d.eventId) ?? new Map<string, string>();
    map.set(d.dutyRoleId, d.staffMemberId);
    dutiesOf.set(d.eventId, map);
  }
  const byId = new Map(events.map((e) => [e.id, e]));
  const contexts = ids.flatMap((id) => {
    const e = byId.get(id);
    if (!e) return [];
    return [
      {
        id: e.id,
        name: e.name,
        startsOn: e.startsOn,
        endsOn: e.endsOn,
        presetId: e.presetId,
        facts: { eventTypeKey: e.eventTypeKey, venueId: e.venueId, venueKind: e.venueKind },
        anchors: anchorsOf.get(id) ?? new Map<string, string>(),
        duties: dutiesOf.get(id) ?? new Map<string, string>(),
      },
    ];
  });
  return withContacts(tx, contexts);
}

// ---------------------------------------------------------------------------------------------
// Template versions and their items

export type TemplateItemRow = typeof templateItem.$inferSelect;

export type TemplateVersionContent = {
  templateId: string;
  templateName: string;
  versionId: string;
  version: number;
  items: TemplateItemRow[];
};

/** The published version of each template (null entries are left out), with its items in order. */
export async function loadPublishedVersions(
  tx: Tx,
  templateIds: string[],
): Promise<Map<string, TemplateVersionContent>> {
  const result = new Map<string, TemplateVersionContent>();
  if (templateIds.length === 0) return result;
  const versions = await tx
    .select({
      templateId: templateVersion.templateId,
      templateName: checklistTemplate.name,
      versionId: templateVersion.id,
      version: templateVersion.version,
    })
    .from(templateVersion)
    .innerJoin(checklistTemplate, eq(checklistTemplate.id, templateVersion.templateId))
    .where(
      and(
        inArray(templateVersion.templateId, templateIds),
        eq(templateVersion.status, "published"),
        isNull(checklistTemplate.archivedAt),
      ),
    );
  if (versions.length === 0) return result;
  const items = await tx
    .select()
    .from(templateItem)
    .where(
      inArray(
        templateItem.versionId,
        versions.map((v) => v.versionId),
      ),
    )
    .orderBy(asc(templateItem.sort), asc(templateItem.createdAt));
  for (const v of versions) {
    result.set(v.templateId, { ...v, items: items.filter((i) => i.versionId === v.versionId) });
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// One item for one event

/** What a template item turns into for one event (due date and assignee worked out). */
export type DesiredTask = PlanItem & {
  itemId: string;
  /** Child item (ADR 0021): the parent item's stable key; its task becomes a subtask of the parent's task. */
  parentKey: string | null;
  anchorKey: string;
  offsetDays: number;
  dayMode: "calendar" | "business";
  assigneeId: string | null;
  approverStaffMemberId: string | null;
  /** The contact the item's default role points to at the Ort (Fahrplan R24), null = none. Set on new tasks only. */
  contactId: string | null;
  sort: number;
};

export type DesiredContext = { defaults: DueDefaults; holidays: ReadonlyMap<string, unknown> };

/** The holiday table a context's items need (empty unless an item counts business days). */
export function holidaysFor(
  context: EventContext,
  items: readonly Pick<TemplateItemRow, "dayMode" | "offsetDays">[],
): Map<string, unknown> {
  const business = items.filter((i) => i.dayMode === "business");
  if (business.length === 0) return new Map();
  return holidaysForAnchors(
    context.anchors,
    Math.max(...business.map((i) => Math.abs(i.offsetDays))),
  );
}

/** The one place that turns an item into task values: used by creation, propagation and previews. */
export function desiredTask(
  item: TemplateItemRow,
  ev: EventContext,
  context: DesiredContext,
): DesiredTask {
  const dueAt = taskDueInstant(
    ev.anchors,
    { anchorKey: item.anchorKey, offsetDays: item.offsetDays, dayMode: item.dayMode },
    context.holidays,
    {
      dueTime: item.dueTime,
      defaultDueTime: context.defaults.defaultDueTime,
      timeZone: context.defaults.timeZone,
    },
  );
  return {
    itemId: item.id,
    stableKey: item.stableKey,
    title: item.title,
    description: item.description,
    phase: item.phase,
    category: item.category,
    priority: item.priority,
    estimateMinutes: item.estimateMinutes,
    requiresPhoto: item.requiresPhoto,
    requiresNote: item.requiresNote,
    requiresAttachment: item.requiresAttachment,
    isKey: item.isKey,
    permitType: item.permitType,
    dutyRoleId: item.dutyRoleId,
    dueAt: dueAt ? dueAt.getTime() : null,
    anchorKey: item.anchorKey,
    offsetDays: item.offsetDays,
    dayMode: item.dayMode,
    assigneeId: item.dutyRoleId ? (ev.duties.get(item.dutyRoleId) ?? null) : null,
    approverStaffMemberId: item.approverDutyRoleId
      ? (ev.duties.get(item.approverDutyRoleId) ?? null)
      : null,
    contactId:
      item.contactRole && ev.contacts
        ? contactForRole(item.contactRole, ev.contacts, item.permitType)
        : null,
    sort: item.sort,
    parentKey: item.parentKey,
  };
}

/**
 * Items of a version that apply to the event, as the tasks they would become: parents first, then child items
 * (ADR 0021), which apply only together with their parent and take its schedule and duty role unless they have
 * their own (`inheritedItem`). The returned items carry those resolved values.
 */
export function desiredTasks(
  version: TemplateVersionContent,
  ev: EventContext,
  defaults: DueDefaults,
): { desired: DesiredTask[]; items: TemplateItemRow[] } {
  const applicable = applicableItems(
    version.items.map((i) => ({ ...i, condition: i.condition as ItemCondition | null })),
    ev.facts,
  );
  const byKey = new Map(version.items.map((i) => [i.stableKey, i]));
  const items = parentsFirst(applicable).map((i) =>
    i.parentKey ? inheritedItem(i, byKey.get(i.parentKey) ?? null) : i,
  );
  const context = { defaults, holidays: holidaysFor(ev, items) };
  return { desired: items.map((i) => desiredTask(i, ev, context)), items };
}

// ---------------------------------------------------------------------------------------------
// Writing tasks

/**
 * The task values of a desired item for one event's checklist. `linked: false` (an Einzeltermin started from a
 * template, spec B1) leaves `template_item_id` empty but keeps the stable key, so duplicates are still recognised,
 * and keeps the item's permit type on the task, so it applies for the date's permit like a linked one (TV15).
 */
function taskValues(ev: EventContext, checklistId: string, d: DesiredTask, linked = true) {
  return {
    eventId: ev.id,
    checklistId,
    templateItemId: linked ? d.itemId : null,
    templateStableKey: d.stableKey,
    permitType: linked ? null : (d.permitType as (typeof task.$inferInsert)["permitType"]),
    source: "template" as const,
    title: d.title,
    description: d.description,
    phase: d.phase as "pre" | "live" | "post",
    category: d.category as (typeof task.$inferInsert)["category"],
    priority: d.priority as "low" | "normal" | "high",
    dutyRoleId: d.dutyRoleId,
    assigneeId: d.assigneeId,
    anchorKey: d.anchorKey,
    offsetDays: d.offsetDays,
    dayMode: d.dayMode,
    dueAt: d.dueAt === null ? null : new Date(d.dueAt),
    estimateMinutes: d.estimateMinutes,
    requiresPhoto: d.requiresPhoto,
    requiresNote: d.requiresNote,
    requiresAttachment: d.requiresAttachment,
    isKey: d.isKey,
    contactId: d.contactId,
    approverStaffMemberId: d.approverStaffMemberId,
    // Keeps the template order inside a kanban column until someone moves cards around.
    boardSort: d.sort,
  };
}

/**
 * Tasks of the checklist by template stable key (top-level ones only: the possible parents of child items).
 */
export async function parentTasksByKey(
  tx: Tx,
  checklistId: string,
  keys: readonly string[],
): Promise<Map<string, string>> {
  if (keys.length === 0) return new Map();
  const rows = await tx
    .select({ id: task.id, key: task.templateStableKey })
    .from(task)
    .where(
      and(
        eq(task.checklistId, checklistId),
        isNull(task.parentTaskId),
        isNotNull(task.templateStableKey),
        inArray(task.templateStableKey, [...new Set(keys)]),
      ),
    );
  return new Map(rows.flatMap((r) => (r.key ? [[r.key, r.id] as const] : [])));
}

/**
 * Inserts tasks for desired items into a checklist; existing ones (same stable key) are skipped. Top-level items
 * first, then child items as subtasks of their parent item's task (ADR 0021); a child whose parent has no task in
 * the checklist is skipped. Returns the ids of the created tasks. `linked: false` writes them without
 * `template_item_id` (unlinked copy, spec B1).
 */
export async function insertTemplateTaskRows(
  tx: Tx,
  ev: EventContext,
  checklistId: string,
  desired: DesiredTask[],
  options: { linked?: boolean } = {},
): Promise<string[]> {
  if (desired.length === 0) return [];
  const linked = options.linked ?? true;
  const ids: string[] = [];
  const insert = async (rows: (ReturnType<typeof taskValues> & { parentTaskId?: string })[]) => {
    for (const part of chunks(rows)) {
      const inserted = await tx
        .insert(task)
        .values(part)
        .onConflictDoNothing()
        .returning({ id: task.id });
      ids.push(...inserted.map((r) => r.id));
    }
  };
  await insert(
    desired.filter((d) => !d.parentKey).map((d) => taskValues(ev, checklistId, d, linked)),
  );
  const children = desired.filter((d) => d.parentKey);
  if (children.length > 0) {
    const parents = await parentTasksByKey(
      tx,
      checklistId,
      children.map((d) => d.parentKey as string),
    );
    await insert(
      children.flatMap((d) => {
        const parentTaskId = parents.get(d.parentKey as string);
        return parentTaskId ? [{ ...taskValues(ev, checklistId, d, linked), parentTaskId }] : [];
      }),
    );
  }
  return ids;
}

/** {@link insertTemplateTaskRows}, counting the created tasks. */
export async function insertTemplateTasks(
  tx: Tx,
  ev: EventContext,
  checklistId: string,
  desired: DesiredTask[],
): Promise<number> {
  return (await insertTemplateTaskRows(tx, ev, checklistId, desired)).length;
}

/**
 * The checklist of an event for a template (created when missing; idempotent). The unique index
 * `checklist_event_template` (one live checklist per event and template, migration 0028) makes it safe against a
 * parallel run: the insert does nothing on a conflict and the row the other run made is selected again.
 */
export async function ensureChecklist(
  tx: Tx,
  ev: EventContext,
  version: TemplateVersionContent,
  sort: number,
): Promise<{ id: string; created: boolean }> {
  const find = async () => {
    const [row] = await tx
      .select({ id: checklist.id })
      .from(checklist)
      .where(
        and(
          eq(checklist.eventId, ev.id),
          eq(checklist.templateId, version.templateId),
          isNull(checklist.archivedAt),
        ),
      )
      .limit(1);
    return row;
  };
  const existing = await find();
  if (existing) return { id: existing.id, created: false };
  const [row] = await tx
    .insert(checklist)
    .values({
      eventId: ev.id,
      templateId: version.templateId,
      templateVersionId: version.versionId,
      name: version.templateName,
      sort,
    })
    .onConflictDoNothing({
      target: [checklist.eventId, checklist.templateId],
      where: sql`${checklist.archivedAt} is null`,
    })
    .returning({ id: checklist.id });
  if (row) return { id: row.id, created: true };
  const other = await find();
  if (!other) throw new Error("checklist insert conflicted but no checklist found");
  return { id: other.id, created: false };
}

export type InstantiationSummary = {
  checklists: number;
  tasks: number;
  /** The template version an Einzeltermin was started from (spec B1); null otherwise. */
  startedFrom: { templateId: string; versionId: string } | null;
};

/** Options of {@link instantiateTemplatesForEvents}. */
export type InstantiationOptions = {
  /**
   * "Starten mit …" of an Einzeltermin (spec B1, ADR 0025): instead of the market's templates, a one-off copy of
   * this template's published version. The copy is unlinked: its checklist has no `template_id` /
   * `template_version_id` and its tasks no `template_item_id` (they keep `template_stable_key`), so template
   * propagation never offers these events.
   */
  sourceTemplateId?: string | null;
};

/**
 * THE one service path that turns timeline templates into work (CLAUDE.md, data model "Generating events"):
 * for each new event one checklist per template linked to its preset (current published version) and one
 * task per applicable item, due at anchor + offset, assigned to whoever holds the item's duty role at the
 * event; child items become subtasks of their parent item's task (ADR 0021). With `sourceTemplateId` the events
 * get an unlinked copy of that template instead (Einzeltermin "Starten mit …"). Called by `instantiateEvents`
 * inside its transaction; safe to call again for preset events (nothing is duplicated: the checklist is reused and
 * the partial unique index skips tasks that exist).
 */
export async function instantiateTemplatesForEvents(
  tx: Tx,
  actor: ServiceActor,
  eventIds: string[],
  options: InstantiationOptions = {},
): Promise<InstantiationSummary> {
  const contexts = await loadEventContexts(tx, eventIds);
  const summary: InstantiationSummary = { checklists: 0, tasks: 0, startedFrom: null };
  if (options.sourceTemplateId)
    return instantiateUnlinkedCopy(tx, actor, contexts, options.sourceTemplateId, summary);
  const withPreset = contexts.filter((c) => c.presetId !== null);
  if (withPreset.length === 0) return summary;

  const presetIds = [...new Set(withPreset.map((c) => c.presetId as string))];
  const links = await tx
    .select({
      presetId: eventPresetTemplate.presetId,
      templateId: eventPresetTemplate.templateId,
      sort: eventPresetTemplate.sort,
    })
    .from(eventPresetTemplate)
    .innerJoin(checklistTemplate, eq(checklistTemplate.id, eventPresetTemplate.templateId))
    .where(
      and(
        inArray(eventPresetTemplate.presetId, presetIds),
        eq(checklistTemplate.kind, "event"),
        isNull(checklistTemplate.archivedAt),
      ),
    )
    .orderBy(asc(eventPresetTemplate.sort), asc(checklistTemplate.name));
  if (links.length === 0) return summary;
  const versions = await loadPublishedVersions(tx, [...new Set(links.map((l) => l.templateId))]);
  const defaults = await loadDueDefaults(tx);

  const entries: Parameters<typeof audit>[2] = [];
  for (const ev of withPreset) {
    const own = links.filter((l) => l.presetId === ev.presetId);
    for (const [index, link] of own.entries()) {
      const version = versions.get(link.templateId);
      if (!version) continue;
      const { desired } = desiredTasks(version, ev, defaults);
      const list = await ensureChecklist(tx, ev, version, index);
      const count = await insertTemplateTasks(tx, ev, list.id, desired);
      if (list.created) summary.checklists += 1;
      summary.tasks += count;
      if (list.created || count > 0)
        entries.push({
          action: "checklist.create",
          entityType: "checklist",
          entityId: list.id,
          diff: {
            eventId: ev.id,
            templateId: version.templateId,
            templateName: version.templateName,
            versionId: version.versionId,
            version: version.version,
            tasks: count,
          },
        });
    }
  }
  await audit(tx, actor.id, entries);
  return summary;
}

/**
 * The unlinked one-off copy of a template for events without a market (spec B1): one checklist named like the
 * template but without `template_id` / `template_version_id`, tasks without `template_item_id`. Audited as
 * `checklist.create` with `startedFrom`.
 */
async function instantiateUnlinkedCopy(
  tx: Tx,
  actor: ServiceActor,
  contexts: EventContext[],
  templateId: string,
  summary: InstantiationSummary,
): Promise<InstantiationSummary> {
  const version = (await loadPublishedVersions(tx, [templateId])).get(templateId);
  if (!version || contexts.length === 0) return summary;
  summary.startedFrom = { templateId: version.templateId, versionId: version.versionId };
  const defaults = await loadDueDefaults(tx);
  const entries: Parameters<typeof audit>[2] = [];
  for (const ev of contexts) {
    const { desired } = desiredTasks(version, ev, defaults);
    const [list] = await tx
      .insert(checklist)
      .values({
        eventId: ev.id,
        templateId: null,
        templateVersionId: null,
        name: version.templateName,
      })
      .returning({ id: checklist.id });
    if (!list) throw new Error("checklist insert failed");
    const created = await insertTemplateTaskRows(tx, ev, list.id, desired, { linked: false });
    summary.checklists += 1;
    summary.tasks += created.length;
    entries.push({
      action: "checklist.create",
      entityType: "checklist",
      entityId: list.id,
      diff: {
        eventId: ev.id,
        templateName: version.templateName,
        startedFrom: { templateId: version.templateId, versionId: version.versionId },
        version: version.version,
        unlinked: true,
        tasks: created.length,
      },
    });
  }
  await audit(tx, actor.id, entries);
  return summary;
}
