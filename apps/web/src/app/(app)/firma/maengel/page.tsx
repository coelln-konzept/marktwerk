import { can, foldIncludes } from "@marktwerk/core";
import { SearchX, Wrench } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CompanyHeader } from "@/components/company/company-header";
import { ReportIssueButton } from "@/components/company/issue-dialog";
import { IssuesTable } from "@/components/company/issues-table";
import { Page } from "@/components/shell/page";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { FilterChip } from "@/components/ui/chip";
import { LiveSearch } from "@/components/ui/live-search";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import {
  type IssueRow,
  listIssues,
  listStaffOptions,
  listVehicleOptions,
} from "@/server/queries/company";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("company");
  return { title: `${t("issues.title")} · ${t("title")}` };
}

const PATH = "/firma/maengel";
const FILTERS = ["unresolved", "open", "in_progress", "resolved", "all"] as const;
type Filter = (typeof FILTERS)[number];
const SEVERITIES = ["critical", "major", "minor"] as const;

/** Column sorts (`?sortierung=fahrzeug|gemeldet`, `&richtung=ab`); the default is the query's (worst first). */
const SORTS = ["schwere", "fahrzeug", "gemeldet"] as const;
type Sort = (typeof SORTS)[number];
const isSort = (value: string | undefined): value is Sort => SORTS.some((s) => s === value);

function sortIssues(rows: IssueRow[], by: Sort, dir: "asc" | "desc"): IssueRow[] {
  if (by === "schwere") return dir === "desc" ? [...rows].reverse() : rows;
  const sign = dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) =>
    by === "fahrzeug"
      ? sign * a.vehicleName.localeCompare(b.vehicleName, "de")
      : sign * (a.reportedAt.getTime() - b.reportedAt.getTime()),
  );
}

export default async function IssuesPage({ searchParams }: PageProps<"/firma/maengel">) {
  await requirePermission("company", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("company");
  const ti = await getTranslations("company.issues");
  const canWrite = can(actor.role, "company", "write");
  const filter: Filter = FILTERS.find((f) => f === param(sp.status)) ?? "unresolved";
  const q = param(sp.q)?.slice(0, 100);
  const vehicleParam = param(sp.fahrzeug);
  const severityParam = param(sp.schwere);
  const severity = SEVERITIES.find((s) => s === severityParam);
  const sortParam = param(sp.sortierung);
  const sortKey: Sort = isSort(sortParam) ? sortParam : "schwere";
  const sortDir: "asc" | "desc" = param(sp.richtung) === "ab" ? "desc" : "asc";

  const [all, vehicles, staff] = await Promise.all([
    listIssues(),
    listVehicleOptions(),
    canWrite ? listStaffOptions() : [],
  ]);
  const vehicleId = vehicles.some((v) => v.id === vehicleParam) ? vehicleParam : undefined;
  // Vehicle, severity and search narrow the list; the status tabs count within that.
  const base = all.filter(
    (i) =>
      (!vehicleId || i.vehicleId === vehicleId) &&
      (!severity || i.severity === severity) &&
      (!q || foldIncludes([i.title, i.description, i.vehicleName, i.vehiclePlate], q)),
  );
  const matches = (status: string, f: Filter) =>
    f === "all" ? true : f === "unresolved" ? status !== "resolved" : status === f;
  const rows = sortIssues(
    base.filter((i) => matches(i.status, filter)),
    sortKey,
    sortDir,
  );
  const sortBy = (key: Sort) => ({
    href: hrefWith(PATH, sp, {
      sortierung: key === "schwere" ? undefined : key,
      richtung: key === sortKey && sortDir === "asc" ? "ab" : undefined,
    }),
    dir: key === sortKey ? sortDir : null,
  });

  return (
    <Page crumbs={[{ label: t("title") }]}>
      <CompanyHeader
        actor={actor}
        actions={
          canWrite ? (
            <ReportIssueButton
              vehicles={vehicles}
              staff={staff}
              defaultReporterId={actor.staffMemberId}
            />
          ) : undefined
        }
      />

      {/* Search, vehicle and severity in one GET form (all in the URL); the status tabs below. */}
      <form method="get" action={PATH} className="flex flex-wrap items-center gap-2">
        {filter !== "unresolved" && <input type="hidden" name="status" value={filter} />}
        {isSort(sortParam) && <input type="hidden" name="sortierung" value={sortParam} />}
        {sortDir === "desc" && <input type="hidden" name="richtung" value="ab" />}
        <label className="sr-only" htmlFor="q">
          {ti("search")}
        </label>
        <LiveSearch
          submitForm
          id="q"
          name="q"
          defaultValue={q}
          placeholder={ti("searchPlaceholder")}
          maxLength={100}
          className="w-72 max-sm:w-full"
        />
        <label className="sr-only" htmlFor="filter-fahrzeug">
          {ti("filterVehicle")}
        </label>
        <AutoSubmitSelect id="filter-fahrzeug" name="fahrzeug" defaultValue={vehicleId ?? ""}>
          <option value="">{ti("allVehicles")}</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} · {v.plate}
            </option>
          ))}
        </AutoSubmitSelect>
        <label className="sr-only" htmlFor="filter-schwere">
          {ti("filterSeverity")}
        </label>
        <AutoSubmitSelect id="filter-schwere" name="schwere" defaultValue={severity ?? ""}>
          <option value="">{ti("allSeverities")}</option>
          {SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {ti(`severity.${s}`)}
            </option>
          ))}
        </AutoSubmitSelect>
      </form>

      <nav
        aria-label={ti("filterLabel")}
        className="flex max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden pb-px shadow-[inset_0_-1px_0_var(--color-border)]"
      >
        {FILTERS.map((f) => (
          <FilterChip
            key={f}
            href={hrefWith(PATH, sp, { status: f === "unresolved" ? undefined : f })}
            active={filter === f}
            count={base.filter((i) => matches(i.status, f)).length}
          >
            {ti(`filters.${f}`)}
          </FilterChip>
        ))}
      </nav>

      <Panel className="overflow-clip">
        {all.length === 0 ? (
          <EmptyState icon={Wrench} title={ti("empty")} hint={ti("emptyHint")} />
        ) : rows.length === 0 ? (
          <EmptyState icon={SearchX} title={ti("emptyFiltered")}>
            <Link
              href={PATH as never}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {ti("resetFilters")}
            </Link>
          </EmptyState>
        ) : (
          <IssuesTable
            rows={rows}
            canWrite={canWrite}
            sort={{
              severity: sortBy("schwere"),
              vehicle: sortBy("fahrzeug"),
              reported: sortBy("gemeldet"),
            }}
          />
        )}
      </Panel>
    </Page>
  );
}
