"use client";

import type { TaskStatusKey } from "@marktwerk/core";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTaskActions } from "@/components/board/use-task-actions";
import { useJustDone } from "@/components/task/just-done";
import { SnoozeMenu } from "@/components/task/snooze";
import { cn } from "@/lib/utils";

/**
 * The two quick actions of a Board market-panel row: "Erledigt" and the snooze menu ("Was fehlt" rows lead
 * with the shared `TaskTick` instead). Both apply at once and confirm with an undo toast; a task that still
 * needs evidence opens its drawer instead. Done rows leave the panel, so "Erledigt" keeps the page as it is
 * (UX-D1): the row stays crossed out and "Rückgängig" takes the place of both buttons until the undo window
 * has passed.
 */
export function TaskQuickActions({
  task,
  today,
}: {
  /** `openSubtasks`: a task with open subtasks opens its drawer on "Erledigt" (R29). */
  task: { id: string; title: string; status: TaskStatusKey; openSubtasks?: number };
  today: string;
}) {
  const t = useTranslations("eventDetail.overview.missing");
  const tTasks = useTranslations("tasks");
  const actions = useTaskActions({ staff: [], doneLeavesList: true });
  // Just ticked: the button stays (and keeps the focus), pressed; a second click reopens the task.
  const justDone = useJustDone(task.id);
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        disabled={actions.pending}
        aria-pressed={justDone}
        title={justDone ? tTasks("reopen") : t("done")}
        aria-label={
          justDone
            ? tTasks("reopenAria", { title: task.title })
            : t("doneLabel", { title: task.title })
        }
        onClick={() =>
          justDone
            ? actions.setStatus({ ...task, status: "done" }, "todo")
            : actions.setStatus(task, "done")
        }
        className={cn(
          "inline-grid size-8 cursor-pointer place-items-center rounded-lg hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-progress disabled:opacity-60",
          justDone ? "text-status-ok" : "text-muted-foreground hover:text-status-ok",
        )}
      >
        <Check aria-hidden className="size-4" />
      </button>
      {/* While just done, the snooze menu shows the inline "Rückgängig" (UX-D1). */}
      <SnoozeMenu task={task} today={today} />
    </span>
  );
}
