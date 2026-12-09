import "server-only";
import {
  can,
  isMonthDay,
  MAX_MONEY_CENTS,
  PERMIT_BLUEPRINT_SCOPES,
  PERMIT_STARTER_DEFAULTS,
  type PermitBlueprintScope,
  type PermitCategory,
  type PermitStarterDefault,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  contact,
  eventPreset,
  marketPermitBlueprint,
  permitStarterItem,
  seasonBundleTemplate,
  seasonBundleTemplateMarket,
} from "@marktwerk/db/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import {
  checkedText,
  checkedTitle,
  isPermitCategory,
  MAX_PERMIT_NOTES,
  PermitInputError,
  type Tx,
} from "./permits";

const MAX_LEAD_TIME_DAYS = 730;

const isBlueprintScope = (v: unknown): v is PermitBlueprintScope =>
  typeof v === "string" && (PERMIT_BLUEPRINT_SCOPES as readonly string[]).includes(v);

const isStarterDefault = (v: unknown): v is PermitStarterDefault =>
  typeof v === "string" && (PERMIT_STARTER_DEFAULTS as readonly string[]).includes(v);

function checkedLeadTime(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_LEAD_TIME_DAYS)
    throw new PermitInputError("invalid_lead_time", "leadTimeDays");
  return n;
}

function checkedApplyByMd(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isMonthDay(value)) throw new PermitInputError("invalid_apply_by_md", "applyByMd");
  return value;
}

function checkedFee(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_MONEY_CENTS)
    throw new PermitInputError("invalid_fee", "typicalFeeCents");
  return n;
}

async function checkedContact(tx: Tx, value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  if (!isUuid(value)) throw new PermitInputError("invalid_contact", "authorityContactId");
  const [row] = await tx
    .select({ id: contact.id })
    .from(contact)
    .where(and(eq(contact.id, value), isNull(contact.archivedAt)));
  if (!row) throw new PermitInputError("invalid_contact", "authorityContactId");
  return row.id;
}

// ---------------------------------------------------------------------------------------------
// Market Permit Blueprints (on event_preset)

export type BlueprintInput = {
  title: string;
  category: PermitCategory;
  scope: PermitBlueprintScope;
  authorityContactId?: string | null;
  leadTimeDays: number;
  applyByMd?: string | null;
  typicalFeeCents?: number | null;
  notes?: string | null;
};

export async function createMarketBlueprint(
  actor: Actor,
  presetId: string,
  input: BlueprintInput,
): Promise<{ id: string }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(presetId)) throw new PermitInputError("invalid_preset");
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
  if (!isBlueprintScope(input.scope)) throw new PermitInputError("invalid_scope");

  const title = checkedTitle(input.title);
  const leadTimeDays = checkedLeadTime(input.leadTimeDays);
  const applyByMd = checkedApplyByMd(input.applyByMd);
  const typicalFeeCents = checkedFee(input.typicalFeeCents);
  const notes = checkedText(input.notes, MAX_PERMIT_NOTES);

  return db.transaction(async (tx) => {
    const [preset] = await tx
      .select({ id: eventPreset.id })
      .from(eventPreset)
      .where(and(eq(eventPreset.id, presetId), isNull(eventPreset.archivedAt)));
    if (!preset) throw new PermitInputError("invalid_preset");
    const authorityContactId = await checkedContact(tx, input.authorityContactId);

    const [created] = await tx
      .insert(marketPermitBlueprint)
      .values({
        presetId,
        title,
        category: input.category,
        scope: input.scope,
        authorityContactId,
        leadTimeDays,
        applyByMd,
        typicalFeeCents,
        notes,
      })
      .returning({ id: marketPermitBlueprint.id });
    if (!created) throw new Error("blueprint insert failed");

    await audit(tx, actor.id, [
      {
        action: "permit_blueprint.create",
        entityType: "market_permit_blueprint",
        entityId: created.id,
        diff: { presetId, title, category: input.category, scope: input.scope },
      },
    ]);
    return created;
  });
}

export async function updateMarketBlueprint(
  actor: Actor,
  id: string,
  input: BlueprintInput,
): Promise<void> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
  if (!isBlueprintScope(input.scope)) throw new PermitInputError("invalid_scope");

  const title = checkedTitle(input.title);
  const leadTimeDays = checkedLeadTime(input.leadTimeDays);
  const applyByMd = checkedApplyByMd(input.applyByMd);
  const typicalFeeCents = checkedFee(input.typicalFeeCents);
  const notes = checkedText(input.notes, MAX_PERMIT_NOTES);

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: marketPermitBlueprint.id })
      .from(marketPermitBlueprint)
      .where(and(eq(marketPermitBlueprint.id, id), isNull(marketPermitBlueprint.archivedAt)))
      .for("update");
    if (!current) throw new PermitInputError("not_found");
    const authorityContactId = await checkedContact(tx, input.authorityContactId);

    await tx
      .update(marketPermitBlueprint)
      .set({
        title,
        category: input.category,
        scope: input.scope,
        authorityContactId,
        leadTimeDays,
        applyByMd,
        typicalFeeCents,
        notes,
      })
      .where(eq(marketPermitBlueprint.id, id));

    await audit(tx, actor.id, [
      {
        action: "permit_blueprint.update",
        entityType: "market_permit_blueprint",
        entityId: id,
        diff: { title, category: input.category, scope: input.scope, leadTimeDays, applyByMd },
      },
    ]);
  });
}

export async function archiveMarketBlueprint(actor: Actor, id: string): Promise<void> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: marketPermitBlueprint.id, title: marketPermitBlueprint.title })
      .from(marketPermitBlueprint)
      .where(and(eq(marketPermitBlueprint.id, id), isNull(marketPermitBlueprint.archivedAt)))
      .for("update");
    if (!current) throw new PermitInputError("not_found");
    await tx
      .update(marketPermitBlueprint)
      .set({ archivedAt: new Date() })
      .where(eq(marketPermitBlueprint.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit_blueprint.archive",
        entityType: "market_permit_blueprint",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
  });
}

/**
 * Creates starter blueprints on a newly created Markt inside the caller's transaction.
 */
export async function seedMarketBlueprintsTx(
  tx: Tx,
  presetId: string,
  items: readonly BlueprintInput[],
): Promise<void> {
  if (items.length === 0) return;
  await tx.insert(marketPermitBlueprint).values(
    items.map((item, idx) => ({
      presetId,
      title: checkedTitle(item.title),
      category: isPermitCategory(item.category) ? item.category : "city",
      scope: isBlueprintScope(item.scope) ? item.scope : "per_season",
      authorityContactId: item.authorityContactId ?? null,
      leadTimeDays: checkedLeadTime(item.leadTimeDays),
      applyByMd: checkedApplyByMd(item.applyByMd),
      typicalFeeCents: checkedFee(item.typicalFeeCents),
      notes: checkedText(item.notes, MAX_PERMIT_NOTES),
      sort: idx * 10,
    })),
  );
}

// ---------------------------------------------------------------------------------------------
// Customizable Starter List (Einstellungen)

export type StarterItemInput = {
  title: string;
  category: PermitCategory;
  scope: PermitBlueprintScope;
  defaultForVenueKind: PermitStarterDefault;
  leadTimeDays: number;
  applyByMd?: string | null;
};

export async function createStarterItem(
  actor: Actor,
  input: StarterItemInput,
): Promise<{ id: string }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
  if (!isBlueprintScope(input.scope)) throw new PermitInputError("invalid_scope");
  if (!isStarterDefault(input.defaultForVenueKind)) throw new PermitInputError("invalid_default");
  const title = checkedTitle(input.title);
  const leadTimeDays = checkedLeadTime(input.leadTimeDays);
  const applyByMd = checkedApplyByMd(input.applyByMd);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(permitStarterItem)
      .values({
        title,
        category: input.category,
        scope: input.scope,
        defaultForVenueKind: input.defaultForVenueKind,
        leadTimeDays,
        applyByMd,
      })
      .returning({ id: permitStarterItem.id });
    if (!created) throw new Error("starter item insert failed");
    await audit(tx, actor.id, [
      {
        action: "permit_starter.create",
        entityType: "permit_starter_item",
        entityId: created.id,
        diff: { title, defaultForVenueKind: input.defaultForVenueKind },
      },
    ]);
    return created;
  });
}

export async function updateStarterItem(
  actor: Actor,
  id: string,
  input: StarterItemInput,
): Promise<void> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
  if (!isBlueprintScope(input.scope)) throw new PermitInputError("invalid_scope");
  if (!isStarterDefault(input.defaultForVenueKind)) throw new PermitInputError("invalid_default");
  const title = checkedTitle(input.title);
  const leadTimeDays = checkedLeadTime(input.leadTimeDays);
  const applyByMd = checkedApplyByMd(input.applyByMd);

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: permitStarterItem.id })
      .from(permitStarterItem)
      .where(and(eq(permitStarterItem.id, id), isNull(permitStarterItem.archivedAt)))
      .for("update");
    if (!current) throw new PermitInputError("not_found");
    await tx
      .update(permitStarterItem)
      .set({
        title,
        category: input.category,
        scope: input.scope,
        defaultForVenueKind: input.defaultForVenueKind,
        leadTimeDays,
        applyByMd,
      })
      .where(eq(permitStarterItem.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit_starter.update",
        entityType: "permit_starter_item",
        entityId: id,
        diff: { title, defaultForVenueKind: input.defaultForVenueKind },
      },
    ]);
  });
}

export async function archiveStarterItem(actor: Actor, id: string): Promise<void> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: permitStarterItem.id, title: permitStarterItem.title })
      .from(permitStarterItem)
      .where(and(eq(permitStarterItem.id, id), isNull(permitStarterItem.archivedAt)))
      .for("update");
    if (!current) throw new PermitInputError("not_found");
    await tx
      .update(permitStarterItem)
      .set({ archivedAt: new Date() })
      .where(eq(permitStarterItem.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit_starter.archive",
        entityType: "permit_starter_item",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
  });
}

// ---------------------------------------------------------------------------------------------
// Reusable Season Bundle Templates (e.g. Toiletten)

export type SeasonBundleTemplateInput = {
  title: string;
  category: PermitCategory;
  authorityContactId?: string | null;
  leadTimeDays: number;
  applyByMd?: string | null;
  typicalFeeCents?: number | null;
  notes?: string | null;
  presetIds: string[];
};

async function checkedMarketIds(tx: Tx, ids: readonly string[]): Promise<string[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  if (unique.some((id) => !isUuid(id))) throw new PermitInputError("invalid_preset", "presetIds");
  const rows = await tx
    .select({ id: eventPreset.id })
    .from(eventPreset)
    .where(and(inArray(eventPreset.id, unique), isNull(eventPreset.archivedAt)));
  if (rows.length !== unique.length) throw new PermitInputError("invalid_preset", "presetIds");
  return rows.map((r) => r.id);
}

export async function createSeasonBundleTemplate(
  actor: Actor,
  input: SeasonBundleTemplateInput,
): Promise<{ id: string }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
  const title = checkedTitle(input.title);
  const leadTimeDays = checkedLeadTime(input.leadTimeDays);
  const applyByMd = checkedApplyByMd(input.applyByMd);
  const typicalFeeCents = checkedFee(input.typicalFeeCents);
  const notes = checkedText(input.notes, MAX_PERMIT_NOTES);

  return db.transaction(async (tx) => {
    const authorityContactId = await checkedContact(tx, input.authorityContactId);
    const presetIds = await checkedMarketIds(tx, input.presetIds);
    const [created] = await tx
      .insert(seasonBundleTemplate)
      .values({
        title,
        category: input.category,
        authorityContactId,
        leadTimeDays,
        applyByMd,
        typicalFeeCents,
        notes,
      })
      .returning({ id: seasonBundleTemplate.id });
    if (!created) throw new Error("bundle template insert failed");
    if (presetIds.length > 0) {
      await tx
        .insert(seasonBundleTemplateMarket)
        .values(presetIds.map((presetId) => ({ templateId: created.id, presetId })))
        .onConflictDoNothing();
    }
    await audit(tx, actor.id, [
      {
        action: "season_bundle_template.create",
        entityType: "season_bundle_template",
        entityId: created.id,
        diff: { title, presetIds },
      },
    ]);
    return created;
  });
}

export async function updateSeasonBundleTemplate(
  actor: Actor,
  id: string,
  input: SeasonBundleTemplateInput,
): Promise<void> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
  const title = checkedTitle(input.title);
  const leadTimeDays = checkedLeadTime(input.leadTimeDays);
  const applyByMd = checkedApplyByMd(input.applyByMd);
  const typicalFeeCents = checkedFee(input.typicalFeeCents);
  const notes = checkedText(input.notes, MAX_PERMIT_NOTES);

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: seasonBundleTemplate.id })
      .from(seasonBundleTemplate)
      .where(and(eq(seasonBundleTemplate.id, id), isNull(seasonBundleTemplate.archivedAt)))
      .for("update");
    if (!current) throw new PermitInputError("not_found");
    const authorityContactId = await checkedContact(tx, input.authorityContactId);
    const presetIds = await checkedMarketIds(tx, input.presetIds);

    await tx
      .update(seasonBundleTemplate)
      .set({
        title,
        category: input.category,
        authorityContactId,
        leadTimeDays,
        applyByMd,
        typicalFeeCents,
        notes,
      })
      .where(eq(seasonBundleTemplate.id, id));
    await tx
      .delete(seasonBundleTemplateMarket)
      .where(eq(seasonBundleTemplateMarket.templateId, id));
    if (presetIds.length > 0) {
      await tx
        .insert(seasonBundleTemplateMarket)
        .values(presetIds.map((presetId) => ({ templateId: id, presetId })))
        .onConflictDoNothing();
    }
    await audit(tx, actor.id, [
      {
        action: "season_bundle_template.update",
        entityType: "season_bundle_template",
        entityId: id,
        diff: { title, presetIds },
      },
    ]);
  });
}

export async function archiveSeasonBundleTemplate(actor: Actor, id: string): Promise<void> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  if (!isUuid(id)) throw new PermitInputError("not_found");
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: seasonBundleTemplate.id, title: seasonBundleTemplate.title })
      .from(seasonBundleTemplate)
      .where(and(eq(seasonBundleTemplate.id, id), isNull(seasonBundleTemplate.archivedAt)))
      .for("update");
    if (!current) throw new PermitInputError("not_found");
    await tx
      .update(seasonBundleTemplate)
      .set({ archivedAt: new Date() })
      .where(eq(seasonBundleTemplate.id, id));
    await audit(tx, actor.id, [
      {
        action: "season_bundle_template.archive",
        entityType: "season_bundle_template",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
  });
}
