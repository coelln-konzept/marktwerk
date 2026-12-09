"use client";

import {
  canMoveEvent,
  daysBetween,
  type HealthDimensions,
  type HealthReason,
  isoWeek,
  overallHealth,
  permitsReason,
  tasksReason,
} from "@marktwerk/core";
import { Eye } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Fragment } from "react";
import type { TypeChoice } from "@/components/event-detail/basics-dialog";
import { EventActions } from "@/components/event-detail/event-actions";
import { EventStatusBadge } from "@/components/events/event-status";
import type { HealthCounts } from "@/components/events/health-summary";
import { EventTypeTag } from "@/components/ui/event-type-tag";
import { HealthShape } from "@/components/ui/health";
import { MarketMarker } from "@/components/ui/market-marker";
import { LinkRow } from "@/components/ui/row-link";
import { RowActions, rowFocus, TD, TGroup } from "@/components/ui/table";
import { formatDateRangeYear, formatMonth } from "@/lib/format";
import { maskHealth } from "@/lib/modules";
import type { EventStatus } from "@/lib/status";
import { hrefWith } from "@/lib/url";
import { cn } from "@/lib/utils";
import type { VenueOption } from "@/server/queries/venues";

const PATH = "/veranstaltungen";

/** What one row of the Veranstaltungen list needs, nothing more. */
export type EventListRow = {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: EventStatus;
  typeKey: string;
  typeName: string;
  color: string | null;
  venueId: string;
  venueName: string;
  eventTypeId: string;
  health: HealthDimensions;
  reasons: HealthCounts;
  openTasks: number;
};

/**
 * The rows of the Veranstaltungen list (with the month headers when sorted by date). A client component
 * on purpose: the server sends each row as a few plain fields instead of its whole rendered tree, which
 * roughly halves what a long list weighs (UX-069). Below 640 px every row becomes a 2-line card.
 */
export function EventRows({
  rows,
  query,
  monthHeaders,
  perMonth,
  today,
  vorschauId,
  actions,
}: {
  rows: EventListRow[];
  /** The page's search params; row links keep them. */
  query: Record<string, string>;
  monthHeaders: boolean;
  /** Termine per month ("2027-03") over all matches, not only this page. */
  perMonth: Record<string, number>;
  today: string;
  vorschauId?: string;
  /** The "…" menu per row (event:write). */
  actions?: { canDelete: boolean; venues: VenueOption[]; types: TypeChoice[] };
}) {
  const t = useTranslations("events");
  const tHealth = useTranslations("health");
  const locale = useLocale();
  const columns = 7;
  let openMonth = "";

  return rows.map((r) => {
    const href = `${PATH}/${r.id}`;
    const peek = hrefWith(PATH, query, { vorschau: r.id, erzeugen: undefined });
    const month = r.startsOn.slice(0, 7);
    const maskedHealth = maskHealth(r.health);
    const overall = overallHealth(maskedHealth);
    const reasonText = (reason: HealthReason | null) =>
      reason && reason.key !== "ok"
        ? tHealth(`reason.${reason.key}`, { count: reason.count ?? 0 })
        : null;
    const reasonList = [
      reasonText(permitsReason(maskedHealth.permits, r.reasons.permitsMissing)),
      reasonText(tasksReason(maskedHealth.tasks, r.reasons.tasksOverdue, r.reasons.tasksBlocked)),
      maskedHealth.team === "warn" || maskedHealth.team === "critical"
        ? tHealth("reason.team")
        : null,
      maskedHealth.money === "warn" || maskedHealth.money === "critical"
        ? tHealth("reason.money")
        : null,
    ].filter((item): item is string => item !== null);
    const healthLabel =
      reasonList.length > 0 ? reasonList.join(" · ") : overall ? tHealth(overall) : "";
    const header =
      monthHeaders && month !== openMonth ? (
        <TGroup colSpan={columns}>
          {formatMonth(r.startsOn, locale)} · {t("groupCount", { count: perMonth[month] ?? 0 })}
        </TGroup>
      ) : null;
    openMonth = month;
    return (
      <Fragment key={r.id}>
        {header}
        <LinkRow
          href={href}
          tabIndex={0}
          data-row
          data-href={href}
          data-peek={peek}
          aria-current={vorschauId === r.id}
          className={cn(
            rowFocus,
            "max-sm:grid max-sm:grid-cols-[auto_auto_1fr_auto] max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-0.5 max-sm:px-3 max-sm:py-2.5",
            r.status === "cancelled" && "text-muted-foreground",
          )}
        >
          <TD className="tabular text-muted-foreground max-sm:col-start-2 max-sm:row-start-2 max-sm:h-auto max-sm:p-0 max-sm:text-small">
            <span className="sm:hidden">{t("cols.week")} </span>
            {isoWeek(r.startsOn).week}
          </TD>
          <TD className="tabular whitespace-nowrap font-semibold max-sm:col-start-1 max-sm:row-start-2 max-sm:h-auto max-sm:p-0 max-sm:text-small">
            {formatDateRangeYear(r.startsOn, r.endsOn, locale, today)}
          </TD>
          <TD className="sm:w-[40%] sm:max-w-0 max-sm:col-span-3 max-sm:col-start-1 max-sm:row-start-1 max-sm:h-auto max-sm:min-w-0 max-sm:max-w-none max-sm:p-0">
            <span className="inline-flex max-w-full min-w-0 items-center gap-2">
              <MarketMarker color={r.color} typeKey={r.typeKey} shape="dot" />
              <Link
                href={href as never}
                tabIndex={-1}
                title={r.name}
                className="truncate font-semibold text-accent-soft-foreground hover:underline max-sm:whitespace-normal max-sm:overflow-visible"
              >
                {r.name}
              </Link>
            </span>
          </TD>
          <TD className="max-sm:hidden">
            <EventTypeTag typeKey={r.typeKey}>{r.typeName}</EventTypeTag>
          </TD>
          <TD
            className="truncate sm:w-[28%] sm:max-w-0 max-sm:col-start-3 max-sm:row-start-2 max-sm:h-auto max-sm:min-w-0 max-sm:max-w-none max-sm:p-0 max-sm:text-small max-sm:text-muted-foreground max-sm:before:mr-2 max-sm:before:content-['·']"
            title={r.venueName}
          >
            <Link
              href={hrefWith(PATH, query, { ort: r.venueId, vorschau: undefined }) as never}
              scroll={false}
              tabIndex={-1}
              title={t("venueOnly", { name: r.venueName })}
              className="inline-flex max-w-full items-center gap-1 text-foreground-2 text-small hover:text-foreground hover:underline"
            >
              <span className="truncate">{r.venueName}</span>
            </Link>
          </TD>
          <TD className="max-sm:col-start-4 max-sm:row-start-1 max-sm:h-auto max-sm:justify-self-end max-sm:p-0">
            <span className="inline-flex items-center gap-2">
              <EventStatusBadge status={r.status} />
              {(overall === "warn" || overall === "critical") && (
                <span
                  title={healthLabel}
                  className="inline-flex items-center gap-1 text-micro text-muted-foreground"
                >
                  <HealthShape level={overall} className="size-3" />
                  <span className="sr-only">{healthLabel}</span>
                </span>
              )}
            </span>
          </TD>
          <TD className="w-20 max-sm:col-start-4 max-sm:row-start-2 max-sm:h-auto max-sm:w-auto max-sm:justify-self-end max-sm:p-0">
            <RowActions className="inline-flex items-center justify-end gap-0.5">
              <Link
                href={peek as never}
                scroll={false}
                tabIndex={-1}
                aria-label={t("preview", { name: r.name })}
                title={t("preview", { name: r.name })}
                className={cn(
                  "grid size-7 place-items-center rounded-md text-foreground-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring",
                  vorschauId === r.id && "bg-selected text-foreground",
                )}
              >
                <Eye aria-hidden className="size-4" />
              </Link>
              {actions && (
                <EventActions
                  eventId={r.id}
                  eventName={r.name}
                  status={r.status}
                  startsOn={r.startsOn}
                  canMove={canMoveEvent(r.status)}
                  canDelete={actions.canDelete}
                  openTasks={r.openTasks}
                  venues={actions.venues}
                  types={actions.types}
                  basics={{
                    name: r.name,
                    durationDays: daysBetween(r.startsOn, r.endsOn) + 1,
                    venueId: r.venueId,
                    eventTypeId: r.eventTypeId,
                  }}
                  triggerClassName="grid size-7 cursor-pointer place-items-center rounded-md text-foreground-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring data-[popup-open]:bg-hover"
                />
              )}
            </RowActions>
          </TD>
        </LinkRow>
      </Fragment>
    );
  });
}
