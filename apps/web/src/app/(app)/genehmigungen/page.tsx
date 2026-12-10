import {
  businessDate,
  can,
  PERMIT_STATUSES,
  type PermitCategory,
  type PermitStatus,
} from "@marktwerk/core";
import {
  ArrowRight,
  CalendarRange,
  Check,
  CircleAlert,
  CircleDot,
  FileCheck2,
  Hourglass,
  type LucideIcon,
  Settings2,
  TriangleAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ExpandablePermitRow } from "@/components/permits/expandable-permit-row";
import { NewPermitDialog } from "@/components/permits/new-permit-dialog";
import { PermitDrawer } from "@/components/permits/permit-drawer";
import { PermitMatrix } from "@/components/permits/permit-matrix";
import { DatesChangedBadge, PermitStateBadge } from "@/components/permits/permit-state-badge";
import { PermitStatusFlow } from "@/components/permits/permit-status-flow";
import { Page, PageHeader } from "@/components/shell/page";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { buttonVariants } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/chip";
import { DueBadge } from "@/components/ui/due-badge";
import { TAB_SCROLL_ROW } from "@/components/ui/filter-bar";
import { Panel, PanelBody } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { StatusBadge, type Tone } from "@/components/ui/status-badge";
import { formatDateShortYear } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { cn } from "@/lib/utils";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import {
  isPermitId,
  listEventsForPermitDialog,
  listPermitsHub,
  type PermitListItem,
  type PermitMarketGroup,
  type PermitsHubSort,
} from "@/server/queries/permits";
import { listActivePresetOptions } from "@/server/queries/presets";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("permits") };
}

const PATH = "/genehmigungen";
const OTHER_KEY = "sonstige";
/** Rail key for the cross-market season bookings (pinned above the markets). */
const BUNDLES_KEY = "saison-buchungen";

const isStatus = (v: string | undefined): v is PermitStatus =>
  Boolean(v && (PERMIT_STATUSES as readonly string[]).includes(v));

function PermitRow({
  item,
  href,
  selected,
  today,
  locale,
  tHub,
  tDrawer,
  canWrite,
  canOpenEvents,
}: {
  item: PermitListItem;
  href: string;
  selected: boolean;
  today: string;
  locale: string;
  tHub: Awaited<ReturnType<typeof getTranslations<"logbook">>>;
  tDrawer: DrawerT;
  canWrite: boolean;
  canOpenEvents?: boolean;
}) {
  // Season bookings: the title says enough; provider and covered markets live in the drawer.
  const secondary = item.scope === "season_bundle" ? null : item.authorityName;
  // The drawer link names the market (`markt`); without `genehmigung` it pins the rail selection.
  const pinUrl = new URL(href, "http://local");
  pinUrl.searchParams.delete("genehmigung");

  return (
    <ExpandablePermitRow
      selected={selected}
      pinHref={pinUrl.pathname + pinUrl.search}
      expandLabel={tHub("rowExpand", { title: item.title })}
      collapseLabel={tHub("rowCollapse", { title: item.title })}
      details={
        <PermitRowDetails
          item={item}
          href={href}
          today={today}
          locale={locale}
          tHub={tHub}
          tDrawer={tDrawer}
          canWrite={canWrite}
        />
      }
      summary={
        <div className="flex min-w-0 flex-1 items-center justify-between gap-x-4 gap-y-1">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <Link
                href={href as never}
                scroll={false}
                className="truncate font-medium hover:underline"
              >
                {item.title}
              </Link>
              {item.scope === "event" &&
                item.eventStartsOn &&
                (canOpenEvents && item.eventId ? (
                  <Link
                    href={`/veranstaltungen/${item.eventId}` as never}
                    className="shrink-0 tabular text-muted-foreground text-tiny transition-colors hover:text-primary hover:underline"
                  >
                    {formatDateShortYear(item.eventStartsOn, locale, today)}
                  </Link>
                ) : (
                  <span className="shrink-0 tabular text-muted-foreground text-tiny">
                    {formatDateShortYear(item.eventStartsOn, locale, today)}
                  </span>
                ))}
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
        </div>
      }
    />
  );
}

type DrawerT = Awaited<ReturnType<typeof getTranslations<"permitDrawer">>>;

/** Folded-open part of a permit row: the key facts, the status steps and a way into the drawer. */
function PermitRowDetails({
  item,
  href,
  today,
  locale,
  tHub,
  tDrawer,
  canWrite,
}: {
  item: PermitListItem;
  href: string;
  today: string;
  locale: string;
  tHub: HubT;
  tDrawer: DrawerT;
  canWrite: boolean;
}) {
  const date = (d: string | null) => (d ? formatDateShortYear(d, locale, today) : null);
  // Dates of a later stage survive a step back (so a step forward again restores them); show only
  // the ones that belong to the stage the permit is at now.
  const applied = item.status === "applied" || item.status === "granted";
  const granted = item.status === "granted";
  const validity =
    granted && (item.validFrom || item.validUntil)
      ? [date(item.validFrom), date(item.validUntil)].filter(Boolean).join(" – ")
      : null;
  const facts: { label: string; value: React.ReactNode }[] = [
    { label: tDrawer("fields.applyBy"), value: item.status === "open" ? date(item.applyBy) : null },
    { label: tDrawer("fields.appliedAt"), value: applied ? date(item.appliedAt) : null },
    {
      label: tDrawer("fields.expectedDecisionOn"),
      value: item.status === "applied" ? date(item.expectedDecisionOn) : null,
    },
    { label: tDrawer("fields.grantedAt"), value: granted ? date(item.grantedAt) : null },
    { label: tDrawer("fields.validity"), value: validity },
    { label: tDrawer("fields.referenceNo"), value: item.referenceNo },
    {
      label: tDrawer("fields.contact"),
      value: item.authorityName ? (
        <span className="flex flex-wrap gap-x-2">
          <span>{item.authorityName}</span>
          {item.authorityEmail && (
            <a href={`mailto:${item.authorityEmail}`} className="text-primary hover:underline">
              {item.authorityEmail}
            </a>
          )}
        </span>
      ) : null,
    },
  ].filter((f) => f.value);

  return (
    <div className="flex flex-col gap-3">
      {facts.length > 0 && (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-small sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="m-0 min-w-0 tabular">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <PermitStatusFlow
        permitId={item.id}
        status={item.status}
        category={item.category}
        canWrite={canWrite}
        today={today}
        datesChangedAt={item.datesChangedAt}
        eventId={item.eventId}
        authorityEmail={item.authorityEmail}
        authorityName={item.authorityName}
        dates={{
          appliedAt: item.appliedAt,
          expectedDecisionOn: item.expectedDecisionOn,
          grantedAt: item.grantedAt,
          validFrom: item.validFrom,
          validUntil: item.validUntil,
          referenceNo: item.referenceNo,
        }}
      />
      <div>
        <Link
          href={href as never}
          scroll={false}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          {tHub("rowAllDetails")}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

type HubT = Awaited<ReturnType<typeof getTranslations<"logbook">>>;

function marketHealth(
  items: PermitListItem[],
  today: string,
  tHub: HubT,
): { tone: Tone; icon: LucideIcon; label: string } {
  const relevant = items.filter((p) => {
    const isPastEvent = p.scope === "event" && p.eventStartsOn !== null && p.eventStartsOn < today;
    return !(isPastEvent && (p.status === "granted" || p.status === "not_required"));
  });

  const datesChanged = relevant.filter((p) => p.datesChangedAt !== null).length;
  if (datesChanged > 0) {
    return { tone: "warn", icon: TriangleAlert, label: tHub("healthDatesChanged") };
  }

  const overdue = relevant.filter((p) => p.overdue || p.expired || p.answerOverdue).length;
  if (overdue > 0) {
    return {
      tone: "critical",
      icon: CircleAlert,
      label: tHub("healthOverdue", { count: overdue }),
    };
  }

  const open = relevant.filter((p) => p.status === "open").length;
  if (open > 0) {
    return { tone: "neutral", icon: CircleDot, label: tHub("healthOpen", { count: open }) };
  }

  const applied = relevant.filter((p) => p.status === "applied").length;
  if (applied > 0) {
    return {
      tone: "waiting",
      icon: Hourglass,
      label: tHub("healthApplied", { count: applied }),
    };
  }

  return { tone: "ok", icon: Check, label: tHub("healthComplete") };
}

function MarketHealthBadge({
  items,
  today,
  tHub,
}: {
  items: PermitListItem[];
  today: string;
  tHub: HubT;
}) {
  const { tone, icon, label } = marketHealth(items, today, tHub);
  return (
    <StatusBadge tone={tone} icon={icon}>
      {label}
    </StatusBadge>
  );
}

const INLINE_TONE_TEXT: Record<Tone, string> = {
  ok: "text-status-ok",
  warn: "text-status-warn",
  critical: "text-status-critical",
  neutral: "text-status-neutral",
  info: "text-status-info",
  waiting: "text-status-waiting",
};

/** Compact health for the market rail's meta line: colour + icon + text, no pill. */
function MarketHealthInline({
  items,
  today,
  tHub,
}: {
  items: PermitListItem[];
  today: string;
  tHub: HubT;
}) {
  const { tone, icon: Icon, label } = marketHealth(items, today, tHub);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap font-medium",
        INLINE_TONE_TEXT[tone],
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" strokeWidth={2.25} />
      {label}
    </span>
  );
}

/**
 * Genehmigungen & Buchungen (ADR 0026): Cross-market Saison-Buchungen at the top, followed by
 * a Master–Detail split view (urgency-sorted Markets rail on the left, selected Market's
 * seasonal permits + Termin × Permit-Type matrix on the right).
 */
export default async function PermitsPage({ searchParams }: PageProps<"/genehmigungen">) {
  await requirePermission("permit", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("logbook");
  const tCat = await getTranslations("permitCategories");
  const tStatus = await getTranslations("permitStatus");
  const tDrawer = await getTranslations("permitDrawer");
  const locale = await getLocale();
  const today = businessDate();
  const canWrite = can(actor.role, "permit", "write");
  const canOpenEvents = can(actor.role, "event", "read");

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
  const selectedPresetParam = isPermitId(marketParam) ? marketParam : undefined;
  const drawerParam = param(sp.genehmigung);
  const drawerId = isPermitId(drawerParam) ? drawerParam : undefined;
  const sortParam = param(sp.sortierung);
  const sort: PermitsHubSort =
    sortParam === "faelligkeit" ? "deadline" : sortParam === "name" ? "name" : "urgency";

  // Fetch all markets for the current filters so the left rail always shows the full market list.
  const [hub, markets, contacts, eventOptions] = await Promise.all([
    listPermitsHub(actor, { season, category, status, focus, revealId: drawerId, sort }, today),
    canWrite ? listActivePresetOptions() : Promise.resolve([]),
    canWrite ? listContactOptions() : Promise.resolve([]),
    canWrite ? listEventsForPermitDialog(actor) : Promise.resolve([]),
  ]);

  const chosenFilters = Boolean(category || status || focus || seasonParam);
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

  // Resolve which market (or "sonstige") is active in the right detail pane.
  const drawerMarketId = drawerId
    ? hub.marketGroups.find(
        (g) =>
          g.seasonPermits.some((p) => p.id === drawerId) ||
          g.eventPermits.some((p) => p.id === drawerId),
      )?.presetId
    : undefined;
  const drawerInUnassigned =
    Boolean(drawerId) && hub.unassignedEventPermits.some((p) => p.id === drawerId);
  const drawerInBundles = Boolean(drawerId) && hub.bundles.some((p) => p.id === drawerId);

  let selectedKey: string | null = null;
  if (marketParam === BUNDLES_KEY && hub.bundles.length > 0) {
    selectedKey = BUNDLES_KEY;
  } else if (marketParam === OTHER_KEY && hub.unassignedEventPermits.length > 0) {
    selectedKey = OTHER_KEY;
  } else if (
    selectedPresetParam &&
    hub.marketGroups.some((g) => g.presetId === selectedPresetParam)
  ) {
    selectedKey = selectedPresetParam;
  } else if (drawerMarketId) {
    selectedKey = drawerMarketId;
  } else if (drawerInUnassigned) {
    selectedKey = OTHER_KEY;
  } else if (drawerInBundles) {
    selectedKey = BUNDLES_KEY;
  } else if (hub.marketGroups[0]) {
    selectedKey = hub.marketGroups[0].presetId;
  } else if (hub.bundles.length > 0) {
    selectedKey = BUNDLES_KEY;
  } else if (hub.unassignedEventPermits.length > 0) {
    selectedKey = OTHER_KEY;
  }

  const selectedGroup: PermitMarketGroup | null =
    selectedKey && selectedKey !== OTHER_KEY && selectedKey !== BUNDLES_KEY
      ? (hub.marketGroups.find((g) => g.presetId === selectedKey) ?? null)
      : null;

  const hasSplitContent =
    hub.bundles.length > 0 || hub.marketGroups.length > 0 || hub.unassignedEventPermits.length > 0;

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
                  events={eventOptions}
                  defaultSeason={defaultSeasonNumber}
                  defaultPresetId={selectedGroup?.presetId}
                />
              </>
            )}
          </div>
        }
      />

      {/* Toolbar: status/focus tabs on their own row, season/category/sort below. Fixed rows, so the
          layout doesn't jump when a season shows more or fewer tabs (e.g. "Termine geändert"). */}
      <div className="flex flex-col gap-3">
        <div className="border-b">
          <nav aria-label={t("focusLabel")} className={TAB_SCROLL_ROW}>
            <FilterChip
              href={hrefWith(PATH, sp, { fokus: undefined, status: undefined })}
              active={!focus && !status}
              count={hub.counts.total}
            >
              {t("focusAll")}
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { fokus: "actionable", status: undefined })}
              active={focus === "actionable"}
              count={hub.counts.actionable}
            >
              {t("focusActionable")}
            </FilterChip>
            {hub.counts.datesChanged > 0 && (
              <FilterChip
                href={hrefWith(PATH, sp, { fokus: "dates_changed", status: undefined })}
                active={focus === "dates_changed"}
                count={hub.counts.datesChanged}
              >
                <TriangleAlert className="size-3.5 text-warn-foreground" aria-hidden />
                {tStatus("datesChanged")}
              </FilterChip>
            )}
            <FilterChip
              href={hrefWith(PATH, sp, { status: "open", fokus: undefined })}
              active={status === "open"}
              count={hub.counts.open}
            >
              {t("statusOpen")}
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { status: "applied", fokus: undefined })}
              active={status === "applied"}
              count={hub.counts.applied}
            >
              {tStatus("applied")}
            </FilterChip>
            <FilterChip
              href={hrefWith(PATH, sp, { status: "granted", fokus: undefined })}
              active={status === "granted"}
              count={hub.counts.granted}
            >
              {tStatus("granted")}
            </FilterChip>
            {hub.counts.notRequired > 0 && (
              <FilterChip
                href={hrefWith(PATH, sp, { status: "not_required", fokus: undefined })}
                active={status === "not_required"}
                count={hub.counts.notRequired}
              >
                {t("statusNotRequired")}
              </FilterChip>
            )}
          </nav>
        </div>

        <form method="get" action={PATH} className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {focus && <input type="hidden" name="fokus" value={focus} />}
          {status && <input type="hidden" name="status" value={status} />}
          {marketParam && <input type="hidden" name="markt" value={marketParam} />}
          {drawerId && <input type="hidden" name="genehmigung" value={drawerId} />}

          <div className="inline-flex items-center gap-1.5 text-muted-foreground text-tiny">
            <label htmlFor="permits-season">{t("seasonLabel")}</label>
            <AutoSubmitSelect
              id="permits-season"
              name="saison"
              defaultValue={hub.selectedSeason === "all" ? "alle" : String(hub.selectedSeason)}
              className="min-h-8 py-1 text-small"
            >
              {hub.seasons.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
              <option value="alle">{t("allSeasons")}</option>
            </AutoSubmitSelect>
          </div>

          <div className="inline-flex items-center gap-1.5 text-muted-foreground text-tiny">
            <label htmlFor="permits-category">{t("categoryLabel")}</label>
            <AutoSubmitSelect
              id="permits-category"
              name="kategorie"
              defaultValue={category ?? ""}
              className="min-h-8 py-1 text-small"
            >
              <option value="">{t("allCategories")}</option>
              <option value="city">{tCat("city")}</option>
              <option value="external">{tCat("external")}</option>
            </AutoSubmitSelect>
          </div>

          <div className="inline-flex items-center gap-1.5 text-muted-foreground text-tiny">
            <label htmlFor="permits-sort">{t("sortLabel")}</label>
            <AutoSubmitSelect
              id="permits-sort"
              name="sortierung"
              defaultValue={sortParam ?? "dringlichkeit"}
              className="min-h-8 py-1 text-small"
            >
              <option value="dringlichkeit">{t("sortUrgency")}</option>
              <option value="faelligkeit">{t("sortDeadline")}</option>
              <option value="name">{t("sortName")}</option>
            </AutoSubmitSelect>
          </div>
        </form>
      </div>

      {totalShown === 0 ? (
        <Panel>
          <PanelBody>
            <EmptyState icon={FileCheck2} title={t("emptyTitle")} hint={t("emptyHint")} />
          </PanelBody>
        </Panel>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Master–detail: season bookings (pinned) and markets on the left, selection on the right */}
          {hasSplitContent && (
            <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[276px_minmax(0,1fr)]">
              {/* Left Rail: Markets */}
              <nav
                aria-label={t("marketsRailTitle")}
                className="flex flex-col overflow-hidden rounded-xl border bg-card lg:sticky lg:top-18 lg:max-h-[calc(100svh-5.5rem)]"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-surface-2/40 px-3.5 py-2.5 text-muted-foreground text-tiny">
                  <span className="font-semibold text-foreground-2">{t("marketsRailTitle")}</span>
                  <span className="tabular">
                    {t("marketsCount", { count: hub.marketGroups.length })}
                  </span>
                </div>
                {hub.bundles.length > 0 && (
                  <div className="shrink-0 border-b-4 border-b-surface-2/60">
                    <Link
                      href={
                        hrefWith(PATH, sp, {
                          markt: BUNDLES_KEY,
                          genehmigung: undefined,
                        }) as never
                      }
                      scroll={false}
                      aria-current={selectedKey === BUNDLES_KEY ? "page" : undefined}
                      className={cn(
                        "flex items-start gap-2 px-3.5 py-2.5 transition-colors hover:bg-hover",
                        selectedKey === BUNDLES_KEY && "bg-accent-soft/65",
                      )}
                    >
                      {/* -mx-0.5: the 14px icon takes the 10px slot of the market dots, so names align */}
                      <CalendarRange
                        className="-mx-0.5 mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            "text-small leading-snug",
                            selectedKey === BUNDLES_KEY
                              ? "font-semibold text-foreground"
                              : "font-medium",
                          )}
                        >
                          {t("bundlesTitle")}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-tiny">
                          <span className="tabular">
                            {t("bundlesCount", { count: hub.bundles.length })}
                          </span>
                          <span aria-hidden>·</span>
                          <MarketHealthInline items={hub.bundles} today={today} tHub={t} />
                        </div>
                      </div>
                    </Link>
                  </div>
                )}
                <ul className="m-0 max-h-60 list-none divide-y overflow-y-auto p-0 lg:max-h-none lg:flex-1">
                  {hub.marketGroups.map((group) => {
                    const active = selectedKey === group.presetId;
                    const allItems = [...group.seasonPermits, ...group.eventPermits];
                    return (
                      <li key={group.presetId}>
                        <Link
                          href={
                            hrefWith(PATH, sp, {
                              markt: group.presetId,
                              genehmigung: undefined,
                            }) as never
                          }
                          scroll={false}
                          aria-current={active ? "page" : undefined}
                          title={group.presetName}
                          className={cn(
                            "flex items-start gap-2 px-3.5 py-2.5 transition-colors hover:bg-hover",
                            active && "bg-accent-soft/65",
                          )}
                        >
                          <span
                            className="mt-1.5 size-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor: group.presetColor ?? "var(--muted-foreground)",
                            }}
                            aria-hidden
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className={cn(
                                "line-clamp-2 break-words text-small leading-snug",
                                active ? "font-semibold text-foreground" : "font-medium",
                              )}
                            >
                              {group.presetName}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-tiny">
                              {group.coveredEventCount > 0 && (
                                <>
                                  <span className="tabular">
                                    {t("datesCount", { count: group.coveredEventCount })}
                                  </span>
                                  <span aria-hidden>·</span>
                                </>
                              )}
                              <MarketHealthInline items={allItems} today={today} tHub={t} />
                            </div>
                          </div>
                        </Link>
                      </li>
                    );
                  })}

                  {hub.unassignedEventPermits.length > 0 && (
                    <li>
                      <Link
                        href={
                          hrefWith(PATH, sp, {
                            markt: OTHER_KEY,
                            genehmigung: undefined,
                          }) as never
                        }
                        scroll={false}
                        aria-current={selectedKey === OTHER_KEY ? "page" : undefined}
                        className={cn(
                          "flex items-start gap-2 py-2.5 pr-3.5 pl-8 transition-colors hover:bg-hover",
                          selectedKey === OTHER_KEY && "bg-accent-soft/65",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className={cn(
                              "line-clamp-2 break-words text-small leading-snug",
                              selectedKey === OTHER_KEY
                                ? "font-semibold text-foreground"
                                : "font-medium",
                            )}
                          >
                            {t("otherEventsTitle")}
                          </div>
                          <div className="mt-0.5 text-tiny">
                            <MarketHealthInline
                              items={hub.unassignedEventPermits}
                              today={today}
                              tHub={t}
                            />
                          </div>
                        </div>
                      </Link>
                    </li>
                  )}
                </ul>
              </nav>

              {/* Right Detail Pane: Selected Market (or Unassigned Single Dates) */}
              {selectedKey === BUNDLES_KEY ? (
                <section
                  aria-labelledby="selected-bundles-heading"
                  className="min-w-0 overflow-hidden rounded-xl border bg-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CalendarRange
                        className="size-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <h2
                        id="selected-bundles-heading"
                        className="m-0 truncate font-semibold text-[16px] leading-tight"
                      >
                        {t("bundlesTitle")}
                      </h2>
                    </div>
                    <MarketHealthBadge items={hub.bundles} today={today} tHub={t} />
                  </div>
                  <div className="border-b bg-surface-2/40 px-4 py-2 font-semibold text-foreground-2 text-tiny">
                    {t("bundlesSectionHeading", { count: hub.bundles.length })}
                  </div>
                  <ul className="m-0 list-none divide-y p-0">
                    {hub.bundles.map((item) => (
                      <PermitRow
                        key={item.id}
                        item={item}
                        href={hrefWith(PATH, sp, { markt: BUNDLES_KEY, genehmigung: item.id })}
                        selected={drawerId === item.id}
                        today={today}
                        locale={locale}
                        tHub={t}
                        tDrawer={tDrawer}
                        canWrite={canWrite}
                      />
                    ))}
                  </ul>
                </section>
              ) : selectedGroup ? (
                <section
                  aria-labelledby="selected-market-heading"
                  className="min-w-0 overflow-hidden rounded-xl border bg-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                      <span
                        className="size-3 shrink-0 rounded-full"
                        style={{
                          backgroundColor: selectedGroup.presetColor ?? "var(--muted-foreground)",
                        }}
                        aria-hidden
                      />
                      <h2
                        id="selected-market-heading"
                        className="m-0 truncate font-semibold text-[16px] leading-tight"
                      >
                        {selectedGroup.presetName}
                      </h2>
                      {selectedGroup.coveredEventCount > 0 && (
                        <span className="tabular text-muted-foreground text-tiny">
                          {t("datesCount", { count: selectedGroup.coveredEventCount })}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <MarketHealthBadge
                        items={[...selectedGroup.seasonPermits, ...selectedGroup.eventPermits]}
                        today={today}
                        tHub={t}
                      />
                      {canWrite && (
                        <Link
                          href={
                            `/einstellungen/bibliothek?markt=${selectedGroup.presetId}&tab=genehmigungen` as never
                          }
                          title={t("editBlueprints")}
                          aria-label={`${selectedGroup.presetName}: ${t("editBlueprints")}`}
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          <Settings2 className="size-3.5" aria-hidden />
                          <span className="hidden sm:inline">{t("editBlueprints")}</span>
                        </Link>
                      )}
                    </div>
                  </div>

                  {/* Season Permits */}
                  {selectedGroup.seasonPermits.length > 0 && (
                    <div>
                      <div className="border-b bg-surface-2/40 px-4 py-2 font-semibold text-foreground-2 text-tiny">
                        {t("seasonSectionHeading", {
                          count: selectedGroup.seasonPermits.length,
                        })}
                      </div>
                      <ul className="m-0 list-none divide-y p-0">
                        {selectedGroup.seasonPermits.map((item) => (
                          <PermitRow
                            key={item.id}
                            item={item}
                            href={hrefWith(PATH, sp, {
                              markt: selectedGroup.presetId,
                              genehmigung: item.id,
                            })}
                            selected={drawerId === item.id}
                            today={today}
                            locale={locale}
                            tHub={t}
                            tDrawer={tDrawer}
                            canWrite={canWrite}
                          />
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Per-Termin Matrix */}
                  <PermitMatrix
                    key={selectedGroup.presetId}
                    permits={selectedGroup.eventPermits}
                    today={today}
                    locale={locale}
                    drawerId={drawerId}
                    canWrite={canWrite}
                    canOpenEvents={canOpenEvents}
                    hrefById={Object.fromEntries(
                      selectedGroup.eventPermits.map((p) => [
                        p.id,
                        hrefWith(PATH, sp, {
                          markt: selectedGroup.presetId,
                          genehmigung: p.id,
                        }),
                      ]),
                    )}
                    hasSeasonAbove={selectedGroup.seasonPermits.length > 0}
                  />
                </section>
              ) : selectedKey === OTHER_KEY && hub.unassignedEventPermits.length > 0 ? (
                <section
                  aria-labelledby="selected-other-heading"
                  className="min-w-0 overflow-hidden rounded-xl border bg-card"
                >
                  <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
                    <h2
                      id="selected-other-heading"
                      className="m-0 font-semibold text-[16px] leading-tight"
                    >
                      {t("otherEventsTitle")}
                    </h2>
                    <MarketHealthBadge items={hub.unassignedEventPermits} today={today} tHub={t} />
                  </div>
                  <ul className="m-0 list-none divide-y p-0">
                    {hub.unassignedEventPermits.map((item) => (
                      <PermitRow
                        key={item.id}
                        item={item}
                        href={hrefWith(PATH, sp, {
                          markt: OTHER_KEY,
                          genehmigung: item.id,
                        })}
                        selected={drawerId === item.id}
                        today={today}
                        locale={locale}
                        tHub={t}
                        tDrawer={tDrawer}
                        canWrite={canWrite}
                        canOpenEvents={canOpenEvents}
                      />
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          )}
        </div>
      )}

      {drawerId && (
        <PermitDrawer id={drawerId} closeHref={hrefWith(PATH, sp, { genehmigung: undefined })} />
      )}
    </Page>
  );
}
