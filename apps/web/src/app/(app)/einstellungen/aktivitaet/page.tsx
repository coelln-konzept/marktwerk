import { History } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { DateRangeFilter } from "@/components/archive/date-range-filter";
import { archiveSort } from "@/components/archive/sort";
import { formatInstant } from "@/components/event-detail/format-instant";
import { SettingsHeader } from "@/components/settings/settings-header";
import { Page } from "@/components/shell/page";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { LiveSearch } from "@/components/ui/live-search";
import { PAGE_SIZE, Pager } from "@/components/ui/pager";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { Table, TD, TH, THead, TR } from "@/components/ui/table";
import { hrefWith, param } from "@/lib/url";
import { getActor } from "@/server/actor";
import {
  ACTIVITY_AREAS,
  ACTIVITY_SORTS,
  type ActivityArea,
  type ActivityEntry,
  listActivity,
  listActivityActors,
  SYSTEM_ACTOR,
} from "@/server/queries/archive";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("settings");
  return { title: `${t("tabs.activity")} · ${t("title")}` };
}

const PATH = "/einstellungen/aktivitaet";

/** A "YYYY-MM-DD" day from the URL, or undefined. */
function dayParam(value: string | undefined): string | undefined {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
}

/**
 * Einstellungen › Aktivität: the company-wide log (who changed what, when) from the audit log, newest first, 50 per
 * page, sortable by time or person, narrowed by a search (`?q=`), area (`?bereich=`), person (`?wer=<user id>` or
 * `system`) and a Berlin day range (`?von=`, `?bis=`). Every entry reads as German text: a wording for the action (`actions.*`), else the
 * kind of record plus what happened to it (`nouns.*` + `verbs.*`, "Kontakt angelegt"), else a plain
 * "Geändert" — never the raw code. "Betrifft" names the record and links to it. Owner and management only
 * (`audit:read`). It lived in the Archiv until 2026-12-09; `/archiv/aktivitaet` redirects here.
 */
export default async function SettingsActivityPage({
  searchParams,
}: PageProps<"/einstellungen/aktivitaet">) {
  // Owner and management only; the tab shows for the same grant (settings-header.tsx).
  await requirePermission("audit", "read");
  const actor = await getActor();
  const sp = await searchParams;
  const t = await getTranslations("archive.activity");
  const tSettings = await getTranslations("settings");
  const tNav = await getTranslations("nav");
  const tTask = await getTranslations("tasks.status");
  const tPermit = await getTranslations("permitStatus");
  const tEvent = await getTranslations("status.event");
  const locale = await getLocale();

  const areaParam = param(sp.bereich);
  const area = (ACTIVITY_AREAS as readonly string[]).includes(areaParam ?? "")
    ? (areaParam as ActivityArea)
    : undefined;
  const q = param(sp.q)?.trim().slice(0, 100) || undefined;
  let from = dayParam(param(sp.von));
  let to = dayParam(param(sp.bis));
  if (from && to && from > to) [from, to] = [to, from];
  const sort = archiveSort(PATH, sp, {
    keys: ACTIVITY_SORTS,
    fallback: "wann",
    newestFirst: ["wann"],
  });
  const actors = await listActivityActors(actor);
  const werParam = param(sp.wer);
  const who =
    werParam === SYSTEM_ACTOR || actors.some((a) => a.id === werParam) ? werParam : undefined;
  const { rows, total, page } = await listActivity(actor, {
    area,
    q,
    actorId: who,
    from,
    to,
    sort: { by: sort.key, dir: sort.dir },
    page: Number(param(sp.seite)) || 1,
    size: PAGE_SIZE,
  });
  const filtered = Boolean(area || q || who || from || to);

  /** The new status in words, or null when there is no wording for it. */
  const statusText = (e: ActivityEntry): string | null => {
    const to = (e.diff as { to?: unknown } | null)?.to;
    if (typeof to !== "string") return null;
    if (e.entityType === "task" && tTask.has(to as never)) return tTask(to as never);
    if (e.entityType === "event" && tEvent.has(to as never)) return tEvent(to as never);
    if (e.entityType === "permit") {
      const key = to === "not_started" ? "missing" : to;
      if (tPermit.has(key as never)) return tPermit(key as never);
    }
    return null;
  };
  const describe = (e: ActivityEntry): string => {
    const status = statusText(e);
    const noun = t.has(`nouns.${e.entityType}` as never)
      ? t(`nouns.${e.entityType}` as never)
      : null;
    const verb = e.action.split(".").pop() ?? "";
    // "venue.zone.update" -> "venue_zone_update" (message keys have no dots).
    const key = `actions.${e.action.replaceAll(".", "_")}`;
    // Status wordings need the status; without one, fall through to "<noun>: Status geändert".
    if (t.has(key as never) && (verb !== "status" || status))
      return t(key as never, { status: status ?? "" } as never);
    if (noun && t.has(`verbs.${verb}` as never))
      return t(`verbs.${verb}` as never, { noun } as never);
    return noun ? t("changedNoun", { noun }) : t("other");
  };

  return (
    <Page
      crumbs={[
        { label: tNav("settings"), href: "/einstellungen/firma" },
        { label: tSettings("tabs.activity") },
      ]}
    >
      <SettingsHeader />
      <form method="get" action={PATH} className="flex flex-wrap items-start gap-x-2 gap-y-3">
        {Object.entries(sort.hidden).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <div className="flex flex-col gap-1 max-sm:basis-full">
          <label className="font-medium text-muted-foreground text-tiny" htmlFor="q">
            {t("searchLabel")}
          </label>
          <LiveSearch
            id="q"
            defaultValue={q}
            placeholder={t("search")}
            className="w-64 max-sm:w-full"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="font-medium text-muted-foreground text-tiny" htmlFor="bereich">
            {t("area")}
          </label>
          <AutoSubmitSelect id="bereich" name="bereich" defaultValue={area ?? ""}>
            <option value="">{t("areaAll")}</option>
            {ACTIVITY_AREAS.map((a) => (
              <option key={a} value={a}>
                {t(`areas.${a}`)}
              </option>
            ))}
          </AutoSubmitSelect>
        </div>
        <div className="flex flex-col gap-1">
          <label className="font-medium text-muted-foreground text-tiny" htmlFor="wer">
            {t("who")}
          </label>
          <AutoSubmitSelect id="wer" name="wer" defaultValue={who ?? ""}>
            <option value="">{t("whoAll")}</option>
            {actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value={SYSTEM_ACTOR}>{t("system")}</option>
          </AutoSubmitSelect>
        </div>
        <DateRangeFilter from={from} to={to} fromLabel={t("from")} toLabel={t("to")} />
      </form>

      <Panel className="overflow-clip">
        {rows.length === 0 ? (
          <EmptyState icon={History} title={filtered ? t("emptyFiltered") : t("empty")}>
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
          <Table className="max-sm:block">
            <caption className="sr-only">{t("caption")}</caption>
            <THead className="max-sm:sr-only">
              <tr>
                <TH sort={sort.sortBy("wann")}>{t("cols.when")}</TH>
                <TH sort={sort.sortBy("wer")}>{t("cols.who")}</TH>
                <TH>{t("cols.what")}</TH>
                <TH>{t("cols.about")}</TH>
              </tr>
            </THead>
            <tbody className="max-sm:block">
              {rows.map((e) => {
                const target = e.target;
                return (
                  <TR
                    key={e.id}
                    className="max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:gap-x-2 max-sm:gap-y-0.5 max-sm:px-3 max-sm:py-2.5"
                  >
                    <TD className="tabular whitespace-nowrap text-muted-foreground text-small max-sm:h-auto max-sm:p-0">
                      {formatInstant(new Date(e.at), locale)}
                    </TD>
                    <TD className="whitespace-nowrap text-small max-sm:h-auto max-sm:p-0 max-sm:text-muted-foreground">
                      {e.actorName ?? t("system")}
                    </TD>
                    <TD className="text-small max-sm:h-auto max-sm:basis-full max-sm:p-0 max-sm:font-medium">
                      {describe(e)}
                    </TD>
                    <TD className="max-w-72 truncate text-small max-sm:h-auto max-sm:max-w-full max-sm:basis-full max-sm:p-0">
                      {target?.href ? (
                        <Link
                          href={target.href as never}
                          className="text-accent-soft-foreground hover:underline"
                        >
                          {target.label}
                        </Link>
                      ) : target ? (
                        target.label
                      ) : (
                        <span className="text-faint-foreground">{t("noTarget")}</span>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </tbody>
          </Table>
        )}
      </Panel>
      <Pager
        page={page}
        total={total}
        href={(n) => hrefWith(PATH, sp, { seite: n === 1 ? undefined : n })}
      />
    </Page>
  );
}
