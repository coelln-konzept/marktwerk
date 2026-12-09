import { businessDate, can, formatPermitDatesForClipboard } from "@marktwerk/core";
import { ChevronDown, FileQuestion } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { DocumentList } from "@/components/documents/document-list";
import { DocumentUpload } from "@/components/documents/upload";
import { DueBadge } from "@/components/ui/due-badge";
import { EmptyState } from "@/components/ui/states";
import { Facts } from "@/components/ui/vorschau";
import { formatDate, formatMoney } from "@/lib/format";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { listLinkedDocuments } from "@/server/queries/documents";
import { getPermit } from "@/server/queries/permits";
import { listActivePresetOptions } from "@/server/queries/presets";
import { ArchivePermitButton } from "./archive-permit-button";
import { CopyDatesButton } from "./copy-dates-button";
import { DrawerFrame } from "./drawer-frame";
import { PermitEditForm } from "./permit-edit-form";
import { PermitStateBadge } from "./permit-state-badge";
import { PermitStatusFlow } from "./permit-status-flow";
import { RestorePermitButton } from "./restore-permit-button";

/**
 * Permit drawer (`?genehmigung=<id>`): 3-step status flow, date-change alert,
 * details, covered Termine (with quiet "Termine kopieren"), documents, and linked fees.
 * `includeArchived` (Archiv › Alte Genehmigungen): an archived permit opens read-only, with "Wiederherstellen".
 */
export async function PermitDrawer({
  id,
  closeHref,
  includeArchived = false,
}: {
  id: string;
  closeHref: string;
  includeArchived?: boolean;
}) {
  const actor = await getActor();
  const t = await getTranslations("permitDrawer");
  const tScope = await getTranslations("permitScopes");
  const locale = await getLocale();
  const today = businessDate();
  const permit = await getPermit(actor, id, today, { includeArchived });

  if (!permit) {
    return (
      <DrawerFrame
        label={t("label")}
        title={t("notFoundTitle")}
        closeHref={closeHref}
        closeLabel={t("close")}
      >
        <EmptyState icon={FileQuestion} title={t("notFoundTitle")} hint={t("notFoundHint")} />
      </DrawerFrame>
    );
  }

  const archived = permit.archivedAt !== null;
  const canWrite = can(actor.role, "permit", "write") && !archived;
  const canDelete = can(actor.role, "permit", "delete");
  const canOpenEvents = can(actor.role, "event", "read");
  const [contacts, markets, docMap] = await Promise.all([
    canWrite ? listContactOptions() : Promise.resolve([]),
    canWrite && permit.scope === "season_bundle" ? listActivePresetOptions() : Promise.resolve([]),
    listLinkedDocuments(actor, "permitId", [permit.id]),
  ]);
  const documents = docMap.get(permit.id) ?? [];

  const none = <span className="text-faint-foreground">{t("none")}</span>;
  const dateCell = (value: string | null) => (value ? formatDate(value, locale) : none);
  const validity =
    permit.validFrom && permit.validUntil
      ? `${formatDate(permit.validFrom, locale)} – ${formatDate(permit.validUntil, locale)}`
      : permit.validUntil
        ? formatDate(permit.validUntil, locale)
        : permit.validFrom
          ? formatDate(permit.validFrom, locale)
          : null;

  const copyText = formatPermitDatesForClipboard(permit.title, permit.season, permit.copyGroups);

  return (
    <DrawerFrame
      label={t("label")}
      title={permit.title}
      closeHref={closeHref}
      closeLabel={t("close")}
      badges={
        <>
          <PermitStateBadge status={permit.status} category={permit.category} />
          <span className="text-muted-foreground text-tiny">
            {tScope(permit.scope)}
            {permit.season ? ` · ${permit.season}` : ""}
          </span>
        </>
      }
    >
      {/* Every client island is keyed by the permit: when another permit opens in the drawer, nothing typed or
          opened for the previous one stays (AU12). */}
      <PermitStatusFlow
        key={permit.id}
        permitId={permit.id}
        status={permit.status}
        category={permit.category}
        canWrite={canWrite}
        today={today}
        datesChangedAt={permit.datesChangedAt}
        eventId={permit.eventId}
        dates={{
          appliedAt: permit.appliedAt,
          expectedDecisionOn: permit.expectedDecisionOn,
          grantedAt: permit.grantedAt,
          validFrom: permit.validFrom,
          validUntil: permit.validUntil,
          referenceNo: permit.referenceNo,
        }}
      />

      <section aria-labelledby="permit-facts-title" className="flex flex-col gap-3">
        {canWrite ? (
          <PermitEditForm
            key={permit.id}
            permitId={permit.id}
            scope={permit.scope}
            eventId={permit.eventId}
            contacts={contacts}
            markets={markets}
            titleId="permit-facts-title"
            heading={t("facts")}
            initial={{
              title: permit.title,
              category: permit.category,
              authorityContactId: permit.authorityContactId ?? "",
              applyBy: permit.applyBy ?? "",
              appliedAt: permit.appliedAt ?? "",
              expectedDecisionOn: permit.expectedDecisionOn ?? "",
              grantedAt: permit.grantedAt ?? "",
              validFrom: permit.validFrom ?? "",
              validUntil: permit.validUntil ?? "",
              referenceNo: permit.referenceNo ?? "",
              notes: permit.notes ?? "",
              bundleMarketIds: permit.bundleMarketIds,
            }}
          >
            <Facts
              items={[
                ...(permit.presetName
                  ? [{ label: t("fields.market"), value: permit.presetName }]
                  : []),
                {
                  label: t("fields.contact"),
                  value: permit.authority ? (
                    <div className="flex flex-col gap-0.5">
                      <span className="font-medium">{permit.authority.name}</span>
                      {permit.authority.contactPerson && (
                        <span className="text-muted-foreground text-tiny">
                          {permit.authority.contactPerson}
                        </span>
                      )}
                      <div className="flex flex-wrap gap-2 text-tiny">
                        {permit.authority.email && (
                          <a
                            href={`mailto:${permit.authority.email}`}
                            className="text-primary hover:underline"
                          >
                            {permit.authority.email}
                          </a>
                        )}
                        {permit.authority.phoneE164 && (
                          <a
                            href={`tel:${permit.authority.phoneE164}`}
                            className="text-primary hover:underline"
                          >
                            {permit.authority.phoneE164}
                          </a>
                        )}
                      </div>
                    </div>
                  ) : (
                    none
                  ),
                },
                ...(permit.applyBy
                  ? [
                      {
                        label: t("fields.applyBy"),
                        value: <DueBadge dueOn={permit.applyBy} today={today} withDate />,
                      },
                    ]
                  : []),
                ...(permit.appliedAt
                  ? [{ label: t("fields.appliedAt"), value: dateCell(permit.appliedAt) }]
                  : []),
                ...(permit.expectedDecisionOn
                  ? [
                      {
                        label: t("fields.expectedDecisionOn"),
                        value: dateCell(permit.expectedDecisionOn),
                      },
                    ]
                  : []),
                ...(permit.grantedAt
                  ? [{ label: t("fields.grantedAt"), value: dateCell(permit.grantedAt) }]
                  : []),
                ...(validity ? [{ label: t("fields.validity"), value: validity }] : []),
                ...(permit.referenceNo
                  ? [{ label: t("fields.referenceNo"), value: permit.referenceNo }]
                  : []),
              ]}
            />

            {permit.notes && (
              <p className="m-0 whitespace-pre-wrap rounded-md border bg-surface-2 px-3 py-2 text-small">
                {permit.notes}
              </p>
            )}
          </PermitEditForm>
        ) : (
          <>
            <h3 id="permit-facts-title" className="m-0 font-semibold text-foreground-2 text-small">
              {t("facts")}
            </h3>
            <Facts
              items={[
                ...(permit.presetName
                  ? [{ label: t("fields.market"), value: permit.presetName }]
                  : []),
                ...(permit.applyBy
                  ? [
                      {
                        label: t("fields.applyBy"),
                        value: <DueBadge dueOn={permit.applyBy} today={today} withDate />,
                      },
                    ]
                  : []),
                ...(permit.appliedAt
                  ? [{ label: t("fields.appliedAt"), value: dateCell(permit.appliedAt) }]
                  : []),
                ...(permit.grantedAt
                  ? [{ label: t("fields.grantedAt"), value: dateCell(permit.grantedAt) }]
                  : []),
                ...(validity ? [{ label: t("fields.validity"), value: validity }] : []),
                ...(permit.referenceNo
                  ? [{ label: t("fields.referenceNo"), value: permit.referenceNo }]
                  : []),
              ]}
            />
            {permit.notes && (
              <p className="m-0 whitespace-pre-wrap rounded-md border bg-surface-2 px-3 py-2 text-small">
                {permit.notes}
              </p>
            )}
          </>
        )}
      </section>

      {/* Covered Termine + quiet "Termine kopieren" helper */}
      <section aria-labelledby="permit-events-title" className="flex flex-col gap-2">
        {permit.coveredEvents.length === 0 ? (
          <>
            <h3 id="permit-events-title" className="m-0 font-semibold text-foreground-2 text-small">
              {t("coveredEvents", { count: 0 })}
            </h3>
            <p className="m-0 text-muted-foreground text-small">{t("noCoveredEvents")}</p>
          </>
        ) : permit.coveredEvents.length > 5 ? (
          <details className="group rounded-md border">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-small transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
              <span
                id="permit-events-title"
                className="inline-flex items-center gap-1.5 font-semibold text-foreground-2"
              >
                <ChevronDown
                  className="size-4 text-muted-foreground transition-transform duration-150 group-open:rotate-180"
                  aria-hidden
                />
                {t("coveredEvents", { count: permit.coveredEvents.length })}
              </span>
              {copyText && <CopyDatesButton text={copyText} />}
            </summary>
            <ul className="m-0 flex max-h-56 list-none flex-col divide-y overflow-y-auto border-t p-0 text-small">
              {permit.coveredEvents.map((ev) => (
                <li key={ev.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                  <span className="min-w-0 truncate">
                    {canOpenEvents ? (
                      <Link
                        href={`/veranstaltungen/${ev.id}` as never}
                        className="font-medium hover:underline"
                      >
                        {permit.scope === "season_bundle" ? ev.presetName : ev.name}
                      </Link>
                    ) : (
                      <span>{permit.scope === "season_bundle" ? ev.presetName : ev.name}</span>
                    )}
                  </span>
                  <span className="shrink-0 tabular text-muted-foreground text-tiny">
                    {ev.startsOn === ev.endsOn
                      ? formatDate(ev.startsOn, locale)
                      : `${formatDate(ev.startsOn, locale)} – ${formatDate(ev.endsOn, locale)}`}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h3
                id="permit-events-title"
                className="m-0 font-semibold text-foreground-2 text-small"
              >
                {t("coveredEvents", { count: permit.coveredEvents.length })}
              </h3>
              {copyText && <CopyDatesButton text={copyText} />}
            </div>
            <ul className="m-0 flex list-none flex-col divide-y rounded-md border p-0 text-small">
              {permit.coveredEvents.map((ev) => (
                <li key={ev.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                  <span className="min-w-0 truncate">
                    {canOpenEvents ? (
                      <Link
                        href={`/veranstaltungen/${ev.id}` as never}
                        className="font-medium hover:underline"
                      >
                        {permit.scope === "season_bundle" ? ev.presetName : ev.name}
                      </Link>
                    ) : (
                      <span>{permit.scope === "season_bundle" ? ev.presetName : ev.name}</span>
                    )}
                  </span>
                  <span className="shrink-0 tabular text-muted-foreground text-tiny">
                    {ev.startsOn === ev.endsOn
                      ? formatDate(ev.startsOn, locale)
                      : `${formatDate(ev.startsOn, locale)} – ${formatDate(ev.endsOn, locale)}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Documents */}
      <section aria-labelledby="permit-docs-title" className="flex flex-col gap-2">
        <h3 id="permit-docs-title" className="m-0 font-semibold text-foreground-2 text-small">
          {t("documents")}
        </h3>
        <DocumentList documents={documents} canWrite={canWrite} />
        {canWrite && (
          <DocumentUpload
            key={permit.id}
            link={{ permitId: permit.id }}
            kind="permit"
            label={t("uploadDocument")}
          />
        )}
      </section>

      {/* Linked Payables */}
      {permit.payables.length > 0 && (
        <section aria-labelledby="permit-payables-title" className="flex flex-col gap-2">
          <h3 id="permit-payables-title" className="m-0 font-semibold text-foreground-2 text-small">
            {t("payables")}
          </h3>
          <ul className="m-0 flex list-none flex-col divide-y rounded-md border p-0 text-small">
            {permit.payables.map((pay) => (
              <li key={pay.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                <Link
                  href={`/finanzen/posten/${pay.id}` as never}
                  className="truncate font-medium hover:underline"
                >
                  {pay.title}
                </Link>
                <span className="shrink-0 tabular text-muted-foreground text-tiny">
                  {formatMoney(pay.totalGrossCents, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {canDelete && archived && (
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <span className="text-muted-foreground text-small">
            {t("archivedOn", { date: formatDate(businessDate(permit.archivedAt as Date), locale) })}
          </span>
          <RestorePermitButton
            key={permit.id}
            permitId={permit.id}
            title={permit.title}
            closeHref={closeHref}
          />
        </div>
      )}
      {canDelete && !archived && (
        <div className="flex justify-end border-t pt-3">
          <ArchivePermitButton
            key={permit.id}
            permitId={permit.id}
            title={permit.title}
            closeHref={closeHref}
            eventId={permit.eventId}
          />
        </div>
      )}
    </DrawerFrame>
  );
}
