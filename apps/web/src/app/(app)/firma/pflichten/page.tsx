import {
  businessDate,
  can,
  foldIncludes,
  OBLIGATION_DISPLAY_ORDER,
  type ObligationDisplayStatus,
} from "@marktwerk/core";
import { Archive, ClipboardList, Plus, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CompanyHeader } from "@/components/company/company-header";
import { CompleteButton } from "@/components/company/complete-dialog";
import { completeTargetOf } from "@/components/company/complete-target";
import { KindIcon } from "@/components/company/kind-icon";
import { DueCell, IntervalText, TargetCell } from "@/components/company/obligation-cells";
import { ObligationStatusBadge } from "@/components/company/status";
import { Page } from "@/components/shell/page";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { buttonVariants } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/chip";
import { LiveSearch } from "@/components/ui/live-search";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { isModuleVisible } from "@/lib/modules";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import { listObligations, type ObligationRow } from "@/server/queries/company";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("company");
  return { title: `${t("obligations.title")} · ${t("title")}` };
}

const PATH = "/firma/pflichten";
const SCOPES = ["company", "vehicle", "venue"] as const;

/**
 * The status tabs. Together they cover every status exactly once, so the counts add up to "Alle" and an
 * obligation never drops out of every tab ("bald fällig" used to be counted under OK but not listed there).
 */
const STATUS_TABS = {
  handlungsbedarf: ["overdue", "due", "missing"],
  soon: ["soon"],
  ok: ["ok"],
} as const satisfies Record<string, readonly ObligationDisplayStatus[]>;
type StatusTab = keyof typeof STATUS_TABS;
const isStatusTab = (value: string | undefined): value is StatusTab =>
  value !== undefined && Object.hasOwn(STATUS_TABS, value);

/** Column sorts (`?sortierung=name|faellig`, `&richtung=ab`); the default is worst status first. */
const SORTS = ["status", "name", "faellig"] as const;
type Sort = (typeof SORTS)[number];
const isSort = (value: string | undefined): value is Sort => SORTS.some((s) => s === value);

const STATUS_RANK = Object.fromEntries(OBLIGATION_DISPLAY_ORDER.map((s, i) => [s, i])) as Record<
  ObligationDisplayStatus,
  number
>;

/** Sorts a copy; obligations without a date stay at the end in both directions. */
function sortObligations(rows: ObligationRow[], by: Sort, dir: "asc" | "desc"): ObligationRow[] {
  const sign = dir === "desc" ? -1 : 1;
  const byTitle = (a: ObligationRow, b: ObligationRow) => a.title.localeCompare(b.title, "de");
  return [...rows].sort((a, b) => {
    if (by === "name") return sign * byTitle(a, b);
    if (by === "faellig") {
      if (a.nextDueOn === b.nextDueOn) return byTitle(a, b);
      if (a.nextDueOn === null) return 1;
      if (b.nextDueOn === null) return -1;
      return sign * a.nextDueOn.localeCompare(b.nextDueOn);
    }
    // The query's order (worst first, then by date) is the ascending one.
    return sign * (STATUS_RANK[a.status] - STATUS_RANK[b.status]);
  });
}

export default async function ObligationsPage({ searchParams }: PageProps<"/firma/pflichten">) {
  await requirePermission("company", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("company");
  const to = await getTranslations("company.obligations");
  const locale = await getLocale();
  const today = businessDate();
  const canWrite = can(actor.role, "company", "write");

  const statusParam = param(sp.status);
  const statusTab = isStatusTab(statusParam) ? statusParam : undefined;
  const scopeParam = param(sp.bereich);
  const scope = SCOPES.find((s) => s === scopeParam);
  const q = param(sp.q)?.slice(0, 100);
  // Archived obligations (and those of archived vehicles) stay findable here (`?archiviert=1`).
  const archived = param(sp.archiviert) === "1";
  const sortParam = param(sp.sortierung);
  const sortKey: Sort = isSort(sortParam) ? sortParam : "status";
  const sortDir: "asc" | "desc" = param(sp.richtung) === "ab" ? "desc" : "asc";

  const all = await listObligations(today, { archived });
  // Scope and search narrow the list; the status tabs count within that.
  const base = all.filter(
    (o) =>
      (!scope || o.scope === scope) &&
      (!q ||
        foldIncludes(
          [o.title, o.vehicleName, o.vehiclePlate, o.venueName, o.responsibleName, o.notes],
          q,
        )),
  );
  const inTab = (o: ObligationRow, tab: StatusTab) =>
    (STATUS_TABS[tab] as readonly ObligationDisplayStatus[]).includes(o.status);
  // The archive has no reminders, so it has no status tabs either.
  const tab = archived ? undefined : statusTab;
  const rows = sortObligations(tab ? base.filter((o) => inTab(o, tab)) : base, sortKey, sortDir);
  const sortBy = (key: Sort) => ({
    href: hrefWith(PATH, sp, {
      sortierung: key === "status" ? undefined : key,
      richtung: key === sortKey && sortDir === "asc" ? "ab" : undefined,
    }),
    dir: key === sortKey ? sortDir : null,
  });
  const showComplete = canWrite && !archived;

  return (
    <Page crumbs={[{ label: t("title") }]}>
      <CompanyHeader
        actor={actor}
        actions={
          canWrite ? (
            <Link
              href={"/firma/pflichten/neu" as never}
              className={buttonVariants({ variant: "default" })}
            >
              <Plus aria-hidden />
              {to("new")}
            </Link>
          ) : undefined
        }
      />

      {/* Search, scope and the archive switch in one GET form (all in the URL); the status tabs below. */}
      <form method="get" action={PATH} className="flex flex-wrap items-center gap-2">
        {tab && <input type="hidden" name="status" value={tab} />}
        {isSort(sortParam) && <input type="hidden" name="sortierung" value={sortParam} />}
        {sortDir === "desc" && <input type="hidden" name="richtung" value="ab" />}
        {archived && <input type="hidden" name="archiviert" value="1" />}
        <label className="sr-only" htmlFor="q">
          {to("search")}
        </label>
        <LiveSearch
          submitForm
          id="q"
          name="q"
          defaultValue={q}
          placeholder={to("searchPlaceholder")}
          maxLength={100}
          className="w-72 max-sm:w-full"
        />
        <label className="sr-only" htmlFor="filter-bereich">
          {to("filterScope")}
        </label>
        <AutoSubmitSelect id="filter-bereich" name="bereich" defaultValue={scope ?? ""}>
          <option value="">{to("allScopes")}</option>
          {SCOPES.map((s) => (
            <option key={s} value={s}>
              {t(`scopes.${s}`)}
            </option>
          ))}
        </AutoSubmitSelect>
        <FilterChip
          variant="toggle"
          className="sm:ml-auto"
          active={archived}
          href={hrefWith(PATH, sp, { archiviert: archived ? undefined : "1", status: undefined })}
          title={archived ? t("archive.hide") : t("archive.show")}
        >
          <Archive aria-hidden className="size-3.5" />
          {t("archive.chip")}
        </FilterChip>
      </form>

      {!archived && (
        <nav
          aria-label={to("filterStatus")}
          className="flex max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden pb-px shadow-[inset_0_-1px_0_var(--color-border)]"
        >
          <FilterChip
            href={hrefWith(PATH, sp, { status: undefined })}
            active={!tab}
            count={base.length}
          >
            {to("filters.all")}
          </FilterChip>
          <FilterChip
            href={hrefWith(PATH, sp, { status: "handlungsbedarf" })}
            active={tab === "handlungsbedarf"}
            count={base.filter((o) => inTab(o, "handlungsbedarf")).length}
            title={to("filters.needsActionHint")}
          >
            {to("filters.needsAction")}
          </FilterChip>
          <FilterChip
            href={hrefWith(PATH, sp, { status: "soon" })}
            active={tab === "soon"}
            count={base.filter((o) => inTab(o, "soon")).length}
          >
            {to("filters.soon")}
          </FilterChip>
          <FilterChip
            href={hrefWith(PATH, sp, { status: "ok" })}
            active={tab === "ok"}
            count={base.filter((o) => inTab(o, "ok")).length}
          >
            {to("filters.ok")}
          </FilterChip>
        </nav>
      )}

      <Panel className="overflow-clip">
        {all.length === 0 && archived ? (
          <EmptyState icon={Archive} title={to("emptyArchived")}>
            <Link
              href={PATH as never}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {t("archive.hide")}
            </Link>
          </EmptyState>
        ) : all.length === 0 ? (
          <EmptyState icon={ClipboardList} title={to("empty")} hint={to("emptyHint")}>
            {canWrite && (
              <Link
                href={"/firma/pflichten/neu" as never}
                className={buttonVariants({ variant: "default" })}
              >
                <Plus aria-hidden />
                {to("new")}
              </Link>
            )}
          </EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState icon={SearchX} title={to("emptyFiltered")}>
            <Link
              href={(archived ? `${PATH}?archiviert=1` : PATH) as never}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {to("resetFilters")}
            </Link>
          </EmptyState>
        ) : (
          <>
            {/* Phones (< 640 px): stacked rows, so Fällig and "Erledigt" are reachable without sideways scrolling. */}
            <ul className="m-0 flex list-none flex-col p-0 sm:hidden">
              {rows.map((o) => (
                <li
                  key={o.id}
                  className="flex flex-col gap-2 border-border-subtle border-b px-4 py-3 last:border-b-0"
                >
                  <div>
                    {archived ? (
                      <StatusBadge tone="neutral" icon={Archive}>
                        {t("archive.badge")}
                      </StatusBadge>
                    ) : (
                      <ObligationStatusBadge
                        status={o.status}
                        dueOn={o.nextDueOn}
                        today={today}
                        kmLeft={o.kmLeft}
                        trigger={o.trigger}
                      />
                    )}
                  </div>
                  <Link
                    href={`/firma/pflichten/${o.id}` as never}
                    className="inline-flex items-start gap-2 font-semibold text-accent-soft-foreground"
                  >
                    <KindIcon
                      kind={o.kind}
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    />
                    <span>{o.title}</span>
                  </Link>
                  <div className="flex flex-wrap gap-x-2 text-muted-foreground text-small">
                    <TargetCell
                      scope={o.scope}
                      vehicleId={o.vehicleId}
                      vehicleName={o.vehicleName}
                      vehiclePlate={o.vehiclePlate}
                      venueId={o.venueId}
                      venueName={o.venueName}
                    />
                    <span aria-hidden>·</span>
                    <IntervalText months={o.intervalMonths} km={o.intervalKm} />
                  </div>
                  <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-small">
                    <dt className="text-muted-foreground">{to("cols.due")}</dt>
                    <dd className="m-0">
                      <DueCell dueOn={o.nextDueOn} dueKm={o.nextDueKm} />
                    </dd>
                    {isModuleVisible("team") && (
                      <>
                        <dt className="text-muted-foreground">{to("cols.responsible")}</dt>
                        <dd className="m-0">{o.responsibleName}</dd>
                      </>
                    )}
                  </dl>
                  {showComplete && (
                    <CompleteButton
                      className="min-h-11 w-full"
                      today={today}
                      target={completeTargetOf(o)}
                    />
                  )}
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
              <Table>
                <caption className="sr-only">{to("caption")}</caption>
                <THead>
                  <tr>
                    <TH sort={archived ? undefined : sortBy("status")}>{to("cols.status")}</TH>
                    <TH sort={sortBy("name")}>{to("cols.title")}</TH>
                    <TH sort={sortBy("faellig")}>{to("cols.due")}</TH>
                    <TH>{to("cols.lastDone")}</TH>
                    {isModuleVisible("team") && <TH>{to("cols.responsible")}</TH>}
                    {showComplete && (
                      <TH>
                        <span className="sr-only">{to("cols.actions")}</span>
                      </TH>
                    )}
                  </tr>
                </THead>
                <tbody>
                  {rows.map((o) => (
                    <TR key={o.id}>
                      <TD className="w-px whitespace-nowrap">
                        {archived ? (
                          <StatusBadge tone="neutral" icon={Archive}>
                            {t("archive.badge")}
                          </StatusBadge>
                        ) : (
                          <ObligationStatusBadge
                            status={o.status}
                            dueOn={o.nextDueOn}
                            today={today}
                            kmLeft={o.kmLeft}
                            trigger={o.trigger}
                          />
                        )}
                      </TD>
                      {/* The title wraps; where it applies (Bezug) and how often (Intervall) sit under it, so no column can print over another. */}
                      <TD className="min-w-64 max-w-[28rem]">
                        <Link
                          href={`/firma/pflichten/${o.id}` as never}
                          className="inline-flex items-start gap-2 font-semibold text-accent-soft-foreground hover:underline"
                        >
                          <KindIcon
                            kind={o.kind}
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          />
                          <span>{o.title}</span>
                        </Link>
                        <div className="mt-0.5 flex flex-wrap gap-x-2 text-muted-foreground text-small">
                          <TargetCell
                            scope={o.scope}
                            vehicleId={o.vehicleId}
                            vehicleName={o.vehicleName}
                            vehiclePlate={o.vehiclePlate}
                            venueId={o.venueId}
                            venueName={o.venueName}
                          />
                          <span aria-hidden>·</span>
                          <IntervalText months={o.intervalMonths} km={o.intervalKm} />
                        </div>
                      </TD>
                      <TD>
                        <DueCell dueOn={o.nextDueOn} dueKm={o.nextDueKm} />
                      </TD>
                      <TD className="tabular whitespace-nowrap">
                        {o.lastDoneOn ? (
                          formatDate(o.lastDoneOn, locale)
                        ) : (
                          <span className="text-faint-foreground">{t("none")}</span>
                        )}
                      </TD>
                      {isModuleVisible("team") && <TD>{o.responsibleName}</TD>}
                      {showComplete && (
                        <TD className="w-px whitespace-nowrap text-right">
                          <CompleteButton size="sm" today={today} target={completeTargetOf(o)} />
                        </TD>
                      )}
                    </TR>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Panel>
    </Page>
  );
}
