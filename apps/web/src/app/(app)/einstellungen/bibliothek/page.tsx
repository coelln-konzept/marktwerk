import { addDays, businessDate, can, weekday } from "@marktwerk/core";
import {
  CalendarRange,
  ExternalLink,
  Eye,
  FilePen,
  GitBranch,
  ListChecks,
  MapPin,
  Pencil,
  Plus,
  SearchX,
  Store,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PresetStatusBadge } from "@/components/catalogue/preset-status";
import { MarketNextTimeNotesPanel } from "@/components/next-time-notes/next-time-note-panels";
import { MarketBlueprintsSection } from "@/components/permits/market-blueprints-section";
import { ArchivePresetButton } from "@/components/presets/archive-preset-button";
import { PresetForm } from "@/components/presets/preset-form";
import { PresetSummary } from "@/components/presets/preset-summary";
import { filterMarkets } from "@/components/settings/library-search";
import { LibrarySelectionSync } from "@/components/settings/library-selection-sync";
import { Page, PageHeader } from "@/components/shell/page";
import { ApplySheet } from "@/components/templates/apply-sheet";
import { CreateMasterButton } from "@/components/templates/create-master-button";
import { ItemDrawer } from "@/components/templates/item-drawer";
import { ItemGrid } from "@/components/templates/item-grid";
import { PHASES } from "@/components/templates/labels";
import { NewTemplateButton } from "@/components/templates/template-dialogs";
import { TimelineTable } from "@/components/templates/timeline-table";
import { TypeTemplatesPanel } from "@/components/templates/type-templates";
import type { ItemView } from "@/components/templates/types";
import { VersionBar } from "@/components/templates/version-bar";
import { buttonVariants } from "@/components/ui/button";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { FilterChip, FilterChips, FilterGroup } from "@/components/ui/filter-bar";
import { LiveSearch } from "@/components/ui/live-search";
import { MarketMarker } from "@/components/ui/market-marker";
import { Panel, PanelBody, PanelHeading } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { cn } from "@/lib/utils";
import { getActor } from "@/server/actor";
import { db } from "@/server/db";
import { listContactOptions } from "@/server/queries/contacts";
import { listMarketColorUsage } from "@/server/queries/market-colors";
import { listShortCodeMarkets } from "@/server/queries/market-short-codes";
import { listNextTimeNotes } from "@/server/queries/next-time-notes";
import { listMarketBlueprints, listPermitStarterItems } from "@/server/queries/permits";
import {
  getPresetForEdit,
  getPresetFormOptions,
  getPresetTaskTemplates,
  listPresets,
} from "@/server/queries/presets";
import {
  getMasterTemplate,
  getTemplateForEditor,
  getTemplateOptions,
  getVersionItems,
  listEventTemplates,
  listTypeTemplates,
} from "@/server/queries/templates";
import { loadDueDefaults } from "@/server/services/task-instantiation";
import {
  previewTemplateApplication,
  TemplateApplyError,
} from "@/server/services/template-propagation";
import { itemFields } from "@/server/services/templates";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("marketsTemplates") };
}

const PATH = "/einstellungen/bibliothek";

type MarketTab = "stammdaten" | "checkliste" | "genehmigungen";

/** Next Saturday at least four weeks ahead: sample event day for due-date previews in the item drawer. */
function sampleEventDay(today: string): string {
  const day = addDays(today, 28);
  return addDays(day, (6 - weekday(day) + 7) % 7);
}

/**
 * Märkte & Vorlagen: Master-detail split view with the searchable Market list on the left and a
 * 3-tab detail workspace on the right (Stammdaten & Ort · Checkliste · Genehmigungen).
 * Standard-Checklisten (Grundvorlage, Typvorlagen, weitere Ablaufvorlagen) sit cleanly folded below.
 */
export default async function LibraryPage({
  searchParams,
}: PageProps<"/einstellungen/bibliothek">) {
  const user = await requirePermission("template", "read");
  const actor = await getActor();
  const canWrite = can(user.role, "template", "write");
  const canDelete = can(user.role, "template", "delete");
  const canPlan = can(user.role, "event", "write");
  const canCreateMarket = canWrite && canPlan;
  const canReadPermits = can(actor.role, "permit", "read");
  const canWritePermits = can(actor.role, "permit", "write");
  const canDeletePermits = can(actor.role, "permit", "delete");

  const sp = await searchParams;
  const q = param(sp.q)?.trim().slice(0, 100) || undefined;
  /** Art filter of the market list (`?art=<event type key>`). */
  const art = param(sp.art);
  const rawTab = param(sp.tab);
  const activeTab: MarketTab =
    rawTab === "checkliste" || rawTab === "genehmigungen" ? rawTab : "stammdaten";

  const [t, tNav, tTpl, tTaskTpl, tSeason, locale] = await Promise.all([
    getTranslations("library"),
    getTranslations("nav"),
    getTranslations("templates"),
    getTranslations("taskTemplates"),
    getTranslations("seasonPlan"),
    getLocale(),
  ]);

  const [master, markets, templates, options, typeTemplates] = await Promise.all([
    getMasterTemplate(),
    listPresets(),
    listEventTemplates(),
    getTemplateOptions(),
    listTypeTemplates(),
  ]);

  const inUse = templates.filter((tpl) => tpl.presets.length > 0);
  const unused = templates.filter((tpl) => tpl.presets.length === 0);
  // The search first, then the Art: the Art chips count what the search left.
  const searchedMarkets = filterMarkets(markets, q);
  const marketTypes = [
    ...new Map(
      markets.map((m) => [
        m.typeKey,
        { key: m.typeKey, name: locale === "en" ? m.typeNameEn : m.typeNameDe },
      ]),
    ).values(),
  ];
  const activeArt = marketTypes.some((type) => type.key === art) ? art : undefined;
  const shownMarkets = activeArt
    ? searchedMarkets.filter((m) => m.typeKey === activeArt)
    : searchedMarkets;
  const filtered = Boolean(q || activeArt);
  /** Params a new market, Art or search leaves behind (the checklist's version, row, sheets). */
  const detailReset = {
    vorschau: undefined,
    v: undefined,
    zeile: undefined,
    phase: undefined,
    anwenden: undefined,
  };

  // Selected market: `?markt=<id>` or legacy `?vorschau=<id>`, else the first market in the list. A market
  // the search or Art hides is never shown on the right: the first one that matches takes its place.
  const requestedId = param(sp.markt) ?? param(sp.vorschau);
  const activeListMarket =
    shownMarkets.find((m) => m.id === requestedId) ?? shownMarkets[0] ?? null;

  // Load detail data for the selected market only for the active tab.
  const activePreset = activeListMarket ? await getPresetForEdit(activeListMarket.id) : null;

  const [
    nextTimeNotes,
    colorUsage,
    allShortCodeMarkets,
    formOptions,
    taskTemplates,
    blueprints,
    permitContacts,
    permitStarters,
  ] = activePreset
    ? await Promise.all([
        activeTab === "stammdaten"
          ? listNextTimeNotes(actor, activePreset.id)
          : Promise.resolve(null),
        activeTab === "stammdaten" && canWrite
          ? listMarketColorUsage(activePreset.id)
          : Promise.resolve({} as Record<string, string[]>),
        activeTab === "stammdaten" && canWrite ? listShortCodeMarkets() : Promise.resolve([]),
        activeTab === "stammdaten" && canWrite
          ? getPresetFormOptions({
              eventTypeId: activePreset.eventTypeId,
              venueId: activePreset.venueId,
              staffIds: Object.values(activePreset.defaultDuties),
            })
          : Promise.resolve(null),
        activeTab === "checkliste"
          ? getPresetTaskTemplates(activePreset.id)
          : Promise.resolve({ own: null, shared: [] }),
        activeTab === "genehmigungen" && canReadPermits
          ? listMarketBlueprints(activePreset.id)
          : Promise.resolve([]),
        activeTab === "genehmigungen" && canWritePermits
          ? listContactOptions()
          : Promise.resolve([]),
        activeTab === "genehmigungen" && canWritePermits
          ? listPermitStarterItems()
          : Promise.resolve([]),
      ])
    : [null, {} as Record<string, string[]>, [], null, { own: null, shared: [] }, [], [], []];

  const otherMarkets = activePreset
    ? allShortCodeMarkets.filter((m) => m.id !== activePreset.id)
    : [];
  const defaultDuties =
    activePreset && formOptions
      ? Object.fromEntries(
          Object.entries(activePreset.defaultDuties).filter(([key]) =>
            formOptions.roles.some((r) => r.key === key),
          ),
        )
      : {};

  const shownMaster = master?.published ?? master?.draft ?? null;

  // Load inline checklist editor data when Tab 2 ("checkliste") is active and the market has its own template.
  const ownTemplateEditor =
    activeTab === "checkliste" && taskTemplates.own
      ? await getTemplateForEditor(taskTemplates.own.id)
      : null;
  const wantedVersion = Number(param(sp.v));
  const selectedVersion = ownTemplateEditor
    ? (ownTemplateEditor.versions.find((v) => v.version === wantedVersion) ??
      ownTemplateEditor.versions.find((v) => v.status === "draft") ??
      ownTemplateEditor.versions.find((v) => v.status === "published") ??
      ownTemplateEditor.versions[0] ??
      null)
    : null;
  const checklistEditable = Boolean(canWrite && selectedVersion?.status === "draft");
  const [checklistRows, dueDefaults] =
    ownTemplateEditor && selectedVersion
      ? await Promise.all([getVersionItems(selectedVersion.id), loadDueDefaults(db)])
      : [[], null];
  const checklistItems: ItemView[] = checklistRows.map((row) => ({
    key: row.stableKey,
    ...itemFields(row),
  }));
  const checklistRoles = options.roles.map((r) => ({
    id: r.id,
    name: locale === "en" ? r.nameEn : r.nameDe,
  }));
  const checklistEventTypes = options.types.map((type) => ({
    key: type.key,
    name: locale === "en" ? type.nameEn : type.nameDe,
  }));
  const checklistBaseUrl = activeListMarket
    ? hrefWith(PATH, sp, {
        markt: activeListMarket.id,
        vorschau: undefined,
        tab: "checkliste",
        v: undefined,
        zeile: undefined,
        phase: undefined,
        anwenden: undefined,
      })
    : PATH;
  const checklistBaseHref =
    selectedVersion !== null
      ? `${checklistBaseUrl}${checklistBaseUrl.includes("?") ? "&" : "?"}v=${selectedVersion.version}`
      : checklistBaseUrl;
  const zeile = param(sp.zeile);
  const drawerItem =
    zeile && zeile !== "neu" ? checklistItems.find((i) => i.key === zeile) : undefined;
  const newPhase = PHASES.find((p) => p === param(sp.phase)) ?? "pre";
  const itemDrawerOpen =
    Boolean(ownTemplateEditor && selectedVersion) &&
    (Boolean(drawerItem) || (checklistEditable && zeile === "neu"));
  let checklistApply = null;
  if (
    canWrite &&
    ownTemplateEditor &&
    selectedVersion?.status === "published" &&
    param(sp.anwenden) === "1"
  ) {
    try {
      checklistApply = await previewTemplateApplication(actor, ownTemplateEditor.id);
    } catch (error) {
      if (!(error instanceof TemplateApplyError)) throw error;
    }
  }

  const tabHref = (tab: MarketTab) =>
    hrefWith(PATH, sp, {
      ...detailReset,
      markt: activeListMarket?.id,
      tab: tab === "stammdaten" ? undefined : tab,
    });
  const roleNames = Object.fromEntries(
    options.roles.map((r) => [r.key, locale === "en" ? r.nameEn : r.nameDe]),
  );

  return (
    <Page crumbs={[{ label: tNav("marketsTemplates") }]} wide>
      <PageHeader
        title={tNav("marketsTemplates")}
        actions={
          canPlan ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={"/veranstaltungen/saison-planen" as never}
                className={buttonVariants({ variant: "outline" })}
              >
                <CalendarRange aria-hidden className="size-4" />
                {tSeason("entry")}
              </Link>
              {canCreateMarket && (
                <Link
                  href={"/veranstaltungen?erzeugen=1&neu=1" as never}
                  className={buttonVariants({ variant: "default" })}
                >
                  <Plus aria-hidden className="size-4" />
                  {t("markets.new")}
                </Link>
              )}
            </div>
          ) : undefined
        }
      />

      {markets.length === 0 ? (
        <Panel>
          <EmptyState icon={Store} title={t("markets.empty")} hint={t("markets.emptyHint")} />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[272px_minmax(0,1fr)]">
          {/* LEFT COLUMN: market list, scrolls on its own next to the detail on wide screens */}
          <LibrarySelectionSync selectedId={activeListMarket?.id ?? null} />
          <nav
            aria-label={t("markets.title")}
            className="flex flex-col overflow-hidden rounded-xl border bg-card lg:sticky lg:top-18 lg:max-h-[calc(100svh-5.5rem)]"
          >
            <div className="flex shrink-0 flex-col gap-2 border-border-subtle border-b p-2.5">
              {/* Filters while typing and keeps ?q= in the URL (UX-038). */}
              <LiveSearch
                standalone={{
                  label: t("markets.searchLabel"),
                  hidden: {
                    markt: activeListMarket?.id,
                    tab: activeTab === "stammdaten" ? undefined : activeTab,
                    art: activeArt,
                  },
                  className: "flex",
                }}
                defaultValue={q}
                placeholder={t("markets.search")}
                maxLength={100}
                maxQueryLength={100}
                resetKeys={Object.keys(detailReset)}
              />
              {marketTypes.length > 1 && (
                <FilterGroup label={t("markets.typeFilter")} hideLabel>
                  <FilterChips variant="toggles" className="gap-1.5">
                    <FilterChip
                      variant="toggle"
                      href={hrefWith(PATH, sp, { ...detailReset, art: undefined })}
                      active={!activeArt}
                      count={searchedMarkets.length}
                    >
                      {t("markets.allTypes")}
                    </FilterChip>
                    {marketTypes.map((type) => (
                      <FilterChip
                        key={type.key}
                        variant="toggle"
                        href={hrefWith(PATH, sp, { ...detailReset, art: type.key })}
                        active={activeArt === type.key}
                        count={searchedMarkets.filter((m) => m.typeKey === type.key).length}
                      >
                        {type.name}
                      </FilterChip>
                    ))}
                  </FilterChips>
                </FilterGroup>
              )}
              <p className="tabular m-0 text-muted-foreground text-tiny" aria-live="polite">
                {filtered
                  ? t("markets.filteredCount", {
                      shown: shownMarkets.length,
                      total: markets.length,
                    })
                  : t("markets.count", {
                      count: markets.length,
                      active: markets.filter((m) => m.active).length,
                    })}
              </p>
            </div>

            {shownMarkets.length === 0 ? (
              <div className="p-4 text-center text-muted-foreground text-small">
                <SearchX aria-hidden className="mx-auto mb-1.5 size-5" />
                <p className="m-0">{t("markets.emptySearch")}</p>
                <Link
                  href={
                    hrefWith(PATH, sp, { ...detailReset, q: undefined, art: undefined }) as never
                  }
                  className="mt-2 inline-block font-medium text-accent-soft-foreground hover:underline"
                >
                  {t("markets.resetFilters")}
                </Link>
              </div>
            ) : (
              <ul className="m-0 max-h-72 list-none divide-y divide-border-subtle overflow-y-auto p-0 lg:max-h-none lg:min-h-0 lg:flex-1">
                {shownMarkets.map((m) => {
                  const isCurrent = activeListMarket?.id === m.id;
                  const href = hrefWith(PATH, sp, {
                    ...detailReset,
                    markt: m.id,
                    tab: activeTab === "stammdaten" ? undefined : activeTab,
                  });
                  return (
                    <li key={m.id}>
                      <Link
                        href={href as never}
                        scroll={false}
                        aria-current={isCurrent ? "page" : undefined}
                        className={cn(
                          "flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors hover:bg-hover",
                          isCurrent && "bg-selected font-semibold",
                          !m.active && "opacity-60",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <MarketMarker color={m.color} typeKey={m.typeKey} shape="dot" />
                          <span className="min-w-0">
                            <span className="block truncate text-small">{m.name}</span>
                            <span className="block truncate font-normal text-muted-foreground text-tiny">
                              {m.venueName}
                            </span>
                          </span>
                        </span>
                        <span className="shrink-0 font-mono font-normal text-muted-foreground text-tiny">
                          {m.code}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </nav>

          {/* RIGHT COLUMN: Unified 3-Tab Market Workspace */}
          {activeListMarket && activePreset ? (
            <div className="flex min-w-0 flex-col gap-4">
              <div className="overflow-hidden rounded-xl border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    <MarketMarker
                      color={activeListMarket.color}
                      typeKey={activeListMarket.typeKey}
                      shape="dot"
                    />
                    <h2 className="m-0 truncate font-semibold text-lg tracking-tight">
                      {activeListMarket.name}
                    </h2>
                    <EventTypeTag typeKey={activeListMarket.typeKey}>
                      {locale === "en" ? activeListMarket.typeNameEn : activeListMarket.typeNameDe}
                    </EventTypeTag>
                    <PresetStatusBadge active={activeListMarket.active} />
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Link
                      href={`/orte/${activeListMarket.venueId}` as never}
                      className="inline-flex items-center gap-1.5 text-muted-foreground text-small hover:text-foreground hover:underline"
                    >
                      <MapPin aria-hidden className="size-3.5" />
                      {activeListMarket.venueName}
                    </Link>
                    {canDelete && (
                      <ArchivePresetButton id={activeListMarket.id} name={activeListMarket.name} />
                    )}
                  </div>
                </div>

                <nav
                  aria-label={activeListMarket.name}
                  className="flex gap-1 overflow-x-auto border-border-subtle border-t px-4"
                >
                  {(["stammdaten", "checkliste", "genehmigungen"] as const).map((key) => (
                    <Link
                      key={key}
                      href={tabHref(key) as never}
                      scroll={false}
                      aria-current={activeTab === key ? "page" : undefined}
                      className={cn(
                        "-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 font-medium text-small transition-colors",
                        activeTab === key
                          ? "border-primary text-foreground"
                          : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t(`markets.tabs.${key}`)}
                    </Link>
                  ))}
                </nav>
              </div>

              {/* TAB 1: Stammdaten & Ort */}
              {activeTab === "stammdaten" && (
                <div className="flex flex-col gap-5">
                  {canWrite && formOptions ? (
                    <PresetForm
                      key={activePreset.id}
                      embedded
                      options={formOptions}
                      colorUsage={colorUsage}
                      otherMarkets={otherMarkets}
                      edit={{
                        id: activePreset.id,
                        updatedAt: activePreset.updatedAt.toISOString(),
                      }}
                      initial={{
                        name: activePreset.name,
                        eventTypeId: activePreset.eventTypeId,
                        venueId: activePreset.venueId,
                        durationDays: activePreset.durationDays,
                        publicTitle: activePreset.publicTitle,
                        publicText: activePreset.publicText,
                        schedule: activePreset.schedule,
                        pricePerMCents: activePreset.pricePerMCents,
                        bookingFeeCents: activePreset.bookingFeeCents,
                        rrule: activePreset.rrule,
                        defaultDuties,
                        active: activePreset.active,
                        color: activePreset.color,
                        shortCode: activePreset.shortCode,
                      }}
                    />
                  ) : (
                    <PresetSummary
                      market={{ ...activeListMarket, publicText: activePreset.publicText }}
                      roleNames={roleNames}
                    />
                  )}
                  {nextTimeNotes && (
                    <MarketNextTimeNotesPanel
                      presetId={activePreset.id}
                      notes={nextTimeNotes}
                      canWrite={can(actor.role, "nextTimeNote", "write")}
                    />
                  )}
                </div>
              )}

              {/* TAB 2: Checkliste (Inline Editor) */}
              {activeTab === "checkliste" && (
                <div className="flex flex-col gap-4">
                  {ownTemplateEditor && selectedVersion ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <VersionBar
                          templateId={ownTemplateEditor.id}
                          baseUrl={checklistBaseUrl}
                          versions={ownTemplateEditor.versions.map((v) => ({
                            id: v.id,
                            version: v.version,
                            status: v.status,
                            publishedOn: v.publishedAt ? businessDate(v.publishedAt) : null,
                            itemCount: v.itemCount,
                          }))}
                          selected={{
                            id: selectedVersion.id,
                            version: selectedVersion.version,
                            status: selectedVersion.status,
                            publishedOn: selectedVersion.publishedAt
                              ? businessDate(selectedVersion.publishedAt)
                              : null,
                            itemCount: selectedVersion.itemCount,
                          }}
                          canWrite={canWrite}
                        />
                      </div>

                      <Panel
                        title={tTaskTpl("grid.title")}
                        meta={
                          checklistEditable
                            ? tTaskTpl("grid.editHint")
                            : tTaskTpl("grid.readOnlyHint")
                        }
                        actions={
                          <Link
                            href={
                              `/vorlagen/ablauf/${ownTemplateEditor.id}?v=${selectedVersion.version}` as never
                            }
                            className={buttonVariants({ variant: "ghost", size: "sm" })}
                          >
                            <ExternalLink aria-hidden className="size-3.5" />
                            {canWrite ? t("markets.tplEdit") : t("markets.tplView")}
                          </Link>
                        }
                        cardClassName="overflow-hidden"
                      >
                        {checklistItems.length === 0 && !checklistEditable ? (
                          <p className="px-4 py-8 text-center text-muted-foreground">
                            {tTaskTpl("grid.empty")}
                          </p>
                        ) : (
                          <ItemGrid
                            versionId={selectedVersion.id}
                            editable={checklistEditable}
                            items={checklistItems}
                            roles={checklistRoles}
                            baseHref={checklistBaseHref}
                            selectedKey={drawerItem?.key}
                          />
                        )}
                      </Panel>

                      {itemDrawerOpen && dueDefaults && (
                        <ItemDrawer
                          key={
                            drawerItem
                              ? `${drawerItem.key}:${selectedVersion.id}`
                              : `neu:${newPhase}`
                          }
                          versionId={selectedVersion.id}
                          editable={checklistEditable}
                          item={drawerItem ?? null}
                          newPhase={newPhase}
                          items={checklistItems}
                          roles={checklistRoles}
                          eventTypes={checklistEventTypes}
                          extraAnchors={[...new Set(checklistItems.map((i) => i.anchorKey))]}
                          defaultDueTime={dueDefaults.defaultDueTime}
                          exampleDay={sampleEventDay(businessDate())}
                          closeHref={checklistBaseHref}
                        />
                      )}

                      {checklistApply && (
                        <ApplySheet
                          templateId={ownTemplateEditor.id}
                          templateName={ownTemplateEditor.name}
                          version={{
                            version: checklistApply.version.version,
                            changeNote: checklistApply.version.changeNote,
                          }}
                          events={checklistApply.events}
                          today={checklistApply.today}
                          closeHref={checklistBaseHref}
                        />
                      )}
                    </>
                  ) : (
                    <Panel title={t("markets.cols.tasks")}>
                      <PanelBody>
                        <p className="m-0 text-muted-foreground text-small">
                          {tTpl("vorschau.tasksNone")}
                        </p>
                      </PanelBody>
                    </Panel>
                  )}

                  {taskTemplates.shared.length > 0 && (
                    <Panel title={t("markets.tplShared")}>
                      <PanelBody className="flex flex-col gap-2">
                        {taskTemplates.shared.map((tpl) => (
                          <div
                            key={tpl.id}
                            className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                          >
                            <span className="font-medium text-small">{tpl.name}</span>
                            <Link
                              href={`/vorlagen/ablauf/${tpl.id}` as never}
                              className={buttonVariants({ variant: "outline", size: "sm" })}
                            >
                              {canWrite ? t("markets.tplEdit") : t("markets.tplView")}
                            </Link>
                          </div>
                        ))}
                      </PanelBody>
                    </Panel>
                  )}
                </div>
              )}

              {/* TAB 3: Genehmigungen */}
              {activeTab === "genehmigungen" && canReadPermits && (
                <MarketBlueprintsSection
                  presetId={activePreset.id}
                  rows={blueprints}
                  contacts={permitContacts}
                  starterItems={permitStarters}
                  canWrite={canWritePermits}
                  canDelete={canDeletePermits}
                />
              )}
            </div>
          ) : (
            <Panel>
              <EmptyState
                icon={SearchX}
                title={t("markets.emptySearch")}
                hint={t("markets.emptySearchHint")}
              />
            </Panel>
          )}
        </div>
      )}

      {/* Folded Standard-Checklisten & Ablaufvorlagen */}
      <details className="group rounded-xl border bg-card">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold text-[15px]">{t("folded.title")}</span>
          <span className="text-muted-foreground text-small">
            {t("folded.summary", {
              master: t("master.title"),
              types: typeTemplates.length,
              others: inUse.length + unused.length,
            })}
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-border-subtle border-t p-4">
          <Panel title={t("master.title")} titleId="library-master-title">
            <PanelBody className="flex flex-col gap-3">
              {master ? (
                <>
                  <p className="m-0 max-w-3xl text-foreground-2">{t("master.description")}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {master.published ? (
                      <StatusBadge tone="ok" icon={GitBranch}>
                        {t("master.published", {
                          version: master.published.version,
                          date: master.published.publishedAt
                            ? formatDate(businessDate(master.published.publishedAt), locale)
                            : "",
                        })}
                      </StatusBadge>
                    ) : (
                      <StatusBadge tone="neutral" icon={GitBranch} outline>
                        {t("master.notPublished")}
                      </StatusBadge>
                    )}
                    {master.draft && (
                      <StatusBadge tone="info" icon={FilePen} outline>
                        {t("master.draft", { version: master.draft.version })}
                      </StatusBadge>
                    )}
                    <span className="text-muted-foreground text-small">
                      {t("master.items", { count: shownMaster?.itemCount ?? 0 })}
                    </span>
                  </div>
                  <div>
                    <Link
                      href={`/vorlagen/ablauf/${master.id}` as never}
                      className={buttonVariants({ variant: canWrite ? "default" : "outline" })}
                    >
                      {canWrite ? <Pencil aria-hidden /> : <Eye aria-hidden />}
                      {canWrite ? t("master.edit") : t("master.view")}
                    </Link>
                  </div>
                </>
              ) : (
                <EmptyState icon={ListChecks} title={t("master.none")} hint={t("master.noneHint")}>
                  {canWrite && <CreateMasterButton />}
                </EmptyState>
              )}
            </PanelBody>
          </Panel>

          {typeTemplates.length > 0 && (
            <TypeTemplatesPanel
              rows={typeTemplates}
              canWrite={canWrite}
              hasMaster={Boolean(master?.published)}
            />
          )}

          {inUse.length > 0 && (
            <section aria-labelledby="library-inuse-title" className="flex flex-col gap-2">
              <PanelHeading id="library-inuse-title" className="mb-0">
                {t("inUse.title")}
              </PanelHeading>
              <TimelineTable templates={inUse} canWrite={canWrite} canDelete={canDelete} />
            </section>
          )}

          {(unused.length > 0 || canWrite) && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-small">{t("others.title")}</span>
                {canWrite && <NewTemplateButton types={options.types} />}
              </div>
              {unused.length > 0 ? (
                <TimelineTable templates={unused} canWrite={canWrite} canDelete={canDelete} />
              ) : (
                <p className="m-0 text-muted-foreground text-small">{t("others.empty")}</p>
              )}
            </div>
          )}
        </div>
      </details>
    </Page>
  );
}
