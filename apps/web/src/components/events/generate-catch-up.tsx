"use client";

import type { Divergence } from "@marktwerk/core";
import { History } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { loadCatchUpAction } from "@/app/(app)/carry-forward-actions";
import { callAction } from "@/lib/call-action";
import { formatDateShort } from "@/lib/format";
import type { CatchUp, CatchUpPick } from "@/server/services/template-carry-forward";

type State = { state: "loading" } | { state: "error" } | { state: "ready"; data: CatchUp | null };

/** What carrying a row forward means: a removed item is taken out, anything else written in. */
export const pickOf = (row: Divergence): CatchUpPick => ({
  taskId: row.taskId,
  kind: row.kind === "removed" ? "remove" : "upsert",
});

/**
 * "Markt planen", step 3 (ADR 0025, spec A3): the changes of the market's previous date that are not in its template,
 * one row per change with a tick box, nothing pre-ticked. The ticked ones go with "Erzeugen" (`picked`). Nothing at
 * all when there is no previous date, no change, or the person may not change templates. No stored state.
 */
export function GenerateCatchUp({
  presetId,
  firstDate,
  picked,
  onChange,
}: {
  presetId: string;
  /** The first planned date: the previous date is the market's latest one before it. */
  firstDate: string;
  picked: readonly CatchUpPick[];
  onChange: (next: CatchUpPick[]) => void;
}) {
  const t = useTranslations("generate.catchUp");
  const locale = useLocale();
  const [state, setState] = useState<State>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // `attempt` re-runs the load ("Noch einmal").
    void attempt;
    let cancelled = false;
    setState({ state: "loading" });
    callAction(() => loadCatchUpAction(presetId, firstDate)).then((result) => {
      if (cancelled) return;
      setState(result.ok ? { state: "ready", data: result.data } : { state: "error" });
    });
    return () => {
      cancelled = true;
    };
  }, [presetId, firstDate, attempt]);

  if (state.state === "loading")
    return (
      <p role="status" className="m-0 text-muted-foreground text-small">
        {t("loading")}
      </p>
    );
  if (state.state === "error")
    return (
      <p role="alert" className="m-0 flex flex-wrap items-center gap-2 text-small text-status-warn">
        {t("failed")}
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="inline-flex min-h-7 cursor-pointer items-center rounded-full border border-input bg-card px-3 font-medium text-small hover:bg-hover touch:min-h-10"
        >
          {t("retry")}
        </button>
      </p>
    );
  const data = state.data;
  if (!data || data.rows.length === 0) return null;
  const date = formatDateShort(data.startsOn, locale);
  const isPicked = (row: Divergence) => picked.some((p) => p.taskId === row.taskId);
  const toggle = (row: Divergence, on: boolean) =>
    onChange(on ? [...picked, pickOf(row)] : picked.filter((p) => p.taskId !== row.taskId));
  const detail = (row: Divergence) =>
    row.kind === "added"
      ? row.subtasks.length > 0
        ? t("with", { list: row.subtasks.join(", ") })
        : null
      : row.kind === "edited"
        ? t("changed", { list: row.changes.map((c) => t(`fields.${c}`)).join(", ") })
        : t("removedHint", { date });

  return (
    <section
      aria-labelledby="generate-catch-up"
      className="overflow-hidden rounded-lg border border-border bg-card"
    >
      <div className="flex flex-col gap-0.5 border-border-subtle border-b px-3 py-2">
        <h3
          id="generate-catch-up"
          className="m-0 inline-flex items-center gap-2 font-semibold text-[15px]"
        >
          <History aria-hidden className="size-4 text-muted-foreground" />
          {t("title", { count: data.rows.length, date })}
        </h3>
        <p className="m-0 text-foreground-2 text-small">
          {t("intro", { market: data.marketName, date })}
        </p>
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {data.rows.map((row) => {
          const kind = t(`kinds.${row.kind}`);
          const more = detail(row);
          return (
            <li key={row.taskId} className="border-border-subtle border-b last:border-b-0">
              <label className="flex min-h-10 cursor-pointer items-start gap-3 px-3 py-2 hover:bg-hover">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-(--primary)"
                  checked={isPicked(row)}
                  onChange={(e) => toggle(row, e.target.checked)}
                  aria-label={t("tick", { kind, title: row.title })}
                />
                <span className="flex min-w-0 flex-col">
                  <span className="text-small">
                    <span className="font-semibold">{kind}</span> · {row.title}
                  </span>
                  {more && <span className="text-muted-foreground text-tiny">{more}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {picked.length > 0 && (
        <p role="status" className="m-0 border-border-subtle border-t px-3 py-2 text-small">
          {t("picked", { count: picked.length })}
        </p>
      )}
    </section>
  );
}
