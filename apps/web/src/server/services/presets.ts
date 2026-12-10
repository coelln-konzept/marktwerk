import "server-only";
import { randomBytes } from "node:crypto";
import {
  can,
  checkPresetFields,
  defaultSchedule,
  isMarketColor,
  type MarketColor,
  type MarketRules,
  nextMarketColor,
  normalizeMarketRules,
  normalizeMarketShortCode,
  type PresetFieldsInput,
  type PresetIssueCode,
  parseSchedule,
  presetKeyBase,
  type Schedule,
  type ScheduleRow,
  sameMarketRules,
  starterItemPreselected,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  checklistTemplate,
  dutyRole,
  event,
  eventPreset,
  eventPresetTemplate,
  eventType,
  permitStarterItem,
  staffMember,
  venue,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";
import { seedMarketBlueprintsTx } from "./permit-blueprints";
import { copyTemplateForMarket, type MarketTaskSource } from "./templates";

export type PresetError =
  | PresetIssueCode
  | "not_found"
  | "invalid_type"
  | "invalid_color"
  /** Another active market already has this Kürzel. */
  | "short_code_taken"
  | "invalid_venue"
  | "invalid_duty_role"
  | "invalid_staff"
  | "invalid_input"
  | "event_not_found"
  | "invalid_share"
  | "invalid_banned_goods"
  | "conflict";

/**
 * `field` is the form field the error belongs to ("name", "type", "venue", "open", "rrule",
 * "duty.market_lead", …); undefined for errors about the whole preset (not_found, conflict).
 */
export class PresetInputError extends Error {
  constructor(
    readonly code: PresetError,
    readonly field?: string,
  ) {
    super(code);
  }
}

/** What the Vorlage form edits. Everything else (key, archive state) is not editable. */
export type PresetInput = PresetFieldsInput & {
  eventTypeId: string;
  venueId: string;
  /** duty_role.key → staff_member.id; roles that are not listed have no default person. */
  defaultDuties: Record<string, string>;
  active: boolean;
  /**
   * Marktfarbe (`MARKET_COLORS` key) or null (= the event type's colour). Left out: a new preset gets
   * the least used colour, an edit keeps the stored one.
   */
  color?: string | null;
  /**
   * Kürzel as typed ("alt" is stored as "ALT"); blank or null = none (the name-derived one is shown).
   * Left out: a new preset has none, an edit keeps the stored one.
   */
  shortCode?: string | null;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Trims and normalises what can be normalised ("5.30" → "05:30", blank text → null); the Zeitplan keeps
 * exactly the row fields (assertShape made sure it parses).
 */
function normalize(input: PresetInput): PresetInput {
  const blankToNull = (text: string | null) => {
    const trimmed = typeof text === "string" ? text.trim() : "";
    return trimmed === "" ? null : trimmed;
  };
  return {
    ...input,
    name: typeof input.name === "string" ? input.name.trim() : "",
    publicTitle: blankToNull(input.publicTitle),
    publicText: blankToNull(input.publicText),
    schedule: parseSchedule(input.schedule) ?? [],
    rrule: input.rrule === null || input.rrule === "" ? null : input.rrule,
    shortCode:
      input.shortCode === undefined ? undefined : normalizeMarketShortCode(input.shortCode),
  };
}

function assertShape(input: PresetInput) {
  const ok =
    input !== null &&
    typeof input === "object" &&
    typeof input.eventTypeId === "string" &&
    typeof input.venueId === "string" &&
    typeof input.active === "boolean" &&
    typeof input.durationDays === "number" &&
    typeof input.pricePerMCents === "number" &&
    typeof input.bookingFeeCents === "number" &&
    (input.shortCode === undefined ||
      input.shortCode === null ||
      typeof input.shortCode === "string") &&
    parseSchedule(input.schedule) !== null &&
    typeof input.defaultDuties === "object" &&
    input.defaultDuties !== null &&
    !Array.isArray(input.defaultDuties) &&
    Object.values(input.defaultDuties).every((v) => typeof v === "string");
  if (!ok) throw new PresetInputError("invalid_input");
}

function checkFields(input: PresetInput) {
  if (input.color !== undefined && input.color !== null && !isMarketColor(input.color))
    throw new PresetInputError("invalid_color", "color");
  const [issue] = checkPresetFields(input);
  if (issue) throw new PresetInputError(issue.code, issue.field);
}

/**
 * Type, venue, duty roles and people must exist; archived types/venues and inactive/archived people
 * only stay if the preset already had them (so an old preset can still be saved).
 */
async function checkReferences(
  tx: Tx,
  input: PresetInput,
  current?: { eventTypeId: string; venueId: string; defaultDuties: Record<string, string> },
) {
  if (!isUuid(input.eventTypeId)) throw new PresetInputError("invalid_type", "type");
  const [type] = await tx
    .select({ id: eventType.id, archivedAt: eventType.archivedAt })
    .from(eventType)
    .where(eq(eventType.id, input.eventTypeId));
  if (!type || (type.archivedAt && current?.eventTypeId !== type.id))
    throw new PresetInputError("invalid_type", "type");

  if (!isUuid(input.venueId)) throw new PresetInputError("invalid_venue", "venue");
  const [place] = await tx
    .select({ id: venue.id, archivedAt: venue.archivedAt })
    .from(venue)
    .where(eq(venue.id, input.venueId));
  if (!place || (place.archivedAt && current?.venueId !== place.id))
    throw new PresetInputError("invalid_venue", "venue");

  const entries = Object.entries(input.defaultDuties);
  if (entries.length === 0) return;
  const roles = await tx
    .select({ key: dutyRole.key })
    .from(dutyRole)
    .where(
      inArray(
        dutyRole.key,
        entries.map(([key]) => key),
      ),
    );
  const known = new Set(roles.map((r) => r.key));
  for (const [key, staffId] of entries) {
    // A leftover key the preset already has (its role was removed) may stay until someone edits it away.
    if (!known.has(key) && current?.defaultDuties[key] !== staffId)
      throw new PresetInputError("invalid_duty_role", `duty.${key}`);
  }
  for (const [key, staffId] of entries) {
    if (!isUuid(staffId)) throw new PresetInputError("invalid_staff", `duty.${key}`);
  }
  const people = await tx
    .select({
      id: staffMember.id,
      active: staffMember.active,
      archivedAt: staffMember.archivedAt,
    })
    .from(staffMember)
    .where(
      inArray(
        staffMember.id,
        entries.map(([, staffId]) => staffId),
      ),
    );
  const byId = new Map(people.map((p) => [p.id, p]));
  for (const [key, staffId] of entries) {
    const person = byId.get(staffId);
    const unchanged = current?.defaultDuties[key] === staffId;
    if (!person || ((!person.active || person.archivedAt) && !unchanged))
      throw new PresetInputError("invalid_staff", `duty.${key}`);
  }
}

/** Key order must not matter when comparing jsonb values. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

type Fields = {
  name: string;
  eventTypeId: string;
  venueId: string;
  durationDays: number;
  publicTitle: string | null;
  publicText: string | null;
  schedule: Schedule;
  pricePerMCents: number;
  bookingFeeCents: number;
  rrule: string | null;
  defaultDuties: Record<string, string>;
  active: boolean;
  color: string | null;
  shortCode: string | null;
};

/** The audited fields of a stored preset. */
const storedFields = (row: typeof eventPreset.$inferSelect): Fields => ({
  name: row.name,
  eventTypeId: row.eventTypeId,
  venueId: row.venueId,
  durationDays: row.durationDays,
  publicTitle: row.publicTitle,
  publicText: row.publicText,
  schedule: scheduleOf(row.schedule),
  pricePerMCents: row.pricePerMCents,
  bookingFeeCents: row.bookingFeeCents,
  rrule: row.rrule,
  defaultDuties: row.defaultDuties,
  active: row.active,
  color: row.color,
  shortCode: row.shortCode,
});

/** The same fields of a (normalised) form input; `color` and `shortCode` are what ends up stored. */
const inputFields = (
  input: PresetInput,
  color: string | null,
  shortCode: string | null,
): Fields => ({
  name: input.name,
  eventTypeId: input.eventTypeId,
  venueId: input.venueId,
  durationDays: input.durationDays,
  publicTitle: input.publicTitle,
  publicText: input.publicText,
  schedule: scheduleOf(input.schedule),
  pricePerMCents: input.pricePerMCents,
  bookingFeeCents: input.bookingFeeCents,
  rrule: input.rrule,
  defaultDuties: input.defaultDuties,
  active: input.active,
  color,
  shortCode,
});

/**
 * A Kürzel is unique among the active (non-archived, `active`) markets. Checked before the write so
 * the form gets a field error; the partial unique index `event_preset_active_short_code` catches a race
 * (`rethrowShortCodeTaken`).
 */
async function checkShortCodeFree(
  tx: Tx,
  shortCode: string | null,
  active: boolean,
  exceptId?: string,
) {
  if (shortCode === null || !active) return;
  const [taken] = await tx
    .select({ id: eventPreset.id })
    .from(eventPreset)
    .where(
      and(
        eq(eventPreset.shortCode, shortCode),
        eq(eventPreset.active, true),
        isNull(eventPreset.archivedAt),
        exceptId ? ne(eventPreset.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (taken) throw new PresetInputError("short_code_taken", "shortCode");
}

/** Maps the unique violation of a racing save to the same error as `checkShortCodeFree`. */
function rethrowShortCodeTaken(error: unknown): never {
  for (let e = error as { code?: string; constraint?: string; cause?: unknown } | null; e; ) {
    if (e.code === "23505" && e.constraint === "event_preset_active_short_code")
      throw new PresetInputError("short_code_taken", "shortCode");
    e = e.cause as typeof e;
  }
  throw error;
}

function diffOf(from: Fields | null, to: Fields) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of Object.keys(to) as (keyof Fields)[]) {
    const before = from ? from[key] : null;
    if (stable(before) !== stable(to[key])) changes[key] = { from: before, to: to[key] };
  }
  return changes;
}

/** A copy with exactly the row fields, in a fixed key order (stored and audited as is). */
function scheduleOf(rows: readonly ScheduleRow[]): Schedule {
  return rows.map(({ audience, kind, day, from, to }) => ({ audience, kind, day, from, to }));
}

/**
 * Inserts the preset row and its audit entry inside the caller's transaction (shared by `createPreset`
 * and `createMarket`). `input` is already normalised and checked; `color` is the market colour label.
 */
async function insertPreset(
  tx: Tx,
  actor: Actor,
  input: PresetInput,
  color: string | null,
  extraDiff: Record<string, unknown> = {},
): Promise<{ id: string; key: string }> {
  await checkReferences(tx, input);
  const shortCode = input.shortCode ?? null;
  await checkShortCodeFree(tx, shortCode, input.active);
  const base = presetKeyBase(input.name);
  let key = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `${base}-${randomBytes(3).toString("hex")}`;
    const [taken] = await tx
      .select({ id: eventPreset.id })
      .from(eventPreset)
      .where(eq(eventPreset.key, candidate));
    if (!taken) {
      key = candidate;
      break;
    }
  }
  if (!key) throw new Error("could not find a free preset key");
  // Marktregeln (D2-3): a new market starts with a copy of its event type's rules.
  const [type] = await tx
    .select({ rules: eventType.rules })
    .from(eventType)
    .where(eq(eventType.id, input.eventTypeId));
  if (!type) throw new PresetInputError("invalid_type", "type");

  const [row] = await tx
    .insert(eventPreset)
    .values({
      key,
      eventTypeId: input.eventTypeId,
      venueId: input.venueId,
      name: input.name,
      publicTitle: input.publicTitle,
      publicText: input.publicText,
      pricePerMCents: input.pricePerMCents,
      bookingFeeCents: input.bookingFeeCents,
      schedule: scheduleOf(input.schedule),
      rrule: input.rrule,
      durationDays: input.durationDays,
      defaultDuties: input.defaultDuties,
      active: input.active,
      color,
      shortCode,
      rules: type.rules,
    })
    .returning({ id: eventPreset.id });
  if (!row) throw new Error("insert failed");
  // ADR 0026: seed starter permit blueprints on the new market from the customizable starter list.
  const [venueRow] = await tx
    .select({ kind: venue.kind })
    .from(venue)
    .where(eq(venue.id, input.venueId));
  if (venueRow) {
    const starters = await tx
      .select()
      .from(permitStarterItem)
      .where(isNull(permitStarterItem.archivedAt));
    const chosen = starters.filter((s) =>
      starterItemPreselected(s.defaultForVenueKind, venueRow.kind),
    );
    await seedMarketBlueprintsTx(
      tx,
      row.id,
      chosen.map((s) => ({
        title: s.title,
        category: s.category,
        scope: s.scope,
        leadTimeDays: s.leadTimeDays,
        applyByMd: s.applyByMd,
      })),
    );
  }
  await audit(tx, actor.id, [
    {
      action: "preset.create",
      entityType: "event_preset",
      entityId: row.id,
      diff: { key, changes: diffOf(null, inputFields(input, color, shortCode)), ...extraDiff },
    },
  ]);
  return { id: row.id, key };
}

/**
 * Creates an event preset (permission template:write). The unique key is a slug of the name plus a
 * short random suffix. Audited as "preset.create" with {key, changes: {field: {from: null, to}}}.
 */
export async function createPreset(
  actor: Actor,
  rawInput: PresetInput,
): Promise<{ id: string; key: string }> {
  if (!can(actor.role, "template", "write")) forbidden();
  assertShape(rawInput);
  const input = normalize(rawInput);
  checkFields(input);
  return db
    .transaction(async (tx) =>
      insertPreset(
        tx,
        actor,
        input,
        input.color === undefined ? await leastUsedColor(tx) : input.color,
      ),
    )
    .catch(rethrowShortCodeTaken);
}

/** The colour for a new market: the least used one among the existing (non-archived) markets. */
async function leastUsedColor(tx: Tx): Promise<MarketColor> {
  const rows = await tx
    .select({ color: eventPreset.color })
    .from(eventPreset)
    .where(isNull(eventPreset.archivedAt));
  return nextMarketColor(rows.map((r) => r.color));
}

/** What the "Neuen Markt anlegen" form asks for; everything else starts with its default. */
export type MarketInput = Pick<
  PresetInput,
  "name" | "eventTypeId" | "venueId" | "pricePerMCents" | "bookingFeeCents" | "rrule"
> & {
  durationDays?: number;
  /** The market's Zeitplan; left out = the three default rows of a new market (ADR 0022). */
  schedule?: Schedule;
  /** A colour key; `null` = no colour; omitted = the least used one (the form's suggestion). */
  color?: string | null;
};

/**
 * "Neuen Markt anlegen" (client decision 2026-10-22: presets are the company's real markets). One
 * transaction: the preset (same validation as `createPreset`), its own task template copied from the type's
 * Typvorlage, else the master (ADR 0025; "<Markt> – Aufgaben", published, linked, see `copyTemplateForMarket`) and
 * its colour (the given one, `null` for none, otherwise the least used one of the existing markets). Without either
 * the market is created without tasks (`template: null`). Permission template:write. With `fromEventId` (Archiv: "Als Vorlage speichern") the
 * tasks are copied from the event's market (its first linked task template) instead of the master, and the
 * audit entry names the event; the old market and its template stay untouched.
 */
export async function createMarket(
  actor: Actor,
  rawInput: MarketInput,
  options: { fromEventId?: string } = {},
): Promise<{
  id: string;
  key: string;
  color: string | null;
  template: { templateId: string; items: number; source: MarketTaskSource } | null;
}> {
  if (!can(actor.role, "template", "write")) forbidden();
  const full: PresetInput = {
    ...rawInput,
    durationDays: rawInput?.durationDays ?? 1,
    schedule: rawInput?.schedule ?? defaultSchedule(),
    publicTitle: null,
    publicText: null,
    defaultDuties: {},
    active: true,
  };
  assertShape(full);
  const input = normalize(full);
  checkFields(input);

  return db.transaction(async (tx) => {
    let sourceTemplateId: string | undefined;
    if (options.fromEventId !== undefined) {
      const [source] = isUuid(options.fromEventId)
        ? await tx
            .select({ presetId: event.presetId })
            .from(event)
            .where(eq(event.id, options.fromEventId))
        : [];
      if (!source) throw new PresetInputError("event_not_found");
      if (source.presetId) {
        const [link] = await tx
          .select({ templateId: eventPresetTemplate.templateId })
          .from(eventPresetTemplate)
          .innerJoin(checklistTemplate, eq(checklistTemplate.id, eventPresetTemplate.templateId))
          .where(
            and(
              eq(eventPresetTemplate.presetId, source.presetId),
              eq(checklistTemplate.kind, "event"),
              isNull(checklistTemplate.archivedAt),
            ),
          )
          .orderBy(asc(eventPresetTemplate.sort));
        sourceTemplateId = link?.templateId;
      }
    }
    const color = input.color === undefined ? await leastUsedColor(tx) : input.color;
    const { id, key } = await insertPreset(
      tx,
      actor,
      input,
      color,
      options.fromEventId ? { fromEventId: options.fromEventId } : {},
    );
    const copy = await copyTemplateForMarket(
      tx,
      actor,
      { id, name: input.name, eventTypeId: input.eventTypeId },
      sourceTemplateId,
    );
    return {
      id,
      key,
      color,
      template: copy
        ? { templateId: copy.templateId, items: copy.items, source: copy.source }
        : null,
    };
  });
}

/**
 * Edits an event preset (permission template:write). `expectedUpdatedAt` is the `updated_at` the form
 * was loaded with; if the preset changed since, nothing is saved ("conflict"). Existing events are
 * never touched (templates don't propagate, CLAUDE.md). Nothing to change → no write, no audit entry.
 * Audited as "preset.update" with {changes: {field: {from, to}}}.
 */
export async function updatePreset(
  actor: Actor,
  id: string,
  rawInput: PresetInput,
  expectedUpdatedAt: Date | string,
): Promise<{ changed: boolean; updatedAt: Date }> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (!isUuid(id)) throw new PresetInputError("not_found");
  assertShape(rawInput);
  const expected = new Date(expectedUpdatedAt);
  if (Number.isNaN(expected.getTime())) throw new PresetInputError("invalid_input");
  const input = normalize(rawInput);
  checkFields(input);

  return db
    .transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(eventPreset)
        .where(and(eq(eventPreset.id, id), isNull(eventPreset.archivedAt)))
        .for("update");
      if (!current) throw new PresetInputError("not_found");
      if (current.updatedAt.getTime() !== expected.getTime())
        throw new PresetInputError("conflict");

      await checkReferences(tx, input, current);
      const color = input.color === undefined ? current.color : input.color;
      const shortCode = input.shortCode === undefined ? current.shortCode : input.shortCode;
      const changes = diffOf(storedFields(current), inputFields(input, color, shortCode));
      if (Object.keys(changes).length === 0)
        return { changed: false, updatedAt: current.updatedAt };
      // A new Kürzel, or a market made active again, must not clash with another active market.
      if (changes.shortCode || changes.active)
        await checkShortCodeFree(tx, shortCode, input.active, id);

      // Strictly newer than the version the editor saw, even within the same millisecond.
      const updatedAt = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
      await tx
        .update(eventPreset)
        .set({
          eventTypeId: input.eventTypeId,
          venueId: input.venueId,
          name: input.name,
          publicTitle: input.publicTitle,
          publicText: input.publicText,
          pricePerMCents: input.pricePerMCents,
          bookingFeeCents: input.bookingFeeCents,
          schedule: scheduleOf(input.schedule),
          rrule: input.rrule,
          durationDays: input.durationDays,
          defaultDuties: input.defaultDuties,
          active: input.active,
          color,
          shortCode,
          updatedAt,
        })
        .where(eq(eventPreset.id, id));
      await audit(tx, actor.id, [
        { action: "preset.update", entityType: "event_preset", entityId: id, diff: { changes } },
      ]);
      return { changed: true, updatedAt };
    })
    .catch(rethrowShortCodeTaken);
}

/**
 * "Marktregeln bearbeiten" on the event page (UT2-12, decision D2-3): the market's own rules, which apply
 * to every event of this market (permission template:write, like every other change to a market). The
 * event type's rules stay as they are. `expected` (undo toast) applies the change only while the market
 * still has those rules. Nothing to change → no write, no audit entry. Audited as "preset.rules" with
 * {from, to}.
 */
export async function updateMarketRules(
  actor: Actor,
  presetId: string,
  rawRules: MarketRules,
  expected?: MarketRules,
): Promise<{ changed: boolean; previous: MarketRules; rules: MarketRules }> {
  if (!can(actor.role, "template", "write")) forbidden();
  if (typeof presetId !== "string" || !isUuid(presetId)) throw new PresetInputError("not_found");
  const checked = normalizeMarketRules(rawRules);
  if (!checked.ok) throw new PresetInputError(checked.error);
  const rules = checked.rules;
  let expectedRules: MarketRules | undefined;
  if (expected !== undefined) {
    const parsed = normalizeMarketRules(expected);
    if (!parsed.ok) throw new PresetInputError("invalid_input");
    expectedRules = parsed.rules;
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ rules: eventPreset.rules })
      .from(eventPreset)
      .where(and(eq(eventPreset.id, presetId), isNull(eventPreset.archivedAt)))
      .for("update");
    if (!current) throw new PresetInputError("not_found");
    const previous = current.rules;
    if (expectedRules && !sameMarketRules(previous, expectedRules))
      throw new PresetInputError("conflict");
    if (sameMarketRules(previous, rules)) return { changed: false, previous, rules };

    await tx.update(eventPreset).set({ rules }).where(eq(eventPreset.id, presetId));
    await audit(tx, actor.id, [
      {
        action: "preset.rules",
        entityType: "event_preset",
        entityId: presetId,
        diff: { from: previous, to: rules, ...(expectedRules ? { undo: true } : {}) },
      },
    ]);
    return { changed: true, previous, rules };
  });
}

/**
 * Soft-archive a market (event_preset) along with its own checklist template (`ownerPresetId`).
 * Historical events linked to this preset keep their `presetId` and stay intact; the market
 * disappears from active lists, season planning, and pickers.
 */
export async function archivePreset(
  actor: Actor,
  id: string,
): Promise<{ id: string; name: string }> {
  if (!can(actor.role, "template", "delete")) forbidden();
  if (typeof id !== "string" || !isUuid(id)) throw new PresetInputError("not_found");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: eventPreset.id, name: eventPreset.name })
      .from(eventPreset)
      .where(and(eq(eventPreset.id, id), isNull(eventPreset.archivedAt)))
      .for("update");
    if (!row) throw new PresetInputError("not_found");
    const now = new Date();
    await tx.update(eventPreset).set({ archivedAt: now }).where(eq(eventPreset.id, id));
    await tx
      .update(checklistTemplate)
      .set({ archivedAt: now })
      .where(and(eq(checklistTemplate.ownerPresetId, id), isNull(checklistTemplate.archivedAt)));
    await audit(tx, actor.id, [
      {
        action: "preset.archive",
        entityType: "event_preset",
        entityId: id,
        diff: { name: row.name },
      },
    ]);
    return row;
  });
}

/**
 * Restore a soft-archived market (Undo toast, Archiv › Märkte und Vorlagen). Brings back only the checklist
 * templates its archive switched off (same `archivedAt` instant), not those archived on their own before.
 * A Kürzel another active market took in the meantime blocks the restore (`short_code_taken`).
 */
export async function restorePreset(
  actor: Actor,
  id: string,
): Promise<{ id: string; name: string }> {
  if (!can(actor.role, "template", "delete")) forbidden();
  if (typeof id !== "string" || !isUuid(id)) throw new PresetInputError("not_found");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: eventPreset.id,
        name: eventPreset.name,
        shortCode: eventPreset.shortCode,
        active: eventPreset.active,
        archivedAt: eventPreset.archivedAt,
      })
      .from(eventPreset)
      .where(and(eq(eventPreset.id, id), isNotNull(eventPreset.archivedAt)))
      .for("update");
    if (!row?.archivedAt) throw new PresetInputError("not_found");
    await checkShortCodeFree(tx, row.shortCode, row.active, id);
    await tx
      .update(eventPreset)
      .set({ archivedAt: null })
      .where(eq(eventPreset.id, id))
      .catch(rethrowShortCodeTaken);
    await tx
      .update(checklistTemplate)
      .set({ archivedAt: null })
      .where(
        and(
          eq(checklistTemplate.ownerPresetId, id),
          eq(checklistTemplate.archivedAt, row.archivedAt),
        ),
      );
    await audit(tx, actor.id, [
      {
        action: "preset.restore",
        entityType: "event_preset",
        entityId: id,
        diff: { name: row.name },
      },
    ]);
    return row;
  });
}
