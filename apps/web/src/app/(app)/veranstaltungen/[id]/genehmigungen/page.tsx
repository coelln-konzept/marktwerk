import { businessDate, can } from "@marktwerk/core";
import { FileCheck2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { NewPermitDialog } from "@/components/permits/new-permit-dialog";
import { PermitDrawer } from "@/components/permits/permit-drawer";
import { DatesChangedBadge, PermitStateBadge } from "@/components/permits/permit-state-badge";
import { buttonVariants } from "@/components/ui/button";
import { DueBadge } from "@/components/ui/due-badge";
import { FilterBar, FilterChip, FilterChips, FilterGroup } from "@/components/ui/filter-bar";
import { Health } from "@/components/ui/health";
import { KeyboardRows } from "@/components/ui/keyboard-rows";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { rowFocus } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { hrefWith, param } from "@/lib/url";
import { cn } from "@/lib/utils";
import { getActor } from "@/server/actor";
import { listContactOptions } from "@/server/queries/contacts";
import { getEvent } from "@/server/queries/events";
import { type EventPermitRow, listEventPermits } from "@/server/queries/permits";
import { requirePermission } from "@/server/session";

function EventPermitList({
  rows,
  path,
  sp,
  today,
  locale,
}: {
  rows: EventPermitRow[];
  path: string;
  sp: Record<string, string | string[] | undefined>;
  today: string;
  locale: string;
}) {
  return (
    <ul className="m-0 list-none divide-y p-0">
      {rows.map((p) => {
        const href = hrefWith(path, sp, { genehmigung: p.id });
        const secondary = [p.authorityName, p.referenceNo].filter(Boolean).join(" · ");
        return (
          <li
            key={p.id}
            data-row
            data-href={href}
            className={cn(
              rowFocus,
              "relative flex items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 transition-colors hover:bg-hover",
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <Link
                  href={href as never}
                  scroll={false}
                  className="truncate font-medium hover:underline after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:rounded-sm"
                >
                  {p.title}
                </Link>
                {secondary && (
                  <span className="truncate text-muted-foreground text-tiny">{secondary}</span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {p.datesChangedAt && <DatesChangedBadge />}
              {p.status === "open" && p.applyBy && (
                <DueBadge dueOn={p.applyBy} today={today} withDate />
              )}
              {p.status === "granted" && p.validUntil && (
                <span className="tabular text-muted-foreground text-tiny">
                  {formatDate(p.validUntil, locale)}
                </span>
              )}
              <PermitStateBadge status={p.status} category={p.category} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Tab "Genehmigungen" on a Termin (ADR 0026):
 * 1. Gilt für die ganze Saison (inherited market_season permits + season_bundle bookings like Toiletten)
 * 2. Nur für diesen Termin (event-scoped permits like Halteverbot + ad-hoc creation)
 */
export default async function EventPermitsPage({
  params,
  searchParams,
}: PageProps<"/veranstaltungen/[id]/genehmigungen">) {
  await requirePermission("permit", "read");
  const { id } = await params;
  const sp = await searchParams;
  const drawerId = param(sp.genehmigung);
  const actor = await getActor();
  const ev = await getEvent(actor, id);
  if (!ev) notFound();

  const t = await getTranslations("eventPermits");
  const locale = await getLocale();
  const today = businessDate();
  const canWrite = can(actor.role, "permit", "write");

  const [permits, contacts] = await Promise.all([
    listEventPermits(
      actor,
      {
        id: ev.id,
        presetId: ev.preset?.id ?? null,
        season: Number(ev.startsOn.slice(0, 4)),
        startsOn: ev.startsOn,
        endsOn: ev.endsOn,
      },
      today,
    ),
    canWrite ? listContactOptions() : Promise.resolve([]),
  ]);

  const path = `/veranstaltungen/${ev.id}/genehmigungen`;
  const level = permits.health ?? "none";
  const statusParam = param(sp.status);
  const statusFilter =
    statusParam === "offen"
      ? "open"
      : statusParam === "beantragt"
        ? "applied"
        : statusParam === "genehmigt"
          ? "granted"
          : undefined;
  const visibleSeasonPermits = statusFilter
    ? permits.seasonPermits.filter((p) => p.status === statusFilter)
    : permits.seasonPermits;
  const visibleEventPermits = statusFilter
    ? permits.eventPermits.filter((p) => p.status === statusFilter)
    : permits.eventPermits;

  const addButton = canWrite ? (
    <NewPermitDialog
      markets={[]}
      contacts={contacts}
      defaultSeason={Number(ev.startsOn.slice(0, 4))}
      forEvent={{ id: ev.id, name: ev.name }}
      label={t("addForEvent")}
    />
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Health
          level={level}
          label={
            permits.required === 0
              ? t("summaryNone")
              : t("summary", { held: permits.held, required: permits.required })
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          {ev.preset && (
            <Link
              href={`/einstellungen/bibliothek?markt=${ev.preset.id}&tab=genehmigungen` as never}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              {t("configureMarket")}
            </Link>
          )}
          {addButton}
        </div>
      </div>

      {permits.all.length === 0 ? (
        <Panel>
          <EmptyState icon={FileCheck2} title={t("empty")} hint={t("emptyHint")}>
            {addButton}
          </EmptyState>
        </Panel>
      ) : (
        <KeyboardRows className="flex flex-col gap-4">
          <FilterBar>
            <FilterGroup label={t("filter.all")}>
              <FilterChips>
                <FilterChip
                  href={hrefWith(path, sp, { status: undefined, genehmigung: undefined })}
                  active={!statusFilter}
                  count={permits.all.length}
                >
                  {t("filter.all")}
                </FilterChip>
                <FilterChip
                  href={hrefWith(path, sp, { status: "offen", genehmigung: undefined })}
                  active={statusFilter === "open"}
                  count={permits.all.filter((p) => p.status === "open").length}
                >
                  {t("filter.open")}
                </FilterChip>
                <FilterChip
                  href={hrefWith(path, sp, { status: "beantragt", genehmigung: undefined })}
                  active={statusFilter === "applied"}
                  count={permits.all.filter((p) => p.status === "applied").length}
                >
                  {t("filter.applied")}
                </FilterChip>
                <FilterChip
                  href={hrefWith(path, sp, { status: "genehmigt", genehmigung: undefined })}
                  active={statusFilter === "granted"}
                  count={permits.all.filter((p) => p.status === "granted").length}
                >
                  {t("filter.granted")}
                </FilterChip>
              </FilterChips>
            </FilterGroup>
          </FilterBar>
          {visibleSeasonPermits.length > 0 && (
            <Panel
              title={t("seasonSection")}
              titleId="event-season-permits"
              cardClassName="overflow-hidden"
            >
              <EventPermitList
                rows={visibleSeasonPermits}
                path={path}
                sp={sp}
                today={today}
                locale={locale}
              />
            </Panel>
          )}

          {visibleEventPermits.length > 0 && (
            <Panel
              title={t("eventSection")}
              titleId="event-own-permits"
              cardClassName="overflow-hidden"
            >
              <EventPermitList
                rows={visibleEventPermits}
                path={path}
                sp={sp}
                today={today}
                locale={locale}
              />
            </Panel>
          )}
        </KeyboardRows>
      )}

      {drawerId && (
        <PermitDrawer id={drawerId} closeHref={hrefWith(path, sp, { genehmigung: undefined })} />
      )}
    </div>
  );
}
