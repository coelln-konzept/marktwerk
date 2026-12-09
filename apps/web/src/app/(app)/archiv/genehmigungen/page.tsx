import { businessDate } from "@marktwerk/core";
import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ArchiveFrame } from "@/components/archive/archive-frame";
import { archiveSort } from "@/components/archive/sort";
import { PermitDrawer } from "@/components/permits/permit-drawer";
import { PermitStateBadge } from "@/components/permits/permit-state-badge";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { FilterBar, FilterChip, FilterChips, FilterGroup } from "@/components/ui/filter-bar";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { LiveSearch } from "@/components/ui/live-search";
import { PAGE_SIZE, Pager } from "@/components/ui/pager";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { rowFocus, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import {
  listOldPermits,
  OLD_PERMIT_SORTS,
  oldPermitFacets,
  PERMIT_CATEGORIES,
  type PermitCategory,
} from "@/server/queries/archive";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("archive"))("sections.permits") };
}

const PATH = "/archiv/genehmigungen";

/**
 * Archiv › Alte Genehmigungen: archived, not required and run-out permits, newest first, 50 per page, searchable,
 * narrowed by category (`?kategorie=city|external`) and season (`?saison=`); every column sorts (`?sortierung=`).
 * Below 640 px every permit is a card.
 * A row opens the permit drawer here (`?genehmigung=<id>`); an archived permit opens read-only with "Wiederherstellen".
 */
export default async function ArchivePermitsPage({
  searchParams,
}: PageProps<"/archiv/genehmigungen">) {
  await requirePermission("permit", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("archive.permits");
  const tCat = await getTranslations("permitCategories");
  const locale = await getLocale();
  const today = businessDate();
  const q = param(sp.q)?.slice(0, 100);
  const kategorie = param(sp.kategorie);
  const category = PERMIT_CATEGORIES.find((c) => c === kategorie) as PermitCategory | undefined;
  const sort = archiveSort(PATH, sp, {
    keys: OLD_PERMIT_SORTS,
    fallback: "gueltig",
    newestFirst: ["gueltig", "saison"],
  });
  const seasonParam = Number(param(sp.saison));
  const facets = await oldPermitFacets(actor, today, {
    q,
    season: Number.isInteger(seasonParam) ? seasonParam : undefined,
  });
  const season = facets.seasons.includes(seasonParam) ? seasonParam : undefined;
  const { rows, total, page } = await listOldPermits(actor, today, {
    q,
    category,
    season,
    sort: { by: sort.key, dir: sort.dir },
    page: Number(param(sp.seite)) || 1,
    size: PAGE_SIZE,
  });
  const filtered = Boolean(q || category || season);
  const chipHref = (c: PermitCategory | undefined) =>
    hrefWith(PATH, sp, { kategorie: c, seite: undefined, genehmigung: undefined });
  const drawerId = param(sp.genehmigung);
  const none = <span className="text-faint-foreground">–</span>;

  return (
    <ArchiveFrame section="permits">
      <form method="get" action={PATH} className="flex flex-wrap items-center gap-x-2 gap-y-3">
        {category && <input type="hidden" name="kategorie" value={category} />}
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
          resetKeys={["seite", "genehmigung"]}
          className="w-72 max-sm:w-full"
        />
        <label className="sr-only" htmlFor="saison">
          {t("season")}
        </label>
        <AutoSubmitSelect id="saison" name="saison" defaultValue={season ? String(season) : ""}>
          <option value="">{t("seasonAll")}</option>
          {facets.seasons.map((s) => (
            <option key={s} value={s}>
              {t("seasonOption", { season: s })}
            </option>
          ))}
        </AutoSubmitSelect>
        <FilterBar className="basis-full">
          <FilterGroup label={t("category")} wide>
            <FilterChips>
              <FilterChip
                href={chipHref(undefined)}
                active={!category}
                count={facets.categories.city + facets.categories.external}
              >
                {t("categoryAll")}
              </FilterChip>
              {PERMIT_CATEGORIES.map((c) => (
                <FilterChip
                  key={c}
                  href={chipHref(c)}
                  active={category === c}
                  count={facets.categories[c]}
                >
                  {tCat(c)}
                </FilterChip>
              ))}
            </FilterChips>
          </FilterGroup>
        </FilterBar>
      </form>

      <Panel className="overflow-clip">
        {rows.length === 0 ? (
          <EmptyState icon={SearchX} title={t("empty")}>
            {filtered && (
              <Link
                href={PATH as never}
                className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
              >
                {t("reset")}
              </Link>
            )}
          </EmptyState>
        ) : (
          <KeyboardRows>
            <Table cards>
              <caption className="sr-only">{t("caption")}</caption>
              <THead>
                <tr>
                  <TH sort={sort.sortBy("genehmigung")}>{t("cols.permit")}</TH>
                  <TH sort={sort.sortBy("markt")}>{t("cols.venue")}</TH>
                  <TH sort={sort.sortBy("status")}>{t("cols.state")}</TH>
                  <TH sort={sort.sortBy("gueltig")}>{t("cols.validUntil")}</TH>
                  <TH sort={sort.sortBy("saison")}>{t("cols.season")}</TH>
                </tr>
              </THead>
              <tbody>
                {rows.map((r) => {
                  const peek = hrefWith(PATH, sp, { genehmigung: r.id });
                  return (
                    <TR
                      key={r.id}
                      data-row
                      data-href={peek}
                      tabIndex={0}
                      aria-current={drawerId === r.id}
                      className={`cursor-pointer ${rowFocus}`}
                    >
                      <TD className="max-w-72 max-sm:max-w-none max-sm:in-data-[cards=true]:flex-col max-sm:in-data-[cards=true]:items-start">
                        <Link
                          href={peek as never}
                          scroll={false}
                          tabIndex={-1}
                          className="font-semibold text-accent-soft-foreground hover:underline"
                        >
                          {r.title}
                        </Link>
                        <div className="text-muted-foreground text-tiny">
                          {tCat(r.category)}
                          {r.referenceNo ? ` · ${r.referenceNo}` : ""}
                        </div>
                      </TD>
                      <TD label={t("cols.venue")} className="text-foreground-2 text-small">
                        {r.marketName ?? none}
                      </TD>
                      <TD label={t("cols.state")}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PermitStateBadge status={r.status} category={r.category} />
                          {r.archived && (
                            <span className="text-muted-foreground text-tiny">{t("archived")}</span>
                          )}
                        </div>
                      </TD>
                      <TD label={t("cols.validUntil")} className="tabular text-small">
                        {r.validUntil ? formatDate(r.validUntil, locale) : none}
                      </TD>
                      <TD label={t("cols.season")} className="tabular text-small">
                        {r.season ?? none}
                      </TD>
                    </TR>
                  );
                })}
              </tbody>
            </Table>
          </KeyboardRows>
        )}
      </Panel>
      <Pager
        page={page}
        total={total}
        href={(n) => hrefWith(PATH, sp, { seite: n === 1 ? undefined : n, genehmigung: undefined })}
      />
      {drawerId && (
        <PermitDrawer
          id={drawerId}
          closeHref={hrefWith(PATH, sp, { genehmigung: undefined })}
          includeArchived
        />
      )}
    </ArchiveFrame>
  );
}
