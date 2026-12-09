import {
  businessDate,
  can,
  PERMIT_STATUSES,
  type PermitCategory,
  type PermitStatus,
} from "@marktwerk/core";
import { ChevronDown, FileCheck2, Settings2, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { NewPermitDialog } from "@/components/permits/new-permit-dialog";
import { PermitDrawer } from "@/components/permits/permit-drawer";
import { DatesChangedBadge, PermitStateBadge } from "@/components/permits/permit-state-badge";
import { Page, PageHeader } from "@/components/shell/page";
import { buttonVariants } from "@/components/ui/button";
import { DueBadge } from "@/components/ui/due-badge";
import { FilterBar, FilterChip, FilterChips, FilterGroup } from "@/components/ui/filter-bar";
import { Panel, PanelBody } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { formatDateShortYear } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { cn } from "@/lib/utils";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { isPermitId, listPermitsHub, type PermitListItem } from "@/server/queries/permits";
import { listActivePresetOptions } from "@/server/queries/presets";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("permits") };
}

const PATH = "/genehmigungen";

const isStatus = (v: string | undefined): v is PermitStatus =>
  Boolean(v && (PERMIT_STATUSES as readonly string[]).includes(v));

function PermitRow({
  item,
  href,
  selected,
  today,
  locale,
  tHub,
}: {
  item: PermitListItem;
  href: string;
  selected: boolean;
  today: string;
  locale: string;
  tHub: Awaited<ReturnType<typeof getTranslations<"logbook">>>;
}) {
  const secondary =
    item.scope === "season_bundle"
      ? [
          item.bundleMarkets.length > 0
            ? tHub("bundleSummary", {
                markets: item.bundleMarkets.length,
                dates: item.coveredEventCount,
              })
            : null,
          item.authorityName,
        ]
          .filter(Boolean)
          .join(" · ")
      : item.authorityName;

  return (
    <li
      className={cn(
        "flex items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 transition-colors hover:bg-hover",
        selected && "bg-accent-soft/60",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <Link href={href as never} className="truncate font-medium hover:underline">
            {item.title}
          </Link>
          {item.scope === "event" && item.eventStartsOn && (
            <span className="shrink-0 tabular text-muted-foreground text-tiny">
              {formatDateShortYear(item.eventStartsOn, locale, today)}
            </span>
          )}
          {secondary && (
            <span className="truncate text-muted-foreground text-tiny">{secondary}</span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {item.datesChangedAt && <DatesChangedBadge />}
        {item.status === "open" && item.applyBy && (
          <DueBadge dueOn={item.applyBy} today={today} withDate />
        )}
        {item.status === "applied" && item.expectedDecisionOn && (
          <span
            className={cn(
              "tabular text-tiny",
              item.answerOverdue ? "font-medium text-warn-foreground" : "text-muted-foreground",
            )}
          >
            {tHub("expectedBy", {
              date: formatDateShortYear(item.expectedDecisionOn, locale, today),
            })}
          </span>
        )}
        {item.status === "granted" && item.validUntil && (item.expired || item.expiring) && (
          <span
            className={cn(
              "tabular text-tiny",
              item.expired
                ? "font-medium text-critical-foreground"
                : "font-medium text-warn-foreground",
            )}
          >
            {tHub("validUntil", { date: formatDateShortYear(item.validUntil, locale, today) })}
          </span>
        )}
        <PermitStateBadge status={item.status} category={item.category} />
      </div>
    </li>
  );
}

/**
 * Genehmigungen & Buchungen (ADR 0026): Saison-first hub showing cross-market Saison-Buchungen
 * (e.g. Toiletten) at the top, followed by each Markt's seasonal & per-Termin permits.
 */
export default async function PermitsPage({ searchParams }: PageProps<"/genehmigungen">) {
  await requirePermission("permit", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("logbook");
  const tCat = await getTranslations("permitCategories");
  const tStatus = await getTranslations("permitStatus");
  const locale = await getLocale();
  const today = businessDate();
  const canWrite = can(actor.role, "permit", "write");

  const seasonParam = param(sp.saison);
  const season: number | "all" | undefined =
    seasonParam === "alle"
      ? "all"
      : seasonParam && /^\d{4}$/.test(seasonParam)
        ? Number(seasonParam)
        : undefined;
  const categoryParam = param(sp.kategorie);
  const category: PermitCategory | undefined =
    categoryParam === "city" || categoryParam === "external" ? categoryParam : undefined;
  const statusParam = param(sp.status);
  const status = isStatus(statusParam) ? statusParam : undefined;
  const focusParam = param(sp.fokus);
  const focus =
    focusParam === "actionable" || focusParam === "dates_changed" ? focusParam : undefined;
  const marketParam = param(sp.markt);
  const presetId = isPermitId(marketParam) ? marketParam : undefined;
  const drawerParam = param(sp.genehmigung);
  const drawerId = isPermitId(drawerParam) ? drawerParam : undefined;

  const [hub, markets, contacts] = await Promise.all([
    listPermitsHub(actor, { season, category, status, focus, presetId, revealId: drawerId }, today),
    canWrite ? listActivePresetOptions() : Promise.resolve([]),
    canWrite ? listContactOptions() : Promise.resolve([]),
  ]);

  const chosenFilters = Boolean(category || status || focus || presetId || seasonParam);
  if (hub.drawerHidden && !chosenFilters) {
    redirect(
      hrefWith(PATH, sp, {
        saison: "alle",
        kategorie: undefined,
        status: undefined,
        fokus: undefined,
        markt: undefined,
      }) as never,
    );
  }

  const defaultSeasonNumber =
    typeof hub.selectedSeason === "number" ? hub.selectedSeason : Number(today.slice(0, 4));
  const totalShown =
    hub.bundles.length +
    hub.marketGroups.reduce((s, g) => s + g.seasonPermits.length + g.eventPermits.length, 0) +
    hub.unassignedEventPermits.length;

  return (
    <Page crumbs={[{ label: t("title") }]}>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canWrite && (
              <>
                <Link
                  href="/einstellungen/genehmigungen"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  {t("settingsLink")}
                </Link>
                <NewPermitDialog
                  markets={markets}
                  contacts={contacts}
                  defaultSeason={defaultSeasonNumber}
                />
              </>
            )}
          </div>
        }
      />

      {/* Season + Focus + Status Filters */}
      <FilterBar>
        <FilterGroup label={t("seasonLabel")}>
          <FilterChips>
            {hub.seasons.map((y) => (
              <FilterChip
                key={y}
                href={hrefWith(PATH, sp, { saison: String(y) })}
                active={hub.selectedSeason === y}
              >
                {y}
              </FilterChip>
            ))}
            <FilterChip
              href={hrefWith(PATH, sp, { saison: "alle" })}
              active={hub.selectedSeason === "all"}
            >
              {t("allSeasons")}
            </FilterChip>
          </FilterChips>
        </FilterGroup>

        <FilterGroup label={t("focusLabel")}>
          <FilterChips>
            <FilterChip
              href={hrefWith(PATH, sp, { fokus: undefined, status: undefined })}
              active={!focus && !status}
            >
              {t("allCount", { count: hub.counts.total })}
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { fokus: "actionable", status: undefined })}
              active={focus === "actionable"}
            >
              {t("actionableCount", { count: hub.counts.actionable })}
            </FilterChip>
            {hub.counts.datesChanged > 0 && (
              <FilterChip
                href={hrefWith(PATH, sp, { fokus: "dates_changed", status: undefined })}
                active={focus === "dates_changed"}
              >
                <TriangleAlert className="mr-1 inline size-3.5 text-warn-foreground" aria-hidden />
                {t("datesChangedCount", { count: hub.counts.datesChanged })}
              </FilterChip>
            )}
            <FilterChip
              href={hrefWith(PATH, sp, { status: "open", fokus: undefined })}
              active={status === "open"}
            >
              {tStatus("open")} ({hub.counts.open})
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { status: "applied", fokus: undefined })}
              active={status === "applied"}
            >
              {tStatus("applied")} ({hub.counts.applied})
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { status: "granted", fokus: undefined })}
              active={status === "granted"}
            >
              {tStatus("granted")} ({hub.counts.granted})
            </FilterChip>
          </FilterChips>
        </FilterGroup>

        <FilterGroup label={t("categoryLabel")}>
          <FilterChips>
            <FilterChip href={hrefWith(PATH, sp, { kategorie: undefined })} active={!category}>
              {t("allCategories")}
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { kategorie: "city" })}
              active={category === "city"}
            >
              {tCat("city")}
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { kategorie: "external" })}
              active={category === "external"}
            >
              {tCat("external")}
            </FilterChip>
          </FilterChips>
        </FilterGroup>
      </FilterBar>

      {totalShown === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={FileCheck2} title={t("emptyTitle")} hint={t("emptyHint")} />
          </PanelBody>
        </Panel>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Block 1: Cross-market Season Bundles (e.g. Toiletten) */}
          {hub.bundles.length > 0 && (
            <Panel
              title={t("bundlesTitle")}
              titleId="season-bundles-title"
              cardClassName="overflow-hidden"
            >
              <ul className="m-0 list-none divide-y p-0">
                {hub.bundles.map((item) => (
                  <PermitRow
                    key={item.id}
                    item={item}
                    href={hrefWith(PATH, sp, { genehmigung: item.id })}
                    selected={drawerId === item.id}
                    today={today}
                    locale={locale}
                    tHub={t}
                  />
                ))}
              </ul>
            </Panel>
          )}

          {/* Block 2: Market-grouped permits */}
          {hub.marketGroups.map((group) => {
            const perEventOpen = group.eventPermits.filter((p) => p.status === "open").length;
            const perEventAllGranted =
              group.eventPermits.length > 0 &&
              group.eventPermits.every(
                (p) => p.status === "granted" || p.status === "not_required",
              );
            const perEventContainsSelected = group.eventPermits.some((p) => p.id === drawerId);

            return (
              <Panel
                key={group.presetId}
                title={group.presetName}
                meta={
                  <span className="flex items-center gap-3 text-muted-foreground text-tiny">
                    {group.coveredEventCount > 0 && (
                      <span className="tabular">
                        {t("datesCount", { count: group.coveredEventCount })}
                      </span>
                    )}
                    {canWrite && (
                      <Link
                        href={`/vorlagen/${group.presetId}` as never}
                        title={t("editBlueprints")}
                        aria-label={`${group.presetName}: ${t("editBlueprints")}`}
                        className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Settings2 className="size-3.5" aria-hidden />
                      </Link>
                    )}
                  </span>
                }
                cardClassName="overflow-hidden"
              >
                {group.seasonPermits.length > 0 && (
                  <ul className="m-0 list-none divide-y p-0">
                    {group.seasonPermits.map((item) => (
                      <PermitRow
                        key={item.id}
                        item={item}
                        href={hrefWith(PATH, sp, { genehmigung: item.id })}
                        selected={drawerId === item.id}
                        today={today}
                        locale={locale}
                        tHub={t}
                      />
                    ))}
                  </ul>
                )}

                {group.eventPermits.length > 0 && (
                  <details
                    open={perEventContainsSelected}
                    className={cn("group", group.seasonPermits.length > 0 && "border-t")}
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-surface-2/40 px-4 py-2 text-muted-foreground text-tiny transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <ChevronDown
                          className="size-3.5 transition-transform duration-150 group-open:rotate-180"
                          aria-hidden
                        />
                        {t("perEventSubheading", { count: group.eventPermits.length })}
                      </span>
                      <span className="tabular">
                        {perEventOpen > 0
                          ? t("perEventOpenSummary", { count: perEventOpen })
                          : perEventAllGranted
                            ? t("perEventAllGranted")
                            : null}
                      </span>
                    </summary>
                    <ul className="m-0 list-none divide-y border-t p-0">
                      {group.eventPermits.map((item) => (
                        <PermitRow
                          key={item.id}
                          item={item}
                          href={hrefWith(PATH, sp, { genehmigung: item.id })}
                          selected={drawerId === item.id}
                          today={today}
                          locale={locale}
                          tHub={t}
                        />
                      ))}
                    </ul>
                  </details>
                )}
              </Panel>
            );
          })}

          {/* Unassigned ad-hoc event permits */}
          {hub.unassignedEventPermits.length > 0 && (
            <Panel title={t("otherEventsTitle")} cardClassName="overflow-hidden">
              <ul className="m-0 list-none divide-y p-0">
                {hub.unassignedEventPermits.map((item) => (
                  <PermitRow
                    key={item.id}
                    item={item}
                    href={hrefWith(PATH, sp, { genehmigung: item.id })}
                    selected={drawerId === item.id}
                    today={today}
                    locale={locale}
                    tHub={t}
                  />
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}

      {drawerId && (
        <PermitDrawer id={drawerId} closeHref={hrefWith(PATH, sp, { genehmigung: undefined })} />
      )}
    </Page>
  );
}
