import { businessDate, can } from "@marktwerk/core";
import { Eye, Plus, SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { VenueKindBadge } from "@/components/catalogue/kinds";
import { VenueVorschau } from "@/components/catalogue/venue-vorschau";
import { Page, PageHeader } from "@/components/shell/page";
import { buttonVariants } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/chip";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { LiveSearch } from "@/components/ui/live-search";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { RowActions, rowFocus, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import {
  isVenueKind,
  isVenueSort,
  listVenues,
  sortVenues,
  VENUE_KINDS,
  type VenueSort,
} from "@/server/queries/venues";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("venues") };
}

const PATH = "/orte";

export default async function VenuesPage({ searchParams }: PageProps<"/orte">) {
  await requirePermission("venue", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("venues");
  const tm = await getTranslations("venues.manage");
  const q = param(sp.q)?.slice(0, 100);
  const kindParam = param(sp.art);
  const kind = isVenueKind(kindParam) ? kindParam : undefined;
  const vorschauId = param(sp.vorschau);
  const matching = await listVenues(actor, businessDate(), q);
  // Kommende Termine is null for roles that may not read events: no column, no sort by it.
  const showUpcoming = matching.some((r) => r.upcoming !== null);
  // Counts per kind under the search, so the chips stay correct while searching (like Kontakte).
  const counts: Record<string, number> = {};
  for (const r of matching) counts[r.kind] = (counts[r.kind] ?? 0) + 1;
  // Sort by a column (like Kontakte): `?sortierung=stadt|termine`, `&richtung=ab` for descending.
  const sortParam = param(sp.sortierung);
  const sortKey: VenueSort =
    isVenueSort(sortParam) && (sortParam !== "termine" || showUpcoming) ? sortParam : "name";
  const sortDir: "asc" | "desc" = param(sp.richtung) === "ab" ? "desc" : "asc";
  const rows = sortVenues(
    kind ? matching.filter((r) => r.kind === kind) : matching,
    sortKey,
    sortDir,
  );
  const sortBy = (key: VenueSort) => ({
    href: hrefWith(PATH, sp, {
      sortierung: key === "name" ? undefined : key,
      richtung: key === sortKey && sortDir === "asc" ? "ab" : undefined,
      vorschau: undefined,
    }),
    dir: key === sortKey ? sortDir : null,
  });

  return (
    <Page crumbs={[{ label: t("title") }]}>
      <PageHeader
        title={t("title")}
        subtitle={
          q ? (
            // A search says what it found ("0 Treffer für …") and offers the way back, instead of "0 Orte".
            <>
              {t("subtitleSearch", { count: matching.length, query: q })}
              {" · "}
              <Link
                href={hrefWith(PATH, sp, { q: undefined, vorschau: undefined }) as never}
                className="font-medium text-accent-soft-foreground hover:underline"
              >
                {t("resetSearch")}
              </Link>
            </>
          ) : (
            t("subtitle", { count: matching.length })
          )
        }
        actions={
          can(actor.role, "venue", "write") ? (
            <Link href={"/orte/neu" as never} className={buttonVariants({ variant: "default" })}>
              <Plus aria-hidden />
              {tm("new")}
            </Link>
          ) : undefined
        }
      />

      {/* Searches while typing and keeps ?q= in the URL (UX-038). */}
      <LiveSearch
        standalone={{
          label: t("search"),
          hidden: {
            art: kind,
            sortierung: param(sp.sortierung),
            richtung: param(sp.richtung),
          },
        }}
        placeholder={t("searchPlaceholder")}
        resetKeys={["vorschau"]}
        maxQueryLength={100}
      />

      {/* biome-ignore lint/a11y/useSemanticElements: a labelled group of links, not form controls */}
      <div
        className="flex max-w-full items-center gap-1 overflow-x-auto overflow-y-hidden pb-px shadow-[inset_0_-1px_0_var(--color-border)]"
        role="group"
        aria-label={t("kindsLabel")}
      >
        <FilterChip
          href={hrefWith(PATH, sp, { art: undefined, vorschau: undefined })}
          active={!kind}
          count={matching.length}
        >
          {t("all")}
        </FilterChip>
        {VENUE_KINDS.map((k) => (
          <FilterChip
            key={k}
            href={hrefWith(PATH, sp, { art: k, vorschau: undefined })}
            active={kind === k}
            count={counts[k] ?? 0}
          >
            {t(`kinds.${k}`)}
          </FilterChip>
        ))}
      </div>

      <Panel className="overflow-clip">
        {rows.length === 0 ? (
          <EmptyState icon={SearchX} title={t("emptyFiltered")}>
            <Link
              href={PATH}
              className="inline-flex min-h-8 items-center rounded-lg border border-input bg-card px-3 font-medium hover:bg-hover"
            >
              {t("resetFilters")}
            </Link>
          </EmptyState>
        ) : (
          <KeyboardRows>
            {/* Phones (< 640 px): every row a card, each value with its column name (UX-003). */}
            <Table cards>
              <caption className="sr-only">{t("caption")}</caption>
              <THead>
                <tr>
                  <TH sort={sortBy("name")}>{t("cols.name")}</TH>
                  <TH>{t("cols.kind")}</TH>
                  <TH sort={sortBy("stadt")}>{t("cols.city")}</TH>
                  <TH>{t("cols.landowner")}</TH>
                  {showUpcoming && (
                    <TH className="text-right" title={t("upcomingTitle")} sort={sortBy("termine")}>
                      {t("cols.upcoming")}
                    </TH>
                  )}
                  <TH>
                    <span className="sr-only">{t("cols.actions")}</span>
                  </TH>
                </tr>
              </THead>
              <tbody>
                {rows.map((r) => {
                  const href = `${PATH}/${r.id}`;
                  const peek = hrefWith(PATH, sp, { vorschau: r.id });
                  return (
                    <TR
                      key={r.id}
                      tabIndex={0}
                      data-row
                      data-href={href}
                      data-peek={peek}
                      aria-current={vorschauId === r.id}
                      className={rowFocus}
                    >
                      <TD className="max-w-72 truncate max-sm:max-w-none" title={r.name}>
                        <Link
                          href={href as never}
                          tabIndex={-1}
                          className="font-semibold text-accent-soft-foreground hover:underline"
                        >
                          {r.name}
                        </Link>
                      </TD>
                      <TD label={t("cols.kind")}>
                        <VenueKindBadge kind={r.kind} label={t(`kinds.${r.kind}`)} />
                      </TD>
                      {/* Town names stay whole ("Rösrath", not "Rös-rath"). */}
                      <TD label={t("cols.city")} className="whitespace-nowrap">
                        {r.city}
                      </TD>
                      <TD
                        label={t("cols.landowner")}
                        className="max-w-56 truncate max-sm:max-w-none"
                      >
                        {r.landownerName ?? (
                          <span className="text-faint-foreground">{t("none")}</span>
                        )}
                      </TD>
                      {showUpcoming && (
                        <TD label={t("cols.upcoming")} className="tabular sm:text-right">
                          {r.upcoming ?? t("none")}
                        </TD>
                      )}
                      <TD className="w-12 max-sm:w-auto">
                        <RowActions>
                          <Link
                            href={peek as never}
                            scroll={false}
                            tabIndex={-1}
                            aria-label={t("preview", { name: r.name })}
                            className="grid size-7 place-items-center rounded-md hover:bg-hover"
                          >
                            <Eye className="size-4" />
                          </Link>
                        </RowActions>
                      </TD>
                    </TR>
                  );
                })}
              </tbody>
            </Table>
          </KeyboardRows>
        )}
      </Panel>

      <p className="touch:hidden text-muted-foreground text-tiny">{t("keys")}</p>

      {vorschauId && (
        <VenueVorschau id={vorschauId} closeHref={hrefWith(PATH, sp, { vorschau: undefined })} />
      )}
    </Page>
  );
}
