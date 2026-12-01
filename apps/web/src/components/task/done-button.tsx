"use client";

import type { TaskStatusKey } from "@marktwerk/core";
import { useTaskActions } from "@/components/board/use-task-actions";
import { TaskTick } from "./task-tick";

/**
 * The tick of an Übersicht row. It applies at once, without a question (UX-D1): the task leaves the list once
 * done, so the page is not refreshed and the row stays crossed out, with an inline "Rückgängig" in place of its
 * snooze menu, until the undo window has passed (`doneLeavesList`, `JustDoneProvider`). A task with open
 * subtasks opens its drawer instead (R29), and one that still needs other evidence opens it after the refusal
 * (same path as the board).
 */
export function TaskDoneButton({
  task,
}: {
  task: { id: string; title: string; status: TaskStatusKey; openSubtasks?: number };
}) {
  const actions = useTaskActions({ staff: [], doneLeavesList: true });
  return (
    <TaskTick
      task={task}
      disabled={actions.pending}
      // A second click reopens the just-ticked task: it is done by now, whatever the page still says.
      onToggle={(next) =>
        actions.setStatus(next === "todo" ? { ...task, status: "done" } : task, next)
      }
    />
  );
}
