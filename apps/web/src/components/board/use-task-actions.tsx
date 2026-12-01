"use client";

import type { BoardColumn, TaskStatusKey } from "@marktwerk/core";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useTransition } from "react";
import {
  assignCard,
  deleteCard,
  moveCard,
  type PageRefresh,
  restoreCard,
  setParent as setParentAction,
  setStatus as setStatusAction,
  snoozeCard,
  undoChange,
  unsnoozeCard,
} from "@/app/(app)/board/actions";
import { type Toast, useShell } from "@/components/shell/shell-context";
import { useJustDoneStore } from "@/components/task/just-done";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { formatDateWeekdayDay } from "@/lib/format";
import type { BoardTask } from "@/server/queries/tasks";
import { useNestProblemText } from "./nesting";

/**
 * What the actions need to know about a task (the drawer has no full card). `openSubtasks`: how many of its
 * subtasks are still open, where the list knows it (ADR 0021); "Erledigt" then opens the drawer instead.
 */
type TaskRef = Pick<BoardTask, "id" | "title" | "status"> & { openSubtasks?: number };

const finishedNow = (task: TaskRef) => task.status === "done" || task.status === "skipped";

/** A move into "Erledigt" completes the task (a card already finished just changes place). */
function movesIntoDone(task: TaskRef, column: BoardColumn): boolean {
  return column === "done" && !finishedNow(task);
}

/** What the board shows immediately, before the server has answered. */
export type OptimisticPatch =
  | { kind: "move"; id: string; column: BoardColumn; afterId: string | null }
  | { kind: "assign"; id: string; assigneeId: string | null; assigneeName: string | null }
  | { kind: "status"; id: string; status: TaskStatusKey }
  | { kind: "snooze"; id: string; until: string | null }
  /** Deleted: gone from the board at once. */
  | { kind: "remove"; id: string }
  /** Nested under `parentId` or lifted out (null), ADR 0021. */
  | { kind: "parent"; id: string; parentId: string | null };

type Person = { id: string; displayName: string };

/** `?aufgabe=<id>` on the current page, keeping every other parameter (the drawer is a linkable overlay). */
export function useDrawerHrefs() {
  const pathname = usePathname();
  const search = useSearchParams();
  const open = useCallback(
    (id: string) => {
      const params = new URLSearchParams(search.toString());
      params.set("aufgabe", id);
      params.delete("detail");
      // "+ Neu" asks for a create dialog with `neu=1`; a task opened from there must not reopen it (UX-004).
      if (params.get("neu") === "1") params.delete("neu");
      return `${pathname}?${params.toString()}`;
    },
    [pathname, search],
  );
  const close = useCallback(() => {
    const params = new URLSearchParams(search.toString());
    params.delete("aufgabe");
    params.delete("detail");
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  }, [pathname, search]);
  return { open, close };
}

/**
 * Card and drawer actions with their toasts: every change is applied at once, confirmed by an undo
 * toast (UX concept §6: undo instead of asking first) and reverted through the audit entry. Ticking a task
 * done never asks either (UX-D1, 2026-12-01): the row stays, crossed out, with an inline "Rückgängig"
 * (`JustDoneUndo`) for as long as the toast. A task the caller knows has open subtasks (`openSubtasks`) is not
 * ticked at all: "Erledigt" opens its drawer (R29).
 */
export function useTaskActions({
  staff,
  scopeEventId,
  apply,
  doneLeavesList = false,
}: {
  staff: Person[];
  /** Event board: the card order is kept per event. */
  scopeEventId?: string | null;
  apply?: (patch: OptimisticPatch) => void;
  /**
   * The list drops a task once it is done (Übersicht, "Was fehlt", Bereitschaft panel, Benachrichtigungen):
   * status changes and their undo keep the page as it is (`refresh: false`), so the ticked row stays until
   * `JustDoneProvider` refreshes the page after the undo window.
   */
  doneLeavesList?: boolean;
}) {
  const t = useTranslations("board");
  const tTasks = useTranslations("tasks");
  const tShell = useTranslations("errors");
  const locale = useLocale();
  const { showToast, showToastWithId, showError } = useShell();
  const justDone = useJustDoneStore();
  const quiet = doneLeavesList;
  const router = useRouter();
  const drawer = useDrawerHrefs();
  const [pending, startTransition] = useTransition();
  const nestProblemText = useNestProblemText();

  const errorText = useCallback(
    (code: string) => {
      if (code === NETWORK_ERROR) return tShell("network");
      return t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t("errors.generic");
    },
    [t, tShell],
  );

  /** "2 offene Unteraufgaben, Foto fehlt": what still blocks "Erledigt". */
  const evidenceText = useCallback(
    (detail: string[] | undefined, openSubtasks: number | undefined) =>
      (detail ?? [])
        .map((d) =>
          d === "subtasks"
            ? openSubtasks
              ? tTasks("evidence.openSubtasks", { count: openSubtasks })
              : tTasks("evidence.subtasks")
            : d === "photo"
              ? tTasks("evidence.photoMissing")
              : d === "attachment"
                ? tTasks("evidence.attachmentMissing")
                : tTasks(`evidence.${d}` as never),
        )
        .join(", "),
    [tTasks],
  );

  /**
   * The change's toast with "Rückgängig"; the confirmation of the undo names the task too. A newer toast
   * about the same task replaces this one (UX-031). Returns the toast's id when it can be undone (the inline
   * "Rückgängig" of a just-ticked row runs the same undo). `keepPage`: the change did not refresh the page,
   * so its undo does not either (`doneLeavesList`).
   */
  const showUndo = useCallback(
    (
      message: string,
      auditId: string | null,
      task: { id: string; title: string },
      keepPage = false,
      secondary?: Toast["secondary"],
    ): number | null => {
      const key = `task:${task.id}`;
      const { title } = task;
      if (!auditId) {
        showToast({ message, key, secondary });
        return null;
      }
      return showToastWithId({
        message,
        key,
        secondary,
        actionLabel: t("toast.undo"),
        onAction: async () => {
          const result = await callAction(() => undoChange(auditId, { refresh: !keepPage }));
          if (result.ok) {
            // Undone: the row is an ordinary open row again.
            justDone.forget(task.id, keepPage);
            showToast({ message: t("toast.revertedTitle", { title }) });
          } else showError(errorText(result.error));
        },
      });
    },
    [showToast, showError, t, errorText, justDone, showToastWithId],
  );

  /**
   * After a status change went through: a task just ticked done keeps its row crossed out with an inline
   * "Rückgängig" (UX-D1); any other change of it ends that.
   */
  const settle = useCallback(
    (task: { id: string }, completes: boolean, undoId: number | null, keepPage: boolean) => {
      if (completes) justDone.mark(task.id, { undoId, quiet: keepPage });
      else justDone.forget(task.id, keepPage);
    },
    [justDone],
  );

  /**
   * A failed call: evidence that is still missing opens the task, everything else is a message. Both
   * are error toasts (red, stay until closed); the optimistic change reverts when the transition ends,
   * because nothing on the server changed.
   */
  const fail = useCallback(
    (result: Extract<Result, { ok: false }>, task: TaskRef) => {
      if (result.error === "evidence_missing") {
        const message = t("errors.evidence_missing", {
          title: task.title,
          what: evidenceText(result.detail, result.count),
        });
        // Its drawer is already open (the refusal came from there): no "Öffnen" that leads nowhere (UX-068).
        // Same test as the drawer's own: `?aufgabe=<id>` or `?detail=task:<id>`.
        const params = new URLSearchParams(window.location.search);
        const open =
          params.get("aufgabe") === task.id || params.get("detail") === `task:${task.id}`;
        if (open) {
          showError(message);
          return;
        }
        showError(message, {
          actionLabel: t("toast.open"),
          // "Öffnen" goes somewhere; Strg+Z must not trigger it.
          undoable: false,
          onAction: () => router.push(drawer.open(task.id) as never),
        });
        return;
      }
      showError(errorText(result.error));
    },
    [showError, t, evidenceText, errorText, router, drawer],
  );

  /**
   * "Hauptaufgabe auch erledigen?" (D2-11): after the last open subtask was finished, a second toast offers
   * to complete the parent too. Its action is a plain status change with the usual undo toast; it only goes
   * forward, so Strg+Z must not trigger it.
   */
  const offerParent = useCallback(
    (parent: { id: string; title: string }) => {
      const ref: TaskRef = { id: parent.id, title: parent.title, status: "todo" };
      showToast({
        message: t("toast.parentReady", { title: parent.title }),
        key: `task:${parent.id}:parent`,
        actionLabel: t("toast.completeParent"),
        undoable: false,
        onAction: () =>
          new Promise<void>((resolve) =>
            startTransition(async () => {
              apply?.({ kind: "status", id: parent.id, status: "done" });
              const result = await callAction(() => setStatusAction(parent.id, "done"));
              if (result.ok) {
                if (result.data.changed)
                  settle(
                    parent,
                    true,
                    showUndo(t("toast.done", { title: parent.title }), result.data.auditId, parent),
                    false,
                  );
              } else fail(result, ref);
              resolve();
            }),
          ),
      });
    },
    [apply, showToast, showUndo, settle, fail, t],
  );

  /**
   * "Erledigt" outside the drawer on a task whose subtasks are still open (R29): nothing is tried, the task's
   * drawer opens in place (its subtasks are there) and a plain hint in the refusal's words says why.
   */
  const openForSubtasks = useCallback(
    (task: TaskRef) => {
      router.push(drawer.open(task.id) as never, { scroll: false });
      showToast({
        message: t("errors.evidence_missing", {
          title: task.title,
          what: evidenceText(["subtasks"], task.openSubtasks),
        }),
      });
    },
    [router, drawer, showToast, t, evidenceText],
  );

  /**
   * The one rule for every way a task gets done (UX-037, UX-D1): the tick, the "Erledigt" button, E, the
   * "⋯" menu, "Verschieben nach → Erledigt" and a drag into the Erledigt column. Open subtasks open the
   * drawer (R29); everything else runs `go` at once, without a question (its row then stays crossed out
   * with an inline "Rückgängig"). Missing evidence (photo, attachment) is refused by the server and opens
   * the drawer (`fail`). Returns whether `go` ran, so a caller announces a move only once it happens.
   */
  const whenDone = useCallback(
    (task: TaskRef, go: () => void): boolean => {
      // A parent with open subtasks can't be done yet (ADR 0021 done gate): nothing the server would
      // refuse anyway; its drawer opens on the subtasks with a short hint (R29).
      if ((task.openSubtasks ?? 0) > 0) {
        openForSubtasks(task);
        return false;
      }
      go();
      return true;
    },
    [openForSubtasks],
  );

  /**
   * One change with its optimistic patch and undo toast. `status`: the call changes the task's status
   * (`done` when it completes it): with `doneLeavesList` it keeps the page as it is, and a completed task's
   * row stays crossed out with an inline "Rückgängig".
   */
  const run = useCallback(
    (
      patch: OptimisticPatch | null,
      task: TaskRef,
      call: (options: PageRefresh) => Promise<Result>,
      success: string,
      status: "done" | "other" | null = null,
      secondary?: Toast["secondary"],
    ) => {
      const keepPage = quiet && status !== null;
      startTransition(async () => {
        if (patch) apply?.(patch);
        const result = await callAction(() => call({ refresh: !keepPage }));
        if (result.ok) {
          if (result.data.changed) {
            const undoId = showUndo(
              // A permit's own apply task filed its permit with it (SAI8): the toast says so.
              result.data.permitFiled
                ? `${success} · ${t("toast.permitFiled", { permit: result.data.permitFiled })}`
                : success,
              result.data.auditId,
              task,
              keepPage,
              secondary,
            );
            if (status !== null) settle(task, status === "done", undoId, keepPage);
          }
          if (result.data.parentReady) offerParent(result.data.parentReady);
          return;
        }
        fail(result, task);
      });
    },
    [apply, quiet, showUndo, settle, fail, offerParent, t],
  );

  /** Resolves to whether the move ran (false: open subtasks opened the drawer instead). */
  const move = useCallback(
    (task: TaskRef, column: BoardColumn, afterId: string | null): Promise<boolean> => {
      const completes = movesIntoDone(task, column);
      const go = () =>
        run(
          { kind: "move", id: task.id, column, afterId },
          task,
          (options) =>
            moveCard(
              task.id,
              column,
              { after: afterId },
              { eventId: scopeEventId ?? null },
              options,
            ),
          column === "done"
            ? t("toast.done", { title: task.title })
            : t("toast.moved", { title: task.title, column: t(`columns.${column}`) }),
          completes ? "done" : finishedNow(task) && column !== "done" ? "other" : null,
        );
      if (completes) return Promise.resolve(whenDone(task, go));
      go();
      return Promise.resolve(true);
    },
    [run, whenDone, scopeEventId, t],
  );

  const assign = useCallback(
    (task: TaskRef, staffMemberId: string | null) => {
      const person = staff.find((s) => s.id === staffMemberId) ?? null;
      run(
        {
          kind: "assign",
          id: task.id,
          assigneeId: person?.id ?? null,
          assigneeName: person?.displayName ?? null,
        },
        task,
        () => assignCard(task.id, staffMemberId),
        person
          ? t("toast.assigned", { title: task.title, name: person.displayName })
          : t("toast.unassigned", { title: task.title }),
      );
    },
    [run, staff, t],
  );

  /**
   * Drag and drop onto another swimlane in a different column: one gesture, two server calls (move,
   * then assign), one toast whose "Rückgängig" reverts both.
   */
  const moveAndAssign = useCallback(
    (task: TaskRef, column: BoardColumn, afterId: string | null, staffMemberId: string | null) => {
      const person = staff.find((s) => s.id === staffMemberId) ?? null;
      const completes = movesIntoDone(task, column);
      const go = () =>
        startTransition(async () => {
          apply?.({ kind: "move", id: task.id, column, afterId });
          apply?.({
            kind: "assign",
            id: task.id,
            assigneeId: person?.id ?? null,
            assigneeName: person?.displayName ?? null,
          });
          const moved = await callAction(() =>
            moveCard(task.id, column, { after: afterId }, { eventId: scopeEventId ?? null }),
          );
          if (!moved.ok) return fail(moved, task);
          const assigned = await callAction(() => assignCard(task.id, staffMemberId));
          if (!assigned.ok) return fail(assigned, task);
          const audits = [assigned.data.auditId, moved.data.auditId].filter((id) => id !== null);
          const message = person
            ? t("toast.assignedMoved", {
                title: task.title,
                name: person.displayName,
                column: t(`columns.${column}`),
              })
            : t("toast.unassignedMoved", { title: task.title, column: t(`columns.${column}`) });
          if (audits.length === 0) return;
          const undoId = showToastWithId({
            message,
            key: `task:${task.id}`,
            actionLabel: t("toast.undo"),
            onAction: async () => {
              // newest change first, so each undo still finds the state it expects
              let failure: string | null = null;
              for (const auditId of audits) {
                const result = await callAction(() => undoChange(auditId));
                if (!result.ok) {
                  failure = result.error;
                  break;
                }
              }
              if (failure) showError(errorText(failure));
              else {
                justDone.forget(task.id);
                showToast({ message: t("toast.revertedTitle", { title: task.title }) });
              }
            },
          });
          if (completes) settle(task, true, moved.data.changed ? undoId : null, false);
        });
      if (completes) whenDone(task, go);
      else go();
    },
    [
      apply,
      staff,
      scopeEventId,
      fail,
      showToast,
      showError,
      t,
      errorText,
      whenDone,
      settle,
      justDone,
      showToastWithId,
    ],
  );

  const setStatus = useCallback(
    (
      task: TaskRef,
      status: TaskStatusKey,
      input: { reason?: string | null; note?: string | null } = {},
    ) => {
      const go = () =>
        run(
          { kind: "status", id: task.id, status },
          task,
          (options) => setStatusAction(task.id, status, input, options),
          status === "done"
            ? t("toast.done", { title: task.title })
            : status === "todo" && finishedNow(task)
              ? t("toast.reopened", { title: task.title })
              : t("toast.status", { title: task.title, status: tTasks(`status.${status}`) }),
          status === "done" ? "done" : "other",
        );
      if (status !== "done") return go();
      whenDone(task, go);
    },
    [run, t, tTasks, whenDone],
  );

  /** "Zurückstellen": hides the task from due lists until `until`; the toast offers undo. */
  const snooze = useCallback(
    (task: TaskRef, until: string) =>
      run(
        { kind: "snooze", id: task.id, until },
        task,
        () => snoozeCard(task.id, until),
        t("toast.snoozed", { title: task.title, date: formatDateWeekdayDay(until, locale) }),
      ),
    [run, t, locale],
  );

  const unsnooze = useCallback(
    (task: TaskRef) =>
      run(
        { kind: "snooze", id: task.id, until: null },
        task,
        () => unsnoozeCard(task.id),
        t("toast.unsnoozed", { title: task.title }),
      ),
    [run, t],
  );

  /**
   * "Löschen" (UT2-13): no question first; the toast offers undo, and `secondary` a second action (the drawer's
   * "Auch aus künftigen Terminen entfernen", ADR 0025).
   */
  const remove = useCallback(
    (task: TaskRef, secondary?: Toast["secondary"]) =>
      run(
        { kind: "remove", id: task.id },
        task,
        () => deleteCard(task.id),
        t("toast.deleted", { title: task.title }),
        null,
        secondary,
      ),
    [run, t],
  );

  /** "Wiederherstellen" of a deleted task (Verlauf). */
  const restore = useCallback(
    (task: TaskRef) =>
      run(null, task, () => restoreCard(task.id), t("toast.restored", { title: task.title })),
    [run, t],
  );

  /**
   * "Unteraufgabe von…" (`parent`) / "Aus Hauptaufgabe lösen" (null) and the drag in the Checkliste (ADR 0021):
   * applied at once, the toast offers undo (through the `task.parent` audit entry). A refused nesting
   * (`invalid_parent`) is an error toast that says why; the optimistic change reverts with the transition.
   * `from`: the current parent, for the toast of a lift-out.
   */
  const setParent = useCallback(
    (task: TaskRef, parent: TaskRef | null, from: TaskRef | null = null) => {
      startTransition(async () => {
        apply?.({ kind: "parent", id: task.id, parentId: parent?.id ?? null });
        const result = await callAction(() => setParentAction(task.id, parent?.id ?? null));
        if (!result.ok) {
          showError(
            result.error === "invalid_parent"
              ? nestProblemText(result.detail?.[0], task.title, parent?.title ?? "")
              : errorText(result.error),
          );
          return;
        }
        if (!result.data.changed) return;
        showUndo(
          parent
            ? t("toast.nested", { title: task.title, parent: parent.title })
            : from
              ? t("toast.unnestedFrom", { title: task.title, parent: from.title })
              : t("toast.unnested", { title: task.title }),
          result.data.auditId,
          task,
        );
      });
    },
    [apply, showError, nestProblemText, errorText, showUndo, t],
  );

  return {
    pending,
    setParent,
    move,
    assign,
    moveAndAssign,
    setStatus,
    snooze,
    unsnooze,
    remove,
    restore,
    errorText,
    drawer,
  };
}

type Result =
  | {
      ok: true;
      data: {
        changed: boolean;
        auditId: string | null;
        /** Status changes: the parent whose subtasks are all finished now (ADR 0021). */
        parentReady?: { id: string; title: string } | null;
        /** Done on a permit's own apply task: the permit it marked "Beantragt" (SAI8). */
        permitFiled?: string | null;
      };
    }
  | { ok: false; error: string; detail?: string[]; count?: number };
