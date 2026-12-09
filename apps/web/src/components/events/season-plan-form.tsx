"use client";

import {
  type CandidateCheck,
  checkCandidates,
  endsOnFor,
  isoWeekKey,
  type ScheduledEvent,
} from "@marktwerk/core";
import { CalendarPlus, ChevronDown, RotateCcw, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { undoCreateEvents } from "@/app/(app)/veranstaltungen/actions";
import { createSeasonDates } from "@/app/(app)/veranstaltungen/saison-planen/actions";
import { CandidateNotes, candidateWarningCount } from "@/components/events/candidate-notes";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { MarketMarker } from "@/components/ui/market-marker";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { callAction, NETWORK_ERROR } from "@/lib/call-action";
import { formatDateRange, formatDateWithWeekday, formatWeek } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { SeasonPlanMarket } from "@/server/queries/season-plan";
import type { ScheduleContextEvent } from "@/server/services/events";

/** One date of the combined preview: proposed (`fromStartsOn` set) and maybe edited, ticked or not. */
type Row = {
  key: string;
  fromStartsOn: string;
  startsOn: string;
  durationDays: number;
  checked: boolean;
};

function initialRows(market: SeasonPlanMarket): Row[] {
  return market.plan.proposals.map((p) => ({
    key: p.fromStartsOn,
    fromStartsOn: p.fromStartsOn,
    startsOn: p.startsOn,
    durationDays: p.durationDays,
    // Nothing is pre-ticked (UX-D16): the office picks every date on purpose.
    checked: false,
  }));
}

/**
 * "Saison planen" (UX-D16): one combined preview of every market's proposed dates for the target season, grouped
 * by market. Nothing is ticked; "Alle auswählen" ticks one market's dates. A date can be moved (date field) or
 * removed; holidays, the Ort already taken by another market and a date the market already has in that week are
 * flagged (hints never block). "Erzeugen" creates the ticked dates of all markets in one run, with an undo toast.
 */
export function SeasonPlanForm({
  season,
  sourceSeason,
  markets,
  context,
}: {
  season: number;
  sourceSeason: number;
  markets: SeasonPlanMarket[];
  context: ScheduleContextEvent[];
}) {
  const t = useTranslations("seasonPlan");
  const tGen = useTranslations("generate");
  const locale = useLocale();
  const router = useRouter();
  const tErrors = useTranslations("errors");
  const { showToast, showError } = useShell();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyConflicts, setOnlyConflicts] = useState(false);
  const [rows, setRows] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(markets.map((m) => [m.id, initialRows(m)])),
  );

  const update = (marketId: string, change: (list: Row[]) => Row[]) =>
    setRows((all) => ({ ...all, [marketId]: change(all[marketId] ?? []) }));

  const ticked = markets.flatMap((m) =>
    (rows[m.id] ?? []).filter((r) => r.checked).map((r) => ({ marketId: m.id, row: r })),
  );
  const tickedMarkets = new Set(ticked.map((x) => x.marketId)).size;

  function submit() {
    setError(null);
    const selection = markets
      .map((m) => ({
        presetId: m.id,
        days: (rows[m.id] ?? [])
          .filter((r) => r.checked)
          .map((r) => ({ startsOn: r.startsOn, durationDays: r.durationDays })),
      }))
      .filter((m) => m.days.length > 0);
    startTransition(async () => {
      const result = await callAction(() => createSeasonDates(season, selection));
      if (!result.ok) {
        setError(
          result.error === NETWORK_ERROR
            ? tErrors("network")
            : t.has(`errors.${result.error}` as never)
              ? t(`errors.${result.error}` as never)
              : tGen.has(`errors.${result.error}` as never)
                ? tGen(`errors.${result.error}` as never)
                : t("errors.generic"),
        );
        return;
      }
      const { ids, markets: marketCount, skipped } = result.data;
      const message = [
        t("created", { dates: ids.length, markets: marketCount }),
        ...(skipped > 0 ? [t("createdSkipped", { count: skipped })] : []),
      ].join(" · ");
      showToast({
        message,
        ...(ids.length > 0
          ? {
              actionLabel: tGen("undo"),
              onAction: async () => {
                const undone = await callAction(() => undoCreateEvents(ids));
                if (!undone.ok) {
                  showError(t("errors.generic"));
                  return;
                }
                // Nothing undone (every date was worked on since) is no success (AU21).
                if (undone.data === 0) showError(tGen("undoTooLate"));
                router.refresh();
              },
              secondary: {
                label: t("openCreated"),
                onAction: () => {
                  router.push(
                    (ids.length === 1
                      ? `/veranstaltungen/${ids[0]}`
                      : `/veranstaltungen?angelegt=${ids.join(",")}`) as never,
                  );
                },
              },
            }
          : {}),
      });
    });
  }

  const allSelectableRows = Object.values(rows).flat();
  const allSelected = allSelectableRows.length > 0 && allSelectableRows.every((r) => r.checked);
  const needle = query.trim().toLocaleLowerCase(locale);
  const visibleMarkets = useMemo(() => {
    return markets.filter((market) => {
      if (
        needle &&
        !market.name.toLocaleLowerCase(locale).includes(needle) &&
        !market.venueName.toLocaleLowerCase(locale).includes(needle)
      ) {
        return false;
      }
      if (!onlyConflicts) return true;
      const list = rows[market.id] ?? [];
      if (list.length === 0) return false;
      const others = context.filter((e) => e.presetId !== market.id);
      const checks = checkCandidates(
        list.map((r) => ({
          venueId: market.venueId,
          startsOn: r.startsOn,
          endsOn: endsOnFor(r.startsOn, r.durationDays),
        })),
        others,
      );
      const conflictWeeks = new Set(market.existing.map((e) => isoWeekKey(e.startsOn)));
      return (
        checks.some((c) => candidateWarningCount(c) > 0) ||
        list.some((r) => conflictWeeks.has(isoWeekKey(r.startsOn)))
      );
    });
  }, [markets, needle, locale, onlyConflicts, rows, context]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-60 flex-1 max-w-sm">
          <Search
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 size-4 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("searchMarkets")}
            aria-label={t("searchMarkets")}
            className="pl-9"
          />
        </div>
        <Button
          type="button"
          variant={onlyConflicts ? "default" : "outline"}
          aria-pressed={onlyConflicts}
          onClick={() => setOnlyConflicts((v) => !v)}
        >
          {t("onlyConflicts")}
        </Button>
      </div>

      {visibleMarkets.map((market) => (
        <MarketSection
          key={market.id}
          market={market}
          season={season}
          sourceSeason={sourceSeason}
          rows={rows[market.id] ?? []}
          others={context.filter((e) => e.presetId !== market.id)}
          onlyConflicts={onlyConflicts}
          onChange={(change) => update(market.id, change)}
          onReset={() => setRows((all) => ({ ...all, [market.id]: initialRows(market) }))}
        />
      ))}

      <div className="sticky bottom-0 z-[3] -mx-4 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur lg:-mx-7 lg:px-7">
        {error && (
          <p role="alert" className="m-0 mr-auto text-small text-status-critical">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={allSelectableRows.length === 0}
          onClick={() => {
            setRows((prev) =>
              Object.fromEntries(
                Object.entries(prev).map(([id, list]) => [
                  id,
                  list.map((r) => ({ ...r, checked: !allSelected })),
                ]),
              ),
            );
          }}
        >
          {allSelected ? t("noneMarkets") : t("allMarkets")}
        </Button>
        <p className="m-0 text-muted-foreground text-small" aria-live="polite">
          {t("summary", { dates: ticked.length, markets: tickedMarkets })}
        </p>
        <Button
          variant="default"
          onClick={submit}
          disabled={pending || ticked.length === 0}
          aria-busy={pending || undefined}
        >
          <CalendarPlus aria-hidden />
          {pending ? tGen("creating") : t("create")}
        </Button>
      </div>
      <p className="m-0 text-muted-foreground text-small">
        {t("note", { season })} {tGen("previewNote")}
      </p>
    </div>
  );
}

function MarketSection({
  market,
  season,
  sourceSeason,
  rows,
  others,
  onlyConflicts = false,
  onChange,
  onReset,
}: {
  market: SeasonPlanMarket;
  season: number;
  sourceSeason: number;
  rows: Row[];
  others: ScheduledEvent[];
  onlyConflicts?: boolean;
  onChange: (change: (list: Row[]) => Row[]) => void;
  onReset: () => void;
}) {
  const t = useTranslations("seasonPlan");
  const tGen = useTranslations("generate");
  const locale = useLocale();
  const headingId = `season-market-${market.id}`;
  const [collapsed, setCollapsed] = useState(false);
  const allTicked = rows.length > 0 && rows.every((r) => r.checked);
  const proposals = market.plan.proposals;
  const edited =
    rows.length !== proposals.length ||
    rows.some(
      (r, i) =>
        r.startsOn !== proposals[i]?.startsOn || r.fromStartsOn !== proposals[i]?.fromStartsOn,
    );

  const checks = useMemo(() => {
    const list = checkCandidates(
      rows.map((r) => ({
        venueId: market.venueId,
        startsOn: r.startsOn,
        endsOn: endsOnFor(r.startsOn, r.durationDays),
      })),
      others,
    );
    // checkCandidates sorts by date; two rows on the same day share their check.
    return new Map<string, CandidateCheck>(list.map((c) => [c.startsOn, c]));
  }, [rows, others, market.venueId]);

  /** The market's own date in the same KW: that date would be skipped when creating. */
  const sameWeek = (startsOn: string) => {
    const key = isoWeekKey(startsOn);
    return market.existing.filter((e) => isoWeekKey(e.startsOn) === key);
  };
  const displayRows = onlyConflicts
    ? rows.filter((r) => {
        const c = checks.get(r.startsOn);
        return (c ? candidateWarningCount(c) > 0 : false) || sameWeek(r.startsOn).length > 0;
      })
    : rows;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c) => !c)}
          className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 py-0.5 text-left hover:bg-hover"
        >
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
          <MarketMarker color={market.color} typeKey={market.typeKey} />
          <h2 id={headingId} className="m-0 font-semibold text-base">
            {market.name}
          </h2>
          <span className="text-muted-foreground text-small">
            {market.venueName} ·{" "}
            {t("marketMeta", {
              count: market.sourceCount,
              source: sourceSeason,
              existing: market.existing.length,
            })}
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {edited && (
            <Button size="sm" variant="ghost" onClick={onReset}>
              <RotateCcw aria-hidden />
              {t("reset")}
            </Button>
          )}
          {rows.length > 0 && (
            <Button
              size="sm"
              onClick={() => onChange((list) => list.map((r) => ({ ...r, checked: !allTicked })))}
              aria-label={
                allTicked
                  ? t("noneOfMarketLabel", { name: market.name })
                  : t("allOfMarketLabel", { name: market.name })
              }
            >
              {allTicked ? t("noneOfMarket") : t("allOfMarket")}
            </Button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="rounded-xl border bg-card">
          {displayRows.length === 0 ? (
            <p className="m-0 px-4 py-3 text-muted-foreground text-small">
              {market.plan.skipped.length > 0 ? t("allPlanned") : t("allRemoved")}
            </p>
          ) : (
            <Table cards>
              <THead>
                <tr>
                  <TH className="w-10">
                    <span className="sr-only">{t("cols.pick")}</span>
                  </TH>
                  <TH>{t("cols.date")}</TH>
                  <TH>{tGen("cols.week")}</TH>
                  <TH>{t("cols.from", { source: sourceSeason })}</TH>
                  <TH>{tGen("cols.notes")}</TH>
                  <TH className="w-10">
                    <span className="sr-only">{tGen("cols.remove")}</span>
                  </TH>
                </tr>
              </THead>
              <tbody>
                {displayRows.map((row) => {
                  const endsOn = endsOnFor(row.startsOn, row.durationDays);
                  const label = formatDateRange(row.startsOn, endsOn, locale);
                  const check = checks.get(row.startsOn);
                  const own = sameWeek(row.startsOn);
                  return (
                    <TR key={row.key} data-season-date={row.startsOn}>
                      <TD>
                        <input
                          type="checkbox"
                          checked={row.checked}
                          onChange={(e) =>
                            onChange((list) =>
                              list.map((r) =>
                                r.key === row.key ? { ...r, checked: e.target.checked } : r,
                              ),
                            )
                          }
                          aria-label={t("pick", { name: market.name, date: label })}
                          className="size-4 accent-primary"
                        />
                      </TD>
                      <TD label={t("cols.date")}>
                        <DateField
                          value={row.startsOn}
                          min={`${season}-01-01`}
                          max={`${season}-12-31`}
                          onValueChange={(value) => {
                            if (!value) return;
                            onChange((list) =>
                              [
                                ...list.map((r) =>
                                  r.key === row.key ? { ...r, startsOn: value } : r,
                                ),
                              ].sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
                            );
                          }}
                          aria-label={t("dateLabel", { name: market.name, date: label })}
                          className="w-60"
                        />
                        {row.durationDays > 1 && (
                          <span className="ml-2 text-muted-foreground text-small">
                            {t("days", { count: row.durationDays })}
                          </span>
                        )}
                      </TD>
                      <TD label={tGen("cols.week")} className="tabular-nums">
                        {formatWeek(row.startsOn, locale)}
                      </TD>
                      <TD label={t("cols.from", { source: sourceSeason })} className="text-small">
                        {formatDateWithWeekday(row.fromStartsOn, locale)}
                      </TD>
                      <TD label={tGen("cols.notes")}>
                        {check && (
                          <CandidateNotes check={check} sameMarket={own.length > 0 ? own : []} />
                        )}
                        {own.length > 0 && (
                          <p className="m-0 text-muted-foreground text-tiny">{t("skippedHint")}</p>
                        )}
                      </TD>
                      <TD>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          onClick={() => onChange((list) => list.filter((r) => r.key !== row.key))}
                          aria-label={tGen("remove", { date: label })}
                        >
                          <X aria-hidden />
                        </Button>
                      </TD>
                    </TR>
                  );
                })}
              </tbody>
            </Table>
          )}
          {market.plan.skipped.length > 0 && (
            <p className="m-0 border-border-subtle border-t px-4 py-2 text-muted-foreground text-small">
              {t("skipped", {
                count: market.plan.skipped.length,
                dates: market.plan.skipped
                  .map((s) => formatDateWithWeekday(s.existingStartsOn, locale))
                  .join(", "),
              })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
