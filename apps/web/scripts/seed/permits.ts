/**
 * M3 seed (ADR 0026): customizable starter permits, market-owned permit blueprints,
 * reusable season bundle templates (Toiletten), and concrete permits (`market_season`, `event`, `season_bundle`).
 */

import { computeApplyBy, starterItemPreselected } from "@marktwerk/core";
import { schema } from "@marktwerk/db";
import { REFERENCE_DATE } from "@marktwerk/synthetic";
import { derivedId, insertAll, type SeedContext, type Tx } from "./shared";

const STARTER_DEFAULTS = [
  {
    key: "festsetzung",
    title: "Festsetzung (§ 69 GewO)",
    category: "city" as const,
    scope: "per_season" as const,
    defaultForVenueKind: "all" as const,
    leadTimeDays: 180,
    applyByMd: null,
    sort: 10,
  },
  {
    key: "erlaubnis",
    title: "Ordnungsbehördliche Erlaubnis",
    category: "city" as const,
    scope: "per_season" as const,
    defaultForVenueKind: "municipal" as const,
    leadTimeDays: 180,
    applyByMd: null,
    sort: 20,
  },
  {
    key: "eigentuemer",
    title: "Einverständnis Eigentümer",
    category: "external" as const,
    scope: "per_season" as const,
    defaultForVenueKind: "private" as const,
    leadTimeDays: 150,
    applyByMd: null,
    sort: 30,
  },
  {
    key: "ausschank",
    title: "Ausschankgenehmigung",
    category: "city" as const,
    scope: "per_season" as const,
    defaultForVenueKind: "none" as const,
    leadTimeDays: 180,
    applyByMd: null,
    sort: 40,
  },
  {
    key: "halteverbot",
    title: "Halteverbot (PVBT)",
    category: "city" as const,
    scope: "per_event" as const,
    defaultForVenueKind: "none" as const,
    leadTimeDays: 21,
    applyByMd: null,
    sort: 50,
  },
  {
    key: "plakatierung",
    title: "Plakatierung",
    category: "city" as const,
    scope: "per_event" as const,
    defaultForVenueKind: "none" as const,
    leadTimeDays: 21,
    applyByMd: null,
    sort: 60,
  },
  {
    key: "gema",
    title: "GEMA",
    category: "external" as const,
    scope: "per_event" as const,
    defaultForVenueKind: "none" as const,
    leadTimeDays: 14,
    applyByMd: null,
    sort: 70,
  },
] as const;

export async function seedPermits(tx: Tx, { data }: SeedContext) {
  // 1. Customizable starter list (Einstellungen → Genehmigungen)
  const starterRows = STARTER_DEFAULTS.map((s) => ({
    id: derivedId("permit-starter", s.key),
    title: s.title,
    category: s.category,
    scope: s.scope,
    defaultForVenueKind: s.defaultForVenueKind,
    leadTimeDays: s.leadTimeDays,
    applyByMd: s.applyByMd,
    sort: s.sort,
  }));
  await insertAll(tx, schema.permitStarterItem, starterRows, "permit_starter_item");

  const venueById = new Map(data.venues.map((v) => [v.id, v]));
  const authorityByCity = new Map<string, string>();
  const supplierContact = data.contacts.find((c) => c.kind === "supplier" || c.kind === "service");
  for (const c of data.contacts) {
    if (c.kind === "authority" && c.city && !authorityByCity.has(c.city)) {
      authorityByCity.set(c.city, c.id);
    }
  }

  // 2. Market-owned blueprints (`market_permit_blueprint`)
  const blueprintRows: (typeof schema.marketPermitBlueprint.$inferInsert)[] = [];
  for (const preset of data.eventPresets) {
    const v = venueById.get(preset.venueId);
    const kind = v?.kind ?? "municipal";
    const cityContact = (v?.city ? authorityByCity.get(v.city) : null) ?? null;

    const extras: string[] = [];
    const lower = preset.name.toLowerCase();
    if (
      lower.includes("riehler") ||
      lower.includes("hoffnungsthal") ||
      lower.includes("altstadt")
    ) {
      extras.push("halteverbot");
    }
    if (lower.includes("wein") || lower.includes("stadtfest") || lower.includes("food")) {
      extras.push("ausschank");
    }
    if (lower.includes("hoffnungsthal") || lower.includes("altstadt")) {
      extras.push("plakatierung", "standrohr");
    }

    const chosen = STARTER_DEFAULTS.filter(
      (s) => starterItemPreselected(s.defaultForVenueKind, kind) || extras.includes(s.key),
    );
    for (const s of chosen) {
      blueprintRows.push({
        id: derivedId("market-bp", `${preset.id}:${s.key}`),
        presetId: preset.id,
        title: s.title,
        category: s.category,
        scope: s.scope,
        authorityContactId: s.category === "city" ? cityContact : (v?.landownerContactId ?? null),
        leadTimeDays: s.leadTimeDays,
        applyByMd: s.applyByMd,
        sort: s.sort,
      });
    }
  }
  await insertAll(tx, schema.marketPermitBlueprint, blueprintRows, "market_permit_blueprint");

  // 3. Reusable season bundle template: Toiletten
  const toiletsTemplateId = derivedId("season-bundle-tpl", "toiletten");
  await insertAll(
    tx,
    schema.seasonBundleTemplate,
    [
      {
        id: toiletsTemplateId,
        title: "Toiletten",
        category: "external",
        authorityContactId: supplierContact?.id ?? null,
        leadTimeDays: 60,
        applyByMd: null,
        notes: "Sammelbestellung für alle geplanten Märkte der Saison.",
        sort: 10,
      },
    ],
    "season_bundle_template",
  );
  const activePresetIds = data.eventPresets.filter((p) => p.active).map((p) => p.id);
  await insertAll(
    tx,
    schema.seasonBundleTemplateMarket,
    activePresetIds.map((presetId) => ({ templateId: toiletsTemplateId, presetId })),
    "season_bundle_template_market",
  );

  // 4. Concrete permits for all planned events & seasons
  const activeEvents = data.events
    .filter((e) => e.status !== "cancelled" && e.presetId !== null)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const currentYear = Number(REFERENCE_DATE.slice(0, 4));

  const permitRows: (typeof schema.permit.$inferInsert)[] = [];
  const permitMarketRows: (typeof schema.permitMarket.$inferInsert)[] = [];
  const seasons = [...new Set(activeEvents.map((e) => e.season))].sort();

  // 4a. Toiletten season_bundle per season
  for (const season of seasons) {
    const seasonEvents = activeEvents.filter((e) => e.season === season);
    const earliest = seasonEvents[0]?.startsOn;
    if (!earliest) continue;
    const bundleId = derivedId("permit-toiletten", String(season));
    const isPastOrCurrent = season <= currentYear;
    permitRows.push({
      id: bundleId,
      scope: "season_bundle",
      season,
      bundleTemplateId: toiletsTemplateId,
      title: `Toiletten Saison ${season}`,
      category: "external",
      authorityContactId: supplierContact?.id ?? null,
      status: isPastOrCurrent ? "granted" : "applied",
      applyBy: computeApplyBy(earliest, 60, null),
      appliedAt: `${season - 1}-11-15`,
      expectedDecisionOn: `${season - 1}-12-15`,
      grantedAt: isPastOrCurrent ? `${season - 1}-12-10` : null,
      validFrom: isPastOrCurrent ? `${season}-01-01` : null,
      validUntil: isPastOrCurrent ? `${season}-12-31` : null,
      referenceNo: isPastOrCurrent ? `WC-${season}-01` : null,
      datesChangedAt: season > currentYear ? new Date(`${REFERENCE_DATE}T09:00:00Z`) : null,
    });
    for (const presetId of activePresetIds) {
      permitMarketRows.push({ permitId: bundleId, presetId });
    }
  }

  // 4b. Market-season & per-event permits from blueprints
  const seenSeasonBp = new Set<string>();
  for (const ev of activeEvents) {
    const bps = blueprintRows.filter((b) => b.presetId === ev.presetId);
    for (const bp of bps) {
      if (bp.scope === "per_season") {
        const key = `${bp.id}:${ev.season}`;
        if (seenSeasonBp.has(key)) continue;
        seenSeasonBp.add(key);
        const isPastOrCurrent = ev.season <= currentYear;
        const applyBy = computeApplyBy(ev.startsOn, bp.leadTimeDays ?? 180, bp.applyByMd ?? null);
        const status = isPastOrCurrent
          ? "granted"
          : bp.title.includes("Festsetzung")
            ? "applied"
            : "open";
        permitRows.push({
          id: derivedId("permit-ms", `${bp.id}:${ev.season}`),
          scope: "market_season",
          presetId: ev.presetId,
          season: ev.season,
          blueprintId: bp.id,
          title: bp.title,
          category: bp.category ?? "city",
          authorityContactId: bp.authorityContactId ?? null,
          status,
          applyBy,
          appliedAt: status !== "open" ? `${ev.season - 1}-10-15` : null,
          expectedDecisionOn: status === "applied" ? `${ev.season}-01-31` : null,
          grantedAt: status === "granted" ? `${ev.season - 1}-12-01` : null,
          validFrom: status === "granted" ? `${ev.season}-01-01` : null,
          validUntil: status === "granted" ? `${ev.season}-12-31` : null,
        });
      } else {
        const applyBy = computeApplyBy(ev.startsOn, bp.leadTimeDays ?? 21, bp.applyByMd ?? null);
        const status =
          ev.startsOn < REFERENCE_DATE ? "granted" : applyBy < REFERENCE_DATE ? "applied" : "open";
        permitRows.push({
          id: derivedId("permit-ev", `${bp.id}:${ev.id}`),
          scope: "event",
          eventId: ev.id,
          season: ev.season,
          blueprintId: bp.id,
          title: bp.title,
          category: bp.category ?? "city",
          authorityContactId: bp.authorityContactId ?? null,
          status,
          applyBy,
          appliedAt: status !== "open" ? applyBy : null,
          grantedAt: status === "granted" ? applyBy : null,
          // A date's permit is valid for its days: once they are over it is history (Archiv › Alte Genehmigungen).
          validFrom: status === "granted" ? ev.startsOn : null,
          validUntil: status === "granted" ? ev.endsOn : null,
        });
      }
    }
  }

  await insertAll(tx, schema.permit, permitRows, "permit");
  await insertAll(tx, schema.permitMarket, permitMarketRows, "permit_market");

  return {
    starterItems: starterRows.length,
    blueprints: blueprintRows.length,
    permits: permitRows.length,
  };
}
