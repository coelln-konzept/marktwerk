"use client";

import type { PermitStatus } from "@marktwerk/core";
import { Check, ChevronDown, CircleAlert, Hourglass, RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import {
  batchRestorePermitStatusAction,
  batchSetPermitStatusAction,
} from "@/app/(app)/genehmigungen/actions";
import { PermitStateBadge } from "@/components/permits/permit-state-badge";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { callAction } from "@/lib/call-action";
import { formatDateShortYear } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PermitListItem } from "@/server/queries/permits";

type TerminRow = {
  key: string;
  eventId: string | null;
  eventStartsOn: string | null;
  eventName: string | null;
  isPast: boolean;
  items: PermitListItem[];
};

function MatrixTable({
  rows,
  columns,
  hasOther,
  today,
  locale,
  drawerId,
  hrefById,
  canWrite,
  canOpenEvents,
  selectedIds,
  onToggleIds,
  muted,
}: {
  rows: TerminRow[];
  columns: string[];
  hasOther: boolean;
  today: string;
  locale: string;
  drawerId?: string;
  hrefById: Record<string, string>;
  canWrite: boolean;
  canOpenEvents: boolean;
  selectedIds: Set<string>;
  onToggleIds: (ids: string[]) => void;
  muted?: boolean;
}) {
  const tHub = useTranslations("logbook");
  const allTableIds = rows.flatMap((r) => r.items.map((p) => p.id));
  const allTableSelected = allTableIds.length > 0 && allTableIds.every((id) => selectedIds.has(id));

  return (
    <div className={cn("overflow-x-auto", muted && "opacity-75")}>
      <table className="w-full border-collapse text-small">
        <thead>
          <tr className="border-y bg-surface-2/50 text-left text-muted-foreground text-tiny">
            {canWrite && (
              <th scope="col" className="w-9 py-2 pr-1 pl-4">
                <input
                  type="checkbox"
                  checked={allTableSelected}
                  onChange={() => onToggleIds(allTableIds)}
                  aria-label={tHub("matrixSelectAll")}
                  className="size-3.5 cursor-pointer accent-primary"
                />
              </th>
            )}
            <th
              scope="col"
              className={cn("w-28 whitespace-nowrap py-2 font-medium", canWrite ? "px-2" : "px-4")}
            >
              {tHub("matrixDateCol")}
            </th>
            {columns.map((col) => {
              const colIds = rows
                .flatMap((r) => r.items)
                .filter((p) => p.title === col)
                .map((p) => p.id);
              const allColSelected = colIds.length > 0 && colIds.every((id) => selectedIds.has(id));
              return (
                <th key={col} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                  {canWrite ? (
                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 transition-colors hover:text-foreground"
                      title={tHub("matrixSelectCol", { title: col })}
                    >
                      <input
                        type="checkbox"
                        checked={allColSelected}
                        onChange={() => onToggleIds(colIds)}
                        aria-label={tHub("matrixSelectCol", { title: col })}
                        className="size-3.5 cursor-pointer accent-primary"
                      />
                      <span>{col}</span>
                    </label>
                  ) : (
                    col
                  )}
                </th>
              );
            })}
            {hasOther && (
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                {tHub("matrixOtherCol")}
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => {
            const allGranted =
              row.items.length > 0 &&
              row.items.every((p) => p.status === "granted" || p.status === "not_required");
            const columnSet = new Set(columns);
            const otherItems = row.items.filter((p) => !columnSet.has(p.title));
            const rowIds = row.items.map((p) => p.id);
            const allRowSelected = rowIds.length > 0 && rowIds.every((id) => selectedIds.has(id));
            const dateLabel = row.eventStartsOn
              ? formatDateShortYear(row.eventStartsOn, locale, today)
              : (row.eventName ?? "–");

            return (
              <tr
                key={row.key}
                className={cn(
                  "transition-colors hover:bg-hover/60",
                  allRowSelected && "bg-accent-soft/35",
                )}
              >
                {canWrite && (
                  <td className="w-9 py-2 pr-1 pl-4">
                    <input
                      type="checkbox"
                      checked={allRowSelected}
                      onChange={() => onToggleIds(rowIds)}
                      aria-label={tHub("matrixSelectRow", { date: dateLabel })}
                      className="size-3.5 cursor-pointer accent-primary"
                    />
                  </td>
                )}
                <th
                  scope="row"
                  className={cn(
                    "whitespace-nowrap py-2 text-left font-medium text-small",
                    canWrite ? "px-2" : "px-4",
                  )}
                >
                  <span className="inline-flex items-center gap-1.5 tabular">
                    {canOpenEvents && row.eventId ? (
                      <Link
                        href={`/veranstaltungen/${row.eventId}` as never}
                        className="transition-colors hover:text-primary hover:underline"
                      >
                        {dateLabel}
                      </Link>
                    ) : (
                      dateLabel
                    )}
                    {allGranted && (
                      <Check className="size-3.5 text-status-ok" aria-hidden strokeWidth={2.2} />
                    )}
                  </span>
                </th>

                {columns.map((col) => {
                  const cell = row.items.find((p) => p.title === col);
                  if (!cell) {
                    return (
                      <td key={col} className="whitespace-nowrap px-3 py-2 text-faint-foreground">
                        –
                      </td>
                    );
                  }
                  const selected = drawerId === cell.id || selectedIds.has(cell.id);
                  const showUrgentDate =
                    cell.status === "open" && cell.applyBy && (cell.overdue || cell.actionable);
                  return (
                    <td key={col} className="whitespace-nowrap px-3 py-1.5">
                      <Link
                        href={(hrefById[cell.id] ?? "#") as never}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-ring",
                          selected && "ring-2 ring-primary ring-offset-2 ring-offset-card",
                        )}
                      >
                        <PermitStateBadge status={cell.status} category={cell.category} />
                        {cell.datesChangedAt && (
                          <TriangleAlert
                            className="size-3.5 text-status-warn"
                            aria-label={tHub("healthDatesChanged")}
                          />
                        )}
                        {showUrgentDate && cell.applyBy && (
                          <span
                            className={cn(
                              "tabular text-tiny",
                              cell.overdue
                                ? "font-semibold text-status-critical"
                                : "text-muted-foreground",
                            )}
                          >
                            {formatDateShortYear(cell.applyBy, locale, today)}
                          </span>
                        )}
                        {cell.status === "applied" && cell.answerOverdue && (
                          <CircleAlert
                            className="size-3.5 text-status-warn"
                            aria-hidden
                            strokeWidth={2}
                          />
                        )}
                      </Link>
                    </td>
                  );
                })}

                {hasOther && (
                  <td className="whitespace-nowrap px-3 py-1.5">
                    {otherItems.length === 0 ? (
                      <span className="text-faint-foreground">–</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {otherItems.map((item) => {
                          const selected = drawerId === item.id || selectedIds.has(item.id);
                          return (
                            <Link
                              key={item.id}
                              href={(hrefById[item.id] ?? "#") as never}
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-full border bg-card py-0.5 pr-1.5 pl-2.5 text-tiny transition-colors hover:bg-hover",
                                selected && "ring-2 ring-primary ring-offset-1 ring-offset-card",
                              )}
                            >
                              <span className="max-w-36 truncate font-medium">{item.title}</span>
                              <PermitStateBadge status={item.status} category={item.category} />
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Compact Termin × Permit-Type matrix for per-event permits inside a market's detail pane.
 * Supports multi-selecting Termin rows or entire permit-type columns to batch-update statuses
 * with an undo toast. Past Termine collapse by default.
 */
export function PermitMatrix({
  permits,
  today,
  locale,
  drawerId,
  hrefById,
  canWrite,
  canOpenEvents,
  hasSeasonAbove,
}: {
  permits: PermitListItem[];
  today: string;
  locale: string;
  drawerId?: string;
  hrefById: Record<string, string>;
  canWrite: boolean;
  canOpenEvents: boolean;
  hasSeasonAbove: boolean;
}) {
  const tHub = useTranslations("logbook");
  const tDrawer = useTranslations("permitDrawer");
  const tStatus = useTranslations("permitStatus");
  const router = useRouter();
  const { showToast } = useShell();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [pending, startTransition] = useTransition();

  const { upcomingRows, pastRows, columns, hasOther } = useMemo(() => {
    const rowMap = new Map<string, TerminRow>();
    for (const p of permits) {
      const key = p.eventId ?? p.eventStartsOn ?? p.id;
      const existing = rowMap.get(key) ?? {
        key,
        eventId: p.eventId,
        eventStartsOn: p.eventStartsOn,
        eventName: p.eventName,
        isPast: Boolean(p.eventStartsOn && p.eventStartsOn < today),
        items: [],
      };
      existing.items.push(p);
      rowMap.set(key, existing);
    }

    const allRows = [...rowMap.values()].sort((a, b) =>
      (a.eventStartsOn ?? "").localeCompare(b.eventStartsOn ?? ""),
    );
    const titleCounts = new Map<string, number>();
    for (const row of allRows) {
      const seenInRow = new Set<string>();
      for (const p of row.items) {
        if (!seenInRow.has(p.title)) {
          seenInRow.add(p.title);
          titleCounts.set(p.title, (titleCounts.get(p.title) ?? 0) + 1);
        }
      }
    }

    const uniqueTitles = [...titleCounts.keys()];
    const cols =
      uniqueTitles.length <= 4
        ? uniqueTitles
        : uniqueTitles.filter((title) => (titleCounts.get(title) ?? 0) >= 2);
    const colSet = new Set(cols);

    return {
      upcomingRows: allRows.filter((r) => !r.isPast),
      pastRows: allRows.filter((r) => r.isPast),
      columns: cols,
      hasOther: uniqueTitles.some((t) => !colSet.has(t)),
    };
  }, [permits, today]);

  if (permits.length === 0) return null;

  const validPermitIds = new Set(permits.map((p) => p.id));
  const activeSelected = new Set([...selectedIds].filter((id) => validPermitIds.has(id)));

  function toggleIds(ids: string[]) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = ids.length > 0 && ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  function runBatchStatus(to: PermitStatus) {
    const ids = [...activeSelected];
    if (ids.length === 0) return;

    startTransition(async () => {
      const res = await callAction(() => batchSetPermitStatusAction(ids, to));
      if (!res.ok) {
        showToast({ message: tDrawer("errorGeneric"), tone: "error" });
        return;
      }
      setSelectedIds(new Set());
      const { updatedIds } = res.data;
      if (updatedIds.length === 0) {
        showToast({ message: tHub("batchNoChangeToast") });
        return;
      }
      router.refresh();
      const statusLabel = tStatus(to);
      showToast({
        message: tHub("batchUpdatedToast", { count: updatedIds.length, status: statusLabel }),
        key: `permit-batch:${to}`,
        actionLabel: tDrawer("undo"),
        onAction: async () => {
          const undone = await callAction(() => batchRestorePermitStatusAction(updatedIds, to));
          if (!undone.ok || undone.data.conflicts > 0) {
            showToast({ message: tDrawer("undoConflict"), tone: "error" });
          }
          router.refresh();
        },
      });
    });
  }

  const upcomingOpen = upcomingRows.reduce(
    (sum, r) => sum + r.items.filter((p) => p.status === "open").length,
    0,
  );
  const upcomingAllGranted =
    upcomingRows.length > 0 &&
    upcomingRows.every((r) =>
      r.items.every((p) => p.status === "granted" || p.status === "not_required"),
    );
  const pastContainsSelected = pastRows.some((r) => r.items.some((p) => p.id === drawerId));

  return (
    <div className={cn(hasSeasonAbove && "border-t")}>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-2/40 px-4 py-2 text-tiny">
        <span className="font-semibold text-foreground-2">
          {tHub("perEventSubheading", { count: permits.length })}
        </span>
        <span className="tabular text-muted-foreground">
          {upcomingRows.length > 0 && (
            <>
              {tHub("matrixUpcomingSummary", { count: upcomingRows.length })}
              {" · "}
              {upcomingOpen > 0
                ? tHub("perEventOpenSummary", { count: upcomingOpen })
                : upcomingAllGranted
                  ? tHub("perEventAllGranted")
                  : null}
            </>
          )}
        </span>
      </div>

      {/* Inline Batch Action Bar */}
      {canWrite && activeSelected.size > 0 && (
        <section
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 border-t bg-accent-soft/50 px-4 py-2 text-small"
        >
          <span className="font-semibold tabular text-accent-soft-foreground">
            {tHub("batchSelected", { count: activeSelected.size })}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => runBatchStatus("applied")}
              className="gap-1.5 bg-card"
            >
              <Hourglass className="size-3.5" aria-hidden />
              {tHub("batchMarkApplied")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={pending}
              onClick={() => runBatchStatus("granted")}
              className="gap-1.5"
            >
              <Check className="size-3.5" aria-hidden />
              {tHub("batchMarkGranted")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => runBatchStatus("open")}
              className="gap-1.5 bg-card"
            >
              <RotateCcw className="size-3.5" aria-hidden />
              {tHub("batchMarkOpen")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => setSelectedIds(new Set())}
            >
              {tHub("batchClear")}
            </Button>
          </div>
        </section>
      )}

      {upcomingRows.length > 0 ? (
        <MatrixTable
          rows={upcomingRows}
          columns={columns}
          hasOther={hasOther}
          today={today}
          locale={locale}
          drawerId={drawerId}
          hrefById={hrefById}
          canWrite={canWrite}
          canOpenEvents={canOpenEvents}
          selectedIds={activeSelected}
          onToggleIds={toggleIds}
        />
      ) : (
        <p className="m-0 border-t px-4 py-3 text-muted-foreground text-small">
          {tHub("matrixNoUpcoming")}
        </p>
      )}

      {pastRows.length > 0 && (
        <details
          open={pastContainsSelected || upcomingRows.length === 0}
          className="group border-t"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-surface-2/30 px-4 py-2 text-muted-foreground text-tiny transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ChevronDown
                className="size-3.5 transition-transform duration-150 group-open:rotate-180"
                aria-hidden
              />
              {tHub("matrixPastToggle", { count: pastRows.length })}
            </span>
          </summary>
          <MatrixTable
            rows={pastRows}
            columns={columns}
            hasOther={hasOther}
            today={today}
            locale={locale}
            drawerId={drawerId}
            hrefById={hrefById}
            canWrite={canWrite}
            canOpenEvents={canOpenEvents}
            selectedIds={activeSelected}
            onToggleIds={toggleIds}
            muted
          />
        </details>
      )}
    </div>
  );
}
