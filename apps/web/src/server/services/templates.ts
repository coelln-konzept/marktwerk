import "server-only";
import {
  can,
  checkItemTree,
  checkTemplateItem,
  clockTime,
  type ItemIssueCode,
  MAX_ITEMS_PER_VERSION,
  normalizeCondition,
  type TemplateItemFields,
  uniqueItemKey,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  checklistTemplate,
  dutyRole,
  eventPreset,
  eventPresetTemplate,
  eventType,
  templateItem,
  templateVersion,
} from "@marktwerk/db/schema";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";

export type TemplateError =
  | ItemIssueCode
  | "not_found"
  | "invalid_name"
  | "invalid_description"
  | "invalid_type"
  | "version_not_found"
  | "item_not_found"
  | "item_exists"
  | "not_draft"
  | "draft_exists"
  | "empty"
  | "no_changes"
  | "too_many_items"
  | "invalid_role"
  | "invalid_preset"
  | "invalid_note"
  | "master_exists"
  | "master_protected"
  | "no_master"
  | "type_template_exists"
  | "not_promotable"
  | "invalid_input";

/** `field` names the item field (or "name", "type") the error belongs to; `key` the item. */
export class TemplateInputError extends Error {
  constructor(
    readonly code: TemplateError,
    readonly field?: string,
    readonly key?: string,
  ) {
    super(code);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const TEMPLATE_NAME_MAX = 120;
export const MASTER_TEMPLATE_NAME = "Grundvorlage";
export const TEMPLATE_DESCRIPTION_MAX = 1000;
export const CHANGE_NOTE_MAX = 500;
/** At most this many presets can be linked to one template. */
const MAX_PRESET_LINKS = 100;

type ItemRow = typeof templateItem.$inferSelect;

/** The editable fields of a stored item. */
export function itemFields(row: ItemRow): TemplateItemFields {
  return {
    title: row.title,
    description: row.description,
    phase: row.phase,
    category: row.category,
    anchorKey: row.anchorKey,
    offsetDays: row.offsetDays,
    dayMode: row.dayMode,
    dueTime: clockTime(row.dueTime),
    dutyRoleId: row.dutyRoleId,
    priority: row.priority,
    estimateMinutes: row.estimateMinutes,
    requiresPhoto: row.requiresPhoto,
    requiresNote: row.requiresNote,
    requiresAttachment: row.requiresAttachment,
    isKey: row.isKey,
    permitType: row.permitType,
    contactRole: row.contactRole,
    approverDutyRoleId: row.approverDutyRoleId,
    parentKey: row.parentKey,
    ownDue: row.ownDue,
    condition: row.condition ?? null,
  };
}

function assertShape(input: TemplateItemFields) {
  if (input === null || typeof input !== "object") throw new TemplateInputError("invalid_input");
}

/**
 * Trims text and empties blank references; validation happens afterwards. Only the fields of
 * `TemplateItemFields` come through: the input arrives from a server action, and a foreign key (`versionId`,
 * `stableKey`, `id`, `sort`) must never reach an insert or update of `template_item`.
 */
function normalizeItem(input: TemplateItemFields): TemplateItemFields {
  assertShape(input);
  const text = (value: string | null) => {
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed === "" ? null : trimmed;
  };
  return {
    phase: input.phase,
    category: input.category,
    anchorKey: input.anchorKey,
    offsetDays: input.offsetDays,
    dayMode: input.dayMode,
    priority: input.priority,
    estimateMinutes: input.estimateMinutes,
    requiresPhoto: input.requiresPhoto,
    requiresNote: input.requiresNote,
    requiresAttachment: input.requiresAttachment,
    isKey: input.isKey,
    title: typeof input.title === "string" ? input.title.trim().replace(/\s+/g, " ") : "",
    description: text(input.description),
    // An unparsable time stays as typed so that validation reports it.
    dueTime:
      input.dueTime === null || input.dueTime === ""
        ? null
        : (clockTime(input.dueTime) ?? input.dueTime),
    parentKey: input.parentKey || null,
    ownDue: input.ownDue ?? false,
    permitType: input.permitType || null,
    // Absent = unchanged on update (older callers, the grid), null on insert.
    ...(input.contactRole === undefined ? {} : { contactRole: input.contactRole || null }),
    dutyRoleId: input.dutyRoleId || null,
    approverDutyRoleId: input.approverDutyRoleId || null,
    condition: input.condition ? normalizeCondition(input.condition) : null,
  };
}

function checkFields(input: TemplateItemFields, key?: string) {
  const [issue] = checkTemplateItem(input);
  if (issue) throw new TemplateInputError(issue.code, issue.field, key);
}

async function checkRoles(tx: Tx, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return;
  if (!wanted.every((id) => isUuid(id))) throw new TemplateInputError("invalid_role");
  const found = await tx
    .select({ id: dutyRole.id })
    .from(dutyRole)
    .where(inArray(dutyRole.id, wanted));
  if (found.length !== wanted.length) throw new TemplateInputError("invalid_role");
}

/**
 * Child items of the version (ADR 0021): every `parentKey` names another item of the version that is not a child
 * itself (one level).
 */
function checkItemParents(items: { stableKey: string; parentKey: string | null }[], key?: string) {
  const [issue] = checkItemTree(items);
  if (issue) throw new TemplateInputError("invalid_parent", "parentKey", key ?? issue.key);
}

/** A child item is shown and instantiated in its parent's phase (ADR 0021): the parent's phase wins. */
function withParentPhase(
  fields: TemplateItemFields,
  items: { stableKey: string; phase: TemplateItemFields["phase"] }[],
): TemplateItemFields {
  if (fields.parentKey === null) return fields;
  const parent = items.find((i) => i.stableKey === fields.parentKey);
  return parent && parent.phase !== fields.phase ? { ...fields, phase: parent.phase } : fields;
}

// ---------------------------------------------------------------------------------------------
// Templates

export type TemplateInput = {
  name: string;
  description: string | null;
  eventTypeId: string | null;
};

async function checkTemplateInput(tx: Tx, input: TemplateInput, currentTypeId?: string | null) {
  if (input === null || typeof input !== "object") throw new TemplateInputError("invalid_input");
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ") : "";
  if (name === "" || name.length > TEMPLATE_NAME_MAX)
    throw new TemplateInputError("invalid_name", "name");
  const description =
    typeof input.description === "string" && input.description.trim() !== ""
      ? input.description.trim()
      : null;
  if (description !== null && description.length > TEMPLATE_DESCRIPTION_MAX)
    throw new TemplateInputError("invalid_description", "description");
  let eventTypeId: string | null = null;
  if (input.eventTypeId) {
    const [type] = isUuid(input.eventTypeId)
      ? await tx
          .select({ id: eventType.id, archivedAt: eventType.archivedAt })
          .from(eventType)
          .where(eq(eventType.id, input.eventTypeId))
      : [];
    if (!type || (type.archivedAt && type.id !== currentTypeId))
      throw new TemplateInputError("invalid_type", "type");
    eventTypeId = type.id;
  }
  return { name, description, eventTypeId };
}

async function lockTemplate(tx: Tx, id: string, options: { archived?: boolean } = {}) {
  if (!isUuid(id)) throw new TemplateInputError("not_found");
  const [row] = await tx
    .select()
    .from(checklistTemplate)
    .where(eq(checklistTemplate.id, id))
    .for("update");
  if (!row || (row.archivedAt && !options.archived)) throw new TemplateInputError("not_found");
  return row;
}

/** "Neue Ablaufvorlage": the template and an empty first draft. */
export async function createTemplate(
  actor: Actor,
  input: TemplateInput,
): Promise<{ id: string; versionId: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const fields = await checkTemplateInput(tx, input);
    const [created] = await tx
      .insert(checklistTemplate)
      .values({ kind: "event", ...fields })
      .returning({ id: checklistTemplate.id });
    if (!created) throw new Error("insert failed");
    const [version] = await tx
      .insert(templateVersion)
      .values({ templateId: created.id, version: 1, status: "draft" })
      .returning({ id: templateVersion.id });
    if (!version) throw new Error("insert failed");
    await audit(tx, actor.id, [
      {
        action: "template.create",
        entityType: "checklist_template",
        entityId: created.id,
        diff: { name: fields.name, eventTypeId: fields.eventTypeId },
      },
    ]);
    return { id: created.id, versionId: version.id };
  });
}

/** Name, description and event type of a template (not its content: that lives in versions). */
export async function updateTemplate(
  actor: Actor,
  id: string,
  input: TemplateInput,
): Promise<{ changed: boolean }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockTemplate(tx, id);
    const next = await checkTemplateInput(tx, input, current.eventTypeId);
    // A Typvorlage belongs to its type (ADR 0025).
    if (current.typeTemplateForId && next.eventTypeId !== current.typeTemplateForId)
      throw new TemplateInputError("invalid_type", "type");
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (next.name !== current.name) changes.name = { from: current.name, to: next.name };
    if (next.description !== current.description)
      changes.description = { from: current.description, to: next.description };
    if (next.eventTypeId !== current.eventTypeId)
      changes.eventTypeId = { from: current.eventTypeId, to: next.eventTypeId };
    if (Object.keys(changes).length === 0) return { changed: false };
    await tx.update(checklistTemplate).set(next).where(eq(checklistTemplate.id, id));
    await audit(tx, actor.id, [
      {
        action: "template.update",
        entityType: "checklist_template",
        entityId: id,
        diff: { changes },
      },
    ]);
    return { changed: true };
  });
}

/** Archives (or restores) a template. Archived templates are no longer instantiated or listed. */
export async function setTemplateArchived(
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<{ changed: boolean }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockTemplate(tx, id, { archived: true });
    // The master is the starting point of every new market: it can be edited, not archived.
    if (archived && current.isMaster) throw new TemplateInputError("master_protected");
    if (Boolean(current.archivedAt) === archived) return { changed: false };
    // One live Typvorlage per type: a restored one must not meet a newer one.
    if (!archived && current.typeTemplateForId)
      await checkNoTypeTemplate(tx, current.typeTemplateForId);
    await tx
      .update(checklistTemplate)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(checklistTemplate.id, id));
    await audit(tx, actor.id, [
      {
        action: archived ? "template.archive" : "template.restore",
        entityType: "checklist_template",
        entityId: id,
        diff: { name: current.name },
      },
    ]);
    return { changed: true };
  });
}

// ---------------------------------------------------------------------------------------------
// Versions

/** The draft of a version id, locked; everything that edits items goes through this. */
async function lockDraft(tx: Tx, versionId: string) {
  if (!isUuid(versionId)) throw new TemplateInputError("version_not_found");
  const [version] = await tx
    .select()
    .from(templateVersion)
    .where(eq(templateVersion.id, versionId))
    .for("update");
  if (!version) throw new TemplateInputError("version_not_found");
  const template = await lockTemplate(tx, version.templateId);
  // Published versions are immutable (data model principle): only the draft is edited.
  if (version.status !== "draft") throw new TemplateInputError("not_draft");
  return { version, template };
}

/**
 * "Entwurf anlegen": a new draft version, a copy of the newest published version (or empty for a new
 * template). There is at most one draft per template (database index).
 */
export async function createDraft(
  actor: Actor,
  templateId: string,
): Promise<{ versionId: string; version: number }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const template = await lockTemplate(tx, templateId);
    const versions = await tx
      .select()
      .from(templateVersion)
      .where(eq(templateVersion.templateId, template.id))
      .orderBy(desc(templateVersion.version));
    if (versions.some((v) => v.status === "draft")) throw new TemplateInputError("draft_exists");
    const base = versions.find((v) => v.status === "published") ?? versions[0];
    const number = (versions[0]?.version ?? 0) + 1;
    const [draft] = await tx
      .insert(templateVersion)
      .values({ templateId: template.id, version: number, status: "draft" })
      .returning({ id: templateVersion.id });
    if (!draft) throw new Error("insert failed");
    const copied = base ? await copyItems(tx, base.id, draft.id) : 0;
    await audit(tx, actor.id, [
      {
        action: "template.draft",
        entityType: "template_version",
        entityId: draft.id,
        diff: {
          templateId: template.id,
          version: number,
          copiedFrom: base?.version ?? null,
          items: copied,
        },
      },
    ]);
    return { versionId: draft.id, version: number };
  });
}

/** Copies the items of one version into another (same order, same stable keys). Returns how many. */
export async function copyItems(
  tx: Tx,
  fromVersionId: string,
  toVersionId: string,
): Promise<number> {
  const items = await tx
    .select()
    .from(templateItem)
    .where(eq(templateItem.versionId, fromVersionId))
    .orderBy(asc(templateItem.sort));
  if (items.length === 0) return 0;
  await tx.insert(templateItem).values(
    items.map(({ id: _id, versionId: _version, createdAt: _c, updatedAt: _u, ...rest }) => ({
      ...rest,
      versionId: toVersionId,
    })),
  );
  return items.length;
}

/**
 * "Grundvorlage anlegen": the one master event template ("Grundvorlage", decision 2026-10-22) with an
 * empty first draft, for a database that has none yet (the seed creates it for development data).
 */
export async function createMasterTemplate(
  actor: Actor,
): Promise<{ id: string; versionId: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: checklistTemplate.id })
      .from(checklistTemplate)
      .where(eq(checklistTemplate.isMaster, true));
    if (existing) throw new TemplateInputError("master_exists");
    const [created] = await tx
      .insert(checklistTemplate)
      .values({ kind: "event", name: MASTER_TEMPLATE_NAME, isMaster: true })
      .returning({ id: checklistTemplate.id });
    if (!created) throw new Error("insert failed");
    const [version] = await tx
      .insert(templateVersion)
      .values({ templateId: created.id, version: 1, status: "draft" })
      .returning({ id: templateVersion.id });
    if (!version) throw new Error("insert failed");
    await audit(tx, actor.id, [
      {
        action: "template.create",
        entityType: "checklist_template",
        entityId: created.id,
        diff: { name: MASTER_TEMPLATE_NAME, isMaster: true },
      },
    ]);
    return { id: created.id, versionId: version.id };
  });
}

/** The published version of a template (id and number), or undefined. */
async function publishedVersionOf(tx: Tx, templateId: string) {
  const [row] = await tx
    .select({ id: templateVersion.id, version: templateVersion.version })
    .from(templateVersion)
    .where(
      and(eq(templateVersion.templateId, templateId), eq(templateVersion.status, "published")),
    );
  return row;
}

/** The live Typvorlage of an event type with its published version (ADR 0025); undefined if there is none. */
async function typeTemplateOf(tx: Tx, eventTypeId: string) {
  const [row] = await tx
    .select({ id: checklistTemplate.id, name: checklistTemplate.name })
    .from(checklistTemplate)
    .where(
      and(
        eq(checklistTemplate.typeTemplateForId, eventTypeId),
        isNull(checklistTemplate.archivedAt),
      ),
    );
  return row;
}

/** Refuses a second live Typvorlage for the type (the database index would too, less readably). */
async function checkNoTypeTemplate(tx: Tx, eventTypeId: string) {
  if (await typeTemplateOf(tx, eventTypeId)) throw new TemplateInputError("type_template_exists");
}

/** Where a new market's tasks come from (ADR 0025): the type's Typvorlage, else the Grundvorlage. */
export type MarketTaskSource = "type_template" | "master" | "template";

/**
 * A new market's own task template ("Markt-Vorlage", ADR 0025): a copy of the published version of its type's
 * Typvorlage, else of the Grundvorlage, owned by the market (`owner_preset_id`), published right away, linked to
 * the market, with `synced_from_version_id` = the copied version (the base of later pushes). Called by
 * `createMarket` inside its transaction. Returns null when there is no source with a published version, in which
 * case the market simply starts without tasks. Audited as template.create + template.publish + template.presets.
 * With `sourceTemplateId` (a market made from a past event, Archiv) that template's published version is copied
 * instead.
 */
export async function copyTemplateForMarket(
  tx: Tx,
  actor: Actor,
  market: { id: string; name: string; eventTypeId: string },
  sourceTemplateId?: string,
): Promise<{
  templateId: string;
  versionId: string;
  items: number;
  source: MarketTaskSource;
} | null> {
  const candidates: { id: string; name: string; source: MarketTaskSource }[] = [];
  if (sourceTemplateId) {
    const [row] = await tx
      .select({ id: checklistTemplate.id, name: checklistTemplate.name })
      .from(checklistTemplate)
      .where(eq(checklistTemplate.id, sourceTemplateId));
    if (row) candidates.push({ ...row, source: "template" });
  } else {
    const typeTemplate = await typeTemplateOf(tx, market.eventTypeId);
    if (typeTemplate) candidates.push({ ...typeTemplate, source: "type_template" });
    const [master] = await tx
      .select({ id: checklistTemplate.id, name: checklistTemplate.name })
      .from(checklistTemplate)
      .where(and(eq(checklistTemplate.isMaster, true), isNull(checklistTemplate.archivedAt)));
    if (master) candidates.push({ ...master, source: "master" });
  }
  // A Typvorlage without a published version yet falls back to the Grundvorlage.
  let from: ((typeof candidates)[number] & { versionId: string; version: number }) | undefined;
  for (const candidate of candidates) {
    const published = await publishedVersionOf(tx, candidate.id);
    if (published) {
      from = { ...candidate, versionId: published.id, version: published.version };
      break;
    }
  }
  if (!from) return null;

  const name = `${market.name} – Aufgaben`.slice(0, TEMPLATE_NAME_MAX);
  // Stored on the version and written to the audit entry, so the Verlauf names the real source.
  const changeNote =
    from.source === "master"
      ? `Kopie der Grundvorlage (Version ${from.version})`
      : `Kopie von „${from.name}“ (Version ${from.version})`;
  const [template] = await tx
    .insert(checklistTemplate)
    .values({
      kind: "event",
      name,
      eventTypeId: market.eventTypeId,
      ownerPresetId: market.id,
      syncedFromVersionId: from.versionId,
    })
    .returning({ id: checklistTemplate.id });
  if (!template) throw new Error("insert failed");
  const [version] = await tx
    .insert(templateVersion)
    .values({
      templateId: template.id,
      version: 1,
      status: "published",
      publishedAt: new Date(),
      publishedById: actor.staffMemberId,
      changeNote,
    })
    .returning({ id: templateVersion.id });
  if (!version) throw new Error("insert failed");
  const items = await copyItems(tx, from.versionId, version.id);
  await tx
    .insert(eventPresetTemplate)
    .values({ presetId: market.id, templateId: template.id, sort: 0 });
  await audit(tx, actor.id, [
    {
      action: "template.create",
      entityType: "checklist_template",
      entityId: template.id,
      diff: {
        name,
        ownerPresetId: market.id,
        copiedFromTemplateId: from.id,
        copiedFromVersion: from.version,
        source: from.source,
      },
    },
    {
      action: "template.publish",
      entityType: "template_version",
      entityId: version.id,
      diff: {
        templateId: template.id,
        templateName: name,
        version: 1,
        items,
        retiredVersion: null,
        changeNote,
      },
    },
    {
      action: "template.presets",
      entityType: "checklist_template",
      entityId: template.id,
      diff: { added: [market.id], removed: [] },
    },
  ]);
  return { templateId: template.id, versionId: version.id, items, source: from.source };
}

/**
 * "Typvorlage anlegen" (Bibliothek, ADR 0025): the event type's Typvorlage as a copy of the Grundvorlage's
 * published version, published right away as v1 "<Typ> – Aufgaben", with `synced_from_version_id` = the copied
 * master version. One live Typvorlage per type. Audited as template.create + template.publish.
 */
export async function createTypeTemplate(
  actor: Actor,
  eventTypeId: string,
): Promise<{ id: string; versionId: string; items: number }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const [type] = isUuid(eventTypeId)
      ? await tx
          .select({ id: eventType.id, nameDe: eventType.nameDe })
          .from(eventType)
          .where(and(eq(eventType.id, eventTypeId), isNull(eventType.archivedAt)))
          .for("update")
      : [];
    if (!type) throw new TemplateInputError("invalid_type", "type");
    await checkNoTypeTemplate(tx, type.id);
    const [master] = await tx
      .select({ id: checklistTemplate.id })
      .from(checklistTemplate)
      .where(and(eq(checklistTemplate.isMaster, true), isNull(checklistTemplate.archivedAt)));
    const source = master ? await publishedVersionOf(tx, master.id) : undefined;
    if (!master || !source) throw new TemplateInputError("no_master");

    const name = `${type.nameDe} – Aufgaben`.slice(0, TEMPLATE_NAME_MAX);
    const changeNote = `Kopie der Grundvorlage (Version ${source.version})`;
    const [template] = await tx
      .insert(checklistTemplate)
      .values({
        kind: "event",
        name,
        eventTypeId: type.id,
        typeTemplateForId: type.id,
        syncedFromVersionId: source.id,
      })
      .returning({ id: checklistTemplate.id });
    if (!template) throw new Error("insert failed");
    const [version] = await tx
      .insert(templateVersion)
      .values({
        templateId: template.id,
        version: 1,
        status: "published",
        publishedAt: new Date(),
        publishedById: actor.staffMemberId,
        changeNote,
      })
      .returning({ id: templateVersion.id });
    if (!version) throw new Error("insert failed");
    const items = await copyItems(tx, source.id, version.id);
    await audit(tx, actor.id, [
      {
        action: "template.create",
        entityType: "checklist_template",
        entityId: template.id,
        diff: {
          name,
          typeTemplateForId: type.id,
          copiedFromTemplateId: master.id,
          copiedFromVersion: source.version,
        },
      },
      {
        action: "template.publish",
        entityType: "template_version",
        entityId: version.id,
        diff: {
          templateId: template.id,
          templateName: name,
          version: 1,
          items,
          retiredVersion: null,
          changeNote,
        },
      },
    ]);
    return { id: template.id, versionId: version.id, items };
  });
}

/**
 * "Als Typvorlage verwenden" (ADR 0025): an older per-type template becomes its type's Typvorlage. Its content and
 * links stay; `synced_from_version_id` stays null (it was never a copy of the Grundvorlage). Refused for the master,
 * a market's own copy, a template without a type, and when the type has a Typvorlage already.
 */
export async function promoteTypeTemplate(
  actor: Actor,
  templateId: string,
): Promise<{ eventTypeId: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const current = await lockTemplate(tx, templateId);
    if (
      current.kind !== "event" ||
      current.isMaster ||
      current.ownerPresetId ||
      current.typeTemplateForId ||
      !current.eventTypeId
    )
      throw new TemplateInputError("not_promotable");
    await checkNoTypeTemplate(tx, current.eventTypeId);
    await tx
      .update(checklistTemplate)
      .set({ typeTemplateForId: current.eventTypeId })
      .where(eq(checklistTemplate.id, current.id));
    await audit(tx, actor.id, [
      {
        action: "template.promote",
        entityType: "checklist_template",
        entityId: current.id,
        diff: { name: current.name, typeTemplateForId: current.eventTypeId },
      },
    ]);
    return { eventTypeId: current.eventTypeId };
  });
}

/**
 * Publishes the given items as the template's next version, outside the draft workflow ("An Märkte
 * weitergeben…"): the previously published version is retired, the new one gets `changeNote`. Inside the
 * caller's transaction; the caller checks permission, refuses templates with an open draft and audits. Items
 * keep their stable keys, the order is the given one.
 */
export async function publishItemsAsVersion(
  tx: Tx,
  actor: Actor,
  templateId: string,
  items: (TemplateItemFields & { stableKey: string })[],
  changeNote: string,
): Promise<{ versionId: string; version: number; retired: number | null }> {
  if (items.length === 0) throw new TemplateInputError("empty");
  if (items.length > MAX_ITEMS_PER_VERSION) throw new TemplateInputError("too_many_items");
  checkItemParents(items);
  const versions = await tx
    .select({
      id: templateVersion.id,
      version: templateVersion.version,
      status: templateVersion.status,
    })
    .from(templateVersion)
    .where(eq(templateVersion.templateId, templateId))
    .orderBy(desc(templateVersion.version));
  if (versions.some((v) => v.status === "draft")) throw new TemplateInputError("draft_exists");
  const published = versions.find((v) => v.status === "published");
  if (published)
    await tx
      .update(templateVersion)
      .set({ status: "retired" })
      .where(eq(templateVersion.id, published.id));
  const number = (versions[0]?.version ?? 0) + 1;
  const [version] = await tx
    .insert(templateVersion)
    .values({
      templateId,
      version: number,
      status: "published",
      publishedAt: new Date(),
      publishedById: actor.staffMemberId,
      changeNote: changeNote.slice(0, CHANGE_NOTE_MAX),
    })
    .returning({ id: templateVersion.id });
  if (!version) throw new Error("insert failed");
  // Parents first: the `template_item_parent` foreign key needs them.
  const rows = items.map(({ stableKey, ...fields }, sort) => ({
    ...fields,
    contactRole: fields.contactRole ?? null,
    versionId: version.id,
    stableKey,
    sort,
  }));
  const parents = rows.filter((r) => r.parentKey === null);
  const children = rows.filter((r) => r.parentKey !== null);
  if (parents.length > 0) await tx.insert(templateItem).values(parents);
  if (children.length > 0) await tx.insert(templateItem).values(children);
  return { versionId: version.id, version: number, retired: published?.version ?? null };
}

/** "Entwurf verwerfen": deletes the draft with its items. Published versions are never deleted. */
export async function discardDraft(
  actor: Actor,
  versionId: string,
): Promise<{ templateId: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    await tx.delete(templateVersion).where(eq(templateVersion.id, version.id));
    await audit(tx, actor.id, [
      {
        action: "template.draft_discard",
        entityType: "template_version",
        entityId: version.id,
        diff: { templateId: version.templateId, version: version.version },
      },
    ]);
    return { templateId: version.templateId };
  });
}

/** What makes two versions "the same": items in order, all fields. */
const signature = (rows: ItemRow[]) =>
  JSON.stringify(
    [...rows]
      .sort((a, b) => a.sort - b.sort)
      .map((r) => ({ key: r.stableKey, ...itemFields(r), dueTime: clockTime(r.dueTime) })),
  );

/**
 * "Veröffentlichen": the draft becomes the published version (immutable from now on) and the previously
 * published version is retired. Changes nothing at existing events (they only get it through "Auf
 * Veranstaltungen anwenden…"). Needs at least one item and a difference to the published version.
 */
export async function publishDraft(
  actor: Actor,
  versionId: string,
  changeNote?: string | null,
): Promise<{ templateId: string; version: number; retired: number | null }> {
  if (!can(actor.role, "template", "write")) forbidden();
  const note =
    typeof changeNote === "string" && changeNote.trim() !== "" ? changeNote.trim() : null;
  if (note !== null && note.length > CHANGE_NOTE_MAX) throw new TemplateInputError("invalid_note");

  return db.transaction(async (tx) => {
    const { version, template } = await lockDraft(tx, versionId);
    const items = await tx
      .select()
      .from(templateItem)
      .where(eq(templateItem.versionId, version.id))
      .orderBy(asc(templateItem.sort));
    if (items.length === 0) throw new TemplateInputError("empty");
    for (const item of items) {
      checkFields(itemFields(item), item.stableKey);
    }
    await checkRoles(
      tx,
      items.flatMap((i) => [i.dutyRoleId, i.approverDutyRoleId]),
    );
    checkItemParents(items);

    const [published] = await tx
      .select()
      .from(templateVersion)
      .where(
        and(eq(templateVersion.templateId, template.id), eq(templateVersion.status, "published")),
      );
    if (published) {
      const before = await tx
        .select()
        .from(templateItem)
        .where(eq(templateItem.versionId, published.id));
      if (signature(before) === signature(items)) throw new TemplateInputError("no_changes");
      await tx
        .update(templateVersion)
        .set({ status: "retired" })
        .where(eq(templateVersion.id, published.id));
    }
    await tx
      .update(templateVersion)
      .set({
        status: "published",
        publishedAt: new Date(),
        publishedById: actor.staffMemberId,
        changeNote: note,
      })
      .where(eq(templateVersion.id, version.id));
    await audit(tx, actor.id, [
      {
        action: "template.publish",
        entityType: "template_version",
        entityId: version.id,
        diff: {
          templateId: template.id,
          templateName: template.name,
          version: version.version,
          items: items.length,
          retiredVersion: published?.version ?? null,
          ...(note ? { changeNote: note } : {}),
        },
      },
    ]);
    return {
      templateId: template.id,
      version: version.version,
      retired: published?.version ?? null,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Items of the draft

/** Writes `sort` 0…n-1 in the given order (only rows whose position changed). */
async function resequence(tx: Tx, versionId: string, orderedIds: string[]) {
  const rows = await tx
    .select({ id: templateItem.id, sort: templateItem.sort })
    .from(templateItem)
    .where(eq(templateItem.versionId, versionId));
  const current = new Map(rows.map((r) => [r.id, r.sort]));
  for (const [index, id] of orderedIds.entries()) {
    if (current.get(id) !== index)
      await tx.update(templateItem).set({ sort: index }).where(eq(templateItem.id, id));
  }
}

const itemsOf = (tx: Tx, versionId: string) =>
  tx
    .select()
    .from(templateItem)
    .where(eq(templateItem.versionId, versionId))
    .orderBy(asc(templateItem.sort), asc(templateItem.createdAt));

async function lockItem(tx: Tx, versionId: string, key: string) {
  const [row] = await tx
    .select()
    .from(templateItem)
    .where(and(eq(templateItem.versionId, versionId), eq(templateItem.stableKey, key)))
    .for("update");
  if (!row) throw new TemplateInputError("item_not_found", undefined, key);
  return row;
}

/**
 * New row in the draft: before `beforeKey`, else after `afterKey` (at the end if omitted or unknown). The stable key comes from
 * the title and identifies the item across versions.
 */
export async function addTemplateItem(
  actor: Actor,
  versionId: string,
  input: TemplateItemFields,
  afterKey?: string | null,
  beforeKey?: string | null,
): Promise<{ key: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  const fields = normalizeItem(input);
  checkFields(fields);
  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    const items = await itemsOf(tx, version.id);
    if (items.length >= MAX_ITEMS_PER_VERSION) throw new TemplateInputError("too_many_items");
    await checkRoles(tx, [fields.dutyRoleId, fields.approverDutyRoleId]);
    const key = uniqueItemKey(fields.title, new Set(items.map((i) => i.stableKey)));
    checkItemParents(
      [
        ...items.map((i) => ({ stableKey: i.stableKey, parentKey: i.parentKey })),
        { stableKey: key, parentKey: fields.parentKey },
      ],
      key,
    );
    const values = withParentPhase(fields, items);
    const [row] = await tx
      .insert(templateItem)
      .values({
        ...values,
        dueTime: values.dueTime,
        versionId: version.id,
        stableKey: key,
        sort: items.length,
      })
      .returning({ id: templateItem.id });
    if (!row) throw new Error("insert failed");
    const order = items.map((i) => i.id);
    const before = beforeKey ? items.findIndex((i) => i.stableKey === beforeKey) : -1;
    const after = afterKey ? items.findIndex((i) => i.stableKey === afterKey) : -1;
    order.splice(before >= 0 ? before : after >= 0 ? after + 1 : order.length, 0, row.id);
    await resequence(tx, version.id, order);
    await audit(tx, actor.id, [
      {
        action: "template.item_add",
        entityType: "template_version",
        entityId: version.id,
        diff: { version: version.version, key, title: fields.title },
      },
    ]);
    return { key };
  });
}

/** Changes one row of the draft. The stable key never changes (it ties the item to its tasks). */
export async function updateTemplateItem(
  actor: Actor,
  versionId: string,
  key: string,
  input: TemplateItemFields,
): Promise<{ changed: boolean }> {
  if (!can(actor.role, "template", "write")) forbidden();
  const fields = normalizeItem(input);
  checkFields(fields, key);
  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    const row = await lockItem(tx, version.id, key);
    await checkRoles(tx, [fields.dutyRoleId, fields.approverDutyRoleId]);
    const items = await itemsOf(tx, version.id);
    checkItemParents(
      items.map((i) => ({
        stableKey: i.stableKey,
        parentKey: i.stableKey === key ? fields.parentKey : i.parentKey,
      })),
      key,
    );
    const next = withParentPhase(fields, items);
    const before = itemFields(row);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const field of Object.keys(next) as (keyof TemplateItemFields)[]) {
      if (JSON.stringify(before[field]) !== JSON.stringify(next[field]))
        changes[field] = { from: before[field], to: next[field] };
    }
    if (Object.keys(changes).length === 0) return { changed: false };
    await tx.update(templateItem).set(next).where(eq(templateItem.id, row.id));
    // Child items stay in their parent's phase.
    const children = items.filter((i) => i.parentKey === key && i.phase !== next.phase);
    if (children.length > 0)
      await tx
        .update(templateItem)
        .set({ phase: next.phase })
        .where(
          inArray(
            templateItem.id,
            children.map((c) => c.id),
          ),
        );
    await audit(tx, actor.id, [
      {
        action: "template.item_update",
        entityType: "template_version",
        entityId: version.id,
        diff: {
          version: version.version,
          key,
          title: next.title,
          changes,
          ...(children.length > 0 ? { childrenPhase: children.map((c) => c.stableKey) } : {}),
        },
      },
    ]);
    return { changed: true };
  });
}

/** Removes a row from the draft; its child items go with it (foreign key cascade, ADR 0021). */
export async function deleteTemplateItem(
  actor: Actor,
  versionId: string,
  key: string,
): Promise<{ title: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    const row = await lockItem(tx, version.id, key);
    const children = await tx
      .select({ key: templateItem.stableKey })
      .from(templateItem)
      .where(and(eq(templateItem.versionId, version.id), eq(templateItem.parentKey, key)));
    await tx.delete(templateItem).where(eq(templateItem.id, row.id));
    const rest = await itemsOf(tx, version.id);
    await resequence(
      tx,
      version.id,
      rest.map((i) => i.id),
    );
    await audit(tx, actor.id, [
      {
        action: "template.item_delete",
        entityType: "template_version",
        entityId: version.id,
        diff: {
          version: version.version,
          key,
          title: row.title,
          ...(children.length > 0 ? { children: children.map((c) => c.key) } : {}),
        },
      },
    ]);
    return { title: row.title };
  });
}

/**
 * A stable key as `uniqueItemKey` makes it (lowercase letters, digits, `_`; seeded data also uses `-`), at most
 * 200 characters.
 */
const RESTORED_KEY = /^[a-z0-9][a-z0-9_-]{0,199}$/;

/** A deleted row as the editor knows it, with its own stable key (undo of "Löschen"). */
export type RestoredItem = TemplateItemFields & { key: string };

/**
 * Undo of "Löschen" (row menu, the drawer's list of child items): puts deleted rows back with their own stable
 * keys, so the tasks of existing events still match them on the next apply. The rows go in the given order before
 * `beforeKey` (else after `afterKey`, else at the end); a child names its parent, which is in the draft or among
 * the restored rows (in any order). A key that is taken again (a second undo, a new row with the same key) is refused.
 */
export async function restoreTemplateItems(
  actor: Actor,
  versionId: string,
  rows: RestoredItem[],
  afterKey?: string | null,
  beforeKey?: string | null,
): Promise<{ keys: string[] }> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_ITEMS_PER_VERSION)
    throw new TemplateInputError("invalid_input");
  const restoring = rows.map((row) => {
    assertShape(row);
    const { key, ...rest } = row;
    if (typeof key !== "string" || !RESTORED_KEY.test(key))
      throw new TemplateInputError("invalid_input");
    const fields = normalizeItem(rest);
    // The same rules as a new or edited row (AU27): an undo cannot bring back what the editor would refuse.
    checkFields(fields, key);
    return { key, fields };
  });
  if (new Set(restoring.map((r) => r.key)).size !== restoring.length)
    throw new TemplateInputError("invalid_input");

  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    const items = await itemsOf(tx, version.id);
    if (items.length + restoring.length > MAX_ITEMS_PER_VERSION)
      throw new TemplateInputError("too_many_items");
    const taken = new Set(items.map((i) => i.stableKey));
    const clash = restoring.find((r) => taken.has(r.key));
    if (clash) throw new TemplateInputError("item_exists", undefined, clash.key);
    await checkRoles(
      tx,
      restoring.flatMap((r) => [r.fields.dutyRoleId, r.fields.approverDutyRoleId]),
    );
    checkItemParents([
      ...items.map((i) => ({ stableKey: i.stableKey, parentKey: i.parentKey })),
      ...restoring.map((r) => ({ stableKey: r.key, parentKey: r.fields.parentKey })),
    ]);
    const known: { stableKey: string; phase: TemplateItemFields["phase"] }[] = items.map((i) => ({
      stableKey: i.stableKey,
      phase: i.phase,
    }));
    // Parents first, whatever order the rows came in: a child takes its parent's phase, and the
    // foreign key needs the parent row. The place in the list follows the given order.
    const restoringKeys = new Set(restoring.map((r) => r.key));
    const isChildOfRestored = (r: (typeof restoring)[number]) =>
      r.fields.parentKey !== null && restoringKeys.has(r.fields.parentKey);
    const idByKey = new Map<string, string>();
    for (const r of [
      ...restoring.filter((r) => !isChildOfRestored(r)),
      ...restoring.filter(isChildOfRestored),
    ]) {
      const values = withParentPhase(r.fields, known);
      const [row] = await tx
        .insert(templateItem)
        .values({
          ...values,
          dueTime: values.dueTime,
          versionId: version.id,
          stableKey: r.key,
          sort: items.length + idByKey.size,
        })
        .returning({ id: templateItem.id });
      if (!row) throw new Error("insert failed");
      known.push({ stableKey: r.key, phase: values.phase });
      idByKey.set(r.key, row.id);
    }
    const ids = restoring.flatMap((r) => idByKey.get(r.key) ?? []);
    const order = items.map((i) => i.id);
    const before = beforeKey ? items.findIndex((i) => i.stableKey === beforeKey) : -1;
    const after = afterKey ? items.findIndex((i) => i.stableKey === afterKey) : -1;
    order.splice(before >= 0 ? before : after >= 0 ? after + 1 : order.length, 0, ...ids);
    await resequence(tx, version.id, order);
    const keys = restoring.map((r) => r.key);
    await audit(tx, actor.id, [
      {
        action: "template.item_restore",
        entityType: "template_version",
        entityId: version.id,
        diff: { version: version.version, keys, title: restoring[0]?.fields.title },
      },
    ]);
    return { keys };
  });
}

/** Moves a row one position up or down among its siblings ("Nach oben/unten"). */
export async function moveTemplateItem(
  actor: Actor,
  versionId: string,
  key: string,
  direction: "up" | "down",
): Promise<{ moved: boolean }> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (direction !== "up" && direction !== "down") throw new TemplateInputError("invalid_input");
  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    const items = await itemsOf(tx, version.id);
    const index = items.findIndex((i) => i.stableKey === key);
    if (index < 0) throw new TemplateInputError("item_not_found", undefined, key);
    // The editor groups the rows by phase, with child items under their parent, so "one up" means past the next
    // sibling: a top-level row of the same phase, or a child item of the same parent.
    const moving = items[index] as ItemRow;
    const isSibling = (i: ItemRow) =>
      i.parentKey === moving.parentKey && (moving.parentKey !== null || i.phase === moving.phase);
    const step = direction === "up" ? -1 : 1;
    let target = index + step;
    while (items[target] && !isSibling(items[target] as ItemRow)) target += step;
    if (!items[target]) return { moved: false };
    const order = items.map((i) => i.id);
    order.splice(index, 1);
    order.splice(target, 0, moving.id);
    await resequence(tx, version.id, order);
    await audit(tx, actor.id, [
      {
        action: "template.item_move",
        entityType: "template_version",
        entityId: version.id,
        diff: { version: version.version, key, direction },
      },
    ]);
    return { moved: true };
  });
}

/** Copy of a row right below it ("Duplizieren"); the title gets " (Kopie)", the key a fresh suffix. */
export async function duplicateTemplateItem(
  actor: Actor,
  versionId: string,
  key: string,
): Promise<{ key: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  return db.transaction(async (tx) => {
    const { version } = await lockDraft(tx, versionId);
    const items = await itemsOf(tx, version.id);
    if (items.length >= MAX_ITEMS_PER_VERSION) throw new TemplateInputError("too_many_items");
    const row = items.find((i) => i.stableKey === key);
    if (!row) throw new TemplateInputError("item_not_found", undefined, key);
    const title = `${row.title} (Kopie)`.slice(0, 200);
    const copyKey = uniqueItemKey(row.title, new Set(items.map((i) => i.stableKey)));
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = row;
    const [copy] = await tx
      .insert(templateItem)
      .values({ ...rest, stableKey: copyKey, title, sort: items.length })
      .returning({ id: templateItem.id });
    if (!copy) throw new Error("insert failed");
    const order = items.map((i) => i.id);
    order.splice(items.indexOf(row) + 1, 0, copy.id);
    await resequence(tx, version.id, order);
    await audit(tx, actor.id, [
      {
        action: "template.item_add",
        entityType: "template_version",
        entityId: version.id,
        diff: { version: version.version, key: copyKey, title, duplicateOf: key },
      },
    ]);
    return { key: copyKey };
  });
}

// ---------------------------------------------------------------------------------------------
// Links to event presets ("gilt für Vorlagen: …")

/**
 * Which event presets instantiate this template. Replaces the links of this template; links of the
 * presets to other templates stay. New links go last in the preset's order. Only affects events created
 * from now on.
 */
export async function setTemplatePresets(
  actor: Actor,
  templateId: string,
  presetIds: string[],
): Promise<{ added: number; removed: number }> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (!Array.isArray(presetIds) || presetIds.length > MAX_PRESET_LINKS)
    throw new TemplateInputError("invalid_preset");
  const wanted = [...new Set(presetIds)];
  if (!wanted.every((id) => typeof id === "string" && isUuid(id)))
    throw new TemplateInputError("invalid_preset");

  return db.transaction(async (tx) => {
    const template = await lockTemplate(tx, templateId);
    if (template.kind !== "event") throw new TemplateInputError("invalid_input");
    if (wanted.length > 0) {
      const found = await tx
        .select({ id: eventPreset.id })
        .from(eventPreset)
        .where(and(inArray(eventPreset.id, wanted), isNull(eventPreset.archivedAt)));
      if (found.length !== wanted.length) throw new TemplateInputError("invalid_preset");
    }
    const existing = await tx
      .select({ presetId: eventPresetTemplate.presetId })
      .from(eventPresetTemplate)
      .where(eq(eventPresetTemplate.templateId, template.id));
    const have = new Set(existing.map((e) => e.presetId));
    const toAdd = wanted.filter((id) => !have.has(id));
    const toRemove = [...have].filter((id) => !wanted.includes(id));
    if (toAdd.length === 0 && toRemove.length === 0) return { added: 0, removed: 0 };
    if (toRemove.length > 0)
      await tx
        .delete(eventPresetTemplate)
        .where(
          and(
            eq(eventPresetTemplate.templateId, template.id),
            inArray(eventPresetTemplate.presetId, toRemove),
          ),
        );
    for (const presetId of toAdd) {
      const siblings = await tx
        .select({ sort: eventPresetTemplate.sort })
        .from(eventPresetTemplate)
        .where(eq(eventPresetTemplate.presetId, presetId));
      await tx.insert(eventPresetTemplate).values({
        presetId,
        templateId: template.id,
        sort: siblings.length === 0 ? 0 : Math.max(...siblings.map((s) => s.sort)) + 1,
      });
    }
    await audit(tx, actor.id, [
      {
        action: "template.presets",
        entityType: "checklist_template",
        entityId: template.id,
        diff: { added: toAdd, removed: toRemove },
      },
    ]);
    return { added: toAdd.length, removed: toRemove.length };
  });
}
