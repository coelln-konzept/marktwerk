import { businessDate, can } from "@marktwerk/core";
import {
  CalendarRange,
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
import { PresetForm } from "@/components/presets/preset-form";
import { filterMarkets } from "@/components/settings/library-search";
import { Page, PageHeader } from "@/components/shell/page";
import { CreateMasterButton } from "@/components/templates/create-master-button";
import { NewTemplateButton } from "@/components/templates/template-dialogs";
import { TimelineTable } from "@/components/templates/timeline-table";
import { TypeTemplatesPanel } from "@/components/templates/type-templates";
import { buttonVariants } from "@/components/ui/button";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { MarketMarker } from "@/components/ui/market-marker";
import { Panel, PanelBody, PanelHeading } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate } from "@/lib/format";
import { rruleText } from "@/lib/rrule-text";
import { hrefWith, param } from "@/lib/url";
import { cn } from "@/lib/utils";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { listMarketColorUsage } from "@/server/queries/market-colors";
import { listShortCodeMarkets } from "@/server/queries/market-short-codes";
import { listNextTimeNotes } from "@/server/queries/next-time-notes";
import { listMarketBlueprints } from "@/server/queries/permits";
import {
  getPresetForEdit,
  getPresetFormOptions,
  getPresetTaskTemplates,
  listPresets,
} from "@/server/queries/presets";
import {
  getMasterTemplate,
  getTemplateOptions,
  getTemplateSummaries,
  listEventTemplates,
  listTypeTemplates,
} from "@/server/queries/templates";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: t("marketsTemplates") };
}

const PATH = "/einstellungen/bibliothek";

type MarketTab = "stammdaten" | "checkliste" | "genehmigungen";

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
  const canPlan = can(user.role, "event", "write");
  const canCreateMarket = canWrite && canPlan;
  const canReadPermits = can(actor.role, "permit", "read");
  const canWritePermits = can(actor.role, "permit", "write");
  const canDeletePermits = can(actor.role, "permit", "delete");

  const sp = await searchParams;
  const q = param(sp.q)?.trim().slice(0, 100) || undefined;
  const rawTab = param(sp.tab);
  const activeTab: MarketTab =
    rawTab === "checkliste" || rawTab === "genehmigungen" ? rawTab : "stammdaten";

  const [t, tNav, tTpl, tSeason, locale] = await Promise.all([
    getTranslations("library"),
    getTranslations("nav"),
    getTranslations("templates"),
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

  const summaries = await getTemplateSummaries(
    markets.flatMap((m) => [
      ...(m.ownTemplate ? [m.ownTemplate.id] : []),
      ...m.sharedTemplates.map((x) => x.id),
    ]),
  );

  const inUse = templates.filter((tpl) => tpl.presets.length > 0);
  const unused = templates.filter((tpl) => tpl.presets.length === 0);
  const shownMarkets = filterMarkets(markets, q);

  // Selected market: `?markt=<id>` or legacy `?vorschau=<id>`, else first market in list.
  const requestedId = param(sp.markt) ?? param(sp.vorschau);
  const activeListMarket =
    shownMarkets.find((m) => m.id === requestedId) ??
    markets.find((m) => m.id === requestedId) ??
    shownMarkets[0] ??
    null;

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
      ])
    : [null, {} as Record<string, string[]>, [], null, { own: null, shared: [] }, [], []];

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

  const tabHref = (tab: MarketTab) =>
    hrefWith(PATH, sp, {
      markt: activeListMarket?.id,
      vorschau: undefined,
      tab: tab === "stammdaten" ? undefined : tab,
    });

  return (
    <Page crumbs={[{ label: tNav("marketsTemplates") }]} wide>
      <PageHeader
        title={tNav("marketsTemplates")}
        subtitle={t("subtitle")}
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
          {/* LEFT COLUMN: Searchable Market List */}
          <Panel cardClassName="overflow-hidden">
            <form method="get" action={PATH} className="border-border-subtle border-b p-2.5">
              {activeListMarket && <input type="hidden" name="markt" value={activeListMarket.id} />}
              {activeTab !== "stammdaten" && <input type="hidden" name="tab" value={activeTab} />}
              <label className="sr-only" htmlFor="library-q">
                {t("markets.searchLabel")}
              </label>
              <input
                id="library-q"
                name="q"
                type="search"
                defaultValue={q}
                placeholder={t("markets.searchLabel")}
                maxLength={100}
                autoComplete="off"
                className="min-h-9 w-full rounded-lg border border-input bg-background px-2.5 text-small"
              />
            </form>

            {shownMarkets.length === 0 ? (
              <div className="p-4 text-center text-muted-foreground text-small">
                <SearchX aria-hidden className="mx-auto mb-1.5 size-5" />
                <p className="m-0">{t("markets.emptySearch", { query: q ?? "" })}</p>
                <Link
                  href={hrefWith(PATH, sp, { q: undefined }) as never}
                  className="mt-2 inline-block font-medium text-accent-soft-foreground hover:underline"
                >
                  {t("markets.resetSearch")}
                </Link>
              </div>
            ) : (
              <ul className="m-0 max-h-[70vh] list-none divide-y divide-border-subtle overflow-y-auto p-0">
                {shownMarkets.map((m) => {
                  const isCurrent = activeListMarket?.id === m.id;
                  const href = hrefWith(PATH, sp, {
                    markt: m.id,
                    vorschau: undefined,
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
          </Panel>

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
                  <Link
                    href={`/orte/${activeListMarket.venueId}` as never}
                    className="inline-flex items-center gap-1.5 text-muted-foreground text-small hover:text-foreground hover:underline"
                  >
                    <MapPin aria-hidden className="size-3.5" />
                    {activeListMarket.venueName}
                  </Link>
                </div>

                {/* 3 Clean Tabs */}
                <nav
                  aria-label={activeListMarket.name}
                  className="flex gap-1 overflow-x-auto border-border-subtle border-t px-4"
                >
                  {(
                    [
                      ["stammdaten", "Stammdaten & Ort"],
                      ["checkliste", "Checkliste (Vorlage)"],
                      ["genehmigungen", "Genehmigungen"],
                    ] as const
                  ).map(([key, label]) => (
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
                      {label}
                    </Link>
                  ))}
                </nav>
              </div>

              {/* TAB 1: Stammdaten & Ort */}
              {activeTab === "stammdaten" && (
                <div className="flex flex-col gap-5">
                  {nextTimeNotes && (
                    <MarketNextTimeNotesPanel
                      presetId={activePreset.id}
                      notes={nextTimeNotes}
                      canWrite={can(actor.role, "nextTimeNote", "write")}
                    />
                  )}
                  {canWrite && formOptions ? (
                    <PresetForm
                      key={activePreset.id}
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
                    <Panel>
                      <PanelBody className="flex flex-col gap-2 text-small">
                        <div>
                          <span className="text-muted-foreground">{tTpl("cols.venue")}:</span>{" "}
                          {activeListMarket.venueName}
                        </div>
                        <div>
                          <span className="text-muted-foreground">{tTpl("cols.rhythm")}:</span>{" "}
                          {rruleText(activeListMarket.rrule, locale)}
                        </div>
                      </PanelBody>
                    </Panel>
                  )}
                </div>
              )}

              {/* TAB 2: Checkliste (Vorlage) */}
              {activeTab === "checkliste" && (
                <Panel title={t("markets.cols.tasks")}>
                  <PanelBody className="flex flex-col gap-3">
                    {taskTemplates.own ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface-2 p-4">
                        <div className="flex flex-col gap-1">
                          <span className="font-semibold">
                            {activeListMarket.name} – {t("markets.tplOwn")}
                          </span>
                          <span className="text-muted-foreground text-small">
                            {(() => {
                              const sum = summaries.get(taskTemplates.own.id);
                              return t("markets.tplMeta", {
                                kind: t("markets.tplOwn"),
                                version: sum?.version ? `v${sum.version}` : t("markets.tplDraft"),
                                count: sum?.itemCount ?? 0,
                              });
                            })()}
                          </span>
                        </div>
                        <Link
                          href={`/vorlagen/ablauf/${taskTemplates.own.id}` as never}
                          className={buttonVariants({
                            variant: canWrite ? "default" : "outline",
                          })}
                        >
                          {canWrite ? (
                            <Pencil aria-hidden className="size-4" />
                          ) : (
                            <Eye aria-hidden className="size-4" />
                          )}
                          {canWrite ? t("master.edit") : t("master.view")}
                        </Link>
                      </div>
                    ) : (
                      <p className="m-0 text-muted-foreground text-small">
                        {tTpl("vorschau.tasksNone")}
                      </p>
                    )}

                    {taskTemplates.shared.length > 0 && (
                      <div className="flex flex-col gap-2 pt-2">
                        <span className="font-medium text-muted-foreground text-tiny uppercase tracking-wide">
                          {t("markets.tplShared")}
                        </span>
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
                              {canWrite ? t("master.edit") : t("master.view")}
                            </Link>
                          </div>
                        ))}
                      </div>
                    )}
                  </PanelBody>
                </Panel>
              )}

              {/* TAB 3: Genehmigungen */}
              {activeTab === "genehmigungen" && canReadPermits && (
                <MarketBlueprintsSection
                  presetId={activePreset.id}
                  rows={blueprints}
                  contacts={permitContacts}
                  canWrite={canWritePermits}
                  canDelete={canDeletePermits}
                />
              )}
            </div>
          ) : (
            <Panel>
              <PanelBody className="text-muted-foreground text-small">
                {t("markets.empty")}
              </PanelBody>
            </Panel>
          )}
        </div>
      )}

      {/* Folded Standard-Checklisten & Ablaufvorlagen */}
      <details className="group rounded-xl border bg-card">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold text-[15px]">Standard-Checklisten & Vorlagen</span>
          <span className="text-muted-foreground text-small">
            {t("master.title")} · {typeTemplates.length} Typvorlagen ·{" "}
            {inUse.length + unused.length} weitere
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
              <TimelineTable templates={inUse} canWrite={canWrite} />
            </section>
          )}

          {unused.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-small">{t("others.title")}</span>
                {canWrite && <NewTemplateButton types={options.types} />}
              </div>
              <TimelineTable templates={unused} canWrite={canWrite} />
            </div>
          )}
        </div>
      </details>
    </Page>
  );
}
