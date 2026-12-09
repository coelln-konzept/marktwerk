import { History } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { formatDateShort } from "@/lib/format";
import type { HistoryEntry } from "@/server/queries/event-detail";
import { formatInstant } from "./format-instant";
import { type HistoryCategory, HistoryList, type SerializedHistoryRow } from "./history-list";
import { RestoreTaskButton } from "./restore-task-button";

type StatusDiff = {
  from?: string;
  to?: string;
  reason?: string;
  undo?: boolean;
  restored?: boolean;
  cancelledTasks?: unknown[];
  reopenedTaskIds?: unknown[];
};
type CreateDiff = { source?: string };
type DutyDiff = {
  roleDe?: string;
  roleEn?: string;
  fromName?: string | null;
  toName?: string | null;
  undo?: boolean;
};
type UpdateDiff = { changes?: Record<string, unknown>; undo?: boolean };
type BookingDiff = { flag?: string; to?: boolean };
type MoveDiff = {
  from?: { startsOn?: string };
  to?: { startsOn?: string };
  undo?: boolean;
  tasksShifted?: number;
};

const countOf = (list: unknown) => (Array.isArray(list) ? list.length : 0);
type TaskStatusDiff = { from?: string; to?: string; reason?: string; note?: string };
type SnoozeDiff = { until?: string };

function asObject<T>(value: unknown): T {
  return (value && typeof value === "object" ? value : {}) as T;
}

/**
 * Audit entries of one event in plain words, newest first. A task's newest "erledigt" (or "übersprungen")
 * entry offers "Wiederherstellen" while the task is still finished (`canRestore`: may write tasks).
 */
export async function HistoryTable({
  entries,
  canRestore = false,
  canRestoreDeleted = false,
}: {
  entries: HistoryEntry[];
  canRestore?: boolean;
  /** Deleted tasks come back with the deleting right (`task:delete`, UT2-13). */
  canRestoreDeleted?: boolean;
}) {
  const t = await getTranslations("eventDetail.history");
  const tStatus = await getTranslations("status.event");
  const tFlag = await getTranslations("eventDetail.booking.flag");
  const tTaskStatus = await getTranslations("tasks.status");
  const locale = await getLocale();

  const status = (key: string | undefined) =>
    key && tStatus.has(key as never) ? tStatus(key as never) : (key ?? "?");

  function describe(entry: HistoryEntry): { text: string; reason?: string } {
    switch (entry.action) {
      case "event.status": {
        const d = asObject<StatusDiff>(entry.diff);
        // What happened to the tasks with it (UX-049): "12 Aufgaben mit abgesagt" / "… wieder offen".
        const cancelled = countOf(d.cancelledTasks);
        const reopened = countOf(d.reopenedTaskIds);
        const details = [
          ...(d.reason ? [t("reason", { reason: d.reason })] : []),
          ...(cancelled > 0 ? [t("tasksCancelled", { count: cancelled })] : []),
          ...(reopened > 0 ? [t("tasksReopened", { count: reopened })] : []),
        ];
        return {
          text: t(d.restored ? "statusRestored" : d.undo ? "statusUndone" : "statusChanged", {
            from: status(d.from),
            to: status(d.to),
          }),
          reason: details.length > 0 ? details.join(" · ") : undefined,
        };
      }
      case "event.create": {
        const source = asObject<CreateDiff>(entry.diff).source;
        return {
          text:
            source === "preset"
              ? t("created")
              : source === "agreement"
                ? t("createdAgreement")
                : source === "season"
                  ? t("createdSeason")
                  : t("createdManual"),
        };
      }
      case "event.update_notes":
        return { text: t("notes") };
      case "event.duty": {
        const d = asObject<DutyDiff>(entry.diff);
        const role = (locale === "en" ? d.roleEn : d.roleDe) ?? "?";
        const text = !d.toName
          ? t("dutyCleared", { role, name: d.fromName ?? "?" })
          : !d.fromName
            ? t("dutyAssigned", { role, name: d.toName })
            : t("dutyChanged", { role, from: d.fromName, to: d.toName });
        return { text, reason: d.undo ? t("dutyUndone") : undefined };
      }
      case "event.update": {
        const d = asObject<UpdateDiff>(entry.diff);
        const fields = Object.keys(d.changes ?? {})
          .map((key) => (t.has(`fields.${key}` as never) ? t(`fields.${key}` as never) : key))
          .join(", ");
        return { text: t("updated", { fields }), reason: d.undo ? t("undone") : undefined };
      }
      case "event.booking": {
        const d = asObject<BookingDiff>(entry.diff);
        const flag =
          d.flag && tFlag.has(d.flag as never) ? tFlag(d.flag as never) : (d.flag ?? "?");
        return { text: t(d.to ? "bookingOn" : "bookingOff", { flag }) };
      }
      case "event.move": {
        const d = asObject<MoveDiff>(entry.diff);
        const day = (date?: string) => (date ? formatDateShort(date, locale) : "?");
        const details = [
          ...(d.undo ? [t("undone")] : []),
          ...(d.tasksShifted ? [t("tasksShifted", { count: d.tasksShifted })] : []),
        ];
        return {
          text: t("moved", { from: day(d.from?.startsOn), to: day(d.to?.startsOn) }),
          reason: details.length > 0 ? details.join(" · ") : undefined,
        };
      }
      case "event.archive":
        return { text: t("archived") };
      case "task.status": {
        const d = asObject<TaskStatusDiff>(entry.diff);
        const title = entry.subject ?? "?";
        const reopened = d.to === "todo" && (d.from === "done" || d.from === "skipped");
        const status =
          d.to && tTaskStatus.has(d.to as never) ? tTaskStatus(d.to as never) : (d.to ?? "?");
        return {
          text:
            d.to === "done"
              ? t("taskDone", { title })
              : reopened
                ? t("taskReopened", { title })
                : t("taskStatus", { title, status }),
          reason: d.reason ? t("reason", { reason: d.reason }) : undefined,
        };
      }
      case "task.snooze": {
        const until = asObject<SnoozeDiff>(entry.diff).until;
        return {
          text: t("taskSnoozed", {
            title: entry.subject ?? "?",
            date: until ? formatDateShort(until, locale) : "?",
          }),
        };
      }
      case "task.unsnooze":
        return { text: t("taskUnsnoozed", { title: entry.subject ?? "?" }) };
      case "task.delete":
        return { text: t("taskDeleted", { title: entry.subject ?? "?" }) };
      case "task.restore":
        return { text: t("taskRestored", { title: entry.subject ?? "?" }) };
      case "task.undo":
        return { text: t("taskUndone", { title: entry.subject ?? "?" }) };
      case "document.upload":
        return { text: t("documentUploaded", { file: entry.subject ?? "?" }) };
      case "document.archive":
        return { text: t("documentArchived", { file: entry.subject ?? "?" }) };
      case "document.restore":
        return { text: t("documentRestored", { file: entry.subject ?? "?" }) };
      default:
        return { text: t("other", { action: entry.action }) };
    }
  }

  const restore = (entry: HistoryEntry) =>
    entry.restoreTaskId && (entry.restoreDeleted ? canRestoreDeleted : canRestore) ? (
      <RestoreTaskButton
        taskId={entry.restoreTaskId}
        title={entry.subject ?? "?"}
        deleted={entry.restoreDeleted}
      />
    ) : null;

  const categoryOf = (action: string): HistoryCategory => {
    if (action.startsWith("task.")) return "task";
    if (action.startsWith("document.")) return "document";
    return "event";
  };

  const rows: SerializedHistoryRow[] = entries.map((entry) => {
    const { text, reason } = describe(entry);
    return {
      id: entry.id,
      atIso: entry.at.toISOString(),
      when: formatInstant(entry.at, locale),
      who: entry.actorName ?? t("unknownActor"),
      text,
      reason,
      category: categoryOf(entry.action),
      restoreNode: restore(entry),
    };
  });

  return (
    <Panel title={t("title")} titleId="history-title">
      {entries.length === 0 ? (
        <EmptyState icon={History} title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <HistoryList rows={rows} />
      )}
    </Panel>
  );
}
