import { businessDate, can } from "@marktwerk/core";
import { Eye, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ArchiveFrame } from "@/components/archive/archive-frame";
import { SaveAsPreset } from "@/components/archive/save-as-preset";
import { archiveSort } from "@/components/archive/sort";
import { EventStatusBadge } from "@/components/events/event-status";
import { EventVorschau } from "@/components/events/event-vorschau";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { FilterBar, FilterChip, FilterChips, FilterGroup } from "@/components/ui/filter-bar";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { LiveSearch } from "@/components/ui/live-search";
import { MarketMarker } from "@/components/ui/market-marker";
import { PAGE_SIZE, Pager, pageOf } from "@/components/ui/pager";
import { Panel } from "@/components/ui/panel";
import { LinkRow } from "@/components/ui/row-link";
import { EmptyState } from "@/components/ui/states";
import { RowActions, rowFocus, Table, TD, TH, THead } from "@/components/ui/table";
import { formatDateRangeYear } from "@/lib/format";
import { isModuleHidden } from "@/lib/modules";
import { EVENT_STATUSES, type EventStatus } from "@/lib/status";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import { listEventTypeOptions } from "@/server/queries/event-form";
import { getPresetSource, listEvents, listEventTypes, listSeasons } from "@/server/queries/events";
import { getMarketColorChoices } from "@/server/queries/market-colors";
import { listVenueOptions } from "@/server/queries/venues";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("archive"))("sections.events") };
}

const PATH = "/archiv/veranstaltungen";

/** Sortable columns (`?sortierung=`); Datum (newest first) is the default. */
const SORT_KEYS = ["datum", "name", "art", "ort", "status"] as const;

/**
 * Archiv › Vergangene Veranstaltungen: every event that is over (finished or cancelled), newest first, by year,
 * status (`?status=`), type and a search; every column sorts (`?sortierung=`, `&richtung=`). Each row opens the event; "Als Vorlage speichern" (`?vorlage=<id>`) turns it into a new
 * market with the event's data and its market's tasks (handwritten notes HN-13, decision 2026-11-03).
 */
export default async function ArchiveEventsPage({
  searchParams,
}: PageProps<"/archiv/veranstaltungen">) {
  await requirePermission("event", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("archive.events");
  const tEvents = await getTranslations("events");
  const tStatus = await getTranslations("status.event");
  const locale = await getLocale();
  const today = businessDate();

  const seasons = (await listSeasons(actor)).filter((s) => s <= Number(today.slice(0, 4)));
  const yearParam = Number(param(sp.jahr));
  const year = seasons.includes(yearParam) ? yearParam : undefined;
  const typeKey = param(sp.art);
  const q = param(sp.q)?.slice(0, 100);
  const [fetched, types] = await Promise.all([
    listEvents(actor, { season: year, q, endedBefore: today }),
    listEventTypes(),
  ]);
  // While finance is hidden "abgeschlossen" and "abgerechnet" are one state ("vorbei"), as on /veranstaltungen.
  const financeHidden = isModuleHidden("finance");
  const statusOf = (s: EventStatus): EventStatus =>
    financeHidden && s === "closed" ? "completed" : s;
  const statusCounts: Partial<Record<EventStatus, number>> = {};
  for (const r of fetched) {
    const s = statusOf(r.status);
    statusCounts[s] = (statusCounts[s] ?? 0) + 1;
  }
  const statusParam = param(sp.status);
  const status = EVENT_STATUSES.find((s) => s === statusParam && statusOf(s) === s);
  const statusLabel = (s: EventStatus) =>
    financeHidden && s === "completed" ? tEvents("statusOver") : tStatus(s);
  const byStatus = status ? fetched.filter((r) => statusOf(r.status) === status) : fetched;
  const counts: Record<string, number> = {};
  for (const r of byStatus) counts[r.typeKey] = (counts[r.typeKey] ?? 0) + 1;
  const typeName = (r: { typeNameDe: string; typeNameEn: string }) =>
    locale === "en" ? r.typeNameEn : r.typeNameDe;

  // Newest first by default: the archive is looked back into.
  const sort = archiveSort(PATH, sp, {
    keys: SORT_KEYS,
    fallback: "datum",
    newestFirst: ["datum"],
  });
  type Row = (typeof fetched)[number];
  const byDate = (a: Row, b: Row) =>
    a.startsOn.localeCompare(b.startsOn) || a.name.localeCompare(b.name, locale);
  const compare: Record<(typeof SORT_KEYS)[number], (a: Row, b: Row) => number> = {
    datum: byDate,
    name: (a, b) => a.name.localeCompare(b.name, locale) || byDate(a, b),
    art: (a, b) => typeName(a).localeCompare(typeName(b), locale) || byDate(a, b),
    ort: (a, b) => a.venueName.localeCompare(b.venueName, locale) || byDate(a, b),
    status: (a, b) =>
      EVENT_STATUSES.indexOf(statusOf(a.status)) - EVENT_STATUSES.indexOf(statusOf(b.status)) ||
      byDate(a, b),
  };
  const rows = (typeKey ? byStatus.filter((r) => r.typeKey === typeKey) : byStatus).toSorted(
    (a, b) => (sort.dir === "desc" ? -1 : 1) * compare[sort.key](a, b),
  );
  const page = pageOf(param(sp.seite), rows.length);
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const canPreset = can(actor.role, "template", "write");
  const presetId = canPreset ? param(sp.vorlage) : undefined;
  const source = presetId ? await getPresetSource(actor, presetId) : null;
  const [typeOptions, venueOptions, colors] = source
    ? await Promise.all([listEventTypeOptions(), listVenueOptions(), getMarketColorChoices()])
    : [[], [], null];
  const vorschauId = param(sp.vorschau);

  return (
    <ArchiveFrame section="events">
      <form method="get" action={PATH} className="flex flex-wrap items-center gap-x-2 gap-y-3">
        {typeKey && <input type="hidden" name="art" value={typeKey} />}
        {Object.entries(sort.hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <label className="sr-only" htmlFor="q">
          {t("search")}
        </label>
        <LiveSearch
          id="q"
          defaultValue={q}
          placeholder={t("search")}
          resetKeys={["seite", "vorschau", "vorlage"]}
          className="w-64 max-sm:w-full"
        />
        <label className="sr-only" htmlFor="jahr">
          {t("year")}
        </label>
        <AutoSubmitSelect id="jahr" name="jahr" defaultValue={year ? String(year) : ""}>
          <option value="">{t("yearAll")}</option>
          {seasons.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </AutoSubmitSelect>
        <label className="sr-only" htmlFor="status">
          {t("status")}
        </label>
        <AutoSubmitSelect id="status" name="status" defaultValue={status ?? ""}>
          <option value="">{t("statusAll")}</option>
          {EVENT_STATUSES.filter((s) => statusOf(s) === s && (statusCounts[s] || s === status)).map(
            (s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ),
          )}
        </AutoSubmitSelect>
        <FilterBar className="basis-full">
          <FilterGroup label={t("types")} wide>
            <FilterChips>
              <FilterChip
                href={hrefWith(PATH, sp, { art: undefined, vorschau: undefined, seite: undefined })}
                active={!typeKey}
                count={byStatus.length}
              >
                {t("all")}
              </FilterChip>
              {types.map((type) => (
                <FilterChip
                  key={type.key}
                  href={hrefWith(PATH, sp, {
                    art: type.key,
                    vorschau: undefined,
                    seite: undefined,
                  })}
                  active={typeKey === type.key}
                  count={counts[type.key] ?? 0}
                >
                  {locale === "en" ? type.nameEn : type.nameDe}
                </FilterChip>
              ))}
            </FilterChips>
          </FilterGroup>
        </FilterBar>
      </form>

      <p className="text-muted-foreground text-small">{t("count", { count: rows.length })}</p>

      <Panel className="overflow-clip">
        {rows.length === 0 ? (
          <EmptyState icon={SearchX} title={t("empty")}>
            <Link
              href={PATH as never}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {t("reset")}
            </Link>
          </EmptyState>
        ) : (
          <KeyboardRows>
            <Table className="max-sm:block">
              <caption className="sr-only">{t("caption")}</caption>
              <THead className="max-sm:sr-only">
                <tr>
                  <TH sort={sort.sortBy("datum")}>{t("cols.date")}</TH>
                  <TH sort={sort.sortBy("name")}>{t("cols.event")}</TH>
                  <TH sort={sort.sortBy("art")}>{t("cols.type")}</TH>
                  <TH sort={sort.sortBy("ort")}>{t("cols.venue")}</TH>
                  <TH sort={sort.sortBy("status")}>{t("cols.status")}</TH>
                  <TH>
                    <span className="sr-only">{t("cols.actions")}</span>
                  </TH>
                </tr>
              </THead>
              <tbody className="max-sm:block">
                {shown.map((r) => {
                  const href = `/veranstaltungen/${r.id}`;
                  const peek = hrefWith(PATH, sp, { vorschau: r.id, vorlage: undefined });
                  return (
                    <LinkRow
                      key={r.id}
                      href={href}
                      tabIndex={0}
                      data-row
                      data-href={href}
                      data-peek={peek}
                      aria-current={vorschauId === r.id}
                      className={`${rowFocus} max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-1 max-sm:px-3 max-sm:py-2.5`}
                    >
                      <TD className="tabular whitespace-nowrap font-semibold max-sm:h-auto max-sm:p-0 max-sm:text-small">
                        {formatDateRangeYear(r.startsOn, r.endsOn, locale, today)}
                      </TD>
                      <TD className="max-sm:h-auto max-sm:basis-full max-sm:p-0">
                        <span className="inline-flex items-center gap-2">
                          <MarketMarker color={r.color} typeKey={r.typeKey} size="lg" />
                          <Link
                            href={href as never}
                            tabIndex={-1}
                            className="font-semibold text-accent-soft-foreground hover:underline"
                          >
                            {r.name}
                          </Link>
                        </span>
                      </TD>
                      <TD className="max-sm:hidden">
                        <EventTypeTag typeKey={r.typeKey}>{typeName(r)}</EventTypeTag>
                      </TD>
                      <TD className="max-w-64 truncate text-foreground-2 max-sm:h-auto max-sm:p-0 max-sm:text-small">
                        {r.venueName}
                      </TD>
                      <TD className="max-sm:h-auto max-sm:p-0">
                        <EventStatusBadge status={r.status} />
                      </TD>
                      <TD className="whitespace-nowrap max-sm:h-auto max-sm:basis-full max-sm:p-0">
                        <RowActions className="opacity-100">
                          <Link
                            href={peek as never}
                            scroll={false}
                            tabIndex={-1}
                            aria-label={tEvents("preview", { name: r.name })}
                            className="grid size-7 place-items-center rounded-md hover:bg-hover"
                          >
                            <Eye className="size-4" />
                          </Link>
                          {canPreset && (
                            <Link
                              href={
                                hrefWith(PATH, sp, { vorlage: r.id, vorschau: undefined }) as never
                              }
                              scroll={false}
                              aria-label={t("saveAsPresetFor", { name: r.name })}
                              className="inline-flex min-h-7 items-center rounded-md border border-input bg-card px-2 font-medium text-small hover:bg-hover"
                            >
                              {t("saveAsPreset")}
                            </Link>
                          )}
                        </RowActions>
                      </TD>
                    </LinkRow>
                  );
                })}
              </tbody>
            </Table>
          </KeyboardRows>
        )}
      </Panel>
      <Pager
        page={page}
        total={rows.length}
        href={(n) =>
          hrefWith(PATH, sp, {
            seite: n === 1 ? undefined : n,
            vorschau: undefined,
            vorlage: undefined,
          })
        }
      />

      {vorschauId && (
        <EventVorschau id={vorschauId} closeHref={hrefWith(PATH, sp, { vorschau: undefined })} />
      )}
      {source && colors && (
        <SaveAsPreset
          source={source}
          types={typeOptions}
          venues={venueOptions}
          colors={colors}
          closeHref={hrefWith(PATH, sp, { vorlage: undefined })}
        />
      )}
    </ArchiveFrame>
  );
}
