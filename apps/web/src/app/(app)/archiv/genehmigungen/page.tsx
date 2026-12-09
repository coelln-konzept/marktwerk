import { businessDate } from "@marktwerk/core";
import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ArchiveFrame } from "@/components/archive/archive-frame";
import { PermitDrawer } from "@/components/permits/permit-drawer";
import { PermitStateBadge } from "@/components/permits/permit-state-badge";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { LiveSearch } from "@/components/ui/live-search";
import { PAGE_SIZE, Pager, pageOf } from "@/components/ui/pager";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { rowFocus, Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import { listOldPermits } from "@/server/queries/archive";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("archive"))("sections.permits") };
}

const PATH = "/archiv/genehmigungen";

/**
 * Archiv › Alte Genehmigungen: archived, not required and run-out permits, newest first, 50 per page, searchable.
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
  const first = await listOldPermits(actor, today, { q, page: 1, size: PAGE_SIZE });
  const page = pageOf(param(sp.seite), first.total);
  const { rows, total } =
    page === 1 ? first : await listOldPermits(actor, today, { q, page, size: PAGE_SIZE });
  const drawerId = param(sp.genehmigung);
  const none = <span className="text-faint-foreground">–</span>;

  return (
    <ArchiveFrame section="permits">
      <form method="get" action={PATH} className="flex flex-wrap items-center gap-2">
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
      </form>

      <Panel className="overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState icon={SearchX} title={t("empty")}>
            {q && (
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
            <Table>
              <caption className="sr-only">{t("caption")}</caption>
              <THead>
                <tr>
                  <TH>{t("cols.permit")}</TH>
                  <TH>{t("cols.venue")}</TH>
                  <TH>{t("cols.state")}</TH>
                  <TH>{t("cols.validUntil")}</TH>
                  <TH>{t("cols.season")}</TH>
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
                      <TD className="max-w-72">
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
                      <TD className="text-foreground-2 text-small">{r.marketName ?? none}</TD>
                      <TD>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PermitStateBadge status={r.status} category={r.category} />
                          {r.archived && (
                            <span className="text-muted-foreground text-tiny">{t("archived")}</span>
                          )}
                        </div>
                      </TD>
                      <TD className="tabular text-small">
                        {r.validUntil ? formatDate(r.validUntil, locale) : none}
                      </TD>
                      <TD className="tabular text-small">{r.season ?? none}</TD>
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
