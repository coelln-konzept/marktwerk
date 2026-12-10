"use client";

import type { PermitStatus } from "@marktwerk/core";
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Hourglass,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import {
  batchMarkPermitDatesNotifiedAction,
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

function MatrixCheckbox({
  id,
  checked,
  indeterminate,
  onChange,
  ariaLabel,
  className,
}: {
  id?: string;
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  ariaLabel: string;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate && !checked);
  }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      id={id}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={ariaLabel}
      className={cn("size-3.5 cursor-pointer accent-primary", className)}
    />
  );
}

function PermitCellItem({
  cell,
  href,
  isDrawerOpen,
  isBatchSelected,
  canWrite,
  onToggle,
  today,
  locale,
  tHub,
}: {
  cell: PermitListItem;
  href: string;
  isDrawerOpen: boolean;
  isBatchSelected: boolean;
  canWrite: boolean;
  onToggle: () => void;
  today: string;
  locale: string;
  tHub: ReturnType<typeof useTranslations<"logbook">>;
}) {
  const showUrgentDate =
    cell.status === "open" && cell.applyBy && (cell.overdue || cell.actionable);
  return (
    <div
      className={cn(
        "group/cell inline-flex items-center gap-1 rounded-full px-1 py-0.5 transition-colors",
        isBatchSelected && "bg-selected ring-1 ring-primary/40",
        isDrawerOpen && "ring-2 ring-primary ring-offset-1 ring-offset-card",
      )}
    >
      {canWrite && (
        <input
          type="checkbox"
          checked={isBatchSelected}
          onChange={onToggle}
          aria-label={tHub("batchSelectCell", { title: cell.title })}
          className={cn(
            "size-3 cursor-pointer accent-primary transition-opacity",
            isBatchSelected
              ? "opacity-100"
              : "opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 touch:opacity-100",
          )}
        />
      )}
      <Link
        href={href as never}
        scroll={false}
        className="inline-flex items-center gap-1.5 rounded-full transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-ring"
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
              cell.overdue ? "font-semibold text-status-critical" : "text-muted-foreground",
            )}
          >
            {formatDateShortYear(cell.applyBy, locale, today)}
          </span>
        )}
        {cell.status === "applied" && cell.answerOverdue && (
          <CircleAlert className="size-3.5 text-status-warn" aria-hidden strokeWidth={2} />
        )}
      </Link>
    </div>
  );
}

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
  const someTableSelected = allTableIds.some((id) => selectedIds.has(id));

  return (
    <div className={cn("overflow-x-auto", muted && "opacity-75")}>
      <table className="w-full border-collapse text-small">
        <thead>
          <tr className="border-y bg-surface-2 text-left text-muted-foreground text-tiny">
            {canWrite && (
              <th scope="col" className="sticky left-0 z-[2] w-9 bg-surface-2 py-2 pr-1 pl-4">
                <MatrixCheckbox
                  checked={allTableSelected}
                  indeterminate={someTableSelected}
                  onChange={() => onToggleIds(allTableIds)}
                  ariaLabel={tHub("matrixSelectAll")}
                />
              </th>
            )}
            <th
              scope="col"
              className={cn(
                "sticky z-[2] w-28 whitespace-nowrap border-r bg-surface-2 py-2 font-medium",
                canWrite ? "left-9 px-2" : "left-0 px-4",
              )}
            >
              {tHub("matrixDateCol")}
            </th>
            {columns.map((col, colIndex) => {
              const colIds = rows
                .flatMap((r) => r.items)
                .filter((p) => p.title === col)
                .map((p) => p.id);
              const allColSelected = colIds.length > 0 && colIds.every((id) => selectedIds.has(id));
              const someColSelected = colIds.some((id) => selectedIds.has(id));
              const colInputId = `matrix-col-${muted ? "past" : "up"}-${colIndex}`;
              return (
                <th key={col} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">
                  {canWrite ? (
                    <label
                      htmlFor={colInputId}
                      className="inline-flex cursor-pointer items-center gap-1.5 transition-colors hover:text-foreground"
                      title={tHub("matrixSelectCol", { title: col })}
                    >
                      <MatrixCheckbox
                        id={colInputId}
                        checked={allColSelected}
                        indeterminate={someColSelected}
                        onChange={() => onToggleIds(colIds)}
                        ariaLabel={tHub("matrixSelectCol", { title: col })}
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
            const someRowSelected = rowIds.some((id) => selectedIds.has(id));
            const dateLabel = row.eventStartsOn
              ? formatDateShortYear(row.eventStartsOn, locale, today)
              : (row.eventName ?? "–");

            return (
              <tr
                key={row.key}
                className={cn(
                  "group/row transition-colors hover:bg-hover/60",
                  allRowSelected && "bg-accent-soft/35",
                )}
              >
                {canWrite && (
                  <td
                    className={cn(
                      "sticky left-0 z-[1] w-9 bg-card py-2 pr-1 pl-4 group-hover/row:bg-hover",
                      allRowSelected && "bg-accent-soft/35",
                    )}
                  >
                    <MatrixCheckbox
                      checked={allRowSelected}
                      indeterminate={someRowSelected}
                      onChange={() => onToggleIds(rowIds)}
                      ariaLabel={tHub("matrixSelectRow", { date: dateLabel })}
                    />
                  </td>
                )}
                <th
                  scope="row"
                  className={cn(
                    "sticky z-[1] whitespace-nowrap border-r bg-card py-2 text-left font-medium text-small group-hover/row:bg-hover",
                    canWrite ? "left-9 px-2" : "left-0 px-4",
                    allRowSelected && "bg-accent-soft/35",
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
                  const cells = row.items.filter((p) => p.title === col);
                  if (cells.length === 0) {
                    return (
                      <td key={col} className="whitespace-nowrap px-3 py-2 text-faint-foreground">
                        –
                      </td>
                    );
                  }
                  return (
                    <td key={col} className="whitespace-nowrap px-3 py-1.5">
                      <div
                        className={cn(
                          "flex flex-col items-start gap-1",
                          cells.length === 1 && "contents",
                        )}
                      >
                        {cells.map((cell) => (
                          <PermitCellItem
                            key={cell.id}
                            cell={cell}
                            href={hrefById[cell.id] ?? "#"}
                            isDrawerOpen={drawerId === cell.id}
                            isBatchSelected={selectedIds.has(cell.id)}
                            canWrite={canWrite}
                            onToggle={() => onToggleIds([cell.id])}
                            today={today}
                            locale={locale}
                            tHub={tHub}
                          />
                        ))}
                      </div>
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
                          const isDrawerOpen = drawerId === item.id;
                          const isBatchSelected = selectedIds.has(item.id);
                          const showUrgentDate =
                            item.status === "open" &&
                            item.applyBy &&
                            (item.overdue || item.actionable);
                          return (
                            <div
                              key={item.id}
                              className={cn(
                                "group/cell inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pr-1.5 pl-2 text-tiny transition-colors hover:bg-hover",
                                isBatchSelected && "bg-selected ring-1 ring-primary/40",
                                isDrawerOpen &&
                                  "ring-2 ring-primary ring-offset-1 ring-offset-card",
                              )}
                            >
                              {canWrite && (
                                <input
                                  type="checkbox"
                                  checked={isBatchSelected}
                                  onChange={() => onToggleIds([item.id])}
                                  aria-label={tHub("batchSelectCell", { title: item.title })}
                                  className={cn(
                                    "size-3 cursor-pointer accent-primary transition-opacity",
                                    isBatchSelected
                                      ? "opacity-100"
                                      : "opacity-0 group-hover/cell:opacity-100 focus-visible:opacity-100 touch:opacity-100",
                                  )}
                                />
                              )}
                              <Link
                                href={(hrefById[item.id] ?? "#") as never}
                                scroll={false}
                                className="inline-flex items-center gap-1.5"
                              >
                                <span className="max-w-36 truncate font-medium">{item.title}</span>
                                <PermitStateBadge status={item.status} category={item.category} />
                                {item.datesChangedAt && (
                                  <TriangleAlert
                                    className="size-3 text-status-warn"
                                    aria-label={tHub("healthDatesChanged")}
                                  />
                                )}
                                {showUrgentDate && item.applyBy && (
                                  <span
                                    className={cn(
                                      "tabular",
                                      item.overdue
                                        ? "font-semibold text-status-critical"
                                        : "text-muted-foreground",
                                    )}
                                  >
                                    {formatDateShortYear(item.applyBy, locale, today)}
                                  </span>
                                )}
                                {item.status === "applied" && item.answerOverdue && (
                                  <CircleAlert
                                    className="size-3 text-status-warn"
                                    aria-hidden
                                    strokeWidth={2}
                                  />
                                )}
                              </Link>
                            </div>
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
  // null = default (open when there's nothing upcoming or the drawer shows a past permit).
  const [showPast, setShowPast] = useState<boolean | null>(null);
  const pastTableId = useId();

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
  const selectedDatesChangedIds = permits
    .filter((p) => activeSelected.has(p.id) && p.datesChangedAt !== null)
    .map((p) => p.id);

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

  function runBatchNotified() {
    if (selectedDatesChangedIds.length === 0) return;
    startTransition(async () => {
      const res = await callAction(() =>
        batchMarkPermitDatesNotifiedAction(selectedDatesChangedIds),
      );
      if (!res.ok) {
        showToast({ message: tDrawer("errorGeneric"), tone: "error" });
        return;
      }
      setSelectedIds(new Set());
      if (res.data.updatedCount === 0) {
        showToast({ message: tHub("batchNoChangeToast") });
        return;
      }
      router.refresh();
      showToast({
        message: tHub("batchNotifiedToast", { count: res.data.updatedCount }),
        key: "permit-batch:notified",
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
  const upcomingStatusLabel =
    upcomingOpen > 0
      ? tHub("perEventOpenSummary", { count: upcomingOpen })
      : upcomingAllGranted
        ? tHub("perEventAllGranted")
        : null;
  const pastContainsSelected = pastRows.some((r) => r.items.some((p) => p.id === drawerId));
  const pastOpen = showPast ?? (pastContainsSelected || upcomingRows.length === 0);

  return (
    <div className={cn(hasSeasonAbove && "border-t")}>
      <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-2/40 px-4 py-2 text-tiny">
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-foreground-2">
            {tHub("perEventSubheading", { count: permits.length })}
          </span>
          {pastRows.length > 0 && (
            <button
              type="button"
              aria-expanded={pastOpen}
              aria-controls={pastTableId}
              onClick={() => setShowPast(!pastOpen)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform duration-150",
                  pastOpen && "rotate-180",
                )}
                aria-hidden
              />
              {tHub("matrixPastToggle", { count: pastRows.length })}
            </button>
          )}
        </span>
        <span className="tabular text-muted-foreground">
          {upcomingRows.length > 0 && (
            <>
              {tHub("matrixUpcomingSummary", { count: upcomingRows.length })}
              {upcomingStatusLabel ? ` · ${upcomingStatusLabel}` : null}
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
            {selectedDatesChangedIds.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={runBatchNotified}
                className="gap-1.5 bg-card"
              >
                <CheckCircle2 className="size-3.5" aria-hidden />
                {tHub("batchMarkNotified")}
              </Button>
            )}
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
              variant="outline"
              disabled={pending}
              onClick={() => runBatchStatus("not_required")}
              className="gap-1.5 bg-card"
            >
              <Ban className="size-3.5" aria-hidden />
              {tHub("batchMarkNotRequired")}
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

      {upcomingRows.length > 0 && (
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
      )}

      {pastRows.length > 0 && pastOpen && (
        <div id={pastTableId} className="border-t">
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
        </div>
      )}
    </div>
  );
}
