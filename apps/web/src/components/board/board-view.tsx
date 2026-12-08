"use client";

import {
  type BoardColumn,
  derivedColumn,
  isFinishedStatus,
  subtaskProgress,
  type TaskStatusKey,
} from "@marktwerk/core";
import { Keyboard } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useOptimistic, useState } from "react";
import { useShell } from "@/components/shell/shell-context";
import { SnoozeDialog } from "@/components/task/snooze";
import { Kbd } from "@/components/ui/kbd";
import type { BoardTask, StaffOption } from "@/server/queries/tasks";
import { AblaufList } from "./ablauf-list";
import { type BoardActions, BoardProvider } from "./board-context";
import { ParentDialog } from "./parent-dialog";
import { ReasonDialog } from "./reason-dialog";
import { type OptimisticPatch, useTaskActions } from "./use-task-actions";

const SINGLE_KEY_ROWS = new Set(["e", "a", "c"]);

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
    const finished = isFinishedStatus(patch.status);
    const column: BoardColumn = finished
      ? "done"
      : task.column === "done"
        ? derivedColumn(task.dueOn, today)
        : task.column;
    const completedOn = finished ? today : null;
    return state.map((t) =>
      t.id === patch.id ? { ...t, status: patch.status, column, completedOn } : t,
    );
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
  scopeEventId,
  eventStartsOn,
  eventEndsOn,
  filtered,
}: {
  tasks: BoardTask[];
  subtasks?: BoardTask[];
  staff: StaffOption[];
  today: string;
  canWrite: boolean;
  canAssign: boolean;
  canDelete: boolean;
  scopeEventId: string;
  eventStartsOn: string;
  eventEndsOn: string;
  filtered: boolean;
}) {
  const t = useTranslations("board");
  const { singleKeys } = useShell();
  const [reasonAsk, setReasonAsk] = useState<{ task: BoardTask; status: TaskStatusKey } | null>(
    null,
  );
  const [snoozeAsk, setSnoozeAsk] = useState<BoardTask | null>(null);
  const [parentAsk, setParentAsk] = useState<BoardTask | null>(null);

  const initial = useMemo(() => [...tasks, ...subtasks], [tasks, subtasks]);
  const [live, apply] = useOptimistic(initial, (state: BoardTask[], patch: OptimisticPatch) =>
    applyPatch(state, patch, today),
  );

  const { pending: _pending, ...actions } = useTaskActions({ staff, scopeEventId, apply });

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
        return { ...parent, subtasksDone: 0, subtasksTotal: 0, subtasksOverdue: 0 };
      }
      const prog = subtaskProgress(children, today);
      return {
        ...parent,
        subtasksDone: prog.done,
        subtasksTotal: prog.total,
        subtasksOverdue: prog.overdue,
      };
    });
    return { topLevel: enriched, subsByParent: subs };
  }, [live, today]);

  const contextValue = {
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
  };

  const keyHints = [
    { id: "jk", kbd: "J / K", text: t("keys.rowMove") },
    { id: "enter", kbd: "↵", text: t("keys.rowOpen") },
    { id: "e", kbd: "E", text: t("keys.rowTick") },
    { id: "a", kbd: "A", text: t("keys.rowMenu") },
  ].filter((k) => singleKeys || !SINGLE_KEY_ROWS.has(k.id));

  return (
    <BoardProvider value={contextValue}>
      {topLevel.length === 0 ? (
        <div className="rounded-xl border bg-card px-6 py-12 text-center">
          <p className="m-0 text-muted-foreground text-small">
            {filtered ? t("empty.filtered") : t("empty.board")}
          </p>
        </div>
      ) : (
        <AblaufList tasks={topLevel} startsOn={eventStartsOn} endsOn={eventEndsOn} />
      )}

      {keyHints.length > 0 && (
        <p className="m-0 hidden flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-tiny lg:flex">
          <span className="inline-flex items-center gap-1.5">
            <Keyboard aria-hidden className="size-3.5" />
            {t("keys.title")}:
          </span>
          {keyHints.map((k) => (
            <span key={k.id} className="inline-flex items-center gap-1">
              <Kbd>{k.kbd}</Kbd>
              {k.text}
            </span>
          ))}
        </p>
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
