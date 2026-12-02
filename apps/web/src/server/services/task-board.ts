import "server-only";
import {
  assignedText,
  BOARD_COLUMNS,
  type BoardColumn,
  boardColumnFor,
  businessDate,
  compareCards,
  derivedColumn,
  isOpenStatus,
  isValidSnoozeDate,
  sortBetween,
  taskLink,
} from "@marktwerk/core";
import { insertNotifications } from "@marktwerk/db";
import { staffMember, task } from "@marktwerk/db/schema";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import { visibleTasks } from "../task-scope";
import { fileOwnPermit, parentReadyAfter, statusPatch } from "./task-status";
import {
  activeStaff,
  assignedKey,
  checkId,
  clock,
  columnsOf,
  contextNameOf,
  loadTask,
  need,
  type ParentReady,
  stateDiff,
  stateOf,
  type TaskChange,
  type TaskClock,
  TaskInputError,
  type TaskState,
  type Tx,
  writeAudit,
} from "./tasks";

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
