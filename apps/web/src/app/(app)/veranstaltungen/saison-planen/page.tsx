import { businessDate } from "@marktwerk/core";
import { CalendarRange } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { SeasonPlanForm } from "@/components/events/season-plan-form";
import { Page, PageHeader } from "@/components/shell/page";
import { AutoSubmitSelect } from "@/components/ui/auto-submit";
import { buttonVariants } from "@/components/ui/button";
import { MarketMarker } from "@/components/ui/market-marker";
import { EmptyState } from "@/components/ui/states";
import { param } from "@/lib/url";
import { getSeasonPlan } from "@/server/queries/season-plan";
import { requirePermission } from "@/server/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("seasonPlan"))("title") };
}

const PATH = "/veranstaltungen/saison-planen";

/** Seasons offered as target: this year and the next two (next year is the default). */
const TARGET_YEARS_AHEAD = 2;

/**
 * "Saison planen" (UX-D16, decided 2026-12-01): next season's dates for every market at once. `?ziel=<Jahr>` is the
 * season to plan (default next year), `?quelle=<Jahr>` the season whose dates are moved (default the latest one with
 * dates). Same permission as "Markt planen". Markets and dates added during the year still use "Markt planen".
 */
export default async function SeasonPlanPage({
  searchParams,
}: PageProps<"/veranstaltungen/saison-planen">) {
  await requirePermission("event", "write");
  const sp = await searchParams;
  const t = await getTranslations("seasonPlan");
  const tNav = await getTranslations("nav");
  const thisYear = Number(businessDate().slice(0, 4));
  const targets = Array.from({ length: TARGET_YEARS_AHEAD + 1 }, (_, i) => thisYear + i);
  const zielParam = Number(param(sp.ziel));
  const season = targets.includes(zielParam) ? zielParam : thisYear + 1;
  const quelleParam = Number(param(sp.quelle));
  const view = await getSeasonPlan(season, Number.isInteger(quelleParam) ? quelleParam : null);
  const proposalCount = view.markets.reduce((n, m) => n + m.plan.proposals.length, 0);
  // A new key after every run (the refreshed proposal), so the form starts again with nothing ticked.
  const formKey = [
    season,
    view.sourceSeason,
    ...view.markets.map((m) => `${m.id}:${m.plan.proposals.map((p) => p.startsOn).join(",")}`),
  ].join("|");

  return (
    <Page crumbs={[{ label: tNav("events"), href: "/veranstaltungen" }, { label: t("title") }]}>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <Link
            href={`/kalender?ansicht=jahr&jahr=${season}` as never}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("toCalendar", { season })}
          </Link>
        }
      />

      <form method="get" action={PATH} className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="ziel" className="font-medium text-small">
            {t("target")}
          </label>
          <AutoSubmitSelect id="ziel" name="ziel" defaultValue={String(season)}>
            {targets.map((y) => (
              <option key={y} value={y}>
                {t("seasonOption", { season: y })}
              </option>
            ))}
          </AutoSubmitSelect>
        </div>
        {view.sourceSeasons.length > 0 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="quelle" className="font-medium text-small">
              {t("source")}
            </label>
            <AutoSubmitSelect
              id="quelle"
              name="quelle"
              defaultValue={String(view.sourceSeason ?? "")}
            >
              {view.sourceSeasons.map((y) => (
                <option key={y} value={y}>
                  {t("sourceOption", { season: y })}
                </option>
              ))}
            </AutoSubmitSelect>
          </div>
        )}
        <noscript>
          <button type="submit" className={buttonVariants({ variant: "outline" })}>
            {t("show")}
          </button>
        </noscript>
        {view.sourceSeason !== null && (
          <p className="m-0 pb-2 text-muted-foreground text-small">
            {t("intro", {
              source: view.sourceSeason,
              season,
              dates: proposalCount,
              markets: view.markets.filter((m) => m.plan.proposals.length > 0).length,
            })}
          </p>
        )}
      </form>

      {view.sourceSeason === null || view.markets.length === 0 ? (
        <EmptyState icon={CalendarRange} title={t("emptyTitle")} hint={t("empty", { season })} />
      ) : (
        <SeasonPlanForm
          key={formKey}
          season={season}
          sourceSeason={view.sourceSeason}
          markets={view.markets}
          context={view.context}
        />
      )}

      {view.withoutSource.length > 0 && view.sourceSeason !== null && (
        <section aria-labelledby="season-without" className="flex flex-col gap-2">
          <h2 id="season-without" className="m-0 font-semibold text-base">
            {t("withoutTitle", { source: view.sourceSeason })}
          </h2>
          <p className="m-0 text-muted-foreground text-small">{t("withoutHint")}</p>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {view.withoutSource.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/veranstaltungen?erzeugen=1&vorlage=${m.id}` as never}
                  className="inline-flex min-h-8 items-center gap-2 rounded-lg border bg-card px-3 text-small hover:bg-hover"
                >
                  <MarketMarker color={m.color} typeKey={m.typeKey} />
                  {m.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
