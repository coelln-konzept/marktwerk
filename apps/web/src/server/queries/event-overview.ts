import "server-only";
import {
  businessDate,
  CLOSED_TASK_STATUSES,
  can,
  type EventCountdown,
  eventCountdown,
  type KeyTaskRow,
  keyTasks,
  type MissingTask,
  missingPermits,
  missingTasks,
  type OverviewPermit,
  type OverviewTask,
  type PermitProgress,
  permitProgress,
  resolveRelativeDue,
  type TaskProgress,
  taskProgress,
} from "@marktwerk/core";
import { isTopLevel, subtaskAggregates } from "@marktwerk/db";
import { task } from "@marktwerk/db/schema";
import { and, count, eq, ne, notInArray } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";
import { visibleTasks } from "../task-scope";
import { permitHorizonDays, permitsForEvents } from "./permits";
import { ownDueTimeReader } from "./settings";

export type EventOverview = {
  countdown: EventCountdown;
  /** Null when the actor may not read tasks. */
  tasks: {
    progress: TaskProgress;
    missing: MissingTask[];
    key: KeyTaskRow[];
  } | null;
  /** Null when the actor may not read permits. */
  permits: {
    progress: PermitProgress;
    missing: OverviewPermit[];
  } | null;
};

/**
 * Open tasks of the event, subtasks included: exactly the ones a cancellation would close (named in the
 * "Absagen" dialog, UX-049). Only for actors who may change the event status.
 */
export async function countOpenEventTasks(actor: Actor, eventId: string): Promise<number> {
  if (!can(actor.role, "event", "write")) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(task)
    .where(and(eq(task.eventId, eventId), notInArray(task.status, [...CLOSED_TASK_STATUSES])));
  return row?.n ?? 0;
}

/**
 * Everything the event's Überblick needs in one go: the status line numbers, "Was fehlt" (tasks and
 * permits), the Kernaufgaben checklist. The selection rules are pure and live in `@marktwerk/core`
 * (`events/overview.ts`); this only loads the event's tasks (within the actor's row scope) and permits.
 */
export async function getEventOverview(
  actor: Actor,
  event: {
    id: string;
    presetId?: string | null;
    season?: number;
    startsOn: string;
    endsOn: string;
  },
  today: string,
): Promise<EventOverview> {
  const [taskRows, permitMap, horizonDays, timeOf] = await Promise.all([
    can(actor.role, "task", "read")
      ? db
          .select({
            id: task.id,
            title: task.title,
            status: task.status,
            dueAt: task.dueAt,
            isKey: task.isKey,
            snoozedUntil: task.snoozedUntil,
            boardSort: task.boardSort,
            ...subtaskAggregates(today, resolveRelativeDue(today, 0, "00:00")),
          })
          .from(task)
          .where(
            and(
              visibleTasks(actor),
              // Top-level tasks with their subtask progress (ADR 0021).
              isTopLevel(),
              eq(task.eventId, event.id),
              ne(task.status, "cancelled"),
            ),
          )
      : null,
    can(actor.role, "permit", "read") ? permitsForEvents([event], today) : null,
    permitHorizonDays(),
    ownDueTimeReader(),
  ]);
  const permitRows = permitMap ? (permitMap.get(event.id) ?? []) : null;

  const tasks: OverviewTask[] | null =
    taskRows?.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      dueOn: r.dueAt ? businessDate(r.dueAt) : null,
      dueTime: timeOf(r.dueAt),
      isKey: r.isKey,
      snoozedUntil: r.snoozedUntil,
      boardSort: r.boardSort,
      subtasksDone: r.subtasksDone,
      subtasksTotal: r.subtasksTotal,
      subtasksOverdue: r.subtasksOverdue,
      openSubtasks: r.subtasksOpen,
    })) ?? null;

  return {
    countdown: eventCountdown(event, today),
    tasks: tasks && {
      progress: taskProgress(tasks),
      missing: missingTasks(tasks, today),
      key: keyTasks(tasks, today),
    },
    permits: permitRows && {
      progress: permitProgress(permitRows, event.startsOn, today, event.endsOn),
      missing: missingPermits(permitRows, event.startsOn, today, event.endsOn, horizonDays),
    },
  };
}
