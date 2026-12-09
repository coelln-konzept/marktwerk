import { businessDate, can } from "@marktwerk/core";
import { Pencil } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArchivedBanner, ArchiveObligationButton } from "@/components/company/archive-buttons";
import { CompleteButton } from "@/components/company/complete-dialog";
import { completeTargetOf } from "@/components/company/complete-target";
import { KindIcon } from "@/components/company/kind-icon";
import { DueCell, IntervalText, TargetCell } from "@/components/company/obligation-cells";
import { ObligationStatusBadge } from "@/components/company/status";
import { DocumentList } from "@/components/documents/document-list";
import { DocumentUpload } from "@/components/documents/upload";
import { Page, PageHeader } from "@/components/shell/page";
import { buttonVariants } from "@/components/ui/button";
import { Panel, PanelBody } from "@/components/ui/panel";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { Facts } from "@/components/ui/vorschau";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { isModuleVisible } from "@/lib/modules";
import { getActor } from "@/server/actor";
import { getObligation } from "@/server/queries/company";
import {
  canReadDocuments,
  canWriteDocuments,
  listLinkedDocuments,
} from "@/server/queries/documents";
import { requirePermission } from "@/server/session";

export async function generateMetadata({
  params,
}: PageProps<"/firma/pflichten/[id]">): Promise<Metadata> {
  const found = await getObligation((await params).id, businessDate());
  return { title: found?.obligation.title ?? (await getTranslations("company"))("title") };
}

export default async function ObligationPage({ params }: PageProps<"/firma/pflichten/[id]">) {
  await requirePermission("company", "read");
  const actor = await getActor();
  const { id } = await params;
  const today = businessDate();
  const found = await getObligation(id, today);
  if (!found) notFound();
  const {
    obligation: o,
    completions,
    archived,
    archivedAt,
    vehicleArchived,
    archivedWithVehicle,
  } = found;
  const t = await getTranslations("company");
  const td = await getTranslations("company.obligation");
  const locale = await getLocale();
  const canWrite = can(actor.role, "company", "write");
  // Km and "Geprüft von" only mean something for vehicles and licence checks; a company or Ort Pflicht leaves them out.
  const showKm = o.scope === "vehicle" || completions.some((c) => c.doneKm !== null);
  const showChecker = o.kind === "licence_check" || completions.some((c) => c.checkerName !== null);
  // Proofs (HU report, invoice, photo) hang on the completion they prove (`document.obligation_completion_id`);
  // the schema has no link to the Pflicht itself.
  const showProofs = canReadDocuments(actor, "obligationCompletionId");
  const canAddProof = canWriteDocuments(actor, "obligationCompletionId") && !archived;
  const proofs = await listLinkedDocuments(
    actor,
    "obligationCompletionId",
    completions.map((c) => c.id),
  );
  const tDocs = await getTranslations("documents.record");

  return (
    <Page
      crumbs={[
        // The area and its first tab are both "Pflichten": one crumb, not two.
        { label: t("obligations.title"), href: "/firma/pflichten" },
        { label: o.title },
      ]}
    >
      <PageHeader
        eyebrow={
          <Link href={"/firma/pflichten" as never} className="hover:underline">
            {td("back")}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <KindIcon kind={o.kind} className="size-5 shrink-0 text-muted-foreground" />
            {o.title}
          </span>
        }
        subtitle={
          // An archived obligation says so in the banner below, with the way back.
          archived ? undefined : (
            <ObligationStatusBadge
              status={o.status}
              dueOn={o.nextDueOn}
              today={today}
              kmLeft={o.kmLeft}
              trigger={o.trigger}
            />
          )
        }
        actions={
          canWrite && !archived ? (
            <>
              <CompleteButton variant="default" today={today} target={completeTargetOf(o)} />
              <Link
                href={`/firma/pflichten/${o.id}/bearbeiten` as never}
                className={buttonVariants({ variant: "outline" })}
              >
                <Pencil aria-hidden />
                {td("edit")}
              </Link>
              <ArchiveObligationButton id={o.id} title={o.title} />
            </>
          ) : undefined
        }
      />

      {archived && archivedAt && (
        <ArchivedBanner
          kind="obligation"
          id={o.id}
          archivedOn={businessDate(archivedAt)}
          canRestore={canWrite}
          vehicle={
            vehicleArchived && o.vehicleId
              ? { href: `/firma/fahrzeuge/${o.vehicleId}`, together: archivedWithVehicle }
              : undefined
          }
        />
      )}

      <Panel title={td("facts")}>
        <PanelBody>
          <Facts
            items={[
              { label: td("kind"), value: t(`kinds.${o.kind}`) },
              {
                label: td("target"),
                value: (
                  <TargetCell
                    scope={o.scope}
                    vehicleId={o.vehicleId}
                    vehicleName={o.vehicleName}
                    vehiclePlate={o.vehiclePlate}
                    venueId={o.venueId}
                    venueName={o.venueName}
                  />
                ),
              },
              {
                label: td("interval"),
                value: <IntervalText months={o.intervalMonths} km={o.intervalKm} />,
              },
              {
                label: td("nextDue"),
                value: (
                  <span className="flex flex-col gap-0.5">
                    <DueCell dueOn={o.nextDueOn} dueKm={o.nextDueKm} />
                    {o.nextDueKm !== null && o.currentKm !== null && (
                      <span className="text-muted-foreground text-small">
                        {td("currentKm", { km: formatNumber(o.currentKm, locale, 0) })}
                      </span>
                    )}
                  </span>
                ),
              },
              { label: td("leadDays"), value: td("leadDaysValue", { days: o.leadDays }) },
              ...(isModuleVisible("team")
                ? [{ label: td("responsible"), value: o.responsibleName }]
                : []),
              {
                label: td("lastDone"),
                value: o.lastDoneOn ? formatDate(o.lastDoneOn, locale) : t("none"),
              },
              ...(isModuleVisible("finance")
                ? [
                    {
                      label: td("payable"),
                      value: o.createsPayable ? td("payableYes") : td("payableNo"),
                    },
                  ]
                : []),
              ...(o.notes
                ? [
                    {
                      label: td("notes"),
                      value: <span className="whitespace-pre-line">{o.notes}</span>,
                    },
                  ]
                : []),
            ]}
          />
        </PanelBody>
      </Panel>

      <Panel title={td("history")} cardClassName="overflow-clip">
        {completions.length === 0 ? (
          <PanelBody className="text-muted-foreground">{td("noHistory")}</PanelBody>
        ) : (
          <Table>
            <caption className="sr-only">{td("historyCaption")}</caption>
            <THead>
              <tr>
                <TH>{td("historyCols.doneOn")}</TH>
                {showKm && <TH className="text-right">{td("historyCols.km")}</TH>}
                {isModuleVisible("finance") && (
                  <TH className="text-right">{td("historyCols.cost")}</TH>
                )}
                <TH>{td("historyCols.by")}</TH>
                {showChecker && <TH>{td("historyCols.checker")}</TH>}
                <TH>{td("historyCols.notes")}</TH>
                <TH>{td("historyCols.next")}</TH>
                {showProofs && <TH>{tDocs("proofs")}</TH>}
              </tr>
            </THead>
            <tbody>
              {completions.map((c) => (
                <TR key={c.id}>
                  <TD className="tabular whitespace-nowrap font-medium">
                    {formatDate(c.doneOn, locale)}
                  </TD>
                  {showKm && (
                    <TD className="tabular whitespace-nowrap text-right">
                      {c.doneKm === null ? t("none") : `${formatNumber(c.doneKm, locale, 0)} km`}
                    </TD>
                  )}
                  {isModuleVisible("finance") && (
                    <TD className="tabular whitespace-nowrap text-right">
                      {c.costCents === null ? t("none") : formatMoney(c.costCents, locale)}
                    </TD>
                  )}
                  <TD className="whitespace-nowrap">{c.doneByName ?? t("none")}</TD>
                  {showChecker && (
                    <TD className="whitespace-nowrap">{c.checkerName ?? t("none")}</TD>
                  )}
                  <TD className="max-w-72 truncate" title={c.notes ?? undefined}>
                    {c.notes ?? t("none")}
                  </TD>
                  <TD className="tabular whitespace-nowrap">
                    {c.nextDueOnAfter ? formatDate(c.nextDueOnAfter, locale) : null}
                    {c.nextDueOnAfter && c.nextDueKmAfter !== null ? " · " : null}
                    {c.nextDueKmAfter !== null
                      ? `${formatNumber(c.nextDueKmAfter, locale, 0)} km`
                      : null}
                    {!c.nextDueOnAfter && c.nextDueKmAfter === null ? t("none") : null}
                  </TD>
                  {showProofs && (
                    <TD className="min-w-40 py-1.5">
                      <div className="flex flex-col items-start gap-1">
                        <DocumentList
                          documents={proofs.get(c.id) ?? []}
                          canWrite={canAddProof}
                          compact
                        />
                        {canAddProof && (
                          <DocumentUpload
                            link={{ obligationCompletionId: c.id }}
                            compact
                            label={tDocs("addProof")}
                          />
                        )}
                        {!canAddProof && (proofs.get(c.id) ?? []).length === 0 && t("none")}
                      </div>
                    </TD>
                  )}
                </TR>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </Page>
  );
}
