"use client";

import type { LoadLevel, TaskStatusKey } from "@marktwerk/core";
import { CircleAlert, ListChecks } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { DueBadge } from "@/components/ui/due-badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateShort } from "@/lib/format";
import { formatHours, TASK_STATUS_UI } from "@/lib/task-ui";
import { cn } from "@/lib/utils";

/** Neutral tag with the category name (identity, never status). */
export function CategoryTag({ category }: { category: string }) {
  const t = useTranslations("tasks.categories");
  return (
    <span className="inline-flex h-5 items-center whitespace-nowrap rounded-sm bg-sunken px-1.5 font-semibold text-[11px] text-foreground-2">
      {t(category as never)}
    </span>
  );
}

/** Status badge (colour + icon + text), e.g. "Wartet" with the reason as tooltip. */
export function TaskStatusBadge({
  status,
  reason,
}: {
  status: TaskStatusKey;
  reason?: string | null;
}) {
  const t = useTranslations("tasks.status");
  const ui = TASK_STATUS_UI[status];
  return (
    <span title={reason ?? undefined}>
      <StatusBadge tone={ui.tone} icon={ui.icon}>
        {t(status)}
      </StatusBadge>
    </span>
  );
}

/**
 * Due-ness (UX concept §7): "Überfällig · 2 T" (red), "Heute" (amber), "Fällig in 3 T" or a short
 * date (neutral). Finished tasks show when they were finished instead.
 */
export function DueLine({
  dueOn,
  dueTime = null,
  today,
  status,
  completedOn,
}: {
  dueOn: string | null;
  /** Own due time (R26a): "Heute · bis 08:00". */
  dueTime?: string | null;
  today: string;
  status: TaskStatusKey;
  completedOn?: string | null;
}) {
  const t = useTranslations("tasks.due");
  const locale = useLocale();
  if (status === "done" || status === "skipped") {
    return (
      <span className="tabular text-muted-foreground text-tiny">
        {completedOn ? t("doneOn", { date: formatDateShort(completedOn, locale) }) : t("finished")}
      </span>
    );
  }
  if (dueOn === null) return <span className="text-faint-foreground text-tiny">{t("none")}</span>;
  // A wait for somebody else is neutral, never the red "überfällig".
  return (
    <DueBadge
      dueOn={dueOn}
      dueTime={dueTime}
      today={today}
      waiting={status === "waiting_external"}
    />
  );
}

/**
 * A parent's subtask progress ("3/5") and, when one of its open subtasks is overdue, the flag that says so
 * (colour + icon + text; ADR 0021, D2-12: an overdue subtask flags its parent). Nothing for a task without
 * subtasks.
 */
export function SubtaskProgress({
  done,
  total,
  overdue,
}: {
  done: number;
  total: number;
  overdue: number;
}) {
  const t = useTranslations("board.nest");
  if (total === 0) return null;
  return (
    // Wraps the overdue flag under the "3/5" in a narrow card instead of running past its edge (UX-003).
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
      <span
        title={t("progress", { done, total })}
        className="tabular inline-flex items-center gap-1 text-muted-foreground text-tiny"
      >
        <ListChecks aria-hidden className="size-3.5" />
        <span className="sr-only">{t("progress", { done, total })}</span>
        <span aria-hidden>
          {done}/{total}
        </span>
      </span>
      {overdue > 0 && (
        <StatusBadge tone="critical" icon={CircleAlert}>
          {t("overdue", { count: overdue })}
        </StatusBadge>
      )}
    </span>
  );
}

const FILL: Record<LoadLevel, string> = {
  ok: "bg-status-ok-dot",
  warn: "bg-status-warn-dot",
  critical: "bg-status-critical-dot",
};
const TEXT: Record<LoadLevel, string> = {
  ok: "text-status-ok",
  warn: "text-status-warn",
  critical: "text-status-critical",
};

/** Load bar: colour from the status tokens plus the number ("12 / 20 h"), never colour alone. */
export function LoadBar({
  hours,
  capacity,
  level,
  label,
  className,
}: {
  hours: number;
  capacity: number;
  level: LoadLevel;
  label: string;
  className?: string;
}) {
  const locale = useLocale();
  const t = useTranslations("board.load");
  const ratio = capacity > 0 ? Math.min(1, hours / capacity) : hours > 0 ? 1 : 0;
  const nf = new Intl.NumberFormat(locale === "en" ? "en-GB" : "de-DE", {
    maximumFractionDigits: 1,
  });
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {/* biome-ignore lint/a11y/useSemanticElements: styled bar; the figures follow as text */}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={capacity}
        aria-valuenow={Math.round(hours * 10) / 10}
        aria-valuetext={`${formatHours(hours, locale)} / ${formatHours(capacity, locale)}, ${t(level)}`}
        className="h-1.5 overflow-hidden rounded-full bg-sunken"
      >
        <div
          className={cn("h-full rounded-full", FILL[level])}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
      <span className={cn("tabular text-tiny", TEXT[level])}>
        {nf.format(hours)} / {formatHours(capacity, locale)}
        <span className="sr-only"> ({t(level)})</span>
      </span>
    </div>
  );
}
