import "server-only";
import {
  type CopyDateGroup,
  can,
  type EventPermitLine,
  eventPermitHealth,
  eventPermitLine,
  type HealthLevel,
  isAnswerOverdue,
  isPermitActionable,
  isPermitExpired,
  isPermitExpiring,
  isPermitHeld,
  isPermitOverdue,
  marketSeasonPermitCovers,
  PERMIT_HORIZON_DEFAULT_DAYS,
  type PermitBlueprintScope,
  type PermitCategory,
  type PermitScope,
  type PermitStarterDefault,
  type PermitStatus,
  permitEndsBeforeEvent,
  permitUrgency,
} from "@marktwerk/core";
import { isUuid } from "@marktwerk/core/text/uuid";
import {
  contact,
  event,
  eventPreset,
  marketPermitBlueprint,
  payable,
  permit,
  permitMarket,
  permitStarterItem,
  seasonBundleTemplate,
  seasonBundleTemplateMarket,
  settings,
} from "@marktwerk/db/schema";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { foldText, tokenize } from "@/lib/search-query";
import { type Actor, visibleEvents } from "../actor";
import { db } from "../db";
import type { CalendarItem, DueItem, DueUrgency } from "./due";

export const isPermitId = isUuid;

export async function permitHorizonDays(): Promise<number> {
  const [row] = await db.select({ days: settings.permitHorizonDays }).from(settings).limit(1);
  return row?.days ?? PERMIT_HORIZON_DEFAULT_DAYS;
}

// ---------------------------------------------------------------------------------------------
// Blueprints, Starter Items, and Season Bundle Templates

export type StarterItemRow = {
  id: string;
  title: string;
  category: PermitCategory;
  scope: PermitBlueprintScope;
  defaultForVenueKind: PermitStarterDefault;
  leadTimeDays: number;
  applyByMd: string | null;
  sort: number;
};

export async function listPermitStarterItems(): Promise<StarterItemRow[]> {
  return db
    .select({
      id: permitStarterItem.id,
      title: permitStarterItem.title,
      category: permitStarterItem.category,
      scope: permitStarterItem.scope,
      defaultForVenueKind: permitStarterItem.defaultForVenueKind,
      leadTimeDays: permitStarterItem.leadTimeDays,
      applyByMd: permitStarterItem.applyByMd,
      sort: permitStarterItem.sort,
    })
    .from(permitStarterItem)
    .where(isNull(permitStarterItem.archivedAt))
    .orderBy(asc(permitStarterItem.sort), asc(permitStarterItem.title));
}

export type MarketBlueprintRow = {
  id: string;
  presetId: string;
  title: string;
  category: PermitCategory;
  scope: PermitBlueprintScope;
  authorityContactId: string | null;
  authorityName: string | null;
  leadTimeDays: number;
  applyByMd: string | null;
  typicalFeeCents: number | null;
  notes: string | null;
  sort: number;
};

export async function listMarketBlueprints(presetId: string): Promise<MarketBlueprintRow[]> {
  if (!isUuid(presetId)) return [];
  const rows = await db
    .select({
      id: marketPermitBlueprint.id,
      presetId: marketPermitBlueprint.presetId,
      title: marketPermitBlueprint.title,
      category: marketPermitBlueprint.category,
      scope: marketPermitBlueprint.scope,
      authorityContactId: marketPermitBlueprint.authorityContactId,
      authorityName: contact.name,
      leadTimeDays: marketPermitBlueprint.leadTimeDays,
      applyByMd: marketPermitBlueprint.applyByMd,
      typicalFeeCents: marketPermitBlueprint.typicalFeeCents,
      notes: marketPermitBlueprint.notes,
      sort: marketPermitBlueprint.sort,
    })
    .from(marketPermitBlueprint)
    .leftJoin(contact, eq(contact.id, marketPermitBlueprint.authorityContactId))
    .where(
      and(eq(marketPermitBlueprint.presetId, presetId), isNull(marketPermitBlueprint.archivedAt)),
    )
    .orderBy(asc(marketPermitBlueprint.sort), asc(marketPermitBlueprint.title));
  return rows;
}

export type SeasonBundleTemplateRow = {
  id: string;
  title: string;
  category: PermitCategory;
  authorityContactId: string | null;
  authorityName: string | null;
  leadTimeDays: number;
  applyByMd: string | null;
  typicalFeeCents: number | null;
  notes: string | null;
  markets: { id: string; name: string }[];
};

export async function listSeasonBundleTemplates(): Promise<SeasonBundleTemplateRow[]> {
  const templates = await db
    .select({
      id: seasonBundleTemplate.id,
      title: seasonBundleTemplate.title,
      category: seasonBundleTemplate.category,
      authorityContactId: seasonBundleTemplate.authorityContactId,
      authorityName: contact.name,
      leadTimeDays: seasonBundleTemplate.leadTimeDays,
      applyByMd: seasonBundleTemplate.applyByMd,
      typicalFeeCents: seasonBundleTemplate.typicalFeeCents,
      notes: seasonBundleTemplate.notes,
    })
    .from(seasonBundleTemplate)
    .leftJoin(contact, eq(contact.id, seasonBundleTemplate.authorityContactId))
    .where(isNull(seasonBundleTemplate.archivedAt))
    .orderBy(asc(seasonBundleTemplate.sort), asc(seasonBundleTemplate.title));

  if (templates.length === 0) return [];
  const links = await db
    .select({
      templateId: seasonBundleTemplateMarket.templateId,
      presetId: eventPreset.id,
      presetName: eventPreset.name,
    })
    .from(seasonBundleTemplateMarket)
    .innerJoin(eventPreset, eq(eventPreset.id, seasonBundleTemplateMarket.presetId))
    .where(
      and(
        inArray(
          seasonBundleTemplateMarket.templateId,
          templates.map((t) => t.id),
        ),
        isNull(eventPreset.archivedAt),
      ),
    )
    .orderBy(asc(eventPreset.name));

  return templates.map((t) => ({
    ...t,
    markets: links
      .filter((l) => l.templateId === t.id)
      .map((l) => ({ id: l.presetId, name: l.presetName })),
  }));
}

// ---------------------------------------------------------------------------------------------
// Permit Hub (/genehmigungen)

export type PermitListItem = {
  id: string;
  scope: PermitScope;
  title: string;
  category: PermitCategory;
  status: PermitStatus;
  season: number | null;
  presetId: string | null;
  presetName: string | null;
  presetColor: string | null;
  presetShortCode: string | null;
  eventId: string | null;
  eventName: string | null;
  eventStartsOn: string | null;
  authorityName: string | null;
  applyBy: string | null;
  appliedAt: string | null;
  expectedDecisionOn: string | null;
  grantedAt: string | null;
  validFrom: string | null;
  validUntil: string | null;
  referenceNo: string | null;
  datesChangedAt: string | null;
  overdue: boolean;
  answerOverdue: boolean;
  expiring: boolean;
  expired: boolean;
  actionable: boolean;
  /** For season_bundle: covered market names. */
  bundleMarkets: { id: string; name: string }[];
  /** Number of non-cancelled Termine covered by this permit. */
  coveredEventCount: number;
};

export type PermitMarketGroup = {
  presetId: string;
  presetName: string;
  presetColor: string | null;
  presetShortCode: string | null;
  seasonPermits: PermitListItem[];
  eventPermits: PermitListItem[];
  coveredEventCount: number;
};

export type PermitsHubResult = {
  seasons: number[];
  selectedSeason: number | "all";
  bundles: PermitListItem[];
  marketGroups: PermitMarketGroup[];
  unassignedEventPermits: PermitListItem[];
  counts: {
    total: number;
    actionable: number;
    datesChanged: number;
    open: number;
    applied: number;
    granted: number;
    notRequired: number;
  };
  drawerHidden: boolean;
};

export type PermitsHubSort = "urgency" | "deadline" | "name";

export type PermitsHubFilter = {
  season?: number | "all";
  category?: PermitCategory;
  status?: PermitStatus;
  focus?: "actionable" | "dates_changed";
  presetId?: string;
  revealId?: string;
  q?: string;
  sort?: PermitsHubSort;
};

export async function listEventsForPermitDialog(
  actor: Actor,
): Promise<{ id: string; name: string; startsOn: string; presetId: string | null }[]> {
  if (!can(actor.role, "permit", "write")) return [];
  return db
    .select({
      id: event.id,
      name: event.name,
      startsOn: event.startsOn,
      presetId: event.presetId,
    })
    .from(event)
    .where(and(visibleEvents(actor), isNull(event.archivedAt), ne(event.status, "cancelled")))
    .orderBy(asc(event.startsOn), asc(event.name))
    .limit(400);
}

export async function listPermitsHub(
  actor: Actor,
  filter: PermitsHubFilter,
  today: string,
): Promise<PermitsHubResult> {
  if (!can(actor.role, "permit", "read")) {
    return {
      seasons: [],
      selectedSeason: "all",
      bundles: [],
      marketGroups: [],
      unassignedEventPermits: [],
      counts: {
        total: 0,
        actionable: 0,
        datesChanged: 0,
        open: 0,
        applied: 0,
        granted: 0,
        notRequired: 0,
      },
      drawerHidden: false,
    };
  }

  const horizon = await permitHorizonDays();
  const rawPermits = await db
    .select({
      id: permit.id,
      scope: permit.scope,
      title: permit.title,
      category: permit.category,
      status: permit.status,
      season: permit.season,
      presetId: permit.presetId,
      eventId: permit.eventId,
      authorityName: contact.name,
      applyBy: permit.applyBy,
      appliedAt: permit.appliedAt,
      expectedDecisionOn: permit.expectedDecisionOn,
      grantedAt: permit.grantedAt,
      validFrom: permit.validFrom,
      validUntil: permit.validUntil,
      referenceNo: permit.referenceNo,
      datesChangedAt: permit.datesChangedAt,
      presetName: eventPreset.name,
      presetColor: eventPreset.color,
      presetShortCode: eventPreset.shortCode,
      eventName: event.name,
      eventStartsOn: event.startsOn,
      eventPresetId: event.presetId,
    })
    .from(permit)
    .leftJoin(contact, eq(contact.id, permit.authorityContactId))
    .leftJoin(eventPreset, eq(eventPreset.id, permit.presetId))
    .leftJoin(event, eq(event.id, permit.eventId))
    .where(isNull(permit.archivedAt))
    .orderBy(asc(permit.applyBy), asc(permit.title));

  // Load presets for event-scoped permits so they group under their market
  const eventPresetIds = [
    ...new Set(rawPermits.flatMap((r) => (r.eventPresetId ? [r.eventPresetId] : []))),
  ];
  const presetLookupRows =
    eventPresetIds.length > 0
      ? await db
          .select({
            id: eventPreset.id,
            name: eventPreset.name,
            color: eventPreset.color,
            shortCode: eventPreset.shortCode,
          })
          .from(eventPreset)
          .where(inArray(eventPreset.id, eventPresetIds))
      : [];
  const presetById = new Map(presetLookupRows.map((p) => [p.id, p]));

  // Load bundle market links
  const bundleIds = rawPermits.filter((r) => r.scope === "season_bundle").map((r) => r.id);
  const bundleMarketRows =
    bundleIds.length > 0
      ? await db
          .select({
            permitId: permitMarket.permitId,
            presetId: eventPreset.id,
            presetName: eventPreset.name,
          })
          .from(permitMarket)
          .innerJoin(eventPreset, eq(eventPreset.id, permitMarket.presetId))
          .where(inArray(permitMarket.permitId, bundleIds))
          .orderBy(asc(eventPreset.name))
      : [];

  // Count non-cancelled events per (presetId, season)
  const activeEvents = await db
    .select({
      presetId: event.presetId,
      season: event.season,
    })
    .from(event)
    .where(and(isNull(event.archivedAt), ne(event.status, "cancelled")));
  const eventCountByPair = new Map<string, number>();
  const allSeasons = new Set<number>();
  for (const e of activeEvents) {
    allSeasons.add(e.season);
    if (e.presetId) {
      const k = `${e.presetId}:${e.season}`;
      eventCountByPair.set(k, (eventCountByPair.get(k) ?? 0) + 1);
    }
  }
  for (const p of rawPermits) {
    if (p.season !== null) allSeasons.add(p.season);
  }

  // The hub opens on the current season (decided 2026-12-08), which is always offered even while it has no permits.
  const currentYear = Number(today.slice(0, 4));
  allSeasons.add(currentYear);
  const seasons = [...allSeasons].sort((a, b) => b - a);
  const defaultSeason = currentYear;
  const selectedSeason: number | "all" =
    filter.season === "all"
      ? "all"
      : typeof filter.season === "number"
        ? filter.season
        : defaultSeason;

  const enriched: PermitListItem[] = rawPermits.map((r) => {
    const effectivePresetId = r.presetId ?? r.eventPresetId ?? null;
    const evPreset = r.eventPresetId ? presetById.get(r.eventPresetId) : null;
    const bMarkets = bundleMarketRows
      .filter((m) => m.permitId === r.id)
      .map((m) => ({ id: m.presetId, name: m.presetName }));
    let coveredEventCount = 0;
    if (r.scope === "event") {
      coveredEventCount = r.eventId ? 1 : 0;
    } else if (r.scope === "market_season" && r.presetId && r.season !== null) {
      coveredEventCount = eventCountByPair.get(`${r.presetId}:${r.season}`) ?? 0;
    } else if (r.scope === "season_bundle" && r.season !== null) {
      coveredEventCount = bMarkets.reduce(
        (sum, m) => sum + (eventCountByPair.get(`${m.id}:${r.season}`) ?? 0),
        0,
      );
    }

    const overdue = isPermitOverdue(r, today);
    const answerOverdue = isAnswerOverdue(r, today);
    const expiring = isPermitExpiring(r, today);
    const expired = isPermitExpired(r, today);
    const actionable = isPermitActionable(r, today, horizon);

    return {
      id: r.id,
      scope: r.scope,
      title: r.title,
      category: r.category,
      status: r.status,
      season: r.season,
      presetId: effectivePresetId,
      presetName: r.presetName ?? evPreset?.name ?? null,
      presetColor: r.presetColor ?? evPreset?.color ?? null,
      presetShortCode: r.presetShortCode ?? evPreset?.shortCode ?? null,
      eventId: r.eventId,
      eventName: r.eventName,
      eventStartsOn: r.eventStartsOn,
      authorityName: r.authorityName,
      applyBy: r.applyBy,
      appliedAt: r.appliedAt,
      expectedDecisionOn: r.expectedDecisionOn,
      grantedAt: r.grantedAt,
      validFrom: r.validFrom,
      validUntil: r.validUntil,
      referenceNo: r.referenceNo,
      datesChangedAt: r.datesChangedAt ? r.datesChangedAt.toISOString() : null,
      overdue,
      answerOverdue,
      expiring,
      expired,
      actionable,
      bundleMarkets: bMarkets,
      coveredEventCount,
    };
  });

  // Season filter
  const inSeason =
    selectedSeason === "all"
      ? enriched
      : enriched.filter((p) => {
          if (p.season === selectedSeason) return true;
          if (p.scope === "market_season" && marketSeasonPermitCovers(p, selectedSeason))
            return true;
          return false;
        });

  // Base filters (category + search) apply before counting status/focus tabs so tab counts always match.
  const queryTokens = filter.q ? tokenize(filter.q) : [];
  const inScope = inSeason.filter((p) => {
    if (filter.category && p.category !== filter.category) return false;
    if (filter.presetId) {
      if (p.scope === "season_bundle") {
        if (!p.bundleMarkets.some((m) => m.id === filter.presetId)) return false;
      } else if (p.presetId !== filter.presetId) {
        return false;
      }
    }
    if (queryTokens.length > 0) {
      const haystack = foldText(
        [
          p.title,
          p.authorityName,
          p.referenceNo,
          p.presetName,
          p.eventName,
          ...p.bundleMarkets.map((m) => m.name),
        ]
          .filter(Boolean)
          .join(" "),
      );
      if (!queryTokens.every((tok) => haystack.includes(tok))) return false;
    }
    return true;
  });

  const counts = {
    total: inScope.length,
    actionable: inScope.filter((p) => p.actionable).length,
    datesChanged: inScope.filter((p) => p.datesChangedAt !== null).length,
    open: inScope.filter((p) => p.status === "open").length,
    applied: inScope.filter((p) => p.status === "applied").length,
    granted: inScope.filter((p) => p.status === "granted").length,
    notRequired: inScope.filter((p) => p.status === "not_required").length,
  };

  // Status & focus filters
  const filtered = inScope.filter((p) => {
    if (filter.status && p.status !== filter.status) return false;
    if (filter.focus === "actionable" && !p.actionable) return false;
    if (filter.focus === "dates_changed" && p.datesChangedAt === null) return false;
    return true;
  });

  const bundles = filtered.filter((p) => p.scope === "season_bundle");
  const marketMap = new Map<string, PermitMarketGroup>();
  const unassignedEventPermits: PermitListItem[] = [];

  for (const p of filtered) {
    if (p.scope === "season_bundle") continue;
    if (!p.presetId) {
      unassignedEventPermits.push(p);
      continue;
    }
    const g = marketMap.get(p.presetId) ?? {
      presetId: p.presetId,
      presetName: p.presetName ?? "Markt",
      presetColor: p.presetColor,
      presetShortCode: p.presetShortCode,
      seasonPermits: [],
      eventPermits: [],
      coveredEventCount:
        selectedSeason !== "all"
          ? (eventCountByPair.get(`${p.presetId}:${selectedSeason}`) ?? 0)
          : 0,
    };
    if (p.scope === "market_season") g.seasonPermits.push(p);
    else g.eventPermits.push(p);
    marketMap.set(p.presetId, g);
  }

  const groupUrgency = (g: PermitMarketGroup): number => {
    let score = 0;
    for (const p of [...g.seasonPermits, ...g.eventPermits]) {
      const pastEvent = p.scope === "event" && p.eventStartsOn !== null && p.eventStartsOn < today;
      if (pastEvent && (p.status === "granted" || p.status === "not_required")) continue;
      if (p.datesChangedAt) score += 100;
      if (p.overdue || p.expired) score += 90;
      if (p.answerOverdue || p.expiring) score += 60;
      if (p.actionable) score += 30;
      if (p.status === "open") score += 2;
      if (p.status === "applied") score += 1;
    }
    return score;
  };

  const earliestDeadline = (g: PermitMarketGroup): string => {
    let min = "9999-12-31";
    for (const p of [...g.seasonPermits, ...g.eventPermits]) {
      if (p.status === "open" && p.applyBy && p.applyBy < min) min = p.applyBy;
      else if (p.status === "applied" && p.expectedDecisionOn && p.expectedDecisionOn < min)
        min = p.expectedDecisionOn;
    }
    return min;
  };

  const sortMode = filter.sort ?? "urgency";
  const marketGroups = [...marketMap.values()].sort((a, b) => {
    if (sortMode === "name") return a.presetName.localeCompare(b.presetName, "de");
    if (sortMode === "deadline") {
      const diff = earliestDeadline(a).localeCompare(earliestDeadline(b));
      return diff !== 0 ? diff : a.presetName.localeCompare(b.presetName, "de");
    }
    const diff = groupUrgency(b) - groupUrgency(a);
    return diff !== 0 ? diff : a.presetName.localeCompare(b.presetName, "de");
  });
  for (const g of marketGroups) {
    g.eventPermits.sort((a, b) => (a.eventStartsOn ?? "").localeCompare(b.eventStartsOn ?? ""));
  }

  const drawerHidden =
    Boolean(filter.revealId) &&
    !filtered.some((p) => p.id === filter.revealId) &&
    enriched.some((p) => p.id === filter.revealId);

  return {
    seasons,
    selectedSeason,
    bundles,
    marketGroups,
    unassignedEventPermits,
    counts,
    drawerHidden,
  };
}

// ---------------------------------------------------------------------------------------------
// Permit Detail (Drawer)

export type PermitDetail = {
  id: string;
  scope: PermitScope;
  title: string;
  category: PermitCategory;
  status: PermitStatus;
  season: number | null;
  presetId: string | null;
  presetName: string | null;
  eventId: string | null;
  eventName: string | null;
  eventStartsOn: string | null;
  authorityContactId: string | null;
  authority: {
    id: string;
    name: string;
    contactPerson: string | null;
    email: string | null;
    phoneE164: string | null;
  } | null;
  applyBy: string | null;
  appliedAt: string | null;
  expectedDecisionOn: string | null;
  grantedAt: string | null;
  validFrom: string | null;
  validUntil: string | null;
  referenceNo: string | null;
  datesChangedAt: string | null;
  notes: string | null;
  /** Set when the permit is archived: the drawer shows it read-only, with "Wiederherstellen" (Archiv only). */
  archivedAt: Date | null;
  overdue: boolean;
  answerOverdue: boolean;
  expiring: boolean;
  expired: boolean;
  bundleMarketIds: string[];
  coveredEvents: {
    id: string;
    name: string;
    presetName: string;
    startsOn: string;
    endsOn: string;
    status: string;
  }[];
  copyGroups: CopyDateGroup[];
  payables: { id: string; title: string; totalGrossCents: number }[];
};

export async function getPermit(
  actor: Actor,
  id: string,
  today: string,
  options: { includeArchived?: boolean } = {},
): Promise<PermitDetail | null> {
  if (!can(actor.role, "permit", "read") || !isUuid(id)) return null;
  const [row] = await db
    .select({
      id: permit.id,
      scope: permit.scope,
      title: permit.title,
      category: permit.category,
      status: permit.status,
      season: permit.season,
      presetId: permit.presetId,
      eventId: permit.eventId,
      authorityContactId: permit.authorityContactId,
      applyBy: permit.applyBy,
      appliedAt: permit.appliedAt,
      expectedDecisionOn: permit.expectedDecisionOn,
      grantedAt: permit.grantedAt,
      validFrom: permit.validFrom,
      validUntil: permit.validUntil,
      referenceNo: permit.referenceNo,
      datesChangedAt: permit.datesChangedAt,
      notes: permit.notes,
      archivedAt: permit.archivedAt,
      presetName: eventPreset.name,
      eventName: event.name,
      eventStartsOn: event.startsOn,
    })
    .from(permit)
    .leftJoin(eventPreset, eq(eventPreset.id, permit.presetId))
    .leftJoin(event, eq(event.id, permit.eventId))
    .where(and(eq(permit.id, id), options.includeArchived ? undefined : isNull(permit.archivedAt)));
  if (!row) return null;

  const [auth] = row.authorityContactId
    ? await db
        .select({
          id: contact.id,
          name: contact.name,
          contactPerson: contact.contactPerson,
          email: contact.email,
          phoneE164: contact.phoneE164,
        })
        .from(contact)
        .where(eq(contact.id, row.authorityContactId))
    : [null];

  let bundleMarketIds: string[] = [];
  let coveredEvents: PermitDetail["coveredEvents"] = [];

  if (row.scope === "event" && row.eventId) {
    const evs = await db
      .select({
        id: event.id,
        name: event.name,
        presetName: eventPreset.name,
        startsOn: event.startsOn,
        endsOn: event.endsOn,
        status: event.status,
      })
      .from(event)
      .leftJoin(eventPreset, eq(eventPreset.id, event.presetId))
      .where(and(eq(event.id, row.eventId), isNull(event.archivedAt)));
    coveredEvents = evs.map((e) => ({ ...e, presetName: e.presetName ?? e.name }));
  } else if (row.scope === "market_season" && row.presetId && row.season !== null) {
    const evs = await db
      .select({
        id: event.id,
        name: event.name,
        presetName: eventPreset.name,
        startsOn: event.startsOn,
        endsOn: event.endsOn,
        status: event.status,
      })
      .from(event)
      .leftJoin(eventPreset, eq(eventPreset.id, event.presetId))
      .where(
        and(
          eq(event.presetId, row.presetId),
          eq(event.season, row.season),
          isNull(event.archivedAt),
          ne(event.status, "cancelled"),
        ),
      )
      .orderBy(asc(event.startsOn));
    coveredEvents = evs.map((e) => ({ ...e, presetName: e.presetName ?? e.name }));
  } else if (row.scope === "season_bundle" && row.season !== null) {
    const links = await db
      .select({ presetId: permitMarket.presetId })
      .from(permitMarket)
      .where(eq(permitMarket.permitId, row.id));
    bundleMarketIds = links.map((l) => l.presetId);
    if (bundleMarketIds.length > 0) {
      const evs = await db
        .select({
          id: event.id,
          name: event.name,
          presetName: eventPreset.name,
          startsOn: event.startsOn,
          endsOn: event.endsOn,
          status: event.status,
        })
        .from(event)
        .leftJoin(eventPreset, eq(eventPreset.id, event.presetId))
        .where(
          and(
            inArray(event.presetId, bundleMarketIds),
            eq(event.season, row.season),
            isNull(event.archivedAt),
            ne(event.status, "cancelled"),
          ),
        )
        .orderBy(asc(eventPreset.name), asc(event.startsOn));
      coveredEvents = evs.map((e) => ({ ...e, presetName: e.presetName ?? e.name }));
    }
  }

  // Group covered events by market for the "Termine kopieren" helper
  const byMarket = new Map<string, CopyDateGroup>();
  for (const ev of coveredEvents) {
    const g = byMarket.get(ev.presetName) ?? { marketName: ev.presetName, dates: [] };
    (g.dates as { startsOn: string; endsOn: string }[]).push({
      startsOn: ev.startsOn,
      endsOn: ev.endsOn,
    });
    byMarket.set(ev.presetName, g);
  }

  const linkedPayables = can(actor.role, "finance", "read")
    ? await db
        .select({
          id: payable.id,
          title: payable.title,
          totalGrossCents: payable.totalGrossCents,
        })
        .from(payable)
        .where(and(eq(payable.permitId, row.id), isNull(payable.archivedAt)))
        .orderBy(desc(payable.createdAt))
    : [];

  return {
    id: row.id,
    scope: row.scope,
    title: row.title,
    category: row.category,
    status: row.status,
    season: row.season,
    presetId: row.presetId,
    presetName: row.presetName,
    eventId: row.eventId,
    eventName: row.eventName,
    eventStartsOn: row.eventStartsOn,
    authorityContactId: row.authorityContactId,
    authority: auth ?? null,
    applyBy: row.applyBy,
    appliedAt: row.appliedAt,
    expectedDecisionOn: row.expectedDecisionOn,
    grantedAt: row.grantedAt,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    referenceNo: row.referenceNo,
    datesChangedAt: row.datesChangedAt ? row.datesChangedAt.toISOString() : null,
    notes: row.notes,
    archivedAt: row.archivedAt,
    overdue: isPermitOverdue(row, today),
    answerOverdue: isAnswerOverdue(row, today),
    expiring: isPermitExpiring(row, today),
    expired: isPermitExpired(row, today),
    bundleMarketIds,
    coveredEvents,
    copyGroups: [...byMarket.values()],
    payables: linkedPayables,
  };
}

// ---------------------------------------------------------------------------------------------
// Event Permits (Termin-Tab & batch loader for Overview / Board)

export type EventPermitRow = {
  id: string;
  scope: PermitScope;
  title: string;
  category: PermitCategory;
  status: PermitStatus;
  applyBy: string | null;
  expectedDecisionOn: string | null;
  validUntil: string | null;
  referenceNo: string | null;
  authorityName: string | null;
  datesChangedAt: string | null;
  overdue: boolean;
  answerOverdue: boolean;
  endsBeforeEvent: boolean;
};

export type EventPermitsSummary = {
  seasonPermits: EventPermitRow[];
  eventPermits: EventPermitRow[];
  all: EventPermitRow[];
  health: HealthLevel | null;
  held: number;
  required: number;
};

export async function listEventPermits(
  actor: Actor,
  ev: { id: string; presetId: string | null; season: number; startsOn: string; endsOn: string },
  today: string,
): Promise<EventPermitsSummary> {
  if (!can(actor.role, "permit", "read")) {
    return { seasonPermits: [], eventPermits: [], all: [], health: null, held: 0, required: 0 };
  }
  const map = await permitsForEvents([ev], today);
  const rows = map.get(ev.id) ?? [];
  const horizon = await permitHorizonDays();
  const seasonPermits = rows.filter((r) => r.scope !== "event");
  const eventPermits = rows.filter((r) => r.scope === "event");
  const needed = rows.filter((r) => r.status !== "not_required");
  const held = needed.filter(
    (r) => !permitEndsBeforeEvent(r, ev.startsOn) && isPermitHeld(r, today, ev.startsOn),
  ).length;
  const health = eventPermitHealth(rows, ev.startsOn, today, ev.endsOn, horizon);
  return { seasonPermits, eventPermits, all: rows, health, held, required: needed.length };
}

/**
 * Batch-fetches all active permits covering a set of events (event-scoped, market_season, and season_bundle).
 * Single clean replacement for the old `event_permit` join queries.
 */
export async function permitsForEvents(
  rawEvents: readonly {
    id: string;
    presetId?: string | null;
    season?: number;
    startsOn: string;
    endsOn: string;
  }[],
  today: string,
): Promise<Map<string, EventPermitRow[]>> {
  const result = new Map<string, EventPermitRow[]>();
  if (rawEvents.length === 0) return result;
  for (const ev of rawEvents) result.set(ev.id, []);

  const missingPresetIds = rawEvents.filter((e) => e.presetId === undefined).map((e) => e.id);
  const fetchedPresets =
    missingPresetIds.length > 0
      ? new Map(
          (
            await db
              .select({ id: event.id, presetId: event.presetId, season: event.season })
              .from(event)
              .where(inArray(event.id, missingPresetIds))
          ).map((r) => [r.id, r]),
        )
      : new Map<string, { id: string; presetId: string | null; season: number }>();

  const events = rawEvents.map((e) => ({
    id: e.id,
    presetId: e.presetId !== undefined ? e.presetId : (fetchedPresets.get(e.id)?.presetId ?? null),
    season: e.season ?? fetchedPresets.get(e.id)?.season ?? Number(e.startsOn.slice(0, 4)),
    startsOn: e.startsOn,
    endsOn: e.endsOn,
  }));

  const eventIds = events.map((e) => e.id);
  const presetIds = [...new Set(events.flatMap((e) => (e.presetId ? [e.presetId] : [])))];
  const seasons = [...new Set(events.map((e) => e.season))];

  const [evPermits, marketPermits, bundleRows] = await Promise.all([
    db
      .select({
        id: permit.id,
        scope: permit.scope,
        eventId: permit.eventId,
        title: permit.title,
        category: permit.category,
        status: permit.status,
        applyBy: permit.applyBy,
        expectedDecisionOn: permit.expectedDecisionOn,
        validUntil: permit.validUntil,
        referenceNo: permit.referenceNo,
        datesChangedAt: permit.datesChangedAt,
        authorityName: contact.name,
      })
      .from(permit)
      .leftJoin(contact, eq(contact.id, permit.authorityContactId))
      .where(
        and(
          eq(permit.scope, "event"),
          inArray(permit.eventId, eventIds),
          isNull(permit.archivedAt),
        ),
      )
      .orderBy(asc(permit.applyBy), asc(permit.title)),

    presetIds.length > 0
      ? db
          .select({
            id: permit.id,
            scope: permit.scope,
            presetId: permit.presetId,
            season: permit.season,
            title: permit.title,
            category: permit.category,
            status: permit.status,
            applyBy: permit.applyBy,
            expectedDecisionOn: permit.expectedDecisionOn,
            validUntil: permit.validUntil,
            referenceNo: permit.referenceNo,
            datesChangedAt: permit.datesChangedAt,
            authorityName: contact.name,
          })
          .from(permit)
          .leftJoin(contact, eq(contact.id, permit.authorityContactId))
          .where(
            and(
              eq(permit.scope, "market_season"),
              inArray(permit.presetId, presetIds),
              isNull(permit.archivedAt),
            ),
          )
          .orderBy(asc(permit.title))
      : [],

    presetIds.length > 0 && seasons.length > 0
      ? db
          .select({
            id: permit.id,
            scope: permit.scope,
            presetId: permitMarket.presetId,
            season: permit.season,
            title: permit.title,
            category: permit.category,
            status: permit.status,
            applyBy: permit.applyBy,
            expectedDecisionOn: permit.expectedDecisionOn,
            validUntil: permit.validUntil,
            referenceNo: permit.referenceNo,
            datesChangedAt: permit.datesChangedAt,
            authorityName: contact.name,
          })
          .from(permitMarket)
          .innerJoin(permit, eq(permit.id, permitMarket.permitId))
          .leftJoin(contact, eq(contact.id, permit.authorityContactId))
          .where(
            and(
              inArray(permitMarket.presetId, presetIds),
              eq(permit.scope, "season_bundle"),
              inArray(permit.season, seasons),
              isNull(permit.archivedAt),
            ),
          )
          .orderBy(asc(permit.title))
      : [],
  ]);

  const toRow = (
    r: {
      id: string;
      scope: PermitScope;
      title: string;
      category: PermitCategory;
      status: PermitStatus;
      applyBy: string | null;
      expectedDecisionOn: string | null;
      validUntil: string | null;
      referenceNo: string | null;
      datesChangedAt: Date | null;
      authorityName: string | null;
    },
    startsOn: string,
  ): EventPermitRow => ({
    id: r.id,
    scope: r.scope,
    title: r.title,
    category: r.category,
    status: r.status,
    applyBy: r.applyBy,
    expectedDecisionOn: r.expectedDecisionOn,
    validUntil: r.validUntil,
    referenceNo: r.referenceNo,
    authorityName: r.authorityName,
    datesChangedAt: r.datesChangedAt ? r.datesChangedAt.toISOString() : null,
    overdue: isPermitOverdue(r, today),
    answerOverdue: isAnswerOverdue(r, today),
    endsBeforeEvent: permitEndsBeforeEvent(r, startsOn),
  });

  for (const ev of events) {
    const list: EventPermitRow[] = [];
    for (const p of marketPermits) {
      if (p.presetId === ev.presetId && marketSeasonPermitCovers(p, ev.season, ev.endsOn)) {
        list.push(toRow(p, ev.startsOn));
      }
    }
    for (const b of bundleRows) {
      if (b.presetId === ev.presetId && b.season === ev.season) {
        list.push(toRow(b, ev.startsOn));
      }
    }
    for (const ep of evPermits) {
      if (ep.eventId === ev.id) {
        list.push(toRow(ep, ev.startsOn));
      }
    }
    result.set(ev.id, list);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Overview & Sidebar Badge

export type OverviewPermitItem = {
  id: string;
  scope: PermitScope;
  title: string;
  category: PermitCategory;
  status: PermitStatus;
  season: number | null;
  contextLabel: string;
  applyBy: string | null;
  expectedDecisionOn: string | null;
  datesChangedAt: string | null;
  reason: "dates_changed" | "overdue" | "answer_overdue" | "due_soon" | "expiring";
};

export async function listOverviewPermits(
  actor: Actor,
  today: string,
): Promise<OverviewPermitItem[]> {
  if (!can(actor.role, "permit", "read")) return [];
  const hub = await listPermitsHub(actor, { season: "all", focus: "actionable" }, today);
  const all = [
    ...hub.bundles,
    ...hub.marketGroups.flatMap((g) => [...g.seasonPermits, ...g.eventPermits]),
    ...hub.unassignedEventPermits,
  ];
  const rank = (reason: OverviewPermitItem["reason"]) => {
    switch (reason) {
      case "dates_changed":
        return 0;
      case "overdue":
        return 1;
      case "answer_overdue":
        return 2;
      case "due_soon":
        return 3;
      case "expiring":
        return 4;
    }
  };
  return all
    .map((p): OverviewPermitItem => {
      const reason: OverviewPermitItem["reason"] = p.datesChangedAt
        ? "dates_changed"
        : p.overdue
          ? "overdue"
          : p.answerOverdue
            ? "answer_overdue"
            : p.status === "open"
              ? "due_soon"
              : "expiring";
      const contextLabel =
        p.scope === "season_bundle"
          ? `Saison ${p.season ?? ""} · ${p.bundleMarkets.length} Märkte`
          : p.scope === "event"
            ? `${p.presetName ?? p.eventName ?? "Termin"}${p.eventStartsOn ? ` · ${p.eventStartsOn}` : ""}`
            : `${p.presetName ?? "Markt"} · Saison ${p.season ?? ""}`;
      return {
        id: p.id,
        scope: p.scope,
        title: p.title,
        category: p.category,
        status: p.status,
        season: p.season,
        contextLabel,
        applyBy: p.applyBy,
        expectedDecisionOn: p.expectedDecisionOn,
        datesChangedAt: p.datesChangedAt,
        reason,
      };
    })
    .sort(
      (a, b) =>
        rank(a.reason) - rank(b.reason) ||
        (a.applyBy ?? "9999").localeCompare(b.applyBy ?? "9999") ||
        a.title.localeCompare(b.title, "de"),
    );
}

export async function countActionablePermits(actor: Actor, today: string): Promise<number> {
  if (!can(actor.role, "permit", "read")) return 0;
  const items = await listOverviewPermits(actor, today);
  return items.length;
}

export const missingPermitCount = countActionablePermits;

/**
 * Permit feed for the Übersicht & due lists (`DueItem[]`): surfaces date-change alerts,
 * overdue / due-soon applications, and overdue authority answers.
 */
export async function dueItems(actor: Actor, today: string): Promise<DueItem[]> {
  if (!can(actor.role, "permit", "read")) return [];
  const horizon = await permitHorizonDays();
  const items = await listOverviewPermits(actor, today);
  return items.map((p): DueItem => {
    const dueOn =
      p.reason === "dates_changed"
        ? today
        : p.reason === "answer_overdue"
          ? (p.expectedDecisionOn ?? today)
          : (p.applyBy ?? today);
    const rawUrgency = permitUrgency(dueOn, today, horizon);
    const urgency: DueUrgency =
      p.reason === "dates_changed" || p.reason === "overdue" || p.reason === "answer_overdue"
        ? "overdue"
        : rawUrgency === "today" || rawUrgency === "soon" || rawUrgency === "overdue"
          ? rawUrgency
          : "upcoming";
    return {
      kind: "permit",
      id: p.id,
      title: p.title,
      dueOn,
      urgency,
      href: `/genehmigungen?genehmigung=${p.id}`,
      meta: p.contextLabel,
    };
  });
}

/**
 * Computes the compact permit line ("ok" | "missing" | "pending" | "ending" | "open")
 * for each event shown on the Übersicht weekend cards.
 */
export async function permitLinesByEvent(
  actor: Actor,
  events: readonly {
    id: string;
    presetId: string | null;
    season: number;
    startsOn: string;
    endsOn: string;
  }[],
  today: string,
): Promise<Map<string, { line: EventPermitLine; missing: number }>> {
  const out = new Map<string, { line: EventPermitLine; missing: number }>();
  if (!can(actor.role, "permit", "read") || events.length === 0) return out;
  const [map, horizon] = await Promise.all([permitsForEvents(events, today), permitHorizonDays()]);
  for (const ev of events) {
    const rows = map.get(ev.id) ?? [];
    out.set(ev.id, eventPermitLine(rows, ev.startsOn, today, ev.endsOn, horizon));
  }
  return out;
}

/**
 * Permit health and missing count per event (used by `listEvents` / event cards).
 */
/**
 * Permit health and the number of missing permits of several events at once (lists, calendar). Without
 * `permit:read` every event maps to the neutral `{ health: null, missing: 0 }`, as `permitLinesByEvent` does
 * (AU13: the health dot and "1 Genehmigung fehlt" must not tell field users about permits they cannot read).
 */
export async function permitSummaryByEvent(
  actor: Actor,
  events: readonly {
    id: string;
    presetId?: string | null;
    season?: number;
    startsOn: string;
    endsOn: string;
  }[],
  today: string,
): Promise<Map<string, { health: HealthLevel | null; missing: number }>> {
  const out = new Map<string, { health: HealthLevel | null; missing: number }>(
    events.map((e) => [e.id, { health: null, missing: 0 }]),
  );
  if (events.length === 0 || !can(actor.role, "permit", "read")) return out;
  const [map, horizon] = await Promise.all([permitsForEvents(events, today), permitHorizonDays()]);
  for (const ev of events) {
    const rows = map.get(ev.id) ?? [];
    const health = eventPermitHealth(rows, ev.startsOn, today, ev.endsOn, horizon);
    const { missing } = eventPermitLine(rows, ev.startsOn, today, ev.endsOn, horizon);
    out.set(ev.id, { health, missing });
  }
  return out;
}

/**
 * Permit apply-by deadlines for the Kalender layer (`queries/kalender.ts`).
 */
export async function calendarItems(
  actor: Actor,
  from: string,
  to: string,
  today: string,
): Promise<CalendarItem[]> {
  if (!can(actor.role, "permit", "read")) return [];
  const rows = await db
    .select({
      id: permit.id,
      title: permit.title,
      category: permit.category,
      status: permit.status,
      applyBy: permit.applyBy,
      marketName: eventPreset.name,
    })
    .from(permit)
    .leftJoin(eventPreset, eq(eventPreset.id, permit.presetId))
    .where(
      and(
        isNull(permit.archivedAt),
        eq(permit.status, "open"),
        gte(permit.applyBy, from),
        lte(permit.applyBy, to),
      ),
    )
    .orderBy(asc(permit.applyBy), asc(permit.title));

  return rows.flatMap((r): CalendarItem[] => {
    if (!r.applyBy) return [];
    const tone: CalendarItem["tone"] =
      r.applyBy < today ? "critical" : r.applyBy === today ? "warn" : "neutral";
    return [
      {
        layer: "permits",
        id: r.id,
        date: r.applyBy,
        title: r.title,
        meta: r.marketName ?? undefined,
        href: `/genehmigungen?genehmigung=${r.id}`,
        tone,
        permitState: r.status,
        permitCategory: r.category,
        permitStep: "apply",
      },
    ];
  });
}
