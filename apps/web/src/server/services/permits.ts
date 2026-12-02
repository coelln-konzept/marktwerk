import "server-only";
import {
  businessDate,
  isIsoDate,
  type PermitDateField,
  type PermitDateIssueCode,
  type PermitDates,
  permitApplyDueAt,
  permitDateIssues,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { contact, type PermitDeliverables, permit, staffMember } from "@marktwerk/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import type { db } from "../db";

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
export type PermitRow = typeof permit.$inferSelect;

const MAX_TITLE = 200;
export const MAX_REFERENCE = 100;
export const MAX_NOTES = 4000;
const MAX_CONDITIONS = 30;
const MAX_CONDITION_LENGTH = 300;
const MAX_DELIVERABLE_KEYS = 20;

/** Tasks that are still to be done (the statuses before done / skipped / cancelled). */
export const OPEN_TASK = ["todo", "in_progress", "waiting_external", "blocked"] as const;

export const dueAtOf = (day: string) => permitApplyDueAt(day);

// ---------------------------------------------------------------------------------------------
// Input checks

export function checkedDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isIsoDate(value)) throw new PermitInputError("invalid_date");
  return value;
}

/**
 * Throws the first date issue (`permitDateIssues`) that touches one of the `changed` fields, with the
 * issue's code so the form can mark the field. An undo only keeps the validity in order: it restores
 * what was there before, even an older inconsistency.
 */
export function assertPermitDates(dates: PermitDates, changed: readonly string[], undo = false) {
  const fields = changed.filter((key): key is PermitDateField =>
    ["appliedAt", "expectedDecisionOn", "grantedAt", "validFrom", "validUntil"].includes(key),
  );
  if (fields.length === 0) return;
  const issue = permitDateIssues(dates, businessDate(), fields).find(
    (i) => !undo || i.code === "invalid_period",
  );
  if (issue) throw new PermitInputError(issue.code);
}

export function checkedText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new PermitInputError("invalid_text");
  const text = value.trim();
  if (text.length > max) throw new PermitInputError("invalid_text");
  return text === "" ? null : text;
}

export function checkedTitle(value: unknown): string {
  const title = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (title === "" || title.length > MAX_TITLE) throw new PermitInputError("invalid_title");
  return title;
}

export function checkedConditions(value: unknown): string[] {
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

export async function checkedContact(tx: Tx, value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  if (!isUuid(value)) throw new PermitInputError("invalid_contact");
  const [found] = await tx
    .select({ id: contact.id })
    .from(contact)
    .where(and(eq(contact.id, value), isNull(contact.archivedAt)));
  if (!found) throw new PermitInputError("invalid_contact");
  return found.id;
}

export async function checkedStaff(tx: Tx, value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  if (!isUuid(value)) throw new PermitInputError("invalid_staff");
  const [found] = await tx
    .select({ id: staffMember.id })
    .from(staffMember)
    .where(and(eq(staffMember.id, value), isNull(staffMember.archivedAt)));
  if (!found) throw new PermitInputError("invalid_staff");
  return found.id;
}

export async function lockPermit(tx: Tx, id: string, includeArchived = false): Promise<PermitRow> {
  if (!isUuid(id)) throw new PermitInputError("not_found");
  const [row] = await tx
    .select()
    .from(permit)
    .where(includeArchived ? eq(permit.id, id) : and(eq(permit.id, id), isNull(permit.archivedAt)))
    .for("update");
  if (!row) throw new PermitInputError("not_found");
  return row;
}
