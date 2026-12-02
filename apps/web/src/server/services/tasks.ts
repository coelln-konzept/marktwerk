import "server-only";
import {
  assignedText,
  BOARD_COLUMNS,
  type BoardColumn,
  boardColumnFor,
  businessDate,
  can,
  checkNotifySetting,
  compareCards,
  derivedColumn,
  dueAtForDate,
  fileEvidenceOf,
  isIsoDate,
  isOpenStatus,
  isUnfiled,
  isValidSnoozeDate,
  livePermitStatus,
  missingEvidence,
  type NestingProblem,
  NOTIFY_CHANNELS,
  NOTIFY_TIMINGS,
  type NotifyChannel,
  type NotifyTiming,
  nestingProblem,
  OPEN_STATUSES,
  PAST_EVENT_SKIP_REASON,
  pastEventCutoff,
  resolveRelativeDue,
  sortBetween,
  TASK_STATUSES,
  type TaskStatusKey,
  taskLink,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import { insertNotifications } from "@marktwerk/db";
import {
  auditLog,
  contact,
  document,
  event,
  eventDuty,
  notification,
  permit,
  staffMember,
  task,
} from "@marktwerk/db/schema";
import { and, count, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { forbidden } from "next/navigation";
import type { Actor } from "../actor";
import { db } from "../db";
import { deadlineScope, visibleTasks } from "../task-scope";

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

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type TaskRow = typeof task.$inferSelect;
type TaskCategory = TaskRow["category"];
type TaskPriority = TaskRow["priority"];
export type EffortFeedback = NonNullable<TaskRow["effortFeedback"]>;

const TITLE_MAX = 200;
const TEXT_MAX = 4000;
/** 100 hours; anything above is a typing error, not an estimate. */
const ESTIMATE_MAX_MINUTES = 6000;

/** Options for tests and callers that already know "today" / "now". */
export type TaskClock = { now?: Date; today?: string };

const clock = (c?: TaskClock) => {
  const now = c?.now ?? new Date();
  return { now, today: c?.today ?? businessDate(now) };
};

// ---------------------------------------------------------------------------------------------
// state snapshots (audit + undo)

/** The fields a move, assignment or status change can touch. Audit diffs and undo work on these. */
type TaskState = {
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
type StateKey = keyof TaskState;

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

function stateOf(row: TaskRow): TaskState {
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
function stateDiff(before: TaskState, after: TaskState) {
  const keys = STATE_KEYS.filter((k) => before[k] !== after[k]);
  const pick = (s: TaskState) => Object.fromEntries(keys.map((k) => [k, s[k]]));
  return { keys, before: pick(before), after: pick(after) };
}

/** A state patch as columns (dates revived). */
function columnsOf(patch: Partial<TaskState>): Partial<typeof task.$inferInsert> {
  const { completedAt, ...rest } = patch;
  return {
    ...rest,
    ...(completedAt !== undefined
      ? { completedAt: completedAt ? new Date(completedAt) : null }
      : {}),
  };
}

async function writeAudit(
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

function need(actor: Actor, action: "read" | "write" | "assign" | "delete") {
  if (!can(actor.role, "task", action)) forbidden();
}

function checkId(id: string, code: TaskError = "not_found") {
  if (!isUuid(id)) throw new TaskInputError(code);
}

/** The task row locked for update, or `not_found` (also when the actor may not see it). */
async function loadTask(tx: Tx, actor: Actor, taskId: string): Promise<TaskRow> {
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
async function contextNameOf(tx: Tx, row: Pick<TaskRow, "eventId">): Promise<string | null> {
  if (!row.eventId) return null;
  const [found] = await tx
    .select({ name: event.name })
    .from(event)
    .where(eq(event.id, row.eventId));
  return found?.name ?? null;
}

async function activeStaff(tx: Tx, staffMemberId: string): Promise<{ id: string; name: string }> {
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

function cleanTitle(value: unknown): string {
  const title = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (title === "" || title.length > TITLE_MAX) throw new TaskInputError("invalid_input");
  return title;
}

function cleanText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new TaskInputError("invalid_input");
  const text = value.trim();
  if (text.length > TEXT_MAX) throw new TaskInputError("invalid_input");
  return text === "" ? null : text;
}

function cleanEstimate(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > ESTIMATE_MAX_MINUTES)
    throw new TaskInputError("invalid_input");
  return value as number;
}

// ---------------------------------------------------------------------------------------------
// status

export type StatusInput = {
  /** Why it waits (`waiting_external`, `blocked`) or is skipped (required). */
  reason?: string | null;
  /** An optional note given while marking done; kept in the audit entry and shown in the activity. */
  note?: string | null;
};

/**
 * The column changes for a status change, with all rules applied: skipping needs a reason, "done"
 * needs its evidence (ticked check items, photo/attachment documents on the task; never a note), leaving
 * "done" reopens the task. The optional completion note is returned so the caller can store it.
 */
async function statusPatch(
  tx: Tx,
  actor: Pick<Actor, "staffMemberId">,
  row: TaskRow,
  to: TaskStatusKey,
  input: StatusInput,
  now: Date,
): Promise<{ patch: Partial<TaskState>; note: string | null }> {
  if (!TASK_STATUSES.includes(to) || to === "cancelled") throw new TaskInputError("invalid_status");
  if (row.status === "cancelled") throw new TaskInputError("invalid_state");
  const reason = cleanText(input.reason);
  const note = cleanText(input.note);
  const patch: Partial<TaskState> = {
    status: to,
    waitingReason: null,
    skippedReason: null,
    completedAt: null,
    completedByStaffMemberId: null,
  };

  if (to === "skipped") {
    if (!reason) throw new TaskInputError("reason_required");
    patch.skippedReason = reason;
  } else if (to === "waiting_external" || to === "blocked") {
    patch.waitingReason = reason;
  } else if (to === "done") {
    const openSubtasks = await openSubtaskCount(tx, row.id);
    // Photo and attachment are live documents on the task: kind "photo" = photo, any other kind = attachment.
    const files =
      row.requiresPhoto || row.requiresAttachment
        ? await tx
            .select({ kind: document.kind })
            .from(document)
            .where(and(eq(document.taskId, row.id), isNull(document.archivedAt)))
        : [];
    const missing = missingEvidence({
      requiresPhoto: row.requiresPhoto,
      requiresAttachment: row.requiresAttachment,
      openSubtasks,
      ...fileEvidenceOf(files.map((f) => f.kind)),
    });
    if (missing.length > 0)
      throw new TaskInputError(
        "evidence_missing",
        missing,
        openSubtasks > 0 ? openSubtasks : undefined,
      );
    patch.completedAt = now.toISOString();
    patch.completedByStaffMemberId = actor.staffMemberId;
    // A finished task always sits in Erledigt; the manual-move override has served its purpose.
    patch.boardColumn = null;
  }
  // Reopening a finished subtask needs an open parent (a done parent has no open subtasks).
  if (isOpenStatus(to) && !isOpenStatus(row.status) && row.parentTaskId) {
    const [parent] = await tx
      .select({ status: task.status })
      .from(task)
      .where(eq(task.id, row.parentTaskId));
    if (parent && !isOpenStatus(parent.status))
      throw new TaskInputError("invalid_parent", [
        parent.status === "cancelled" ? "parent_cancelled" : "parent_closed",
      ]);
  }
  return { patch, note: to === "done" ? note : null };
}

/** Subtasks of a task that are still open (the done gate). */
async function openSubtaskCount(tx: Tx, taskId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(task)
    .where(and(eq(task.parentTaskId, taskId), inArray(task.status, [...OPEN_STATUSES])));
  return row?.n ?? 0;
}

/**
 * After a subtask was finished: its parent, when that is still open and has no open subtask left (the UI then
 * offers "Hauptaufgabe auch erledigen?", D2-11). Null otherwise.
 */
async function parentReadyAfter(
  tx: Tx,
  row: Pick<TaskRow, "parentTaskId">,
  to: TaskStatusKey,
): Promise<{ id: string; title: string } | null> {
  if (!row.parentTaskId || (to !== "done" && to !== "skipped")) return null;
  const [parent] = await tx
    .select({ id: task.id, title: task.title, status: task.status })
    .from(task)
    .where(eq(task.id, row.parentTaskId));
  if (!parent || !isOpenStatus(parent.status)) return null;
  if ((await openSubtaskCount(tx, parent.id)) > 0) return null;
  return { id: parent.id, title: parent.title };
}

/** What marking a permit's own "… beantragen" task done changed on its permit (kept in the task's audit entry). */
type PermitFiled = {
  permitId: string;
  title: string;
  from: string;
  /** The application date before (undo writes it back) and the one set now. */
  appliedAtBefore: string | null;
  appliedAt: string;
  /** "abgelehnt am …" that filing again cleared; undo writes it back (absent in entries before 2026-12-01). */
  rejectedOnBefore?: string | null;
};

/**
 * A permit's own "… beantragen" task (`source = permit`) marked done files its permit (Fahrplan SAI8): "Beantragt",
 * today as the application date when it has none. That is what "Als beantragt markieren" in the permit drawer does,
 * which closes this task the other way round, so the two cannot drift apart. Only while the permit is not filed yet
 * and only for those who may write permits (for the others the task just closes). Inside the caller's transaction;
 * audited on the permit. Returns what changed, for the task's audit entry and its undo.
 */
async function fileOwnPermit(
  tx: Tx,
  actor: Pick<Actor, "id" | "role">,
  row: TaskRow,
  today: string,
): Promise<PermitFiled | null> {
  if (row.source !== "permit" || !row.permitId || !can(actor.role, "permit", "write")) return null;
  const [p] = await tx
    .select({
      id: permit.id,
      title: permit.title,
      status: permit.status,
      appliedAt: permit.appliedAt,
      rejectedOn: permit.rejectedOn,
    })
    .from(permit)
    .where(and(eq(permit.id, row.permitId), isNull(permit.archivedAt)))
    .for("update");
  if (!p || !isUnfiled(p.status)) return null;
  const appliedAt = p.appliedAt ?? today;
  // Applied for again: the "abgelehnt am" hint is over.
  await tx
    .update(permit)
    .set({ status: "applied", appliedAt, rejectedOn: null })
    .where(eq(permit.id, p.id));
  await tx.insert(auditLog).values({
    actorId: actor.id,
    action: "permit.status",
    entityType: "permit",
    entityId: p.id,
    diff: { from: p.status, to: "applied", viaTaskId: row.id, closedTaskIds: [row.id] },
  });
  return {
    permitId: p.id,
    title: p.title,
    from: p.status,
    appliedAtBefore: p.appliedAt,
    appliedAt,
    ...(p.rejectedOn ? { rejectedOnBefore: p.rejectedOn } : {}),
  };
}

/**
 * Undo of {@link fileOwnPermit}: the permit goes back to the status it had, but only while it still is "Beantragt"
 * with the date the task set (nobody filed or changed it since; then it is left alone).
 */
async function unfileOwnPermit(
  tx: Tx,
  actor: Pick<Actor, "id">,
  taskId: string,
  filed: PermitFiled,
) {
  const [p] = await tx
    .select({ status: permit.status, appliedAt: permit.appliedAt })
    .from(permit)
    .where(eq(permit.id, filed.permitId))
    .for("update");
  if (p?.status !== "applied" || p.appliedAt !== filed.appliedAt) return;
  await tx
    .update(permit)
    .set({
      // An entry from before 2026-12-01 may name a retired value: it is written as Fehlt.
      status: livePermitStatus(filed.from as typeof p.status),
      appliedAt: filed.appliedAtBefore,
      ...(filed.rejectedOnBefore ? { rejectedOn: filed.rejectedOnBefore } : {}),
    })
    .where(eq(permit.id, filed.permitId));
  await tx.insert(auditLog).values({
    actorId: actor.id,
    action: "permit.status",
    entityType: "permit",
    entityId: filed.permitId,
    diff: {
      from: "applied",
      to: livePermitStatus(filed.from as typeof p.status),
      undo: true,
      viaTaskId: taskId,
    },
  });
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

/**
 * Sets the status. `waiting_external` / `blocked` take an optional reason, `skipped` needs one, `done`
 * enforces the evidence the template asked for (see `missingEvidence`).
 */
export async function setTaskStatus(
  actor: Actor,
  taskId: string,
  to: TaskStatusKey,
  input: StatusInput = {},
  at?: TaskClock,
): Promise<TaskChange & ParentReady & { from: TaskStatusKey }> {
  need(actor, "write");
  const { now, today } = clock(at);
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    const before = stateOf(row);
    const { patch, note } = await statusPatch(tx, actor, row, to, input, now);
    const after = { ...before, ...patch };
    const diff = stateDiff(before, after);
    if (diff.keys.length === 0)
      return { changed: false, auditId: null, from: row.status, parentReady: null };

    await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
    const filed = to === "done" ? await fileOwnPermit(tx, actor, row, today) : null;
    const auditId = await writeAudit(tx, actor, "task.status", row.id, {
      from: row.status,
      to,
      before: diff.before,
      after: diff.after,
      ...(note ? { note } : {}),
      ...(filed ? { permitFiled: filed } : {}),
    });
    return {
      changed: true,
      auditId,
      from: row.status,
      parentReady: await parentReadyAfter(tx, row, to),
      permitFiled: filed?.title ?? null,
    };
  });
}

/** Audit reason of an application task that closed because its permit is applied for / granted. */
export const PERMIT_COVERED_REASON = "Genehmigung beantragt/erteilt";

/**
 * Completes open tasks automatically, in the given order, because something outside the task list finished them
 * (a permit applied for, "Markt planen" planning the dates). Same state change and audit entry as
 * `setTaskStatus(…, "done")` (undoable like it, `auto: true` with `reason` and the `extra` fields), inside the
 * caller's transaction and without the task-scope check: the trigger is the actor's business, not the task
 * list's. A task that needs evidence (photo, open sub-steps) stays open. Returns the ids that were completed.
 */
export async function completeTasksAuto(
  tx: Tx,
  actor: Pick<Actor, "id" | "staffMemberId">,
  taskIds: readonly string[],
  reason: string,
  extra: Record<string, unknown> = {},
  at?: TaskClock,
): Promise<string[]> {
  if (taskIds.length === 0) return [];
  const { now } = clock(at);
  const found = await tx
    .select()
    .from(task)
    .where(and(inArray(task.id, [...taskIds]), inArray(task.status, [...OPEN_STATUSES])))
    .orderBy(task.id)
    .for("update");
  const byId = new Map(found.map((r) => [r.id, r]));
  const completed: string[] = [];
  for (const id of new Set(taskIds)) {
    const row = byId.get(id);
    if (!row) continue;
    const before = stateOf(row);
    let patch: Partial<TaskState>;
    try {
      ({ patch } = await statusPatch(tx, actor, row, "done", {}, now));
    } catch (error) {
      if (error instanceof TaskInputError && error.code === "evidence_missing") continue;
      throw error;
    }
    const diff = stateDiff(before, { ...before, ...patch });
    await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
    await writeAudit(tx, actor, "task.status", row.id, {
      from: row.status,
      to: "done",
      before: diff.before,
      after: diff.after,
      auto: true,
      reason,
      ...extra,
    });
    completed.push(row.id);
  }
  return completed;
}

/**
 * Completes open tasks because the permit they apply for is applied for or granted (the "beantragen" task
 * of a template item linked to a permit): {@link completeTasksAuto} with reason {@link PERMIT_COVERED_REASON}.
 */
export async function completeTasksForPermit(
  tx: Tx,
  actor: Pick<Actor, "id" | "staffMemberId">,
  permitId: string,
  taskIds: readonly string[],
  at?: TaskClock,
): Promise<string[]> {
  // Sorted like the lock order, so the audit entries keep their former order.
  return completeTasksAuto(tx, actor, [...taskIds].sort(), PERMIT_COVERED_REASON, { permitId }, at);
}

// ---------------------------------------------------------------------------------------------
// move

export type MovePosition =
  /** Zero-based slot in the target column's current order (excluding the moved card). */
  | { index: number }
  /** Directly below this card; `null` = top of the column. A card that is gone puts it at the end. */
  | { after: string | null };

export type MoveScope = {
  /** Order within one event's cards (event board) or, when omitted, across all visible cards. */
  eventId?: string | null;
};

/**
 * Moves a card to a column and position. This is the single path behind the card menu
 * ("Verschieben nach…"), keyboard moves and, later, drag and drop.
 *
 * - The column becomes a manual override (`board_column`) unless it equals the one the due date
 *   gives anyway; the override lapses once the due date has passed.
 * - The slot is expressed as `board_sort` between the neighbours (one write); when the neighbours
 *   leave no room the column is renumbered first.
 * - Moving into "Erledigt" completes the task (evidence rules apply); moving a finished task out of
 *   it reopens it.
 */
export async function moveTask(
  actor: Actor,
  taskId: string,
  column: BoardColumn,
  position: MovePosition = { index: Number.MAX_SAFE_INTEGER },
  scope: MoveScope = {},
  at?: TaskClock,
): Promise<TaskChange & ParentReady & { column: BoardColumn }> {
  need(actor, "write");
  if (!BOARD_COLUMNS.includes(column)) throw new TaskInputError("invalid_column");
  if ("index" in position && !(Number.isInteger(position.index) && position.index >= 0))
    throw new TaskInputError("invalid_input");
  if ("after" in position && position.after !== null) checkId(position.after, "invalid_input");
  const { now, today } = clock(at);

  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const before = stateOf(row);
    let patch: Partial<TaskState> = {};
    let note: string | null = null;

    if (column === "done") {
      // Finished already: nothing to do. Otherwise this is "mark done".
      if (!isOpenStatus(row.status))
        return { changed: false, auditId: null, column, parentReady: null };
      ({ patch, note } = await statusPatch(tx, actor, row, "done", {}, now));
    } else {
      if (!isOpenStatus(row.status)) {
        ({ patch } = await statusPatch(tx, actor, row, "todo", {}, now));
      }
      const dueOn = row.dueAt ? businessDate(row.dueAt) : null;
      patch.boardColumn = column === derivedColumn(dueOn, today) ? null : column;

      // neighbours in the target column
      const siblings = await columnCards(tx, actor, column, scope, today, row.id);
      const slot = slotOf(siblings, position);
      const prev = siblings[slot - 1]?.boardSort ?? null;
      const next = siblings[slot]?.boardSort ?? null;
      let sort = sortBetween(prev, next);
      if (sort === null) {
        // no room between the neighbours: renumber the column, leaving a gap for the moved card
        const order = [...siblings.slice(0, slot).map((s) => s.id), row.id];
        order.push(...siblings.slice(slot).map((s) => s.id));
        const sorts = new Map(order.map((id, i) => [id, (i + 1) * 1024]));
        for (const s of siblings) {
          const target = sorts.get(s.id) as number;
          if (s.boardSort !== target)
            await tx.update(task).set({ boardSort: target }).where(eq(task.id, s.id));
        }
        sort = sorts.get(row.id) as number;
      }
      patch.boardSort = sort;
    }

    const after = { ...before, ...patch };
    const diff = stateDiff(before, after);
    if (diff.keys.length === 0) return { changed: false, auditId: null, column, parentReady: null };

    await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
    const filed = column === "done" ? await fileOwnPermit(tx, actor, row, today) : null;
    const auditId = await writeAudit(tx, actor, "task.move", row.id, {
      column,
      before: diff.before,
      after: diff.after,
      ...(note ? { note } : {}),
      ...(filed ? { permitFiled: filed } : {}),
    });
    const parentReady = column === "done" ? await parentReadyAfter(tx, row, "done") : null;
    return { changed: true, auditId, column, parentReady, permitFiled: filed?.title ?? null };
  });
}

type CardKey = { id: string; boardSort: number; dueAt: Date | null; createdAt: Date };

/** Open cards that currently show in `column` (within the scope), in display order, without `exceptId`. */
async function columnCards(
  tx: Tx,
  actor: Actor,
  column: BoardColumn,
  scope: MoveScope,
  today: string,
  exceptId: string,
): Promise<CardKey[]> {
  const rows = await tx
    .select({
      id: task.id,
      status: task.status,
      boardColumn: task.boardColumn,
      boardSort: task.boardSort,
      dueAt: task.dueAt,
      createdAt: task.createdAt,
    })
    .from(task)
    .where(
      and(
        visibleTasks(actor),
        // The board shows top-level cards; subtasks sit under their parent (ADR 0021).
        isNull(task.parentTaskId),
        ne(task.id, exceptId),
        inArray(task.status, ["todo", "in_progress", "waiting_external", "blocked"]),
        scope.eventId ? eq(task.eventId, scope.eventId) : undefined,
      ),
    );
  return rows
    .filter((r) => boardColumnFor(r, today) === column)
    .sort(compareCards)
    .map(({ id, boardSort, dueAt, createdAt }) => ({ id, boardSort, dueAt, createdAt }));
}

function slotOf(siblings: CardKey[], position: MovePosition): number {
  if ("index" in position) return Math.min(position.index, siblings.length);
  if (position.after === null) return 0;
  const at = siblings.findIndex((s) => s.id === position.after);
  return at === -1 ? siblings.length : at + 1;
}

// ---------------------------------------------------------------------------------------------
// assign

/**
 * Assigns or unassigns (`null`) a task. Either way the assignment counts as done by hand
 * (`assignee_overridden`), so a later change of the event's duty holder leaves it alone. The new
 * assignee gets an `assigned` notification, unless they did it themselves.
 */
export async function assignTask(
  actor: Actor,
  taskId: string,
  staffMemberId: string | null,
): Promise<TaskChange & { from: string | null; to: string | null; toName: string | null }> {
  need(actor, "assign");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const person = staffMemberId === null ? null : await activeStaff(tx, staffMemberId);
    const from = row.assigneeId;
    const to = person?.id ?? null;
    if (from === to)
      return { changed: false, auditId: null, from, to, toName: person?.name ?? null };

    const before = stateOf(row);
    const after = { ...before, assigneeId: to, assigneeOverridden: true };
    const diff = stateDiff(before, after);
    await tx
      .update(task)
      .set({ assigneeId: to, assigneeOverridden: true })
      .where(eq(task.id, row.id));
    const fromName = from
      ? ((
          await tx
            .select({ name: staffMember.displayName })
            .from(staffMember)
            .where(eq(staffMember.id, from))
        )[0]?.name ?? null)
      : null;
    const auditId = await writeAudit(tx, actor, "task.assign", row.id, {
      before: diff.before,
      after: diff.after,
      fromName,
      toName: person?.name ?? null,
    });
    if (person && person.id !== actor.staffMemberId) {
      const text = assignedText(
        { title: row.title, eventName: await contextNameOf(tx, row) },
        actor.displayName,
      );
      await insertNotifications(tx, [
        {
          recipientStaffMemberId: person.id,
          reason: "assigned",
          subjectType: "task",
          subjectId: row.id,
          title: text.title,
          body: text.body,
          link: taskLink(row.id, row.eventId),
          dedupeKey: assignedKey(row.id, auditId),
        },
      ]);
    }
    return { changed: true, auditId, from, to, toName: person?.name ?? null };
  });
}

const assignedKey = (taskId: string, auditId: string) => `task:${taskId}:assigned:${auditId}`;

// ---------------------------------------------------------------------------------------------
// snooze

/**
 * Snoozes ("Zurückstellen") an open task until `until` (`YYYY-MM-DD`, Berlin, after today): it drops out of
 * the due lists, KPIs, reminders and the digest and is back on that date. The due date is not touched.
 * Snoozing an already snoozed task moves the date.
 */
export async function snoozeTask(
  actor: Actor,
  taskId: string,
  until: string,
  at?: TaskClock,
): Promise<TaskChange & { until: string }> {
  need(actor, "write");
  const { today } = clock(at);
  if (!isValidSnoozeDate(until, today)) throw new TaskInputError("invalid_input");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (!isOpenStatus(row.status)) throw new TaskInputError("invalid_state");
    if (row.snoozedUntil === until) return { changed: false, auditId: null, until };
    const before = stateOf(row);
    const after = { ...before, snoozedUntil: until };
    const diff = stateDiff(before, after);
    await tx.update(task).set({ snoozedUntil: until }).where(eq(task.id, row.id));
    const auditId = await writeAudit(tx, actor, "task.snooze", row.id, {
      until,
      before: diff.before,
      after: diff.after,
    });
    return { changed: true, auditId, until };
  });
}

/** Ends the snooze early ("Zurückstellung aufheben"). */
export async function unsnoozeTask(actor: Actor, taskId: string): Promise<TaskChange> {
  need(actor, "write");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.snoozedUntil === null) return { changed: false, auditId: null };
    const before = stateOf(row);
    const after = { ...before, snoozedUntil: null };
    const diff = stateDiff(before, after);
    await tx.update(task).set({ snoozedUntil: null }).where(eq(task.id, row.id));
    const auditId = await writeAudit(tx, actor, "task.unsnooze", row.id, {
      before: diff.before,
      after: diff.after,
    });
    return { changed: true, auditId };
  });
}

// ---------------------------------------------------------------------------------------------
// undo

const UNDOABLE = [
  "task.move",
  "task.assign",
  "task.status",
  "task.snooze",
  "task.unsnooze",
  "task.delete",
  "task.restore",
  "task.parent",
];

/** Subtasks a delete cancelled (and a restore reopened) with their parent: id and the status before. */
type SubtaskChange = { id: string; from: TaskStatusKey };

/**
 * Undo toast: reverts one of the actor's own moves, assignments or status changes, but only while the
 * task still has the values that change produced (nobody changed it since; otherwise `conflict`).
 * Works from the audit entry, so the client cannot ask for arbitrary values.
 */
export async function undoTaskChange(
  actor: Actor,
  auditId: string,
): Promise<{ taskId: string; action: string }> {
  need(actor, "write");
  checkId(auditId, "not_undoable");
  return db.transaction((tx) => undoEntry(tx, actor, auditId));
}

/**
 * Undo toast of a bulk change (cleanup): all entries are reverted in one transaction, or none. Last change first,
 * so a parent the cleanup skipped after its subtasks is open again before they are (ADR 0021).
 */
export async function undoTaskChanges(
  actor: Actor,
  auditIds: string[],
): Promise<{ undone: number }> {
  need(actor, "write");
  for (const id of auditIds) checkId(id, "not_undoable");
  return db.transaction(async (tx) => {
    for (const id of [...auditIds].reverse()) await undoEntry(tx, actor, id);
    return { undone: auditIds.length };
  });
}

async function undoEntry(
  tx: Tx,
  actor: Actor,
  auditId: string,
): Promise<{ taskId: string; action: string }> {
  const [entry] = await tx
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.id, auditId),
        eq(auditLog.entityType, "task"),
        eq(auditLog.actorId, actor.id),
        inArray(auditLog.action, UNDOABLE),
      ),
    );
  const diff = entry?.diff as {
    before?: Partial<TaskState>;
    after?: Partial<TaskState>;
    subtasks?: SubtaskChange[];
    permitFiled?: PermitFiled;
  } | null;
  if (!entry?.entityId || !diff?.before || !diff.after) throw new TaskInputError("not_undoable");
  if ("assigneeId" in diff.before) need(actor, "assign");
  // Undoing a delete brings the task back, undoing a restore deletes it again: both are deleting rights.
  if (entry.action === "task.delete" || entry.action === "task.restore") need(actor, "delete");

  const row = await loadTask(tx, actor, entry.entityId);
  const current = stateOf(row);
  const expected = diff.after;
  for (const key of Object.keys(expected) as StateKey[]) {
    if (current[key] !== expected[key]) throw new TaskInputError("conflict");
  }
  // A person who has been deactivated since cannot be put back.
  if (diff.before.assigneeId) await activeStaff(tx, diff.before.assigneeId);
  await assertUndoKeepsTree(tx, row, diff.before);

  await tx.update(task).set(columnsOf(diff.before)).where(eq(task.id, row.id));
  // A delete took the open subtasks with it, a restore brought them back: undo does the reverse.
  if (entry.action === "task.delete") await reopenSubtasks(tx, row.id, diff.subtasks ?? []);
  if (entry.action === "task.restore") await cancelSubtasks(tx, row.id, diff.subtasks ?? []);
  // Marking the task done filed its permit (SAI8): undo takes that back too.
  if (diff.permitFiled) await unfileOwnPermit(tx, actor, row.id, diff.permitFiled);
  if (entry.action === "task.assign") {
    // the person was told "assigned"; take that back while they have not read it
    await tx
      .delete(notification)
      .where(
        and(
          eq(notification.dedupeKey, assignedKey(row.id, entry.id)),
          eq(notification.state, "unread"),
        ),
      );
  }
  await writeAudit(tx, actor, "task.undo", row.id, {
    of: entry.id,
    ofAction: entry.action,
    before: diff.after,
    after: diff.before,
  });
  return { taskId: row.id, action: entry.action };
}

/**
 * Undo must not break the subtask rules that hold since: putting a task back under a parent needs that nesting to
 * be allowed now, reopening a subtask needs an open parent, and finishing a parent again needs its subtasks done.
 */
async function assertUndoKeepsTree(tx: Tx, row: TaskRow, before: Partial<TaskState>) {
  const parentId = "parentTaskId" in before ? (before.parentTaskId ?? null) : row.parentTaskId;
  const status = before.status ?? row.status;
  if ("parentTaskId" in before && parentId !== null) {
    const parent = await lockedParent(tx, parentId);
    if (!parent || (await nestingProblemOf(tx, row, status, parent)) !== null)
      throw new TaskInputError("conflict");
  } else if (before.status && isOpenStatus(status) && parentId !== null) {
    const [parent] = await tx
      .select({ status: task.status })
      .from(task)
      .where(eq(task.id, parentId));
    if (parent && !isOpenStatus(parent.status)) throw new TaskInputError("conflict");
  }
  if (before.status === "done" && (await openSubtaskCount(tx, row.id)) > 0)
    throw new TaskInputError("conflict");
}

// ---------------------------------------------------------------------------------------------
// subtasks (ADR 0021)

type ParentRow = Pick<
  TaskRow,
  "id" | "title" | "eventId" | "parentTaskId" | "status" | "checklistId" | "phase" | "category"
>;

/** The parent row, locked (no scope check: the caller checked the task and the nesting rules decide). */
async function lockedParent(tx: Tx, parentId: string): Promise<ParentRow | null> {
  const [parent] = await tx
    .select({
      id: task.id,
      title: task.title,
      eventId: task.eventId,
      parentTaskId: task.parentTaskId,
      status: task.status,
      checklistId: task.checklistId,
      phase: task.phase,
      category: task.category,
    })
    .from(task)
    .where(eq(task.id, parentId))
    .for("update");
  return parent ?? null;
}

async function nestingProblemOf(
  tx: Tx,
  row: Pick<TaskRow, "id" | "eventId">,
  status: TaskStatusKey,
  parent: ParentRow,
): Promise<NestingProblem | null> {
  const [child] = await tx
    .select({ id: task.id })
    .from(task)
    .where(eq(task.parentTaskId, row.id))
    .limit(1);
  return nestingProblem({
    taskId: row.id,
    taskEventId: row.eventId,
    taskHasSubtasks: child !== undefined,
    taskOpen: isOpenStatus(status),
    parent,
  });
}

/** A parent the actor can see, locked; `invalid_parent` ("not_found") otherwise. */
async function visibleParent(tx: Tx, actor: Actor, parentId: string): Promise<ParentRow> {
  checkId(parentId, "invalid_parent");
  const [visible] = await tx
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.id, parentId), visibleTasks(actor)));
  const parent = visible ? await lockedParent(tx, parentId) : null;
  if (!parent) throw new TaskInputError("invalid_parent", ["not_found"]);
  return parent;
}

/**
 * "Unteraufgabe von…" / "Aus Hauptaufgabe lösen" and the drag in the Checkliste (ADR 0021): the one path that
 * nests a task under another (`parentId`) or lifts it out (`null`). One level only, inside one event, never under
 * a deleted or finished parent while the task is open (`nestingProblem`; `invalid_parent` with the problem as
 * detail). The parent must be visible to the actor too. Audited as `task.parent`, undoable.
 */
export async function setTaskParent(
  actor: Actor,
  taskId: string,
  parentId: string | null,
): Promise<TaskChange & { parentTitle: string | null }> {
  need(actor, "write");
  if (parentId !== null) checkId(parentId, "invalid_parent");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    if (row.parentTaskId === parentId) return { changed: false, auditId: null, parentTitle: null };
    let parentTitle: string | null = null;
    if (parentId !== null) {
      const parent = await visibleParent(tx, actor, parentId);
      const problem = await nestingProblemOf(tx, row, row.status, parent);
      if (problem) throw new TaskInputError("invalid_parent", [problem]);
      parentTitle = parent.title;
    }
    const before = stateOf(row);
    const after: TaskState = { ...before, parentTaskId: parentId };
    await tx.update(task).set({ parentTaskId: parentId }).where(eq(task.id, row.id));
    const fromTitle = row.parentTaskId
      ? ((await tx.select({ title: task.title }).from(task).where(eq(task.id, row.parentTaskId)))[0]
          ?.title ?? null)
      : null;
    const auditId = await writeAudit(tx, actor, "task.parent", row.id, {
      ...stateDiff(before, after),
      fromTitle,
      toTitle: parentTitle,
    });
    return { changed: true, auditId, parentTitle };
  });
}

/** Cancels the open subtasks of a deleted parent; returns them with their previous status (for the audit). */
async function cancelOpenSubtasks(tx: Tx, parentId: string): Promise<SubtaskChange[]> {
  const open = await tx
    .select({ id: task.id, from: task.status })
    .from(task)
    .where(and(eq(task.parentTaskId, parentId), inArray(task.status, [...OPEN_STATUSES])))
    .orderBy(task.id)
    .for("update");
  if (open.length > 0)
    await tx
      .update(task)
      .set({ status: "cancelled" })
      .where(
        inArray(
          task.id,
          open.map((o) => o.id),
        ),
      );
  return open;
}

/** Puts recorded subtasks back to their status, those still cancelled and still under this parent. */
async function reopenSubtasks(
  tx: Tx,
  parentId: string,
  subtasks: SubtaskChange[],
): Promise<SubtaskChange[]> {
  const reopened: SubtaskChange[] = [];
  for (const s of subtasks) {
    if (!isUuid(s.id) || !isOpenStatus(s.from)) continue;
    const [row] = await tx
      .update(task)
      .set({ status: s.from })
      .where(and(eq(task.id, s.id), eq(task.parentTaskId, parentId), eq(task.status, "cancelled")))
      .returning({ id: task.id });
    if (row) reopened.push(s);
  }
  return reopened;
}

/** Cancels recorded subtasks again (undo of a restore), those still open and under this parent. */
async function cancelSubtasks(tx: Tx, parentId: string, subtasks: SubtaskChange[]) {
  const ids = subtasks.map((s) => s.id).filter((id) => isUuid(id));
  if (ids.length === 0) return;
  await tx
    .update(task)
    .set({ status: "cancelled" })
    .where(
      and(
        inArray(task.id, ids),
        eq(task.parentTaskId, parentId),
        inArray(task.status, [...OPEN_STATUSES]),
      ),
    );
}

// ---------------------------------------------------------------------------------------------
// delete and restore (user test 2, UT2-13)

/**
 * "Löschen": the task goes to status `cancelled`, which every list, count and job already leaves out. Nothing
 * else changes, so the undo toast (through the `task.delete` audit entry) and "Wiederherstellen" in the Verlauf
 * bring it back exactly as it was. Owner, manager and staff may delete (`task:delete`); field users can't.
 */
export async function deleteTask(actor: Actor, taskId: string): Promise<TaskChange> {
  need(actor, "delete");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const before = stateOf(row);
    const after: TaskState = { ...before, status: "cancelled" };
    await tx.update(task).set({ status: "cancelled" }).where(eq(task.id, row.id));
    // Its open subtasks go with it (ADR 0021); finished ones stay as they are.
    const subtasks = await cancelOpenSubtasks(tx, row.id);
    const auditId = await writeAudit(tx, actor, "task.delete", row.id, {
      ...stateDiff(before, after),
      title: row.title,
      ...(subtasks.length > 0 ? { subtasks } : {}),
    });
    return { changed: true, auditId };
  });
}

/**
 * "Wiederherstellen" of a deleted task: back to the status it had before its newest `task.delete`
 * (`todo` when there is none, e.g. a task cancelled with its event). Audited as `task.restore`, undoable.
 */
export async function restoreTask(actor: Actor, taskId: string): Promise<TaskChange> {
  need(actor, "delete");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status !== "cancelled") throw new TaskInputError("invalid_state");
    // A subtask comes back only under a parent that is there.
    if (row.parentTaskId) {
      const [parent] = await tx
        .select({ status: task.status })
        .from(task)
        .where(eq(task.id, row.parentTaskId));
      if (parent?.status === "cancelled")
        throw new TaskInputError("invalid_parent", ["parent_cancelled"]);
    }
    const [deleted] = await tx
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.entityType, "task"),
          eq(auditLog.entityId, row.id),
          eq(auditLog.action, "task.delete"),
        ),
      )
      .orderBy(sql`${auditLog.at} desc, ${auditLog.id} desc`)
      .limit(1);
    const deletedDiff = deleted?.diff as {
      before?: { status?: TaskStatusKey };
      subtasks?: SubtaskChange[];
    } | null;
    const previous = deletedDiff?.before?.status;
    const status: TaskStatusKey =
      previous && TASK_STATUSES.includes(previous) && previous !== "cancelled" ? previous : "todo";
    const before = stateOf(row);
    const after: TaskState = { ...before, status };
    await tx.update(task).set({ status }).where(eq(task.id, row.id));
    // The subtasks the delete took with it come back too (a finished parent keeps none open).
    const subtasks = isOpenStatus(status)
      ? await reopenSubtasks(tx, row.id, deletedDiff?.subtasks ?? [])
      : [];
    const auditId = await writeAudit(tx, actor, "task.restore", row.id, {
      ...stateDiff(before, after),
      title: row.title,
      ...(subtasks.length > 0 ? { subtasks } : {}),
    });
    return { changed: true, auditId };
  });
}

// ---------------------------------------------------------------------------------------------
// cleanup of past markets

/**
 * "Aufräumen": skips the leftovers of past markets (last day more than 7 days ago, already due or undated,
 * `isPastMarketLeftover`) in one
 * transaction. `eventIds` limits it to those markets (a market that is not past, or other open tasks, are
 * never touched); omitted = every past market. One `task.status` audit entry per task, so each is
 * undoable; the returned `auditIds` feed {@link undoTaskChanges} (the undo toast).
 */
export async function skipPastEventTasks(
  actor: Actor,
  eventIds?: string[],
  at?: TaskClock,
): Promise<{ skipped: number; auditIds: string[] }> {
  need(actor, "write");
  const { now, today } = clock(at);
  if (eventIds) for (const id of eventIds) checkId(id, "invalid_event");
  if (eventIds && eventIds.length === 0) return { skipped: 0, auditIds: [] };
  return db.transaction(async (tx) => {
    const ids = await tx
      .select({ id: task.id })
      .from(task)
      .innerJoin(event, eq(event.id, task.eventId))
      .where(
        and(
          deadlineScope(actor),
          inArray(task.status, [...OPEN_STATUSES]),
          lt(event.endsOn, pastEventCutoff(today)),
          // Only leftovers: follow-up work due today or later stays open (`isPastMarketLeftover`).
          or(isNull(task.dueAt), lt(task.dueAt, resolveRelativeDue(today, 0, "00:00"))),
          eventIds ? inArray(task.eventId, eventIds) : undefined,
        ),
      );
    // The subtasks of a skipped task are left over as well (one audit entry each, so each is undoable); a
    // subtask on its own (somebody's own item) is skipped as listed. Subtasks go first: their parent follows.
    const listed = new Set(ids.map((r) => r.id));
    const subtasks =
      ids.length === 0
        ? []
        : await tx
            .select({ id: task.id })
            .from(task)
            .where(
              and(
                inArray(task.parentTaskId, [...listed]),
                inArray(task.status, [...OPEN_STATUSES]),
              ),
            );
    const order = [...subtasks.filter((r) => !listed.has(r.id)), ...ids];
    const auditIds: string[] = [];
    let skipped = 0;
    for (const { id } of order) {
      // Lock each task and look again: it may have been finished or skipped since the list was read.
      const row = await loadTask(tx, actor, id);
      if (!isOpenStatus(row.status)) continue;
      if (listed.has(row.id)) skipped += 1;
      const before = stateOf(row);
      const { patch } = await statusPatch(
        tx,
        actor,
        row,
        "skipped",
        { reason: PAST_EVENT_SKIP_REASON },
        now,
      );
      const diff = stateDiff(before, { ...before, ...patch });
      await tx.update(task).set(columnsOf(patch)).where(eq(task.id, row.id));
      auditIds.push(
        await writeAudit(tx, actor, "task.status", row.id, {
          from: row.status,
          to: "skipped",
          before: diff.before,
          after: diff.after,
          cleanup: "past_event",
        }),
      );
    }
    return { skipped, auditIds };
  });
}

// ---------------------------------------------------------------------------------------------
// notify setting ("Benachrichtigung senden an"): stored on the task, nothing is sent yet

/** `at` is an ISO instant (only with timing `custom`). */
export type NotifyInput = {
  channels: NotifyChannel[];
  timing: NotifyTiming | null;
  at: string | null;
};

const NO_NOTIFY: NotifyInput = { channels: [], timing: null, at: null };

/** The setting as saved on a task row, in the shape the audit diff and the patch use. */
function notifyOf(row: Pick<TaskRow, "notifyChannels" | "notifyTiming" | "notifyAt">): NotifyInput {
  return {
    channels: NOTIFY_CHANNELS.filter((c) => row.notifyChannels.includes(c)),
    timing: row.notifyTiming,
    at: row.notifyAt ? row.notifyAt.toISOString() : null,
  };
}

/** Validates the shape and normalizes it: channels deduplicated in fixed order, no channels = no timing. */
function cleanNotify(input: NotifyInput | undefined): NotifyInput {
  if (input === undefined) return NO_NOTIFY;
  if (!input || typeof input !== "object" || !Array.isArray(input.channels))
    throw new TaskInputError("invalid_input");
  if (input.channels.some((c) => !NOTIFY_CHANNELS.includes(c)))
    throw new TaskInputError("invalid_input");
  const channels = NOTIFY_CHANNELS.filter((c) => input.channels.includes(c));
  if (channels.length === 0) return NO_NOTIFY;
  const timing = input.timing ?? null;
  if (timing !== null && !NOTIFY_TIMINGS.includes(timing))
    throw new TaskInputError("invalid_input");
  let at: string | null = null;
  if (input.at != null) {
    const instant = typeof input.at === "string" ? new Date(input.at) : null;
    if (!instant || Number.isNaN(instant.getTime())) throw new TaskInputError("invalid_input");
    at = instant.toISOString();
  }
  return { channels, timing, at };
}

/** Rejects a setting that does not fit the task (relative timing without a due date, custom without a date, ...). */
function assertNotifyFits(notify: NotifyInput, hasDue: boolean) {
  const problem = checkNotifySetting(
    {
      channels: notify.channels,
      timing: notify.timing,
      at: notify.at ? new Date(notify.at) : null,
    },
    hasDue,
  );
  if (problem) throw new TaskInputError("invalid_notify");
}

const sameNotify = (a: NotifyInput, b: NotifyInput) =>
  a.timing === b.timing &&
  a.at === b.at &&
  a.channels.length === b.channels.length &&
  a.channels.every((c, i) => c === b.channels[i]);

// ---------------------------------------------------------------------------------------------
// edit

/** Names of contacts (for the audit entry) and whether each is live; ids that are no uuid count as unknown. */
async function contactNames(
  tx: Tx,
  ids: (string | null)[],
): Promise<Map<string, { name: string; live: boolean }>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null && isUuid(id)))];
  if (wanted.length === 0) return new Map();
  const rows = await tx
    .select({ id: contact.id, name: contact.name, archivedAt: contact.archivedAt })
    .from(contact)
    .where(inArray(contact.id, wanted));
  return new Map(rows.map((r) => [r.id, { name: r.name, live: r.archivedAt === null }]));
}

export type TaskPatch = {
  title?: string;
  description?: string | null;
  estimateMinutes?: number;
  /** Kernaufgabe flag (a task every market needs). */
  isKey?: boolean;
  /** Evidence the task asks for before "Erledigt" (a photo / an attachment on the task). */
  requiresPhoto?: boolean;
  requiresAttachment?: boolean;
  /** `YYYY-MM-DD`, or null to clear. Editing it pins the date against anchor shifts. */
  dueOn?: string | null;
  /** "Benachrichtigung senden an": channels and when. No channels clears the timing. */
  notify?: NotifyInput;
  /**
   * The contact the task is about (Fahrplan R24), null to remove it. Needs `contact` read; a new one must be a live
   * contact. Not a content edit: it leaves `customized` alone (propagation never touches the contact).
   */
  contactId?: string | null;
  /**
   * Undo of a due-date edit: puts back the flags the edit set, so a date that followed the event date
   * keeps following it. Only honoured together with a `dueOn` change.
   */
  restoreFlags?: { dueOverridden: boolean; customized: boolean };
};

/**
 * Title, description, estimate, Kernaufgabe flag, due date and notify setting. Marks the task as customized
 * (except for a notify-only change) and the due date as set by hand.
 */
export async function updateTask(
  actor: Actor,
  taskId: string,
  patch: TaskPatch,
): Promise<{ changed: boolean; fields: string[] }> {
  need(actor, "write");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status === "cancelled") throw new TaskInputError("invalid_state");
    const set: Partial<typeof task.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};

    if (patch.title !== undefined) {
      const title = cleanTitle(patch.title);
      if (title !== row.title) {
        set.title = title;
        before.title = row.title;
        after.title = title;
      }
    }
    if (patch.description !== undefined) {
      const description = cleanText(patch.description);
      if (description !== row.description) {
        set.description = description;
        before.description = row.description;
        after.description = description;
      }
    }
    if (patch.estimateMinutes !== undefined) {
      const minutes = cleanEstimate(patch.estimateMinutes);
      if (minutes !== row.estimateMinutes) {
        set.estimateMinutes = minutes;
        before.estimateMinutes = row.estimateMinutes;
        after.estimateMinutes = minutes;
      }
    }
    if (patch.isKey !== undefined) {
      if (typeof patch.isKey !== "boolean") throw new TaskInputError("invalid_input");
      if (patch.isKey !== row.isKey) {
        set.isKey = patch.isKey;
        before.isKey = row.isKey;
        after.isKey = patch.isKey;
      }
    }
    for (const key of ["requiresPhoto", "requiresAttachment"] as const) {
      const value = patch[key];
      if (value === undefined) continue;
      if (typeof value !== "boolean") throw new TaskInputError("invalid_input");
      if (value !== row[key]) {
        set[key] = value;
        before[key] = row[key];
        after[key] = value;
      }
    }
    if (patch.dueOn !== undefined) {
      if (patch.dueOn !== null && !isIsoDate(patch.dueOn))
        throw new TaskInputError("invalid_input");
      const was = row.dueAt ? businessDate(row.dueAt) : null;
      if (patch.dueOn !== was) {
        set.dueAt = patch.dueOn === null ? null : dueAtForDate(patch.dueOn, row.dueAt);
        set.dueOverridden = true;
        before.dueOn = was;
        after.dueOn = patch.dueOn;
      }
    }
    if (patch.notify !== undefined) {
      const notify = cleanNotify(patch.notify);
      const was = notifyOf(row);
      if (!sameNotify(notify, was)) {
        set.notifyChannels = notify.channels;
        set.notifyTiming = notify.timing;
        set.notifyAt = notify.at ? new Date(notify.at) : null;
        // The recipient is whoever sets it (decision 2026-11-04); none without channels.
        set.notifyUserId = notify.channels.length > 0 ? actor.id : null;
        before.notify = { ...was, userId: row.notifyUserId };
        after.notify = { ...notify, userId: set.notifyUserId };
      }
    }
    if (patch.contactId !== undefined) {
      // Contact data is the office's (field users have no `contact` read): they can't link one either.
      if (!can(actor.role, "contact", "read")) forbidden();
      const next = patch.contactId || null;
      if (next !== row.contactId) {
        const names = await contactNames(tx, [row.contactId, next]);
        if (next !== null && !names.get(next)?.live) throw new TaskInputError("invalid_contact");
        set.contactId = next;
        before.contactId = row.contactId;
        after.contactId = next;
        before.contactName = row.contactId ? (names.get(row.contactId)?.name ?? null) : null;
        after.contactName = next ? (names.get(next)?.name ?? null) : null;
      }
    }
    // The moment is computed from the due date, so a relative timing cannot outlive it.
    if ("notify" in after || "dueOn" in after) {
      const hasDue = "dueOn" in after ? after.dueOn !== null : row.dueAt !== null;
      assertNotifyFits("notify" in after ? cleanNotify(patch.notify) : notifyOf(row), hasDue);
    }

    const fields = Object.keys(after).filter((f) => f !== "contactName");
    if (fields.length === 0) return { changed: false, fields };
    // The notification preference and the contact are no content edits: changing only them leaves `customized`
    // alone, so template propagation still updates the task.
    if (fields.some((f) => f !== "notify" && f !== "contactId")) set.customized = true;
    const restore = patch.restoreFlags;
    if (restore && "dueOn" in after) {
      if (typeof restore.dueOverridden !== "boolean" || typeof restore.customized !== "boolean")
        throw new TaskInputError("invalid_input");
      set.dueOverridden = restore.dueOverridden;
      set.customized = restore.customized;
    }
    await tx.update(task).set(set).where(eq(task.id, row.id));
    await writeAudit(tx, actor, "task.update", row.id, { before, after });
    return { changed: true, fields };
  });
}

/** How the team felt about the estimate once the task is done (feeds better estimates later). */
export async function setEffortFeedback(
  actor: Actor,
  taskId: string,
  feedback: EffortFeedback | null,
): Promise<{ changed: boolean }> {
  need(actor, "write");
  if (feedback !== null && !["as_planned", "longer", "shorter"].includes(feedback))
    throw new TaskInputError("invalid_input");
  return db.transaction(async (tx) => {
    const row = await loadTask(tx, actor, taskId);
    if (row.status !== "done") throw new TaskInputError("invalid_state");
    if (row.effortFeedback === feedback) return { changed: false };
    await tx.update(task).set({ effortFeedback: feedback }).where(eq(task.id, row.id));
    await writeAudit(tx, actor, "task.effort", row.id, {
      before: { effortFeedback: row.effortFeedback },
      after: { effortFeedback: feedback },
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------------------------------------
// create

export type NewTask = {
  title: string;
  /** Null / omitted: a task without an event (office, company). */
  eventId?: string | null;
  description?: string | null;
  dueOn?: string | null;
  estimateMinutes?: number;
  category?: TaskCategory;
  priority?: TaskPriority;
  /** Needs the `assign` permission. */
  assigneeId?: string | null;
  /** "Benachrichtigung senden an" (default: nobody). Relative timings need `dueOn`. */
  notify?: NotifyInput;
  /**
   * "Unteraufgabe hinzufügen" (ADR 0021): the new task becomes a subtask of this one. It takes the parent's
   * event (an `eventId` that differs is `invalid_parent`), checklist, phase and category (unless given).
   */
  parentId?: string | null;
};

/** A task made by hand (`source = manual`), on an event or without one, or as a subtask of another. */
export async function createTask(actor: Actor, input: NewTask): Promise<{ id: string }> {
  need(actor, "write");
  const title = cleanTitle(input.title);
  const description = cleanText(input.description);
  const estimate = cleanEstimate(input.estimateMinutes ?? 0);
  if (input.dueOn != null && !isIsoDate(input.dueOn)) throw new TaskInputError("invalid_input");
  if (input.category && !task.category.enumValues.includes(input.category))
    throw new TaskInputError("invalid_input");
  if (input.priority && !task.priority.enumValues.includes(input.priority))
    throw new TaskInputError("invalid_input");
  if (input.assigneeId) need(actor, "assign");
  const notify = cleanNotify(input.notify);
  assertNotifyFits(notify, input.dueOn != null);

  return db.transaction(async (tx) => {
    let eventId = input.eventId ?? null;
    let parent: ParentRow | null = null;
    if (input.parentId) {
      parent = await visibleParent(tx, actor, input.parentId);
      if (input.eventId === undefined) eventId = parent.eventId;
      const problem = nestingProblem({
        taskId: "",
        taskEventId: eventId,
        taskHasSubtasks: false,
        taskOpen: true,
        parent,
      });
      if (problem) throw new TaskInputError("invalid_parent", [problem]);
    }
    let eventName: string | null = null;
    if (eventId) {
      checkId(eventId, "invalid_event");
      const [found] = await tx
        .select({ name: event.name })
        .from(event)
        .where(and(eq(event.id, eventId), isNull(event.archivedAt)));
      if (!found) throw new TaskInputError("invalid_event");
      // Field users: only events they work at.
      if (actor.role === "field") {
        const [duty] = actor.staffMemberId
          ? await tx
              .select({ one: eventDuty.eventId })
              .from(eventDuty)
              .where(
                and(
                  eq(eventDuty.eventId, eventId),
                  eq(eventDuty.staffMemberId, actor.staffMemberId),
                ),
              )
          : [];
        if (!duty) throw new TaskInputError("invalid_event");
      }
      eventName = found.name;
    } else if (actor.role === "field" && !actor.staffMemberId) {
      throw new TaskInputError("invalid_event");
    }
    const person = input.assigneeId ? await activeStaff(tx, input.assigneeId) : null;

    const [created] = await tx
      .insert(task)
      .values({
        eventId,
        parentTaskId: parent?.id ?? null,
        checklistId: parent?.checklistId ?? null,
        phase: parent?.phase ?? null,
        source: "manual",
        title,
        description,
        category: input.category ?? parent?.category ?? "general",
        priority: input.priority ?? "normal",
        estimateMinutes: estimate,
        dueAt: input.dueOn ? dueAtForDate(input.dueOn, null) : null,
        dueOverridden: input.dueOn != null,
        assigneeId: person?.id ?? null,
        assigneeOverridden: person !== null,
        customized: false,
        notifyChannels: notify.channels,
        notifyTiming: notify.timing,
        notifyAt: notify.at ? new Date(notify.at) : null,
        notifyUserId: notify.channels.length > 0 ? actor.id : null,
      })
      .returning({ id: task.id });
    if (!created) throw new Error("task missing");
    const auditId = await writeAudit(tx, actor, "task.create", created.id, {
      title,
      eventId,
      ...(parent ? { parentTaskId: parent.id, parentTitle: parent.title } : {}),
      dueOn: input.dueOn ?? null,
      estimateMinutes: estimate,
      assigneeId: person?.id ?? null,
      notify: { ...notify, userId: notify.channels.length > 0 ? actor.id : null },
    });
    if (person && person.id !== actor.staffMemberId) {
      const text = assignedText({ title, eventName }, actor.displayName);
      await insertNotifications(tx, [
        {
          recipientStaffMemberId: person.id,
          reason: "assigned",
          subjectType: "task",
          subjectId: created.id,
          title: text.title,
          body: text.body,
          link: taskLink(created.id, eventId),
          dedupeKey: assignedKey(created.id, auditId),
        },
      ]);
    }
    return created;
  });
}
