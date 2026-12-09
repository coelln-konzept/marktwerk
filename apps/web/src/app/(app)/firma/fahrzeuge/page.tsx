import { businessDate, can, foldIncludes } from "@marktwerk/core";
import { Archive, Plus, SearchX, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CompanyHeader } from "@/components/company/company-header";
import { IssuesTable } from "@/components/company/issues-table";
import { Page } from "@/components/shell/page";
import { buttonVariants } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/chip";
import { HealthShape } from "@/components/ui/health";
import { LiveSearch } from "@/components/ui/live-search";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate, formatNumber } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import { listIssues, listVehicles, type VehicleRow } from "@/server/queries/company";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("company");
  return { title: `${t("vehicles.title")} · ${t("title")}` };
}

const PATH = "/firma/fahrzeuge";

/** Column sorts (`?sortierung=faellig`, `&richtung=ab`); the default is by name. */
const SORTS = ["name", "faellig"] as const;
type Sort = (typeof SORTS)[number];
const isSort = (value: string | undefined): value is Sort => SORTS.some((s) => s === value);

/** Sorts a copy; vehicles without a due date stay at the end in both directions. */
function sortVehicles(rows: VehicleRow[], by: Sort, dir: "asc" | "desc"): VehicleRow[] {
  const sign = dir === "desc" ? -1 : 1;
  const byName = (a: VehicleRow, b: VehicleRow) => a.name.localeCompare(b.name, "de");
  return [...rows].sort((a, b) => {
    if (by === "faellig") {
      if (a.nextDueOn === b.nextDueOn) return byName(a, b);
      if (a.nextDueOn === null) return 1;
      if (b.nextDueOn === null) return -1;
      return sign * a.nextDueOn.localeCompare(b.nextDueOn);
    }
    return sign * byName(a, b);
  });
}

export default async function VehiclesPage({ searchParams }: PageProps<"/firma/fahrzeuge">) {
  await requirePermission("company", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("company");
  const tv = await getTranslations("company.vehicles");
  const locale = await getLocale();
  const canWrite = can(actor.role, "company", "write");
  const q = param(sp.q)?.slice(0, 100);
  // Archived vehicles stay findable here (`?archiviert=1`).
  const archived = param(sp.archiviert) === "1";
  const sortParam = param(sp.sortierung);
  const sortKey: Sort = isSort(sortParam) ? sortParam : "name";
  const sortDir: "asc" | "desc" = param(sp.richtung) === "ab" ? "desc" : "asc";
  const [all, unresolvedIssues] = await Promise.all([
    listVehicles(businessDate(), { archived }),
    // Open and in repair: a defect set to "In Reparatur" stays in view until it is fixed.
    archived ? [] : listIssues({ unresolved: true }),
  ]);
  const rows = sortVehicles(
    q ? all.filter((v) => foldIncludes([v.name, v.plate, v.make, v.model, v.insurer], q)) : all,
    sortKey,
    sortDir,
  );
  const sortBy = (key: Sort) => ({
    href: hrefWith(PATH, sp, {
      sortierung: key === "name" ? undefined : key,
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
            <Link
              href={"/firma/fahrzeuge/neu" as never}
              className={buttonVariants({ variant: "default" })}
            >
              <Plus aria-hidden />
              {tv("new")}
            </Link>
          ) : undefined
        }
      />

      {unresolvedIssues.length > 0 && (
        <Panel title={t("tabs.issues")} cardClassName="overflow-clip">
          <IssuesTable rows={unresolvedIssues} canWrite={canWrite} showVehicle />
        </Panel>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <LiveSearch
          standalone={{
            label: tv("search"),
            hidden: {
              sortierung: isSort(sortParam) ? sortParam : undefined,
              richtung: sortDir === "desc" ? "ab" : undefined,
              archiviert: archived ? "1" : undefined,
            },
            className: "flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full",
          }}
          placeholder={tv("searchPlaceholder")}
          maxQueryLength={100}
        />
        <FilterChip
          variant="toggle"
          className="sm:ml-auto"
          active={archived}
          href={hrefWith(PATH, sp, { archiviert: archived ? undefined : "1" })}
          title={archived ? t("archive.hide") : t("archive.show")}
        >
          <Archive aria-hidden className="size-3.5" />
          {t("archive.chip")}
        </FilterChip>
      </div>

      <Panel className="overflow-clip">
        {all.length === 0 && archived ? (
          <EmptyState icon={Archive} title={tv("emptyArchived")}>
            <Link
              href={PATH as never}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {t("archive.hide")}
            </Link>
          </EmptyState>
        ) : rows.length === 0 && q ? (
          <EmptyState icon={SearchX} title={tv("emptyFiltered")}>
            <Link
              href={hrefWith(PATH, sp, { q: undefined }) as never}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {tv("resetFilters")}
            </Link>
          </EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState icon={Truck} title={tv("empty")} hint={tv("emptyHint")}>
            {canWrite && (
              <Link
                href={"/firma/fahrzeuge/neu" as never}
                className={buttonVariants({ variant: "default" })}
              >
                <Plus aria-hidden />
                {tv("new")}
              </Link>
            )}
          </EmptyState>
        ) : (
          <Table cards>
            <caption className="sr-only">{tv("caption")}</caption>
            <THead>
              <tr>
                <TH sort={sortBy("name")}>{tv("cols.vehicle")}</TH>
                <TH>{tv("cols.model")}</TH>
                <TH className="text-right">{tv("cols.odometer")}</TH>
                <TH sort={sortBy("faellig")}>{tv("cols.obligations")}</TH>
                <TH>{tv("cols.issues")}</TH>
                <TH>{tv("cols.insurer")}</TH>
              </tr>
            </THead>
            <tbody>
              {rows.map((v) => {
                const total =
                  v.statusCounts.overdue +
                  v.statusCounts.due +
                  v.statusCounts.soon +
                  v.statusCounts.missing +
                  v.statusCounts.ok;
                const level =
                  v.worstStatus === "overdue"
                    ? "critical"
                    : v.worstStatus === "ok"
                      ? total === 0
                        ? "none"
                        : "ok"
                      : "warn";
                return (
                  <TR key={v.id}>
                    <TD>
                      <Link
                        href={`/firma/fahrzeuge/${v.id}` as never}
                        className="flex flex-col font-semibold text-accent-soft-foreground hover:underline"
                      >
                        {v.name}
                        <span className="tabular font-normal text-muted-foreground text-small">
                          {v.plate}
                        </span>
                      </Link>
                    </TD>
                    <TD label={tv("cols.model")} className="whitespace-nowrap">
                      {[v.make, v.model].filter(Boolean).join(" ") || t("none")}
                    </TD>
                    <TD
                      label={tv("cols.odometer")}
                      className="tabular whitespace-nowrap text-right max-sm:text-left"
                    >
                      {v.odometerKm === null ? (
                        t("none")
                      ) : (
                        <span className="flex flex-col max-sm:flex-row max-sm:flex-wrap max-sm:gap-x-2">
                          <span>{formatNumber(v.odometerKm, locale, 0)} km</span>
                          {v.odometerRecordedOn && (
                            <span className="text-muted-foreground text-small">
                              {tv("asOf", { date: formatDate(v.odometerRecordedOn, locale) })}
                            </span>
                          )}
                        </span>
                      )}
                    </TD>
                    <TD label={tv("cols.obligations")}>
                      <span className="inline-flex items-center gap-1.5 text-small">
                        <HealthShape level={level} />
                        <span>
                          {total === 0
                            ? tv("obligationsNone")
                            : v.statusCounts.overdue > 0
                              ? tv("overdueCount", { count: v.statusCounts.overdue })
                              : v.statusCounts.due > 0
                                ? tv("dueCount", { count: v.statusCounts.due })
                                : v.statusCounts.soon > 0
                                  ? tv("soonCount", { count: v.statusCounts.soon })
                                  : v.statusCounts.missing > 0
                                    ? tv("missingCount", { count: v.statusCounts.missing })
                                    : tv("obligationsOk")}
                        </span>
                      </span>
                      {v.nextDueOn && (
                        <span className="tabular block text-muted-foreground text-small">
                          {tv("nextDue", { date: formatDate(v.nextDueOn, locale) })}
                        </span>
                      )}
                    </TD>
                    <TD label={tv("cols.issues")}>
                      <span className="inline-flex items-center gap-1.5 text-small">
                        <HealthShape
                          level={
                            v.criticalIssues > 0 ? "critical" : v.openIssues > 0 ? "warn" : "none"
                          }
                        />
                        <span>
                          {v.openIssues === 0
                            ? tv("issuesNone")
                            : v.criticalIssues > 0
                              ? `${tv("issuesOpen", { count: v.openIssues })}, ${tv("issuesCritical", { count: v.criticalIssues })}`
                              : tv("issuesOpen", { count: v.openIssues })}
                        </span>
                      </span>
                    </TD>
                    <TD
                      label={tv("cols.insurer")}
                      className="max-w-48 truncate max-sm:max-w-none"
                      title={v.insurer ?? undefined}
                    >
                      {v.insurer ?? t("none")}
                    </TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>
    </Page>
  );
}
