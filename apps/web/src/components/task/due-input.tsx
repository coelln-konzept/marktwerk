"use client";

import { CircleAlert, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { DUE_MAX, DUE_MIN } from "./drawer-logic";

/**
 * The optional due time of a task (Fahrplan R26a). Most tasks have none and never need one (product decision
 * 2026-12-10), so nothing shows but a quiet "+ Uhrzeit" until it is clicked; then a time field opens and saves
 * when left or on Enter (Escape closes it unsaved; emptied, it removes the time). A task with a time shows
 * "bis 08:00" (click to change) and an "×" that removes it. The caller saves with an undo toast.
 */
export function DueTimeInput({
  id,
  value,
  pending,
  onCommit,
  title,
}: {
  id?: string;
  /** Own time "HH:mm", or null = none. */
  value: string | null;
  pending: boolean;
  /** The new time, or null to remove it. Resolves to whether it was saved. */
  onCommit: (value: string | null) => Promise<boolean>;
  /** The task, for the labels of the buttons. */
  title: string;
}) {
  const t = useTranslations("tasks.dueTime");
  const tDue = useTranslations("due");
  const [open, setOpen] = useState(false);

  function commit(raw: string) {
    setOpen(false);
    const next = raw === "" ? null : raw;
    // An emptied field removes the time (nothing happens when there was none).
    if (next === value || pending) return;
    void onCommit(next);
  }

  if (open) {
    return (
      <Input
        id={id}
        type="time"
        // Opened on purpose by "+ Uhrzeit": the focus belongs here.
        autoFocus
        defaultValue={value ?? ""}
        aria-label={t("label")}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(e.currentTarget.value);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
        className="tabular w-28"
      />
    );
  }
  if (value === null) {
    return (
      <Button
        id={id}
        variant="ghost"
        size="sm"
        disabled={pending}
        title={t("addHint")}
        onClick={() => setOpen(true)}
        className="text-muted-foreground"
      >
        <Plus aria-hidden />
        {t("add")}
      </Button>
    );
  }
  return (
    <span className="inline-flex items-center">
      <Button
        id={id}
        variant="ghost"
        size="sm"
        disabled={pending}
        title={t("edit")}
        onClick={() => setOpen(true)}
        className="tabular"
      >
        {tDue("until", { time: value })}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={pending}
        aria-label={t("remove", { title })}
        title={t("remove", { title })}
        onClick={() => void onCommit(null)}
        className="text-muted-foreground"
      >
        <X aria-hidden />
      </Button>
    </span>
  );
}

type DueDateInputProps = {
  id?: string;
  /** `YYYY-MM-DD` or null. */
  value: string | null;
  /** A save is running: the same value is not sent twice (the field keeps its focus). */
  pending: boolean;
  /**
   * The new date, or null when the field was cleared. Resolves to false when the save failed: the field
   * then shows the saved value again instead of what was typed.
   */
  onCommit: (value: string | null) => Promise<boolean>;
  /**
   * Why the date may not be cleared (e.g. the notification is timed from it), shown at the field instead of
   * sending a save the server refuses. Null or absent: clearing saves "no due date".
   */
  clearBlocked?: string | null;
  className?: string;
  "aria-label"?: string;
};

/**
 * The due-date field of the task drawer (the task's own and each subtask's), built on the shared
 * {@link DateField} (typed German dates, KW, calendar). A value is committed once: when the field is left,
 * on Enter or on a pick in the calendar, and not again while that save is still running. A cleared field
 * saves "no due date" (`null`, with undo) unless `clearBlocked` says why it may not be cleared; then that
 * reason shows under the field and the saved date comes back. A half-typed or impossible date is never
 * dropped silently: DateField keeps it with an error under it (UX-001).
 * The field starts over (saved value, no error) whenever the saved value changes, e.g. by an undo, and
 * when a save fails.
 */
export function DueDateInput({
  id,
  value,
  pending,
  onCommit,
  clearBlocked,
  className,
  "aria-label": ariaLabel,
}: DueDateInputProps) {
  // A new round remounts the field with the saved value (after a failed save or a refused clear).
  const [round, setRound] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [sent, setSent] = useState<string | null | undefined>(undefined);

  function commit(next: string | null) {
    if (next === null && clearBlocked) {
      setBlocked(true);
      setRound((r) => r + 1);
      return;
    }
    setBlocked(false);
    if (next === value || (pending && next === sent)) return;
    setSent(next);
    void onCommit(next).then((ok) => {
      if (!ok) setRound((r) => r + 1);
    });
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <DateField
        key={`${value ?? "none"}:${round}`}
        id={id}
        value={value}
        onValueChange={commit}
        min={DUE_MIN}
        max={DUE_MAX}
        aria-label={ariaLabel}
        aria-invalid={blocked || undefined}
        className={cn("w-48", className)}
      />
      {blocked && clearBlocked && (
        <span role="alert" className="flex items-start gap-1.5 text-status-critical text-tiny">
          <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {clearBlocked}
        </span>
      )}
    </span>
  );
}
