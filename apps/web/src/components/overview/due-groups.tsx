import { daysBetween, splitByRows } from "@marktwerk/core";
import {
  ArrowRight,
  BellRing,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  ClipboardCheck,
  Clock,
  type LucideIcon,
  ShieldCheck,
  Wallet,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { TaskDoneButton } from "@/components/task/done-button";
import { justDoneTitle } from "@/components/task/just-done-style";
import { SnoozeMenu } from "@/components/task/snooze";
import { DueBadge, dueLook } from "@/components/ui/due-badge";
import { KeyTaskMark } from "@/components/ui/key-task-mark";
import { MarketMarker } from "@/components/ui/market-marker";
import { StatusBadge } from "@/components/ui/status-badge";
import { rowFocus } from "@/components/ui/table";
import { formatDateShortYear } from "@/lib/format";
import { isModuleVisible } from "@/lib/modules";
import { cn } from "@/lib/utils";
import type { DueItem, DueKind, DueUrgency } from "@/server/queries/due";
import { itemHref, itemPeek } from "./links";
import { PeekLink } from "./peek-link";
import { PhoneCollapse } from "./phone-collapse";

const KIND_ICONS: Record<DueKind, LucideIcon> = {
  permit: ShieldCheck,
  installment: Wallet,
  task: CircleCheck,
  hours: Clock,
  issue: Wrench,
  obligation: ClipboardCheck,
};

/** Each urgency group opens with a band in its status colour (colour + icon + text). */
export const BAND: Record<DueUrgency, { icon: LucideIcon; className: string }> = {
  overdue: {
    icon: dueLook("overdue").icon,
    className: "border-status-critical-dot/30 bg-status-critical-bg text-status-critical",
  },
  today: {
    icon: dueLook("today").icon,
    className: "border-status-warn-dot/30 bg-status-warn-bg text-status-warn",
  },
  soon: { icon: CalendarDays, className: "border-border bg-status-neutral-bg text-foreground" },
  upcoming: { icon: ShieldCheck, className: "border-border bg-status-info-bg text-status-info" },
  waiting: {
    icon: dueLook("waiting").icon,
    className: "border-border bg-status-neutral-bg text-foreground",
  },
};

/** Items shown per market before "+ N weitere bei …", which opens the rest in place. */
export const DUE_PER_MARKET = 3;
/**
 * Rows a group shows before "+ N weitere", which opens the rest in place (UX-006, default of UX audit round 1:
 * "about 5"). Markets are never split: a group shows whole markets (each with up to {@link DUE_PER_MARKET}
 * rows) until this many rows are on screen.
 */
export const GROUP_ROWS = 5;

type Cluster = {
  /** The market bar: the event. */
  event: {
    /** The cluster's key: the event id. */
    key: string;
    /** The event (its Vorschau eye). */
    eventId: string | null;
    name: string;
    /** The event's Überblick. */
    href: string | null;
    typeKey: string | null;
    color: string | null;
    startsOn: string | null;
  } | null;
  items: DueItem[];
};

/**
 * Items of one urgency group, bundled by market in ranking order (a market appears where its first item
 * ranks); items without an event stay single rows.
 */
function clusters(rows: DueItem[]): Cluster[] {
  const out: Cluster[] = [];
  const byKey = new Map<string, Cluster>();
  for (const item of rows) {
    const head: Cluster["event"] =
      item.eventId && item.meta
        ? {
            key: item.eventId,
            eventId: item.eventId,
            name: item.meta,
            // Every link to a market opens its Überblick.
            href: item.metaHref ?? `/veranstaltungen/${item.eventId}`,
            typeKey: item.eventTypeKey ?? null,
            color: item.eventColor ?? null,
            startsOn: item.eventStartsOn ?? null,
          }
        : null;
    if (!head) {
      out.push({ event: null, items: [item] });
      continue;
    }
    let cluster = byKey.get(head.key);
    if (!cluster) {
      cluster = { event: head, items: [] };
      byKey.set(head.key, cluster);
      out.push(cluster);
    }
    cluster.items.push(item);
  }
  return out;
}

/**
 * One due item. `nested` rows sit under their market's header and leave the market name out. Narrow
 * containers (below 28 rem) stack title and badge; the title never moves when a row has the
 * Kernaufgaben star (the slot is reserved for the whole list).
 */
function DueRow({
  item,
  today,
  canSnooze,
  nested,
  reserveStar,
}: {
  item: DueItem;
  today: string;
  canSnooze: boolean;
  nested: boolean;
  reserveStar: boolean;
}) {
  const t = useTranslations("overview.due");
  const href = itemHref(item);
  const Icon = KIND_ICONS[item.kind];
  const editable = item.kind === "task" && canSnooze;
  // A permit names its step first ("Antrag · Messeplatz"); a company-wide Pflicht has no vehicle or Ort to
  // name: "Ganze Firma" instead.
  const named = item.permitStep
    ? [t(`permitStep.${item.permitStep}`), item.meta].filter(Boolean).join(" · ")
    : item.meta;
  const meta = nested ? null : (named ?? (item.companyWide ? t("companyWide") : undefined));
  // A Pflicht or a Mangel has no market around it, so the row names its kind in words (research 10).
  const kindLabel =
    item.kind === "obligation" || item.kind === "issue" ? t(`kind.${item.kind}`) : null;
  const assignee =
    item.assigneeName && isModuleVisible("team")
      ? t("assignee", { name: item.assigneeName })
      : null;
  // What a "Wartet" task waits for (UX-064); the badge says since when.
  const waitingFor = item.waiting?.reason ? t("waitingFor", { reason: item.waiting.reason }) : null;
  // A Pflicht from its "Erinnerung ab" day on sits under Heute with its real (later) due date: say so.
  const reminderDays =
    item.kind === "obligation" && item.urgency === "today" && item.dueOn > today
      ? daysBetween(today, item.dueOn)
      : null;
  return (
    <li
      data-row
      data-href={href}
      data-peek={itemPeek(item)}
      // Quick done opens the drawer instead of ticking when subtasks are still open (R29); e2e reads it.
      data-open-subtasks={(item.subtasks?.open ?? 0) > 0 ? item.subtasks?.open : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: rows are focusable for J/K/Enter/Space (KeyboardRows)
      tabIndex={0}
      className={cn(
        "group/row grid cursor-pointer grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-1.5 pr-4 hover:bg-hover @md:flex @md:items-center",
        rowFocus,
        nested ? "pl-8" : "border-border-subtle border-b py-2 pl-4 last:border-b-0",
      )}
    >
      {editable ? (
        <TaskDoneButton
          task={{
            id: item.id,
            title: item.title,
            status: "todo",
            openSubtasks: item.subtasks?.open ?? 0,
          }}
        />
      ) : (
        <span
          title={t(`kind.${item.kind}`)}
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-status-neutral-bg text-foreground-2"
        >
          <Icon aria-hidden className="size-4" />
          <span className="sr-only">{t(`kind.${item.kind}`)}</span>
        </span>
      )}
      <div className="min-w-0 @md:flex-1">
        <div className="flex items-start gap-1.5">
          {reserveStar && (
            <span className="mt-[3px] inline-flex w-4 shrink-0 justify-center">
              {item.isKey && <KeyTaskMark label={t("keyTask")} />}
            </span>
          )}
          <Link
            href={href as never}
            scroll={item.kind !== "task"}
            aria-label={t("openItem", { title: item.title })}
            className={cn("min-w-0 break-words font-medium hover:underline", justDoneTitle)}
          >
            {item.title}
          </Link>
        </div>
        {(kindLabel || meta || assignee || waitingFor) && (
          <span
            className={cn(
              "block break-words text-muted-foreground text-small",
              reserveStar && "pl-[22px]",
            )}
          >
            {kindLabel && (
              <>
                <span className="font-medium text-foreground-2">{kindLabel}</span>
                {(meta || assignee) && " · "}
              </>
            )}
            {meta && item.metaHref ? (
              <Link href={item.metaHref as never} className="hover:underline">
                {meta}
              </Link>
            ) : (
              meta
            )}
            {assignee && (
              <>
                {meta && " · "}
                {assignee}
              </>
            )}
            {waitingFor && (
              <>
                {(meta || assignee) && " · "}
                <span className="font-medium text-foreground-2">{waitingFor}</span>
              </>
            )}
          </span>
        )}
      </div>
      <div className="col-start-2 flex flex-wrap items-center gap-2 @md:col-auto @md:shrink-0">
        {reminderDays !== null && (
          <StatusBadge tone="info" icon={BellRing}>
            <span className="tabular">{t("reminder", { count: reminderDays })}</span>
          </StatusBadge>
        )}
        {/* Waiting before its date: the task is still marked as waiting right away. */}
        {item.waiting && item.urgency !== "waiting" && (
          <StatusBadge tone="waiting" icon={dueLook("waiting").icon}>
            {t("waiting")}
          </StatusBadge>
        )}
        <DueBadge
          dueOn={item.dueOn}
          dueTime={item.dueTime}
          today={today}
          waiting={item.urgency === "waiting"}
          // What the week needs reads by day: "Sa 31.10. · In 2 Tagen". A Pflicht always names its due date
          // (its reminder runs from "Erinnerung ab", weeks before the date).
          withDate={
            item.urgency === "soon" ||
            item.urgency === "upcoming" ||
            (item.kind === "obligation" && item.dueOn !== today)
          }
        />
        {editable && (
          <SnoozeMenu task={{ id: item.id, title: item.title, status: "todo" }} today={today} />
        )}
      </div>
    </li>
  );
}

const MORE =
  "inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border border-border-subtle bg-card px-2 font-medium text-foreground-2 text-small hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden";

/** Up to this many hidden rows open in place; more than that would bury the card, so the button links instead. */
export const MORE_IN_PLACE_MAX = 10;

/**
 * The label inside the button: trimmed to the capitals and the baseline, so "+ 2 weitere" (no descenders) sits
 * in the middle of the box like the chevron instead of a pixel high (UXF1; browsers without `text-box` keep
 * the plain line box).
 */
const MORE_LABEL = "[text-box:trim-both_cap_alphabetic]";

/**
 * "+ N weitere …": a native disclosure, so the rest opens in place (no navigation, works without JS). With
 * `link` (the caller passes it when more than {@link MORE_IN_PLACE_MAX} rows are hidden) it is a link to the
 * full list instead, styled the same.
 *
 * The space around the button is its own (`--more-gap`, 6 px; a caller sets a smaller one in its
 * `className`): the same above the button and below it, also once it is open and the rows follow (UXF1:
 * the opened list used to start right under the button).
 */
export function MoreDisclosure({
  label,
  className,
  link,
  children,
}: {
  label: string;
  className?: string;
  link?: { href: string; label: string };
  children: ReactNode;
}) {
  if (link)
    return (
      <div className={cn("py-(--more-gap) [--more-gap:--spacing(1.5)]", className)}>
        <Link href={link.href as never} className={MORE}>
          <span className={MORE_LABEL}>{link.label}</span>
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
    );
  return (
    <details
      className={cn("group group/more py-(--more-gap) [--more-gap:--spacing(1.5)]", className)}
    >
      <summary className={cn(MORE, "group-open/more:mb-(--more-gap)")}>
        <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
        <span className={MORE_LABEL}>{label}</span>
      </summary>
      {children}
    </details>
  );
}

function MarketCluster({
  cluster,
  today,
  canSnooze,
  reserveStar,
}: {
  cluster: Cluster & { event: NonNullable<Cluster["event"]> };
  today: string;
  canSnooze: boolean;
  reserveStar: boolean;
}) {
  const t = useTranslations("overview.due");
  const { event, items } = cluster;
  const row = (item: DueItem) => (
    <DueRow
      key={`${item.kind}-${item.id}`}
      item={item}
      today={today}
      canSnooze={canSnooze}
      nested
      reserveStar={reserveStar}
    />
  );
  return (
    <li className="border-border-subtle border-b last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-4 pt-3 pb-1">
        <MarketMarker color={event.color} typeKey={event.typeKey} />
        {event.href ? (
          <Link
            href={event.href as never}
            className="min-w-0 break-words font-semibold hover:underline"
          >
            {event.name}
          </Link>
        ) : (
          <span className="min-w-0 break-words font-semibold">{event.name}</span>
        )}
        {event.startsOn && <MarketDate date={event.startsOn} today={today} />}
        <span className="tabular text-muted-foreground text-small">
          · {t("eventCount", { count: items.length })}
        </span>
        {event.eventId && (
          <PeekLink eventId={event.eventId} name={event.name} className="-my-1 ml-auto" />
        )}
      </div>
      <ul className="m-0 flex list-none flex-col p-0 pb-1.5">
        {items.slice(0, DUE_PER_MARKET).map(row)}
        {items.length > DUE_PER_MARKET && (
          <li className="list-none">
            <MoreDisclosure
              className="pl-7 [--more-gap:--spacing(0.5)]"
              label={t("moreAtMarket", { count: items.length - DUE_PER_MARKET, name: event.name })}
              link={
                items.length - DUE_PER_MARKET > MORE_IN_PLACE_MAX && event.href
                  ? {
                      href: event.href,
                      label: t("moreAtMarketLink", {
                        count: items.length - DUE_PER_MARKET,
                        name: event.name,
                      }),
                    }
                  : undefined
              }
            >
              <ul className="m-0 -ml-7 flex list-none flex-col p-0">
                {items.slice(DUE_PER_MARKET).map(row)}
              </ul>
            </MoreDisclosure>
          </li>
        )}
      </ul>
    </li>
  );
}

async function MarketDate({ date, today }: { date: string; today: string }) {
  const locale = await getLocale();
  return (
    <span className="tabular text-muted-foreground text-small">
      {formatDateShortYear(date, locale, today)}
    </span>
  );
}

/**
 * Due items by urgency group (Überfällig · Heute · Nächste Tage · Demnächst · Wartet), each
 * group bundled per market in ranking order. A market shows its first three items and a group about
 * {@link GROUP_ROWS} rows; "+ N weitere" opens the rest in place. On phones (below 768 px) `phoneFirst` moves to the top and the
 * `phoneCollapsed` groups shrink to one line with their count (UX-006).
 */
export async function DueGroups({
  items,
  groups,
  today,
  canSnooze,
  phoneFirst,
  phoneCollapsed = [],
}: {
  items: DueItem[];
  groups: DueUrgency[];
  today: string;
  canSnooze: boolean;
  phoneFirst?: DueUrgency;
  phoneCollapsed?: DueUrgency[];
}) {
  const t = await getTranslations("overview.due");
  const reserveStar = isModuleVisible("keyTasks") && items.some((i) => i.isKey);
  const render = (cluster: Cluster) =>
    cluster.event ? (
      <MarketCluster
        key={`event-${cluster.event.key}`}
        cluster={cluster as Cluster & { event: NonNullable<Cluster["event"]> }}
        today={today}
        canSnooze={canSnooze}
        reserveStar={reserveStar}
      />
    ) : (
      cluster.items.map((item) => (
        <DueRow
          key={`${item.kind}-${item.id}`}
          item={item}
          today={today}
          canSnooze={canSnooze}
          nested={false}
          reserveStar={reserveStar}
        />
      ))
    );
  return (
    // The card's own border is the first band's top edge: a second (coloured) line right under it read
    // as a thin stray stripe, so the first band drops its top border.
    <div className="@container flex flex-col [&>:first-child_[data-band]]:border-t-0">
      {groups.map((urgency) => {
        const rows = items.filter((i) => i.urgency === urgency);
        if (rows.length === 0) return null;
        const [shown, hidden] = splitByRows(
          clusters(rows),
          (c) => (c.event ? Math.min(c.items.length, DUE_PER_MARKET) : c.items.length),
          GROUP_ROWS,
        );
        const hiddenCount = hidden.reduce((sum, c) => sum + c.items.length, 0);
        const Band = BAND[urgency].icon;
        const collapsed = phoneCollapsed.includes(urgency);
        const section = (
          <section
            key={urgency}
            aria-label={t(`groups.${urgency}`)}
            className={cn(!collapsed && phoneFirst === urgency && "max-md:order-first")}
          >
            <h3
              data-band
              className={cn(
                "m-0 flex items-center gap-2 border-y px-4 py-2 font-semibold text-body",
                BAND[urgency].className,
                // On phones the one-line button of PhoneCollapse stands in for the band.
                collapsed && "max-md:hidden",
              )}
            >
              <Band aria-hidden className="size-4 shrink-0" />
              {t(`groups.${urgency}`)}
              <span className="tabular inline-grid h-5 min-w-6 place-items-center rounded-full bg-card/80 px-1.5 font-semibold text-tiny">
                {rows.length}
              </span>
            </h3>
            <ul className="m-0 flex list-none flex-col p-0">
              {shown.map(render)}
              {hidden.length > 0 && (
                <li className="list-none border-border-subtle border-t px-3">
                  <MoreDisclosure label={t("moreItems", { count: hiddenCount })}>
                    <ul className="m-0 -mx-3 flex list-none flex-col border-border-subtle border-t p-0">
                      {hidden.map(render)}
                    </ul>
                  </MoreDisclosure>
                </li>
              )}
            </ul>
          </section>
        );
        if (!collapsed) return section;
        return (
          <PhoneCollapse
            key={urgency}
            label={t(`groups.${urgency}`)}
            count={rows.length}
            icon={<Band aria-hidden className="size-4 shrink-0" />}
            bandClassName={BAND[urgency].className}
            showLabel={t("phoneShow")}
            hideLabel={t("phoneHide")}
          >
            {section}
          </PhoneCollapse>
        );
      })}
    </div>
  );
}
