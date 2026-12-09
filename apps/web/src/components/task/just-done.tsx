"use client";

import { Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TOAST_MS, useShell } from "@/components/shell/shell-context";
import { cn } from "@/lib/utils";

/*
 * Ticking a task done (UX-D1, decided 2026-12-01): no question first. The task is done at once and its row
 * stays where it is, crossed out, with an inline "Rückgängig" next to the usual undo toast, for as long as
 * that toast would stay (8 s; longer while the pointer or the focus is on the row). A list the task leaves
 * once done (Übersicht, "Was fehlt", Benachrichtigungen) changes the status without refreshing the page
 * (`refresh: false`), so the row is still there; when the last such row's window has passed, this provider
 * refreshes the page once and the rows go. One store for every tick path (`useTaskActions`), so every list
 * shows the same thing.
 */

type Entry = {
  /** The undo toast's id (`showToast`), or null when the change has no undo. */
  undoId: number | null;
  /** The status change did not refresh the page: the row is only still there because of this entry. */
  quiet: boolean;
};

type JustDoneStore = {
  entries: ReadonlyMap<string, Entry>;
  /** The task was just ticked done. */
  mark: (taskId: string, entry: Entry) => void;
  /**
   * The task changed again (undone, reopened): its row is ordinary again. `quiet`: that change did not
   * refresh the page either, so the page still needs one.
   */
  forget: (taskId: string, quiet?: boolean) => void;
  /** The inline "Rückgängig": the same undo as the toast's button (toast and history entry go with it). */
  undo: (taskId: string) => Promise<void>;
};

/** While the pointer or the focus is on the row, it stays a little longer (like a toast pauses). */
const EXTEND_MS = 2000;

const JustDoneContext = createContext<JustDoneStore | null>(null);

export function JustDoneProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { undoById } = useShell();
  const [entries, setEntries] = useState<ReadonlyMap<string, Entry>>(new Map());
  const entriesRef = useRef(entries);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // A quiet change is waiting for the page refresh that removes its row.
  const stale = useRef(false);

  const update = useCallback(
    (change: (current: Map<string, Entry>) => void, quiet = false) => {
      const next = new Map(entriesRef.current);
      change(next);
      entriesRef.current = next;
      setEntries(next);
      if (quiet) stale.current = true;
      // The last quiet row has had its time: one refresh brings the lists up to date.
      if (stale.current && ![...next.values()].some((e) => e.quiet)) {
        stale.current = false;
        router.refresh();
      }
    },
    [router],
  );

  const forget = useCallback(
    (taskId: string, quiet = false) => {
      const timer = timers.current.get(taskId);
      if (timer) clearTimeout(timer);
      timers.current.delete(taskId);
      // Nothing to forget and nothing to refresh: no new map, no re-render of every row.
      if (!entriesRef.current.has(taskId) && !quiet) return;
      update((map) => map.delete(taskId), quiet);
    },
    [update],
  );

  const expire = useCallback(
    (taskId: string) => {
      const row = document.querySelector(`[data-just-done="${CSS.escape(taskId)}"]`)?.closest("li");
      if (row && (row.matches(":hover") || row.contains(document.activeElement))) {
        timers.current.set(
          taskId,
          setTimeout(() => expire(taskId), EXTEND_MS),
        );
        return;
      }
      forget(taskId);
    },
    [forget],
  );

  const mark = useCallback(
    (taskId: string, entry: Entry) => {
      const timer = timers.current.get(taskId);
      if (timer) clearTimeout(timer);
      timers.current.set(
        taskId,
        setTimeout(() => expire(taskId), TOAST_MS),
      );
      update((map) => map.set(taskId, entry), entry.quiet);
    },
    [update, expire],
  );

  const undo = useCallback(
    async (taskId: string) => {
      const undoId = entriesRef.current.get(taskId)?.undoId;
      if (undoId != null) await undoById(undoId);
    },
    [undoById],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
    };
  }, []);

  const value = useMemo(() => ({ entries, mark, forget, undo }), [entries, mark, forget, undo]);
  return <JustDoneContext value={value}>{children}</JustDoneContext>;
}

export function useJustDoneStore(): JustDoneStore {
  const store = use(JustDoneContext);
  if (!store) throw new Error("useJustDoneStore outside JustDoneProvider");
  return store;
}

/** The task was just ticked done here: its row shows it done and crossed out, with an inline "Rückgängig". */
export function useJustDone(taskId: string): boolean {
  return useJustDoneStore().entries.has(taskId);
}

/**
 * The inline "Rückgängig" of a just-ticked row: the same undo as its toast (and Strg+Z). Keyboard: a plain
 * button in the row's tab order, right after the row's other controls.
 */
export function JustDoneUndo({
  task,
  className,
}: {
  task: { id: string; title: string };
  className?: string;
}) {
  const t = useTranslations("tasks.justDone");
  const { entries, undo } = useJustDoneStore();
  const entry = entries.get(task.id);
  if (!entry) return null;
  if (entry.undoId === null) return <span data-just-done={task.id} hidden />;
  return (
    <button
      type="button"
      data-just-done={task.id}
      aria-label={t("undoAria", { title: task.title })}
      // A click on a button never opens the row (KeyboardRows), so this only takes the tick back. The focus
      // then goes to the row's tick (open again), not to the page.
      onClick={async (event) => {
        const row = event.currentTarget.closest("li");
        await undo(task.id);
        (row?.querySelector<HTMLElement>("button[aria-pressed]") ?? row)?.focus();
      }}
      className={cn(
        "inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2 font-medium text-foreground text-small hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring touch:min-h-10",
        className,
      )}
    >
      <Undo2 aria-hidden className="size-4" />
      {t("undo")}
    </button>
  );
}
