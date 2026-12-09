import type { ScheduleRow } from "@marktwerk/core";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { PresetStatusBadge } from "@/components/catalogue/preset-status";
import { MarketMarker } from "@/components/ui/market-marker";
import { Panel, PanelBody } from "@/components/ui/panel";
import { formatMoney } from "@/lib/format";
import { rruleText } from "@/lib/rrule-text";

/** What the read-only summary shows of a market (a row of `listPresets` plus its public text). */
export type PresetSummaryMarket = {
  name: string;
  active: boolean;
  typeKey: string;
  typeNameDe: string;
  typeNameEn: string;
  venueId: string;
  venueName: string;
  durationDays: number;
  code: string;
  color: string | null;
  publicTitle: string | null;
  publicText: string | null;
  schedule: readonly ScheduleRow[];
  pricePerMCents: number;
  bookingFeeCents: number;
  rrule: string | null;
  team: { roleKey: string; name: string }[];
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </div>
  );
}

/**
 * Stammdaten of a market for people who may read but not change it (Einstellungen → Bibliothek, tab 1): the
 * same sections as the edit form (Grunddaten, öffentliche Angaben, Zeitplan, Preise, Rhythmus, Standard-Team),
 * as text. Works in server and client components.
 */
export function PresetSummary({
  market,
  roleNames,
}: {
  market: PresetSummaryMarket;
  /** Duty role key → its name in the current language. */
  roleNames: Record<string, string>;
}) {
  const t = useTranslations("templates");
  const tForm = useTranslations("templates.form");
  const tSchedule = useTranslations("schedule");
  const locale = useLocale();
  const none = <span className="text-faint-foreground">–</span>;

  return (
    <div className="flex flex-col gap-5">
      <Panel title={tForm("basics.title")} titleId="preset-summary-basics">
        <PanelBody>
          <dl className="m-0 flex flex-col gap-2.5 text-small">
            <Row label={tForm("basics.name")}>{market.name}</Row>
            <Row label={tForm("basics.type")}>
              {locale === "en" ? market.typeNameEn : market.typeNameDe}
            </Row>
            <Row label={tForm("basics.venue")}>
              <Link
                href={`/orte/${market.venueId}` as never}
                className="text-accent-soft-foreground hover:underline"
              >
                {market.venueName}
              </Link>
            </Row>
            <Row label={t("cols.duration")}>{t("duration", { days: market.durationDays })}</Row>
            <Row label={tForm("basics.shortCode")}>
              <span className="inline-flex items-center gap-2 font-semibold tracking-wide">
                <MarketMarker color={market.color} typeKey={market.typeKey} shape="dot" />
                {market.code || "–"}
              </span>
            </Row>
            <Row label={t("cols.status")}>
              <PresetStatusBadge active={market.active} />
            </Row>
          </dl>
        </PanelBody>
      </Panel>

      <Panel title={tForm("public.title")} titleId="preset-summary-public">
        <PanelBody>
          <dl className="m-0 flex flex-col gap-2.5 text-small">
            <Row label={tForm("public.publicTitle")}>{market.publicTitle ?? none}</Row>
            <Row label={tForm("public.publicText")}>
              {market.publicText ? (
                <span className="whitespace-pre-line">{market.publicText}</span>
              ) : (
                none
              )}
            </Row>
          </dl>
        </PanelBody>
      </Panel>

      <Panel title={tSchedule("title")} titleId="preset-summary-schedule">
        <PanelBody className="text-small">
          {market.schedule.length === 0 ? (
            <span className="text-muted-foreground">{tSchedule("view.empty")}</span>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {market.schedule.map((row) => (
                <li
                  key={`${row.audience}-${row.kind}-${row.day}-${row.from}-${row.to}`}
                  className="flex flex-wrap justify-between gap-x-4"
                >
                  <span>
                    <span className="text-muted-foreground">{tSchedule(`day.${row.day}`)}</span>
                    {" · "}
                    {tSchedule("view.row", {
                      audience: tSchedule(`audience.${row.audience}`),
                      kind: tSchedule(`kind.${row.kind}`),
                    })}
                  </span>
                  <span className="tabular text-muted-foreground">
                    {tSchedule("hours", { from: row.from, to: row.to })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </PanelBody>
      </Panel>

      <Panel title={tForm("prices.title")} titleId="preset-summary-prices">
        <PanelBody>
          <dl className="m-0 flex flex-col gap-2.5 text-small">
            <Row label={tForm("prices.price")}>
              <span className="tabular">
                {t("perMeter", { price: formatMoney(market.pricePerMCents, locale) })}
              </span>
            </Row>
            <Row label={tForm("prices.fee")}>
              <span className="tabular">{formatMoney(market.bookingFeeCents, locale)}</span>
            </Row>
          </dl>
        </PanelBody>
      </Panel>

      <Panel title={tForm("rhythm.title")} titleId="preset-summary-rhythm">
        <PanelBody className="text-small">
          {market.rrule ? rruleText(market.rrule, locale) : t("vorschau.noRule")}
        </PanelBody>
      </Panel>

      <Panel title={tForm("team.title")} titleId="preset-summary-team">
        <PanelBody>
          {market.team.length === 0 ? (
            <p className="m-0 text-muted-foreground text-small">{t("vorschau.noTeam")}</p>
          ) : (
            <dl className="m-0 flex flex-col gap-2.5 text-small">
              {market.team.map((member) => (
                <Row key={member.roleKey} label={roleNames[member.roleKey] ?? member.roleKey}>
                  {member.name}
                </Row>
              ))}
            </dl>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
