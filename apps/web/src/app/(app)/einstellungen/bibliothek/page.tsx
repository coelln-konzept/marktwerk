import { can } from "@marktwerk/core";
import {
  CalendarRange,
  Eye,
  FilePen,
  GitBranch,
  ListChecks,
  Pencil,
  Plus,
  SearchX,
  Store,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PresetStatusBadge } from "@/components/catalogue/preset-status";
import { PresetVorschau } from "@/components/catalogue/preset-vorschau";
import { filterMarkets } from "@/components/settings/library-search";
import { SettingsHeader } from "@/components/settings/settings-header";
import { Page } from "@/components/shell/page";
import { CreateMasterButton } from "@/components/templates/create-master-button";
import { dateOfInstant } from "@/components/templates/labels";
import { NewTemplateButton } from "@/components/templates/template-dialogs";
import { TimelineTable } from "@/components/templates/timeline-table";
import { TypeTemplatesPanel } from "@/components/templates/type-templates";
import { buttonVariants } from "@/components/ui/button";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { MarketMarker } from "@/components/ui/market-marker";
import { Panel, PanelBody, PanelHeading } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { RowActions, rowFocus, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { rruleText } from "@/lib/rrule-text";
import { hrefWith, param } from "@/lib/url";
import { cn } from "@/lib/utils";
import { listPresets } from "@/server/queries/presets";
import {
  getMasterTemplate,
  getTemplateOptions,
  getTemplateSummaries,
  listEventTemplates,
  listTypeTemplates,
} from "@/server/queries/templates";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: `${t("tabs.library")} · ${t("title")}` };
}

const PATH = "/einstellungen/bibliothek";

/**
 * Einstellungen → Bibliothek: the Grundvorlage (master task template), the Typvorlagen (one per event type, ADR
 * 0025: a new market copies its type's Typvorlage, else the Grundvorlage), the markets (presets, each with its own
 * task template) and the older per-type templates ("Als Typvorlage verwenden"). Needs
 * template:read; editing needs template:write. `?vorschau=<market id>` opens the market's Vorschau,
 * `?q=` filters the markets (name, Kürzel, Ort, Art). "Neuer Markt" opens Markt planen with the
 * new-market form, the one path that creates a market (`/vorlagen/neu`).
 */
export default async function LibraryPage({
  searchParams,
}: PageProps<"/einstellungen/bibliothek">) {
  const user = await requirePermission("template", "read");
  const canWrite = can(user.role, "template", "write");
  // The new-market form lives in Markt planen, which needs event:write on top.
  // "Saison planen" needs what "Markt planen" needs (event:write); a new market needs template:write too.
  const canPlan = can(user.role, "event", "write");
  const canCreateMarket = canWrite && canPlan;
  const sp = await searchParams;
  const q = param(sp.q)?.trim().slice(0, 100) || undefined;
  const [t, tSettings, tNav, tTpl, tSeason, locale] = await Promise.all([
    getTranslations("library"),
    getTranslations("settings"),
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
  // Templates that markets actually use are the working ones; the rest is parked in a closed section.
  const inUse = templates.filter((tpl) => tpl.presets.length > 0);
  const unused = templates.filter((tpl) => tpl.presets.length === 0);
  const templateMeta = (id: string, kind: "own" | "shared") => {
    const sum = summaries.get(id);
    return t("markets.tplMeta", {
      kind: t(kind === "own" ? "markets.tplOwn" : "markets.tplShared"),
      version: sum?.version ? `v${sum.version}` : t("markets.tplDraft"),
      count: sum?.itemCount ?? 0,
    });
  };
  const shownMarkets = filterMarkets(markets, q);
  const vorschauId = param(sp.vorschau);
  const selected = markets.find((m) => m.id === vorschauId);
  const shown = master?.published ?? master?.draft ?? null;

  return (
    <Page
      crumbs={[
        { label: tNav("settings"), href: "/einstellungen/firma" },
        { label: tSettings("tabs.library") },
      ]}
    >
      <SettingsHeader />
      <p className="m-0 text-muted-foreground text-small">{t("subtitle")}</p>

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
                        ? formatDate(dateOfInstant(master.published.publishedAt), locale)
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
                  {t("master.items", { count: shown?.itemCount ?? 0 })}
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
              <p className="m-0 text-muted-foreground text-small">{t("master.rule")}</p>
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
          <div>
            <PanelHeading id="library-inuse-title" className="mb-0">
              {t("inUse.title")}
            </PanelHeading>
            <p className="m-0 max-w-3xl px-1 text-muted-foreground text-small">{t("inUse.hint")}</p>
          </div>
          <TimelineTable templates={inUse} canWrite={canWrite} />
        </section>
      )}

      <Panel
        title={t("markets.title")}
        titleId="library-markets-title"
        cardClassName="overflow-hidden"
        meta={
          q ? (
            // A search says what it found and offers the way back, instead of "29 Märkte".
            <>
              {t("markets.searchResult", { count: shownMarkets.length, query: q })}
              {" · "}
              <Link
                href={hrefWith(PATH, sp, { q: undefined, vorschau: undefined }) as never}
                scroll={false}
                className="font-medium text-accent-soft-foreground hover:underline"
              >
                {t("markets.resetSearch")}
              </Link>
            </>
          ) : (
            t("markets.count", {
              count: markets.length,
              active: markets.filter((m) => m.active).length,
            })
          )
        }
        actions={
          canPlan ? (
            <>
              <Link
                href={"/veranstaltungen/saison-planen" as never}
                className={buttonVariants({ variant: "outline" })}
              >
                <CalendarRange aria-hidden />
                {tSeason("entry")}
              </Link>
              {canCreateMarket && (
                <Link
                  href={"/veranstaltungen?erzeugen=1&neu=1" as never}
                  className={buttonVariants({ variant: "default" })}
                >
                  <Plus aria-hidden />
                  {t("markets.new")}
                </Link>
              )}
            </>
          ) : undefined
        }
      >
        {markets.length > 0 && (
          <form method="get" action={PATH} className="border-border-subtle border-b px-4 py-3">
            <label className="sr-only" htmlFor="library-q">
              {t("markets.searchLabel")}
            </label>
            <input
              id="library-q"
              name="q"
              type="search"
              defaultValue={q}
              placeholder={t("markets.search")}
              className="min-h-(--control-h) w-72 max-w-full rounded-lg border border-input bg-card px-3"
            />
          </form>
        )}
        {markets.length === 0 ? (
          <EmptyState icon={Store} title={t("markets.empty")} hint={t("markets.emptyHint")} />
        ) : shownMarkets.length === 0 ? (
          <EmptyState icon={SearchX} title={t("markets.emptySearch")}>
            <Link
              href={hrefWith(PATH, sp, { q: undefined, vorschau: undefined }) as never}
              scroll={false}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("markets.resetSearch")}
            </Link>
          </EmptyState>
        ) : (
          <KeyboardRows>
            <Table>
              <caption className="sr-only">{t("markets.caption")}</caption>
              <THead>
                <tr>
                  <TH>{tTpl("cols.name")}</TH>
                  <TH>{tTpl("cols.type")}</TH>
                  <TH>{tTpl("cols.venue")}</TH>
                  <TH>{tTpl("cols.rhythm")}</TH>
                  <TH>{t("markets.cols.tasks")}</TH>
                  <TH>{tTpl("cols.status")}</TH>
                  <TH>
                    <span className="sr-only">{tTpl("cols.actions")}</span>
                  </TH>
                </tr>
              </THead>
              <tbody>
                {shownMarkets.map((m) => {
                  const peek = hrefWith(PATH, sp, { vorschau: m.id });
                  return (
                    <TR
                      key={m.id}
                      tabIndex={0}
                      data-row
                      data-peek={peek}
                      aria-current={vorschauId === m.id}
                      className={cn(rowFocus, !m.active && "text-muted-foreground")}
                    >
                      <TD>
                        <span className="flex items-center gap-2">
                          <MarketMarker color={m.color} typeKey={m.typeKey} />
                          <Link
                            href={peek as never}
                            scroll={false}
                            tabIndex={-1}
                            className="whitespace-nowrap font-semibold text-accent-soft-foreground hover:underline"
                          >
                            {m.name}
                          </Link>
                          <span
                            title={t("markets.codeTitle")}
                            className="font-semibold text-[11px] text-muted-foreground tracking-wide"
                          >
                            <span className="sr-only">{t("markets.codeTitle")}: </span>
                            {m.code}
                          </span>
                        </span>
                      </TD>
                      <TD>
                        <EventTypeTag typeKey={m.typeKey}>
                          {locale === "en" ? m.typeNameEn : m.typeNameDe}
                        </EventTypeTag>
                      </TD>
                      <TD className="max-w-48 truncate" title={m.venueName}>
                        <Link
                          href={`/orte/${m.venueId}` as never}
                          tabIndex={-1}
                          className="hover:underline"
                        >
                          {m.venueName}
                        </Link>
                      </TD>
                      <TD className="max-w-60">{rruleText(m.rrule, locale)}</TD>
                      <TD className="min-w-44">
                        {m.ownTemplate ? (
                          <>
                            <Link
                              href={`/vorlagen/ablauf/${m.ownTemplate.id}` as never}
                              tabIndex={-1}
                              className="font-medium text-accent-soft-foreground hover:underline"
                            >
                              {t("markets.tplOwn")}
                            </Link>
                            <span className="block text-muted-foreground text-tiny">
                              {templateMeta(m.ownTemplate.id, "own")}
                            </span>
                          </>
                        ) : m.sharedTemplates.length > 0 ? (
                          m.sharedTemplates.map((x) => (
                            <span key={x.id} className="block">
                              <Link
                                href={`/vorlagen/ablauf/${x.id}` as never}
                                tabIndex={-1}
                                className="font-medium text-accent-soft-foreground hover:underline"
                              >
                                {x.name}
                              </Link>
                              <span className="block text-muted-foreground text-tiny">
                                {templateMeta(x.id, "shared")}
                              </span>
                            </span>
                          ))
                        ) : (
                          <span className="text-faint-foreground">–</span>
                        )}
                      </TD>
                      <TD>
                        <PresetStatusBadge active={m.active} />
                      </TD>
                      <TD className="w-24">
                        <RowActions>
                          <Link
                            href={peek as never}
                            scroll={false}
                            tabIndex={-1}
                            aria-label={tTpl("preview", { name: m.name })}
                            className="grid size-7 place-items-center rounded-md hover:bg-hover"
                          >
                            <Eye className="size-4" />
                          </Link>
                          {m.ownTemplate && (
                            <Link
                              href={`/vorlagen/ablauf/${m.ownTemplate.id}` as never}
                              tabIndex={-1}
                              aria-label={t("markets.tasksLabel", { name: m.name })}
                              className="grid size-7 place-items-center rounded-md hover:bg-hover"
                            >
                              <ListChecks className="size-4" />
                            </Link>
                          )}
                          {canWrite && (
                            <Link
                              href={`/vorlagen/${m.id}` as never}
                              tabIndex={-1}
                              aria-label={tTpl("editLabel", { name: m.name })}
                              className="grid size-7 place-items-center rounded-md hover:bg-hover"
                            >
                              <Pencil className="size-4" />
                            </Link>
                          )}
                        </RowActions>
                      </TD>
                    </TR>
                  );
                })}
              </tbody>
            </Table>
          </KeyboardRows>
        )}
        <p className="m-0 border-border-subtle border-t px-4 py-3 text-muted-foreground text-tiny">
          {t("markets.hint")} {tTpl("keys")}
        </p>
      </Panel>

      <details className="group rounded-xl border bg-card">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold text-[15px]">{t("others.title")}</span>
          <span className="text-muted-foreground text-small">
            {t("others.summary", { count: unused.length })}
          </span>
        </summary>
        <div className="flex flex-col gap-3 border-border-subtle border-t p-4">
          <p className="m-0 max-w-3xl text-muted-foreground text-small">{t("others.hint")}</p>
          {canWrite && (
            <div>
              <NewTemplateButton types={options.types} />
            </div>
          )}
          <TimelineTable templates={unused} canWrite={canWrite} />
        </div>
      </details>

      {selected && (
        <PresetVorschau
          preset={selected}
          closeHref={hrefWith(PATH, sp, { vorschau: undefined })}
          canEdit={canWrite}
        />
      )}
    </Page>
  );
}
