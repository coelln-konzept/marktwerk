import "server-only";
import {
  businessDate,
  can,
  canTransitionPermit,
  isIsoDate,
  PERMIT_CATEGORIES,
  PERMIT_SCOPES,
  PERMIT_STATUSES,
  type PermitCategory,
  type PermitDateField,
  type PermitDates,
  type PermitScope,
  type PermitStatus,
  permitDateIssues,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { auditLog, contact, event, eventPreset, permit, permitMarket } from "@marktwerk/db/schema";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { audit } from "./audit";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type PermitRow = typeof permit.$inferSelect;

export const MAX_PERMIT_TITLE = 200;
export const MAX_PERMIT_NOTES = 4000;
export const MAX_PERMIT_REFERENCE = 120;
const MIN_SEASON = 2000;
const MAX_SEASON = 2100;

export type PermitErrorCode =
  | "not_found"
  | "invalid_title"
  | "invalid_category"
  | "invalid_scope"
  | "invalid_status"
  | "invalid_transition"
  | "invalid_date"
  | "invalid_season"
  | "invalid_contact"
  | "invalid_preset"
  | "invalid_event"
  | "invalid_text"
  | "invalid_lead_time"
  | "invalid_fee"
  | "invalid_apply_by_md"
  | "invalid_default"
  | "applied_in_future"
  | "decision_before_applied"
  | "granted_before_applied"
  | "granted_in_future"
  | "invalid_period"
  | "conflict";

export class PermitInputError extends Error {
  constructor(
    readonly code: PermitErrorCode,
    readonly field?: string,
  ) {
    super(code);
  }
}

export const isPermitStatus = (v: unknown): v is PermitStatus =>
  typeof v === "string" && (PERMIT_STATUSES as readonly string[]).includes(v);

export const isPermitCategory = (v: unknown): v is PermitCategory =>
  typeof v === "string" && (PERMIT_CATEGORIES as readonly string[]).includes(v);

export const isPermitScope = (v: unknown): v is PermitScope =>
  typeof v === "string" && (PERMIT_SCOPES as readonly string[]).includes(v);

export function checkedTitle(value: unknown): string {
  const s = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (s === "" || s.length > MAX_PERMIT_TITLE) throw new PermitInputError("invalid_title", "title");
  return s;
}

export function checkedText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new PermitInputError("invalid_text");
  const s = value.trim();
  if (s.length > max) throw new PermitInputError("invalid_text");
  return s === "" ? null : s;
}

export function checkedDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !isIsoDate(value)) throw new PermitInputError("invalid_date");
  return value;
}

export function checkedSeason(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(n) || n < MIN_SEASON || n > MAX_SEASON)
    throw new PermitInputError("invalid_season", "season");
  return n;
}

export function assertPermitDates(
  dates: PermitDates,
  today: string,
  only?: readonly PermitDateField[],
): void {
  const issue = permitDateIssues(dates, today, only)[0];
  if (issue) throw new PermitInputError(issue.code, issue.field);
}

async function checkedContactId(tx: Tx, value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  if (!isUuid(value)) throw new PermitInputError("invalid_contact", "authorityContactId");
  const [row] = await tx
    .select({ id: contact.id })
    .from(contact)
    .where(and(eq(contact.id, value), isNull(contact.archivedAt)));
  if (!row) throw new PermitInputError("invalid_contact", "authorityContactId");
  return row.id;
}

async function checkedPresetIds(tx: Tx, ids: readonly string[]): Promise<string[]> {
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
// Create

export type CreatePermitInput = {
  scope: PermitScope;
  title: string;
  category: PermitCategory;
  presetId?: string | null;
  eventId?: string | null;
  season?: number | null;
  /** Covered markets for `season_bundle`. */
  presetIds?: string[];
  authorityContactId?: string | null;
  applyBy?: string | null;
  expectedDecisionOn?: string | null;
  referenceNo?: string | null;
  notes?: string | null;
};

export async function createPermit(
  actor: Actor,
  input: CreatePermitInput,
): Promise<{ id: string }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitScope(input.scope)) throw new PermitInputError("invalid_scope", "scope");
  if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category", "category");
  const title = checkedTitle(input.title);
  const applyBy = checkedDate(input.applyBy);
  const expectedDecisionOn = checkedDate(input.expectedDecisionOn);
  const referenceNo = checkedText(input.referenceNo, MAX_PERMIT_REFERENCE);
  const notes = checkedText(input.notes, MAX_PERMIT_NOTES);

  return db.transaction(async (tx) => {
    const authorityContactId = await checkedContactId(tx, input.authorityContactId);
    let presetId: string | null = null;
    let eventId: string | null = null;
    let season: number | null = null;
    let bundlePresetIds: string[] = [];

    if (input.scope === "market_season") {
      if (!input.presetId || !isUuid(input.presetId))
        throw new PermitInputError("invalid_preset", "presetId");
      const [p] = await tx
        .select({ id: eventPreset.id })
        .from(eventPreset)
        .where(and(eq(eventPreset.id, input.presetId), isNull(eventPreset.archivedAt)));
      if (!p) throw new PermitInputError("invalid_preset", "presetId");
      presetId = p.id;
      season = checkedSeason(input.season);
    } else if (input.scope === "event") {
      if (!input.eventId || !isUuid(input.eventId))
        throw new PermitInputError("invalid_event", "eventId");
      const [ev] = await tx
        .select({ id: event.id, season: event.season })
        .from(event)
        .where(and(eq(event.id, input.eventId), isNull(event.archivedAt)));
      if (!ev) throw new PermitInputError("invalid_event", "eventId");
      eventId = ev.id;
      season = ev.season;
    } else {
      season = checkedSeason(input.season);
      bundlePresetIds = await checkedPresetIds(tx, input.presetIds ?? []);
    }

    const [created] = await tx
      .insert(permit)
      .values({
        scope: input.scope,
        presetId,
        eventId,
        season,
        title,
        category: input.category,
        authorityContactId,
        status: "open",
        applyBy,
        expectedDecisionOn,
        referenceNo,
        notes,
      })
      .returning({ id: permit.id });
    if (!created) throw new Error("permit insert failed");

    if (bundlePresetIds.length > 0) {
      await tx
        .insert(permitMarket)
        .values(bundlePresetIds.map((pid) => ({ permitId: created.id, presetId: pid })))
        .onConflictDoNothing();
    }

    await audit(tx, actor.id, [
      {
        action: "permit.create",
        entityType: "permit",
        entityId: created.id,
        diff: { scope: input.scope, title, season, presetId, eventId, presetIds: bundlePresetIds },
      },
    ]);
    return created;
  });
}

// ---------------------------------------------------------------------------------------------
// Update

export type UpdatePermitInput = {
  title?: string;
  category?: PermitCategory;
  authorityContactId?: string | null;
  applyBy?: string | null;
  appliedAt?: string | null;
  expectedDecisionOn?: string | null;
  grantedAt?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  referenceNo?: string | null;
  notes?: string | null;
  /** For `season_bundle`: replaces the covered markets. */
  presetIds?: string[];
};

export async function updatePermit(
  actor: Actor,
  id: string,
  input: UpdatePermitInput,
): Promise<void> {
  if (!can(actor.role, "permit", "write")) forbidden();
  const today = businessDate();

  await db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    const set: Partial<typeof permit.$inferInsert> = {};
    const touchedDates: PermitDateField[] = [];

    if (input.title !== undefined) set.title = checkedTitle(input.title);
    if (input.category !== undefined) {
      if (!isPermitCategory(input.category)) throw new PermitInputError("invalid_category");
      set.category = input.category;
    }
    if (input.authorityContactId !== undefined)
      set.authorityContactId = await checkedContactId(tx, input.authorityContactId);
    if (input.applyBy !== undefined) set.applyBy = checkedDate(input.applyBy);
    if (input.appliedAt !== undefined) {
      set.appliedAt = checkedDate(input.appliedAt);
      touchedDates.push("appliedAt");
    }
    if (input.expectedDecisionOn !== undefined) {
      set.expectedDecisionOn = checkedDate(input.expectedDecisionOn);
      touchedDates.push("expectedDecisionOn");
    }
    if (input.grantedAt !== undefined) {
      set.grantedAt = checkedDate(input.grantedAt);
      touchedDates.push("grantedAt");
    }
    if (input.validFrom !== undefined) {
      set.validFrom = checkedDate(input.validFrom);
      touchedDates.push("validFrom");
    }
    if (input.validUntil !== undefined) {
      set.validUntil = checkedDate(input.validUntil);
      touchedDates.push("validUntil");
    }
    if (input.referenceNo !== undefined)
      set.referenceNo = checkedText(input.referenceNo, MAX_PERMIT_REFERENCE);
    if (input.notes !== undefined) set.notes = checkedText(input.notes, MAX_PERMIT_NOTES);

    if (touchedDates.length > 0) {
      assertPermitDates(
        {
          appliedAt: set.appliedAt !== undefined ? set.appliedAt : current.appliedAt,
          expectedDecisionOn:
            set.expectedDecisionOn !== undefined
              ? set.expectedDecisionOn
              : current.expectedDecisionOn,
          grantedAt: set.grantedAt !== undefined ? set.grantedAt : current.grantedAt,
          validFrom: set.validFrom !== undefined ? set.validFrom : current.validFrom,
          validUntil: set.validUntil !== undefined ? set.validUntil : current.validUntil,
        },
        today,
        touchedDates,
      );
    }

    if (Object.keys(set).length > 0) {
      await tx.update(permit).set(set).where(eq(permit.id, id));
    }

    if (current.scope === "season_bundle" && input.presetIds !== undefined) {
      const nextIds = await checkedPresetIds(tx, input.presetIds);
      await tx.delete(permitMarket).where(eq(permitMarket.permitId, id));
      if (nextIds.length > 0) {
        await tx
          .insert(permitMarket)
          .values(nextIds.map((presetId) => ({ permitId: id, presetId })))
          .onConflictDoNothing();
      }
    }

    await audit(tx, actor.id, [
      {
        action: "permit.update",
        entityType: "permit",
        entityId: id,
        diff: { ...set, ...(input.presetIds !== undefined ? { presetIds: input.presetIds } : {}) },
      },
    ]);
  });
}

// ---------------------------------------------------------------------------------------------
// Status flow (no auto-confirm, no task sync — ADR 0026)

export type PermitStatusState = {
  status: PermitStatus;
  appliedAt: string | null;
  expectedDecisionOn: string | null;
  grantedAt: string | null;
  validFrom: string | null;
  validUntil: string | null;
  referenceNo: string | null;
};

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

export async function setPermitStatus(
  actor: Actor,
  id: string,
  to: string,
  details: PermitStepDetails = {},
): Promise<{ changed: boolean; previous: PermitStatusState }> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitStatus(to)) throw new PermitInputError("invalid_status", "status");

  const step: PermitStepDetails = {};
  for (const key of STEP_FIELDS[to] ?? []) {
    if (!(key in details)) continue;
    step[key] =
      key === "referenceNo"
        ? checkedText(details.referenceNo, MAX_PERMIT_REFERENCE)
        : checkedDate(details[key]);
  }
  if (to === "applied" && step.appliedAt === null) delete step.appliedAt;

  return db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    const previous: PermitStatusState = {
      status: current.status,
      appliedAt: current.appliedAt,
      expectedDecisionOn: current.expectedDecisionOn,
      grantedAt: current.grantedAt,
      validFrom: current.validFrom,
      validUntil: current.validUntil,
      referenceNo: current.referenceNo,
    };
    if (current.status === to) return { changed: false, previous };
    if (!canTransitionPermit(current.status, to))
      throw new PermitInputError("invalid_transition", "status");

    const today = businessDate();
    const set: Partial<typeof permit.$inferInsert> = { status: to, ...step };
    if (
      to === "applied" &&
      !("appliedAt" in step) &&
      !current.appliedAt &&
      current.status === "open"
    ) {
      set.appliedAt = today;
    }
    if (to === "granted" && !("grantedAt" in step) && !current.grantedAt) {
      set.grantedAt = today;
    }
    if (to === "open" || to === "not_required") {
      set.datesChangedAt = null;
    }

    const touched: PermitDateField[] = (
      ["appliedAt", "expectedDecisionOn", "grantedAt", "validFrom", "validUntil"] as const
    ).filter((f) => f in set);
    if (touched.length > 0) {
      assertPermitDates(
        {
          appliedAt: set.appliedAt !== undefined ? set.appliedAt : current.appliedAt,
          expectedDecisionOn:
            set.expectedDecisionOn !== undefined
              ? set.expectedDecisionOn
              : current.expectedDecisionOn,
          grantedAt: set.grantedAt !== undefined ? set.grantedAt : current.grantedAt,
          validFrom: set.validFrom !== undefined ? set.validFrom : current.validFrom,
          validUntil: set.validUntil !== undefined ? set.validUntil : current.validUntil,
        },
        today,
        touched,
      );
    }

    await tx.update(permit).set(set).where(eq(permit.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id,
        diff: {
          from: current.status,
          to,
          ...step,
          // What the undo toast writes back (AU11: never taken from the client).
          previous: { ...previous, datesChangedAt: current.datesChangedAt?.toISOString() ?? null },
        },
      },
    ]);
    return { changed: true, previous };
  });
}

/**
 * Undo of `setPermitStatus` (toast): reads the previous state from the newest status entry of the permit (AU11: the
 * client only names the permit and the status it expects, never the values to write back). Only while that entry
 * produced the status the permit still has (nobody changed it since) and is not itself an undo; otherwise `conflict`.
 * Entries without a recorded `previous` are not undoable.
 */
export async function restorePermitStatus(
  actor: Actor,
  id: string,
  expected: string,
): Promise<void> {
  if (!can(actor.role, "permit", "write")) forbidden();
  if (!isPermitStatus(expected)) throw new PermitInputError("invalid_status");
  await db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    if (current.status !== expected) throw new PermitInputError("conflict");
    const [last] = await tx
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, "permit.status"),
          eq(auditLog.entityType, "permit"),
          eq(auditLog.entityId, id),
        ),
      )
      .orderBy(desc(auditLog.at), desc(auditLog.id))
      .limit(1);
    const diff = (last?.diff ?? null) as {
      to?: unknown;
      undo?: unknown;
      previous?: Partial<Record<keyof PermitStatusState | "datesChangedAt", unknown>>;
    } | null;
    const prev = diff?.previous;
    if (
      !diff ||
      diff.to !== expected ||
      diff.undo === true ||
      !prev ||
      !isPermitStatus(prev.status)
    )
      throw new PermitInputError("conflict");
    const flagged = typeof prev.datesChangedAt === "string" ? new Date(prev.datesChangedAt) : null;
    await tx
      .update(permit)
      .set({
        status: prev.status,
        appliedAt: checkedDate(prev.appliedAt),
        expectedDecisionOn: checkedDate(prev.expectedDecisionOn),
        grantedAt: checkedDate(prev.grantedAt),
        validFrom: checkedDate(prev.validFrom),
        validUntil: checkedDate(prev.validUntil),
        referenceNo: checkedText(prev.referenceNo, MAX_PERMIT_REFERENCE),
        datesChangedAt: flagged && !Number.isNaN(flagged.getTime()) ? flagged : null,
      })
      .where(eq(permit.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id,
        diff: { from: current.status, to: prev.status, undo: true },
      },
    ]);
  });
}

// ---------------------------------------------------------------------------------------------
// Date-change flag ("Nachgemeldet", ADR 0026)

export async function markPermitDatesNotified(actor: Actor, id: string): Promise<void> {
  if (!can(actor.role, "permit", "write")) forbidden();
  await db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    if (!current.datesChangedAt) return;
    await tx.update(permit).set({ datesChangedAt: null }).where(eq(permit.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit.dates_notified",
        entityType: "permit",
        entityId: id,
        diff: { clearedAt: new Date().toISOString() },
      },
    ]);
  });
}

// ---------------------------------------------------------------------------------------------
// Archive & Restore

export async function archivePermit(actor: Actor, id: string): Promise<void> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  await db.transaction(async (tx) => {
    const current = await lockPermit(tx, id);
    await tx.update(permit).set({ archivedAt: new Date() }).where(eq(permit.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit.archive",
        entityType: "permit",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
  });
}

export async function restorePermit(actor: Actor, id: string): Promise<void> {
  if (!can(actor.role, "permit", "delete")) forbidden();
  await db.transaction(async (tx) => {
    const current = await lockPermit(tx, id, true);
    if (!current.archivedAt) return;
    await tx.update(permit).set({ archivedAt: null }).where(eq(permit.id, id));
    await audit(tx, actor.id, [
      {
        action: "permit.restore",
        entityType: "permit",
        entityId: id,
        diff: { title: current.title },
      },
    ]);
  });
}
