import "server-only";
import { type BoardColumn, businessDate, can, type TaskStatusKey } from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { auditLog, event, staffMember, task } from "@marktwerk/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import type { db } from "../db";
import { visibleTasks } from "../task-scope";

/*
 * Core of the task services: the error type, shared result types, state snapshots (audit + undo) and the helpers
 * the `task-*.ts` services share. The actions live in task-status, task-board, task-subtasks, task-undo and
 * task-edit.
 */

export type TaskError =
  | "not_found"
  | "invalid_input"
  | "invalid_status"
  | "invalid_column"
  | "invalid_staff"
  | "invalid_notify"
  | "invalid_event"
  | "invalid_state"
  | "reason_required"
  | "evidence_missing"
  | "not_undoable"
  | "invalid_parent"
  | "invalid_contact"
  | "conflict";

export class TaskInputError extends Error {
  constructor(
    readonly code: TaskError,
    /**
     * For `evidence_missing`: which evidence is missing ("subtasks", "photo", "attachment"). For
     * `invalid_parent`: the `NestingProblem`.
     */
    readonly detail: string[] = [],
    /** For `evidence_missing` with "subtasks": how many subtasks are still open (the toast names it). */
    readonly count?: number,
  ) {
    super(code);
  }
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type TaskRow = typeof task.$inferSelect;

const TITLE_MAX = 200;
const TEXT_MAX = 4000;
/** 100 hours; anything above is a typing error, not an estimate. */
const ESTIMATE_MAX_MINUTES = 6000;

/** Options for tests and callers that already know "today" / "now". */
export type TaskClock = { now?: Date; today?: string };

export const clock = (c?: TaskClock) => {
  const now = c?.now ?? new Date();
  return { now, today: c?.today ?? businessDate(now) };
};

// ---------------------------------------------------------------------------------------------
// state snapshots (audit + undo)

/** The fields a move, assignment or status change can touch. Audit diffs and undo work on these. */
export type TaskState = {
  boardColumn: BoardColumn | null;
  boardSort: number;
  status: TaskStatusKey;
  waitingReason: string | null;
  skippedReason: string | null;
  completedAt: string | null;
  completedByStaffMemberId: string | null;
  assigneeId: string | null;
  assigneeOverridden: boolean;
  /** `YYYY-MM-DD` (Berlin) the task is snoozed until, or null. */
  snoozedUntil: string | null;
  /** The parent task (subtask, ADR 0021), or null. */
  parentTaskId: string | null;
};
export type StateKey = keyof TaskState;

const STATE_KEYS: StateKey[] = [
  "boardColumn",
  "boardSort",
  "status",
  "waitingReason",
  "skippedReason",
  "completedAt",
  "completedByStaffMemberId",
  "assigneeId",
  "assigneeOverridden",
  "snoozedUntil",
  "parentTaskId",
];

export function stateOf(row: TaskRow): TaskState {
  return {
    boardColumn: row.boardColumn,
    boardSort: row.boardSort,
    status: row.status,
    waitingReason: row.waitingReason,
    skippedReason: row.skippedReason,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    completedByStaffMemberId: row.completedByStaffMemberId,
    assigneeId: row.assigneeId,
    assigneeOverridden: row.assigneeOverridden,
    snoozedUntil: row.snoozedUntil,
    parentTaskId: row.parentTaskId,
  };
}

/** Keys whose value differs, as `{ before, after }` restricted to those keys. */
export function stateDiff(before: TaskState, after: TaskState) {
  const keys = STATE_KEYS.filter((k) => before[k] !== after[k]);
  const pick = (s: TaskState) => Object.fromEntries(keys.map((k) => [k, s[k]]));
  return { keys, before: pick(before), after: pick(after) };
}

/** A state patch as columns (dates revived). */
export function columnsOf(patch: Partial<TaskState>): Partial<typeof task.$inferInsert> {
  const { completedAt, ...rest } = patch;
  return {
    ...rest,
    ...(completedAt !== undefined
      ? { completedAt: completedAt ? new Date(completedAt) : null }
      : {}),
  };
}

export async function writeAudit(
  tx: Tx,
  actor: Pick<Actor, "id">,
  action: string,
  taskId: string,
  diff: unknown,
): Promise<string> {
  // Not `audit()`: assign notifications and undo need the id of the entry (deterministic dedupe key).
  const [row] = await tx
    .insert(auditLog)
    .values({ actorId: actor.id, action, entityType: "task", entityId: taskId, diff })
    .returning({ id: auditLog.id });
  if (!row) throw new Error("audit entry missing");
  return row.id;
}

// ---------------------------------------------------------------------------------------------
// helpers

export function need(actor: Actor, action: "read" | "write" | "assign" | "delete") {
  if (!can(actor.role, "task", action)) forbidden();
}

export function checkId(id: string, code: TaskError = "not_found") {
  if (!isUuid(id)) throw new TaskInputError(code);
}

/** The task row locked for update, or `not_found` (also when the actor may not see it). */
export async function loadTask(tx: Tx, actor: Actor, taskId: string): Promise<TaskRow> {
  checkId(taskId);
  const [row] = await tx
    .select()
    .from(task)
    .where(and(eq(task.id, taskId), visibleTasks(actor)))
    .for("update");
  if (!row) throw new TaskInputError("not_found");
  return row;
}

/** What a notification about the task names: its event, if any. */
export async function contextNameOf(tx: Tx, row: Pick<TaskRow, "eventId">): Promise<string | null> {
  if (!row.eventId) return null;
  const [found] = await tx
    .select({ name: event.name })
    .from(event)
    .where(eq(event.id, row.eventId));
  return found?.name ?? null;
}

export async function activeStaff(
  tx: Tx,
  staffMemberId: string,
): Promise<{ id: string; name: string }> {
  checkId(staffMemberId, "invalid_staff");
  const [person] = await tx
    .select({ id: staffMember.id, name: staffMember.displayName })
    .from(staffMember)
    .where(
      and(
        eq(staffMember.id, staffMemberId),
        eq(staffMember.active, true),
        isNull(staffMember.archivedAt),
      ),
    );
  if (!person) throw new TaskInputError("invalid_staff");
  return person;
}

export function cleanTitle(value: unknown): string {
  const title = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (title === "" || title.length > TITLE_MAX) throw new TaskInputError("invalid_input");
  return title;
}

export function cleanText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new TaskInputError("invalid_input");
  const text = value.trim();
  if (text.length > TEXT_MAX) throw new TaskInputError("invalid_input");
  return text === "" ? null : text;
}

export function cleanEstimate(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > ESTIMATE_MAX_MINUTES)
    throw new TaskInputError("invalid_input");
  return value as number;
}

export type TaskChange = {
  changed: boolean;
  /** Audit entry to pass to {@link undoTaskChange}; null when nothing changed. */
  auditId: string | null;
  /** Marking a permit's own apply task done filed that permit: its title, for the toast (SAI8). */
  permitFiled?: string | null;
};

/** A status change of a subtask that finished the last open one names the parent to offer completing. */
export type ParentReady = {
  /** The open parent whose subtasks are all finished now ("Hauptaufgabe auch erledigen?"), else null. */
  parentReady: { id: string; title: string } | null;
};

export const assignedKey = (taskId: string, auditId: string) =>
  `task:${taskId}:assigned:${auditId}`;
