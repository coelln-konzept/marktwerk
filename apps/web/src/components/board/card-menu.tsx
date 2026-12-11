"use client";

import { Menu } from "@base-ui/react/menu";
import {
  AlarmClockOff,
  CalendarSearch,
  Check,
  ChevronRight,
  CornerDownRight,
  CornerLeftUp,
  Ellipsis,
  ExternalLink,
  Trash2,
  UserMinus,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useShell } from "@/components/shell/shell-context";
import { useSnoozePresets } from "@/components/task/snooze";
import { Avatar } from "@/components/ui/avatar";
import { Kbd } from "@/components/ui/kbd";
import { TASK_STATUS_UI } from "@/lib/task-ui";
import { cn } from "@/lib/utils";
import type { BoardTask } from "@/server/queries/tasks";
import { useBoard } from "./board-context";

const popup =
  "flex max-h-[min(420px,var(--available-height))] min-w-[220px] flex-col overflow-y-auto rounded-[10px] border bg-popover p-1 text-popover-foreground shadow-pop outline-hidden";
const item =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-small outline-hidden data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[highlighted]:bg-hover";
const subTrigger = cn(item, "justify-between data-[popup-open]:bg-hover");

const WaitingIcon = TASK_STATUS_UI.waiting_external.icon;

/**
 * The "⋯" menu of a Checkliste row: *Öffnen*, *Zuweisen an…*, *Wartet …*, *Zurückstellen*, *Unteraufgabe von …* /
 * *Aus Hauptaufgabe lösen*, *Erledigt* and *Löschen* (UX concept §5). The status choices are the drawer's:
 * Erledigt and Wartet only (decided 2026-12-09). Every row action is reachable from here, so the list never
 * depends on a pointer: nesting by drag has its menu path here (WCAG 2.5.7), through the same `setParent`
 * action and undo toast as the drop.
 */
export function CardMenu({
  task,
  open,
  onOpenChange,
}: {
  task: BoardTask;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("board");
  const tNest = useTranslations("board.nest");
  const router = useRouter();
  const {
    staff,
    canWrite,
    canAssign,
    canDelete,
    actions,
    askReason,
    askSnoozeDate,
    askParent,
    taskById,
    today,
  } = useBoard();
  const tSnooze = useTranslations("tasks.snooze");
  // The A and E hints are single keys on the card: not shown while those are off (UX-054).
  const { singleKeys } = useShell();
  const presets = useSnoozePresets(today);
  const finished = task.status === "done" || task.status === "skipped";
  const waiting = task.status === "waiting_external";
  const parent = task.parentId ? (taskById(task.parentId) ?? null) : null;

  return (
    <Menu.Root open={open} onOpenChange={onOpenChange}>
      <Menu.Trigger
        aria-label={t("card.actions", { title: task.title })}
        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring data-[popup-open]:bg-hover"
      >
        <Ellipsis aria-hidden className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <Menu.Popup className={popup}>
            <Menu.Item
              className={item}
              onClick={() => router.push(actions.drawer.open(task.id) as never)}
            >
              <ExternalLink aria-hidden className="size-4 text-muted-foreground" />
              {t("menu.open")}
              <Kbd className="ml-auto">↵</Kbd>
            </Menu.Item>

            {canAssign && (
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className={subTrigger}>
                  {t("menu.assign")}
                  <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner sideOffset={4} className="z-50">
                    <Menu.Popup className={popup}>
                      <Menu.Group>
                        <Menu.GroupLabel className="px-2 pt-2 pb-1 font-semibold text-[11px] text-muted-foreground uppercase tracking-wider">
                          {t("menu.assignTo")}
                        </Menu.GroupLabel>
                        {staff.map((s) => (
                          <Menu.Item
                            key={s.id}
                            className={item}
                            disabled={s.id === task.assigneeId}
                            onClick={() => actions.assign(task, s.id)}
                          >
                            <span aria-hidden>
                              <Avatar name={s.displayName} />
                            </span>
                            <span className="truncate">{s.displayName}</span>
                            {s.id === task.assigneeId && (
                              <Check
                                aria-label={t("menu.current")}
                                className="ml-auto size-4 text-muted-foreground"
                              />
                            )}
                          </Menu.Item>
                        ))}
                      </Menu.Group>
                      {task.assigneeId && (
                        <>
                          <Menu.Separator className="my-1 h-px bg-border" />
                          <Menu.Item className={item} onClick={() => actions.assign(task, null)}>
                            <UserMinus aria-hidden className="size-4 text-muted-foreground" />
                            {t("menu.unassign")}
                          </Menu.Item>
                        </>
                      )}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
            )}

            {canWrite && !finished && (
              // Like the drawer's Wartet toggle: asks for the reason first; while waiting, ends the wait.
              <Menu.Item
                className={item}
                onClick={() =>
                  waiting ? actions.setStatus(task, "todo") : askReason(task, "waiting_external")
                }
              >
                <WaitingIcon aria-hidden className="size-4 text-muted-foreground" />
                {waiting ? t("menu.stopWaiting") : t("menu.waiting")}
              </Menu.Item>
            )}

            {canWrite && !finished && (
              <Menu.SubmenuRoot>
                <Menu.SubmenuTrigger className={subTrigger}>
                  <span className="flex items-center gap-2">
                    <AlarmClockOff aria-hidden className="size-4 text-muted-foreground" />
                    {tSnooze("title")}
                  </span>
                  <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
                </Menu.SubmenuTrigger>
                <Menu.Portal>
                  <Menu.Positioner sideOffset={4} className="z-50">
                    <Menu.Popup className={popup}>
                      {presets.map((preset) => (
                        <Menu.Item
                          key={preset.key}
                          className={cn(item, "justify-between gap-4")}
                          onClick={() => actions.snooze(task, preset.date)}
                        >
                          {preset.label}
                          <span className="tabular text-muted-foreground text-tiny">
                            {preset.hint}
                          </span>
                        </Menu.Item>
                      ))}
                      <Menu.Item
                        className={cn(item, "justify-between gap-4")}
                        onClick={() => askSnoozeDate(task)}
                      >
                        {tSnooze("pickDate")}
                        <CalendarSearch aria-hidden className="size-4 text-muted-foreground" />
                      </Menu.Item>
                      {task.snoozedUntil && (
                        <>
                          <Menu.Separator className="my-1 h-px bg-border" />
                          <Menu.Item className={item} onClick={() => actions.unsnooze(task)}>
                            {tSnooze("clear")}
                          </Menu.Item>
                        </>
                      )}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.SubmenuRoot>
            )}

            {canWrite && (
              <>
                <Menu.Separator className="my-1 h-px bg-border" />
                {/* The non-drag way to nest (ADR 0021): pick the parent in a dialog, or lift a subtask out. */}
                <Menu.Item className={item} onClick={() => askParent(task)}>
                  <CornerDownRight aria-hidden className="size-4 text-muted-foreground" />
                  {tNest("menuNest")}
                </Menu.Item>
                {task.parentId && (
                  <Menu.Item className={item} onClick={() => actions.setParent(task, null, parent)}>
                    <CornerLeftUp aria-hidden className="size-4 text-muted-foreground" />
                    {tNest("menuUnnest")}
                  </Menu.Item>
                )}
              </>
            )}

            {canWrite && (
              <>
                <Menu.Separator className="my-1 h-px bg-border" />
                {finished ? (
                  <Menu.Item className={item} onClick={() => actions.setStatus(task, "todo")}>
                    {t("menu.reopen")}
                  </Menu.Item>
                ) : (
                  <Menu.Item className={item} onClick={() => actions.setStatus(task, "done")}>
                    {t("menu.done")}
                    {singleKeys && <Kbd className="ml-auto">E</Kbd>}
                  </Menu.Item>
                )}
              </>
            )}
            {canDelete && (
              <>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item className={item} onClick={() => actions.remove(task)}>
                  <Trash2 aria-hidden className="size-4 text-muted-foreground" />
                  {t("menu.delete")}
                </Menu.Item>
              </>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
