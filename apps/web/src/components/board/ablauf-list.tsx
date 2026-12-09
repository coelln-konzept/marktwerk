"use client";

import { type AblaufPhase, addDays, daysBetween, groupAblauf, taskDueness } from "@marktwerk/core";
import {
  AlarmClockOff,
  Camera,
  Check,
  ChevronDown,
  CornerLeftUp,
  FileX,
  GripVertical,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, useState, useTransition } from "react";
import {
  batchTaskCategoryAction,
  batchTaskDoneAction,
  batchTaskSnoozeAction,
} from "@/app/(app)/board/actions";
import { useShell } from "@/components/shell/shell-context";
import { JustDoneUndo } from "@/components/task/just-done";
import { TaskTick, TickMark } from "@/components/task/task-tick";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { KeyTaskMark } from "@/components/ui/key-task-mark";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { SELECT_CLASS } from "@/components/ui/native-select";
import { StatusBadge } from "@/components/ui/status-badge";
import { rowFocus } from "@/components/ui/table";
import { callAction } from "@/lib/call-action";
import { formatDateShort, formatDateWeekdayDay } from "@/lib/format";
import { isModuleVisible } from "@/lib/modules";
import { filterCategories, type TaskCategory } from "@/lib/task-ui";
import { cn } from "@/lib/utils";
import type { BoardTask } from "@/server/queries/tasks";
import { useBoard } from "./board-context";
import { CardMenu } from "./card-menu";
import { nestProblemOf, useNestProblemText } from "./nesting";
import { DueLine, SubtaskProgress, TaskStatusBadge } from "./task-bits";

const isFinished = (task: BoardTask) => task.status === "done" || task.status === "skipped";

/** Days before the first market day each "before" phase covers (inclusive), for the header's date range. */
const BEFORE_RANGE: Partial<Record<AblaufPhase, [number, number | null]>> = {
  early: [29, null],
  weeks_4: [15, 28],
  weeks_2: [8, 14],
  week: [1, 7],
};

/**
 * The event's Checkliste ("Ablauf" view, UX decision 2026-10-24; user test 2026-11): every task in one
 * list, single-line rows with aligned columns (tick, title, category, due, date, menu), grouped by phase
 * relative to the market day with sticky headers. Finished tasks stay in place and must read as done at a
 * glance: filled green tick, tinted row, struck-through dimmed title. Open ones keep an empty circle and
 * full-contrast text. Click a row (or Enter / Space) for the drawer, J/K move, E ticks off or unticks, A opens
 * the "⋯" menu; the list is one tab stop (KeyboardRows) and the footer's "Tastatur" lists these keys. All changes
 * go through the board's task actions (undo toasts).
 *
 * Subtasks (ADR 0021, D2-12) sit right under their parent, indented, whatever their own date; the parent shows
 * "3/5" and flags an overdue subtask, and the phase counts count parents only. Drag a row onto another row to
 * nest it there, drag a subtask anywhere else in the list to lift it out; the row's "⋯" menu does both
 * ("Unteraufgabe von …", "Aus Hauptaufgabe lösen").
 */
export function AblaufList({
  tasks,
  startsOn,
  endsOn,
  sortBy = "phase",
}: {
  tasks: BoardTask[];
  startsOn: string;
  endsOn: string;
  sortBy?: "phase" | "due";
}) {
  const t = useTranslations("board.ablauf");
  const tTasks = useTranslations("tasks");
  const tNest = useTranslations("board.nest");
  const locale = useLocale();
  const { showError, showToast } = useShell();
  const problemText = useNestProblemText();
  const { actions, canWrite, nestable, today, subtasksOf, taskById } = useBoard();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overTarget, setOverTarget] = useState<
    { kind: "task"; id: string; valid: boolean } | { kind: "unnest" } | null
  >(null);
  const groups = groupAblauf(tasks, { today, startsOn, endsOn });
  const done = (rows: BoardTask[]) => rows.filter(isFinished).length;
  const [collapsedPhases, setCollapsedPhases] = useState<Set<AblaufPhase>>(
    () =>
      new Set(
        groups
          .filter((g) => g.tasks.length > 0 && done(g.tasks) === g.tasks.length)
          .map((g) => g.phase),
      ),
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkPending, startBulkTransition] = useTransition();
  const categories = filterCategories();

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const allVisibleIds = tasks.flatMap((task) => [task.id, ...subtasksOf(task.id).map((s) => s.id)]);
  const allSelected = allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedIds.has(id));
  const toggleAllSelected = () => setSelectedIds(allSelected ? new Set() : new Set(allVisibleIds));

  /** Runs a bulk action, clears the selection and reports the outcome (partial failures too). */
  function runBulk(
    call: () => Promise<Awaited<ReturnType<typeof batchTaskDoneAction>>>,
    toast: "doneToast" | "snoozeToast" | "categoryToast",
  ) {
    startBulkTransition(async () => {
      const res = await callAction(call);
      if (!res.ok) {
        showError(t("bulk.failed"));
        return;
      }
      setSelectedIds(new Set());
      if (res.data.updated > 0)
        showToast({ message: t(`bulk.${toast}`, { count: res.data.updated }) });
      if (res.data.failed > 0) showError(t("bulk.partialError", res.data));
    });
  }

  const runBulkDone = () => {
    const ids = [...selectedIds];
    runBulk(() => batchTaskDoneAction(ids), "doneToast");
  };
  const runBulkSnooze = (until: string) => {
    const ids = [...selectedIds];
    runBulk(() => batchTaskSnoozeAction(ids, until), "snoozeToast");
  };
  // Category is a top-level property (subtasks follow their parent), so selected subtasks are skipped.
  const runBulkCategory = (cat: TaskCategory) => {
    const topLevel = new Set(tasks.map((task) => task.id));
    const ids = [...selectedIds].filter((id) => topLevel.has(id));
    if (ids.length === 0) return;
    runBulk(() => batchTaskCategoryAction(ids, cat), "categoryToast");
  };

  const togglePhase = (phase: AblaufPhase) =>
    setCollapsedPhases((prev) => {
      const next = new Set(prev);
      if (next.has(phase)) next.delete(phase);
      else next.add(phase);
      return next;
    });

  const draggedTask = dragId ? taskById(dragId) : undefined;
  const draggedParent = draggedTask?.parentId ? taskById(draggedTask.parentId) : undefined;

  function clearDrag() {
    setDragId(null);
    setOverTarget(null);
  }

  function handleUnnestDrop(e: React.DragEvent) {
    e.preventDefault();
    if (draggedTask?.parentId) {
      actions.setParent(draggedTask, null);
    }
    clearDrag();
  }

  function handleTaskDragOver(e: React.DragEvent, target: BoardTask) {
    if (!draggedTask || draggedTask.id === target.id) return;
    e.preventDefault();
    const problem = nestProblemOf(draggedTask, target, subtasksOf(draggedTask.id).length > 0);
    const valid = problem === null;
    e.dataTransfer.dropEffect = valid ? "move" : "none";
    if (overTarget?.kind !== "task" || overTarget.id !== target.id || overTarget.valid !== valid) {
      setOverTarget({ kind: "task", id: target.id, valid });
    }
  }

  function handleTaskDrop(e: React.DragEvent, target: BoardTask) {
    e.preventDefault();
    if (!draggedTask || draggedTask.id === target.id) {
      clearDrag();
      return;
    }
    const problem = nestProblemOf(draggedTask, target, subtasksOf(draggedTask.id).length > 0);
    if (problem) {
      showError(problemText(problem, draggedTask.title, target.title));
    } else if (draggedTask.parentId !== target.id) {
      actions.setParent(draggedTask, target);
    }
    clearDrag();
  }

  function rangeOf(phase: AblaufPhase): string | null {
    const range = BEFORE_RANGE[phase];
    if (range) {
      const [from, to] = range;
      const last = formatDateShort(addDays(startsOn, -from), locale);
      if (to === null) return t("until", { date: last });
      // Finished tasks keep their place, so the range is the whole phase, past days included.
      const first = formatDateShort(addDays(startsOn, -to), locale);
      // One day left of the range: a single date, not "Fr 30.10. – Fr 30.10.".
      return first === last ? last : `${first} – ${last}`;
    }
    if (phase === "event") {
      const days = daysBetween(today, startsOn);
      const when =
        days === 0
          ? t("today")
          : days === 1
            ? t("tomorrow")
            : days > 1
              ? t("inDays", { days })
              : null;
      const date =
        startsOn === endsOn
          ? formatDateShort(startsOn, locale)
          : `${formatDateShort(startsOn, locale)} – ${formatDateShort(endsOn, locale)}`;
      return when ? `${date} · ${when}` : date;
    }
    if (phase === "after") return t("from", { date: formatDateShort(addDays(endsOn, 1), locale) });
    return null;
  }

  if (tasks.length === 0) return null;

  const sortedByDue =
    sortBy === "due"
      ? [...tasks].sort((a, b) => {
          const fin = Number(isFinished(a)) - Number(isFinished(b));
          if (fin !== 0) return fin;
          if (a.dueOn && b.dueOn) {
            return a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title);
          }
          if (a.dueOn) return -1;
          if (b.dueOn) return 1;
          return a.title.localeCompare(b.title);
        })
      : null;

  const renderTaskGroup = (rows: BoardTask[]) => (
    <ul className="m-0 list-none p-0">
      {rows.map((task) => (
        <Fragment key={task.id}>
          <AblaufRow
            task={task}
            selected={selectedIds.has(task.id)}
            onToggleSelect={() => toggleSelect(task.id)}
            isDragging={dragId === task.id}
            dropState={
              overTarget?.kind === "task" && overTarget.id === task.id
                ? overTarget.valid
                  ? "valid"
                  : "invalid"
                : null
            }
            onDragStart={() => setDragId(task.id)}
            onDragEnd={clearDrag}
            onDragOver={(e) => handleTaskDragOver(e, task)}
            onDragLeave={() => {
              if (overTarget?.kind === "task" && overTarget.id === task.id) setOverTarget(null);
            }}
            onDrop={(e) => handleTaskDrop(e, task)}
          />
          {subtasksOf(task.id).map((sub) => (
            <AblaufRow
              key={sub.id}
              task={sub}
              parent={task}
              selected={selectedIds.has(sub.id)}
              onToggleSelect={() => toggleSelect(sub.id)}
              isDragging={dragId === sub.id}
              dropState={
                overTarget?.kind === "task" && overTarget.id === sub.id
                  ? overTarget.valid
                    ? "valid"
                    : "invalid"
                  : null
              }
              onDragStart={() => setDragId(sub.id)}
              onDragEnd={clearDrag}
              onDragOver={(e) => handleTaskDragOver(e, sub)}
              onDragLeave={() => {
                if (overTarget?.kind === "task" && overTarget.id === sub.id) setOverTarget(null);
              }}
              onDrop={(e) => handleTaskDrop(e, sub)}
            />
          ))}
        </Fragment>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-3">
      <KeyboardRows className="rounded-xl border bg-card">
        <div
          className={cn(
            "hidden sm:grid items-center gap-x-2 rounded-t-xl border-border-subtle border-b bg-surface-2 px-2 py-1.5 font-semibold text-tiny text-muted-foreground uppercase tracking-wider",
            canWrite
              ? "sm:grid-cols-[3.5rem_minmax(0,1fr)_8rem_10rem_6rem_2rem]"
              : "sm:grid-cols-[2rem_minmax(0,1fr)_8rem_10rem_6rem_2rem]",
          )}
        >
          <span className="flex items-center justify-center">
            {canWrite && (
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleAllSelected}
                aria-label={t("bulk.selectAll")}
                className="size-3.5 cursor-pointer accent-primary"
              />
            )}
          </span>
          <span>{t("cols.task")}</span>
          <span>{t("cols.category")}</span>
          <span>{t("cols.status")}</span>
          <span className="text-right">{t("cols.due")}</span>
          <span />
        </div>
        {nestable && draggedParent && (
          <section
            aria-label={tNest("dropOut", { parent: draggedParent.title })}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (overTarget?.kind !== "unnest") setOverTarget({ kind: "unnest" });
            }}
            onDragLeave={() => {
              if (overTarget?.kind === "unnest") setOverTarget(null);
            }}
            onDrop={handleUnnestDrop}
            className={cn(
              "flex items-center justify-center gap-2 border-border-subtle border-b px-4 py-2 font-medium text-small transition-colors",
              overTarget?.kind === "unnest"
                ? "bg-accent-soft text-accent-soft-foreground ring-2 ring-primary ring-inset"
                : "bg-surface-2 text-muted-foreground",
            )}
          >
            <CornerLeftUp aria-hidden className="size-4" />
            {tNest("dropOut", { parent: draggedParent.title })}
          </section>
        )}
        {sortedByDue
          ? renderTaskGroup(sortedByDue)
          : groups.map(({ phase, tasks: rows }, groupIndex) => {
              const label =
                phase === "event" && startsOn !== endsOn
                  ? t("phases.eventDays")
                  : t(`phases.${phase}`);
              const isCollapsed = collapsedPhases.has(phase);
              return (
                <section
                  key={phase}
                  aria-label={label}
                  className="border-border-subtle border-t first:border-t-0"
                >
                  {/* A heading per phase (outline, screen readers); the button inside folds it. */}
                  <h2 className="sticky top-[var(--sticky-top,0px)] z-[1] m-0 font-normal text-[length:inherit]">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => togglePhase(phase)}
                      onDragOver={
                        draggedParent
                          ? (e) => {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = "move";
                              if (overTarget?.kind !== "unnest") setOverTarget({ kind: "unnest" });
                            }
                          : undefined
                      }
                      onDrop={draggedParent ? handleUnnestDrop : undefined}
                      className={cn(
                        "flex min-h-10 w-full cursor-pointer flex-wrap items-baseline gap-x-2 border-border-subtle bg-card px-4 py-2 text-left hover:bg-hover/60",
                        !isCollapsed && "border-b",
                        groupIndex === 0 && "rounded-t-xl sm:rounded-none",
                        phase === "now" && "text-status-critical",
                      )}
                    >
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "size-4 self-center text-muted-foreground transition-transform",
                          isCollapsed && "-rotate-90",
                        )}
                      />
                      <span className="font-semibold text-body">{label}</span>
                      {rangeOf(phase) && (
                        <span className="tabular text-muted-foreground text-small">
                          {rangeOf(phase)}
                        </span>
                      )}
                      <span className="tabular ml-auto text-muted-foreground text-small">
                        {done(rows) > 0
                          ? t("countDone", { done: done(rows), count: rows.length })
                          : t("count", { count: rows.length })}
                      </span>
                    </button>
                  </h2>
                  {!isCollapsed && renderTaskGroup(rows)}
                </section>
              );
            })}
      </KeyboardRows>

      {canWrite && selectedIds.size > 0 && (
        <section
          aria-label={t("bulk.selected", { count: selectedIds.size })}
          className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-card/95 px-4 py-2.5 shadow-overlay backdrop-blur"
        >
          <strong className="text-small">{t("bulk.selected", { count: selectedIds.size })}</strong>
          <Button size="sm" variant="default" disabled={bulkPending} onClick={runBulkDone}>
            <Check aria-hidden className="size-3.5" />
            {t("bulk.markDone")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={bulkPending}
            onClick={() => runBulkSnooze(addDays(today, 1))}
          >
            {t("bulk.snoozeTomorrow")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={bulkPending}
            onClick={() => runBulkSnooze(addDays(today, 7))}
          >
            {t("bulk.snoozeNextWeek")}
          </Button>
          <select
            aria-label={t("bulk.changeCategory")}
            disabled={bulkPending}
            defaultValue=""
            onChange={(e) => {
              const val = e.target.value as TaskCategory | "";
              if (!val) return;
              e.target.value = "";
              runBulkCategory(val);
            }}
            className={cn(SELECT_CLASS, "h-8 w-auto text-small")}
          >
            <option value="">{t("bulk.changeCategory")} …</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {tTasks(`categories.${cat}`)}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="ghost"
            disabled={bulkPending}
            onClick={() => setSelectedIds(new Set())}
            className="ml-auto"
          >
            {t("bulk.clear")}
          </Button>
        </section>
      )}
    </div>
  );
}

function AblaufRow({
  task,
  parent,
  selected = false,
  onToggleSelect,
  isDragging,
  dropState,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  task: BoardTask;
  parent?: BoardTask;
  selected?: boolean;
  onToggleSelect?: () => void;
  isDragging?: boolean;
  dropState?: "valid" | "invalid" | null;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onDragOver?: (e: React.DragEvent<HTMLLIElement>) => void;
  onDragLeave?: () => void;
  onDrop?: (e: React.DragEvent<HTMLLIElement>) => void;
}) {
  const t = useTranslations("board.ablauf");
  const tTasks = useTranslations("tasks");
  const tNest = useTranslations("board.nest");
  const locale = useLocale();
  const { actions, canWrite, nestable, today } = useBoard();
  const [menuOpen, setMenuOpen] = useState(false);
  const finished = isFinished(task);
  const href = actions.drawer.open(task.id);
  const showStatus = task.status !== "todo" && !finished;
  // The date has its own column; the due column only speaks up when it adds something
  // (overdue, today, waiting since …) or says when a finished task was done.
  const dueKind = taskDueness(task, today).kind;
  const showDue =
    finished || dueKind === "overdue" || dueKind === "today" || dueKind === "waiting_since";
  const due = showDue ? (
    <DueLine dueOn={task.dueOn} today={today} status={task.status} completedOn={task.completedOn} />
  ) : null;

  function onKeyDown(event: React.KeyboardEvent<HTMLLIElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "e" && canWrite) {
      event.preventDefault();
      // The row stays where it is (Checkliste), so focus stays on it too.
      actions.setStatus(task, finished ? "todo" : "done");
    } else if (event.key === "a" && canWrite) {
      event.preventDefault();
      setMenuOpen(true);
    }
  }

  return (
    <li
      data-row
      data-href={href}
      // Space opens the drawer too instead of scrolling the page (UX-036); the drawer is on this page.
      data-peek={href}
      data-task={task.id}
      data-subtask-of={parent?.id}
      draggable={nestable}
      onDragStart={(e) => {
        if (!nestable) return;
        e.dataTransfer.setData("text/plain", task.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart?.();
      }}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: rows are focusable for J/K/Enter/E (KeyboardRows)
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={cn(
        "group scroll-mt-28 grid cursor-pointer items-center gap-x-2 border-border-subtle border-b px-2 py-1.5 last:border-b-0 hover:bg-hover sm:py-1",
        canWrite
          ? "grid-cols-[3.25rem_minmax(0,1fr)_2rem] sm:grid-cols-[3.5rem_minmax(0,1fr)_8rem_10rem_6rem_2rem]"
          : "grid-cols-[2rem_minmax(0,1fr)_2rem] sm:grid-cols-[2rem_minmax(0,1fr)_8rem_10rem_6rem_2rem]",
        rowFocus,
        parent && "pl-8 sm:pl-10",
        finished && "bg-sunken",
        selected && "bg-selected/70",
        isDragging && "opacity-40",
        dropState === "valid" && "bg-accent-soft/50 ring-2 ring-primary ring-inset",
        dropState === "invalid" &&
          "bg-status-critical-bg/40 ring-2 ring-status-critical/50 ring-inset",
      )}
    >
      <span className="relative flex items-center justify-center gap-1.5">
        {nestable && (
          <GripVertical
            aria-hidden
            className="pointer-events-none absolute -left-1.5 size-3.5 text-muted-foreground/60 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          />
        )}
        {canWrite && onToggleSelect && (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelect}
            onClick={(e) => e.stopPropagation()}
            aria-label={t("bulk.selectRow", { title: task.title })}
            className="size-3.5 cursor-pointer accent-primary"
          />
        )}
        {canWrite ? (
          <TaskTick task={task} onToggle={(next) => actions.setStatus(task, next)} />
        ) : (
          <TickMark status={task.status} />
        )}
      </span>

      <span className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {task.isKey && <KeyTaskMark className="shrink-0" />}
          <Link
            href={href as never}
            scroll={false}
            tabIndex={-1}
            title={task.title}
            className={cn(
              "line-clamp-2 break-words rounded-sm font-medium hover:underline sm:line-clamp-1",
              finished && "text-muted-foreground line-through decoration-muted-foreground",
            )}
          >
            {task.title}
          </Link>
          {parent && (
            <span className="sr-only">{tNest("subtaskOf", { parent: parent.title })}</span>
          )}
          {isModuleVisible("team") && task.assigneeName && (
            <span className="inline-flex shrink-0 items-center gap-1 text-muted-foreground text-tiny">
              <Avatar name={task.assigneeName} />
              <span className="hidden truncate sm:inline max-w-28">{task.assigneeName}</span>
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-1.5">
          {dropState === "valid" && (
            <span className="rounded bg-primary px-1.5 py-0.5 font-medium text-primary-foreground text-tiny">
              {tNest("dropInto", { parent: task.title })}
            </span>
          )}
          <SubtaskProgress
            done={task.subtasksDone}
            total={task.subtasksTotal}
            overdue={task.subtasksOverdue}
          />
          {showStatus && <TaskStatusBadge status={task.status} reason={task.waitingReason} />}
          {/* Just ticked here: the inline undo of every task row (UX-D1). */}
          {canWrite && <JustDoneUndo task={task} />}
          {/* Neutral, like on the kanban card: the template dropped it, but it stays open (UX-045). */}
          {task.removedFromTemplate && !finished && (
            <span title={tTasks("removedFromTemplateHint")}>
              <StatusBadge tone="neutral" icon={FileX}>
                {tTasks("removedFromTemplate")}
              </StatusBadge>
            </span>
          )}
          {task.snoozedUntil && !finished && (
            <span className="tabular inline-flex items-center gap-1 text-muted-foreground text-tiny">
              <AlarmClockOff aria-hidden className="size-3.5" />
              {tTasks("snooze.until", { date: formatDateWeekdayDay(task.snoozedUntil, locale) })}
            </span>
          )}
          {task.requiresPhoto && !finished && (
            <Camera
              aria-label={tTasks("evidence.photo")}
              className="size-3.5 text-muted-foreground"
            />
          )}
          {/* Phone: category and due-ness sit under the title instead of in their own columns. */}
          {!parent && (
            <span className="text-muted-foreground text-tiny sm:hidden">
              {tTasks(`categories.${task.category}` as never)}
            </span>
          )}
          <span className="sm:hidden">{due}</span>
          {!showDue && task.dueOn && (
            <span className="tabular text-muted-foreground text-tiny sm:hidden">
              {formatDateShort(task.dueOn, locale)}
            </span>
          )}
        </span>
      </span>

      {/* A subtask has its parent's category; the row stays light without it. */}
      <span className="hidden truncate text-muted-foreground text-small sm:block">
        {parent ? "" : tTasks(`categories.${task.category}` as never)}
      </span>
      <span className="hidden sm:block">{due}</span>
      <span className="tabular hidden text-right text-muted-foreground text-small sm:block">
        {task.dueOn ? formatDateShort(task.dueOn, locale) : ""}
      </span>
      <span className="grid place-items-center">
        <CardMenu task={task} open={menuOpen} onOpenChange={setMenuOpen} />
      </span>
    </li>
  );
}
