"use client";

import { isFinishedStatus, subtaskProgress, type TaskStatusKey } from "@marktwerk/core";
import { useTranslations } from "next-intl";
import { useMemo, useOptimistic, useState } from "react";
import { SnoozeDialog } from "@/components/task/snooze";
import type { BoardTask, StaffOption } from "@/server/queries/tasks";
import { AblaufList } from "./ablauf-list";
import { BoardProvider } from "./board-context";
import { ParentDialog } from "./parent-dialog";
import { ReasonDialog } from "./reason-dialog";
import { type OptimisticPatch, useTaskActions } from "./use-task-actions";

function applyPatch(state: BoardTask[], patch: OptimisticPatch, today: string): BoardTask[] {
  const task = state.find((t) => t.id === patch.id);
  if (!task) return state;
  if (patch.kind === "remove") return state.filter((t) => t.id !== patch.id);
  if (patch.kind === "parent") {
    return [...state.filter((t) => t.id !== patch.id), { ...task, parentId: patch.parentId }];
  }
  if (patch.kind === "assign") {
    return state.map((t) =>
      t.id === patch.id
        ? { ...t, assigneeId: patch.assigneeId, assigneeName: patch.assigneeName }
        : t,
    );
  }
  if (patch.kind === "snooze") {
    return state.map((t) => (t.id === patch.id ? { ...t, snoozedUntil: patch.until } : t));
  }
  if (patch.kind === "status") {
    const completedOn = isFinishedStatus(patch.status) ? today : null;
    return state.map((t) => (t.id === patch.id ? { ...t, status: patch.status, completedOn } : t));
  }
  return state;
}

/**
 * Interactive event checklist (AblaufList) with optimistic updates, keyboard shortcuts,
 * and inline dialogs (Reason, Snooze, Parent). Kanban columns and drag-and-drop have been retired.
 */
export function BoardView({
  tasks,
  subtasks = [],
  staff,
  today,
  canWrite,
  canAssign,
  canDelete,
  eventStartsOn,
  eventEndsOn,
  filtered,
  sortBy = "phase",
}: {
  tasks: BoardTask[];
  subtasks?: BoardTask[];
  staff: StaffOption[];
  today: string;
  canWrite: boolean;
  canAssign: boolean;
  canDelete: boolean;
  eventStartsOn: string;
  eventEndsOn: string;
  filtered: boolean;
  sortBy?: "phase" | "due";
}) {
  const t = useTranslations("board");
  const [reasonAsk, setReasonAsk] = useState<{ task: BoardTask; status: TaskStatusKey } | null>(
    null,
  );
  const [snoozeAsk, setSnoozeAsk] = useState<BoardTask | null>(null);
  const [parentAsk, setParentAsk] = useState<BoardTask | null>(null);

  const initial = useMemo(() => [...tasks, ...subtasks], [tasks, subtasks]);
  const [live, apply] = useOptimistic(initial, (state: BoardTask[], patch: OptimisticPatch) =>
    applyPatch(state, patch, today),
  );

  const { setParent, assign, setStatus, snooze, unsnooze, remove, restore, errorText, drawer } =
    useTaskActions({ staff, apply });
  const actions = useMemo(
    () => ({ setParent, assign, setStatus, snooze, unsnooze, remove, restore, errorText, drawer }),
    [setParent, assign, setStatus, snooze, unsnooze, remove, restore, errorText, drawer],
  );

  const byId = useMemo(() => new Map(live.map((task) => [task.id, task])), [live]);
  const { topLevel, subsByParent } = useMemo(() => {
    const subs = new Map<string, BoardTask[]>();
    const top: BoardTask[] = [];
    for (const task of live) {
      if (task.parentId) {
        const list = subs.get(task.parentId) ?? [];
        list.push(task);
        subs.set(task.parentId, list);
      } else {
        top.push(task);
      }
    }
    const enriched = top.map((parent) => {
      const children = subs.get(parent.id);
      if (!children || children.length === 0) {
        return {
          ...parent,
          subtasksDone: 0,
          subtasksTotal: 0,
          subtasksOverdue: 0,
          openSubtasks: 0,
        };
      }
      const prog = subtaskProgress(children, today);
      return {
        ...parent,
        subtasksDone: prog.done,
        subtasksTotal: prog.total,
        subtasksOverdue: prog.overdue,
        openSubtasks: prog.total - prog.done,
      };
    });
    return { topLevel: enriched, subsByParent: subs };
  }, [live, today]);

  const contextValue = useMemo(
    () => ({
      today,
      staff,
      canWrite,
      canAssign,
      canDelete,
      actions,
      askReason: (task: BoardTask, status: TaskStatusKey) => setReasonAsk({ task, status }),
      askSnoozeDate: (task: BoardTask) => setSnoozeAsk(task),
      nestable: canWrite,
      subtasksOf: (parentId: string) => subsByParent.get(parentId) ?? [],
      taskById: (id: string) => byId.get(id),
      askParent: (task: BoardTask) => setParentAsk(task),
    }),
    [today, staff, canWrite, canAssign, canDelete, actions, subsByParent, byId],
  );

  return (
    <BoardProvider value={contextValue}>
      {topLevel.length === 0 ? (
        <div className="rounded-xl border bg-card px-6 py-12 text-center">
          <p className="m-0 text-muted-foreground text-small">
            {filtered ? t("empty.filtered") : t("empty.board")}
          </p>
        </div>
      ) : (
        <AblaufList
          tasks={topLevel}
          startsOn={eventStartsOn}
          endsOn={eventEndsOn}
          sortBy={sortBy}
        />
      )}

      <ReasonDialog
        status={reasonAsk?.status ?? null}
        taskTitle={reasonAsk?.task.title ?? ""}
        onCancel={() => setReasonAsk(null)}
        onSubmit={(reason) => {
          if (!reasonAsk) return;
          actions.setStatus(reasonAsk.task, reasonAsk.status, { reason });
          setReasonAsk(null);
        }}
      />
      <SnoozeDialog
        open={snoozeAsk !== null}
        taskTitle={snoozeAsk?.title ?? ""}
        today={today}
        onCancel={() => setSnoozeAsk(null)}
        onSubmit={(until) => {
          if (!snoozeAsk) return;
          actions.snooze(snoozeAsk, until);
          setSnoozeAsk(null);
        }}
      />
      <ParentDialog
        task={parentAsk}
        tasks={topLevel}
        hasSubtasks={(id) => (subsByParent.get(id)?.length ?? 0) > 0}
        onCancel={() => setParentAsk(null)}
        onPick={(parentId) => {
          if (!parentAsk) return;
          actions.setParent(parentAsk, parentId);
          setParentAsk(null);
        }}
      />
    </BoardProvider>
  );
}
