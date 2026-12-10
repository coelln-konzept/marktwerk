import { businessDate, can } from "@marktwerk/core";
import { Archive } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { ArchiveFrame } from "@/components/archive/archive-frame";
import { RestoreTemplateButton } from "@/components/archive/restore-template-button";
import { MarketMarker } from "@/components/ui/market-marker";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { getActor } from "@/server/actor";
import { listArchivedMarkets, listArchivedTemplates } from "@/server/queries/archived-templates";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("archive"))("sections.templates") };
}

/**
 * Archiv › Märkte und Vorlagen (decision 2026-12-10): deleted markets and deleted checklist templates, most
 * recently deleted first, each with "Wiederherstellen". A market comes back with the template its deletion took
 * along. Restoring needs the same grant as deleting (`template:delete` for a market, `template:write` for a
 * template); everyone with `template:read` sees the lists.
 */
export default async function ArchiveTemplatesPage() {
  await requirePermission("template", "read");
  const actor = await getActor();
  const t = await getTranslations("archive.templates");
  const locale = await getLocale();
  const [markets, templates] = await Promise.all([
    listArchivedMarkets(actor),
    listArchivedTemplates(actor),
  ]);
  const canRestoreMarket = can(actor.role, "template", "delete");
  const canRestoreTemplate = can(actor.role, "template", "write");
  const deletedOn = (at: Date) => formatDate(businessDate(at), locale);
  const typeName = (de: string | null, en: string | null) => (locale === "de" ? de : en);

  return (
    <ArchiveFrame section="templates">
      <p className="m-0 text-muted-foreground text-small">{t("intro")}</p>

      <section aria-labelledby="archiv-maerkte" className="flex flex-col gap-2">
        <h2 id="archiv-maerkte" className="m-0 font-semibold text-[15px]">
          {t("marketsTitle", { count: markets.length })}
        </h2>
        <Panel className="overflow-clip">
          {markets.length === 0 ? (
            <EmptyState icon={Archive} title={t("marketsEmpty")} />
          ) : (
            <Table cards>
              <caption className="sr-only">{t("marketsCaption")}</caption>
              <THead>
                <tr>
                  <TH>{t("cols.market")}</TH>
                  <TH>{t("cols.type")}</TH>
                  <TH>{t("cols.venue")}</TH>
                  <TH>{t("cols.deleted")}</TH>
                  {canRestoreMarket && <TH className="text-right">{t("cols.actions")}</TH>}
                </tr>
              </THead>
              <tbody>
                {markets.map((m) => (
                  <TR key={m.id}>
                    <TD className="max-sm:in-data-[cards=true]:items-start">
                      <span className="inline-flex items-center gap-2">
                        <MarketMarker color={m.color} typeKey={m.typeKey} shape="dot" />
                        {m.shortCode && (
                          <span className="font-semibold text-[11px] tracking-wide">
                            {m.shortCode}
                          </span>
                        )}
                        <span className="font-semibold">{m.name}</span>
                      </span>
                    </TD>
                    <TD label={t("cols.type")} className="text-foreground-2 text-small">
                      {typeName(m.typeNameDe, m.typeNameEn)}
                    </TD>
                    <TD label={t("cols.venue")} className="text-foreground-2 text-small">
                      {m.venueName}
                    </TD>
                    <TD label={t("cols.deleted")} className="tabular text-small">
                      {deletedOn(m.archivedAt)}
                    </TD>
                    {canRestoreMarket && (
                      <TD className="text-right">
                        <RestoreTemplateButton kind="market" id={m.id} name={m.name} />
                      </TD>
                    )}
                  </TR>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </section>

      <section aria-labelledby="archiv-vorlagen" className="flex flex-col gap-2">
        <h2 id="archiv-vorlagen" className="m-0 font-semibold text-[15px]">
          {t("templatesTitle", { count: templates.length })}
        </h2>
        <Panel className="overflow-clip">
          {templates.length === 0 ? (
            <EmptyState icon={Archive} title={t("templatesEmpty")} />
          ) : (
            <Table cards>
              <caption className="sr-only">{t("templatesCaption")}</caption>
              <THead>
                <tr>
                  <TH>{t("cols.template")}</TH>
                  <TH>{t("cols.kind")}</TH>
                  <TH>{t("cols.deleted")}</TH>
                  {canRestoreTemplate && <TH className="text-right">{t("cols.actions")}</TH>}
                </tr>
              </THead>
              <tbody>
                {templates.map((tpl) => {
                  const forType = typeName(tpl.typeNameDe, tpl.typeNameEn);
                  return (
                    <TR key={tpl.id}>
                      <TD className="font-semibold">{tpl.name}</TD>
                      <TD label={t("cols.kind")} className="text-foreground-2 text-small">
                        {forType
                          ? t("kind.type", { type: forType })
                          : tpl.marketName
                            ? t("kind.market", { market: tpl.marketName })
                            : tpl.kind === "permit"
                              ? t("kind.permit")
                              : t("kind.library")}
                      </TD>
                      <TD label={t("cols.deleted")} className="tabular text-small">
                        {deletedOn(tpl.archivedAt)}
                      </TD>
                      {canRestoreTemplate && (
                        <TD className="text-right">
                          <RestoreTemplateButton kind="template" id={tpl.id} name={tpl.name} />
                        </TD>
                      )}
                    </TR>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Panel>
      </section>
    </ArchiveFrame>
  );
}
