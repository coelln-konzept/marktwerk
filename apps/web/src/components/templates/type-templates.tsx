import { Eye, FilePen, GitBranch, Pencil } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { dateOfInstant } from "@/components/templates/labels";
import { CreateTypeTemplateButton } from "@/components/templates/type-template-buttons";
import { buttonVariants } from "@/components/ui/button";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import type { TypeTemplateRow } from "@/server/queries/templates";

/**
 * "Typvorlagen" in the Bibliothek (ADR 0025): between the Grundvorlage and the markets, one row per active event
 * type, with its Typvorlage (opens the template editor) or "Typvorlage anlegen" (a copy of the Grundvorlage).
 */
export async function TypeTemplatesPanel({
  rows,
  canWrite,
  hasMaster,
}: {
  rows: TypeTemplateRow[];
  canWrite: boolean;
  /** A published Grundvorlage exists (a new Typvorlage copies it). */
  hasMaster: boolean;
}) {
  const t = await getTranslations("library.types");
  const tList = await getTranslations("taskTemplates.list");
  const locale = await getLocale();

  return (
    <Panel
      title={t("title")}
      titleId="library-types-title"
      cardClassName="overflow-hidden"
      meta={t("count", { count: rows.filter((r) => r.template).length, total: rows.length })}
    >
      <p className="m-0 max-w-3xl px-4 pt-3 text-muted-foreground text-small">{t("hint")}</p>
      <Table>
        <caption className="sr-only">{t("caption")}</caption>
        <THead>
          <tr>
            <TH>{t("cols.type")}</TH>
            <TH>{t("cols.template")}</TH>
            <TH>{t("cols.version")}</TH>
            <TH className="text-right">{t("cols.items")}</TH>
            <TH>{t("cols.markets")}</TH>
            <TH>
              <span className="sr-only">{t("cols.actions")}</span>
            </TH>
          </tr>
        </THead>
        <tbody>
          {rows.map(({ type, template }) => {
            const typeName = locale === "en" ? type.nameEn : type.nameDe;
            const href = template ? `/vorlagen/ablauf/${template.id}` : null;
            return (
              <TR key={type.id}>
                <TD>
                  <EventTypeTag typeKey={type.key}>{typeName}</EventTypeTag>
                </TD>
                <TD>
                  {template && href ? (
                    <Link
                      href={href as never}
                      className="font-semibold text-accent-soft-foreground hover:underline"
                    >
                      {template.name}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{t("none")}</span>
                  )}
                </TD>
                <TD>
                  {template && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {template.published ? (
                        <StatusBadge tone="ok" icon={GitBranch}>
                          {tList("published", {
                            version: template.published.version,
                            date: template.published.publishedAt
                              ? formatDate(dateOfInstant(template.published.publishedAt), locale)
                              : "",
                          })}
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral" icon={GitBranch} outline>
                          {tList("notPublished")}
                        </StatusBadge>
                      )}
                      {template.draft && (
                        <StatusBadge tone="info" icon={FilePen} outline>
                          {tList("draft", { version: template.draft.version })}
                        </StatusBadge>
                      )}
                    </div>
                  )}
                </TD>
                <TD className="tabular text-right">{template ? template.itemCount : ""}</TD>
                <TD>{template ? t("markets", { count: template.markets }) : ""}</TD>
                <TD className="w-44">
                  <div className="flex items-center">
                    {template && href ? (
                      <Link
                        href={href as never}
                        aria-label={t("openLabel", { type: typeName })}
                        className={buttonVariants({ size: "sm" })}
                      >
                        {canWrite ? <Pencil aria-hidden /> : <Eye aria-hidden />}
                        {canWrite ? t("edit") : t("view")}
                      </Link>
                    ) : canWrite && hasMaster ? (
                      <CreateTypeTemplateButton eventTypeId={type.id} typeName={typeName} />
                    ) : null}
                  </div>
                </TD>
              </TR>
            );
          })}
        </tbody>
      </Table>
    </Panel>
  );
}
