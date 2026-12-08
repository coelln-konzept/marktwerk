import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { archivedAt, id, timestamps } from "./_columns";
import { app } from "./_schema";
import { contact } from "./catalogue";
import { event, eventPreset } from "./events";

/** Authority / city permit vs. external service provider (toilets, landowner, security, …). */
export const permitCategory = app.enum("permit_category", ["city", "external"]);

/** Whether a market blueprint spawns one permit per season or one per Termin. */
export const permitBlueprintScope = app.enum("permit_blueprint_scope", ["per_season", "per_event"]);

/** Which venues a starter item is pre-selected for when creating a new Markt. */
export const permitStarterDefault = app.enum("permit_starter_default", [
  "all",
  "municipal",
  "private",
  "none",
]);

/** Concrete permit scope: one market's season, one Termin, or a cross-market season bundle (e.g. Toiletten). */
export const permitScope = app.enum("permit_scope", ["market_season", "event", "season_bundle"]);

/** Clean 3-step workflow + optional `not_required` exception (ADR 0026). */
export const permitStatus = app.enum("permit_status", [
  "open",
  "applied",
  "granted",
  "not_required",
]);

/** "MM-DD" (a month-day without year, e.g. "11-30"). */
const MONTH_DAY = "^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$";

/**
 * Customizable starter list of common permits shown when creating a new Markt (ADR 0026).
 * Editable in Einstellungen so Festsetzung, Erlaubnis, Halteverbot, or any custom item can be tailored.
 */
export const permitStarterItem = app.table(
  "permit_starter_item",
  {
    id: id(),
    title: text().notNull(),
    category: permitCategory().notNull().default("city"),
    scope: permitBlueprintScope().notNull().default("per_season"),
    defaultForVenueKind: permitStarterDefault().notNull().default("none"),
    leadTimeDays: integer().notNull().default(180),
    /** Optional fixed calendar deadline ("MM-DD", e.g. "11-30"). */
    applyByMd: text(),
    sort: integer().notNull().default(0),
    ...timestamps,
    archivedAt: archivedAt(),
  },
  (t) => [
    check("permit_starter_lead_time", sql`${t.leadTimeDays} >= 0`),
    check(
      "permit_starter_apply_by_md",
      sql`${t.applyByMd} is null or ${t.applyByMd} ~ ${sql.raw(`'${MONTH_DAY}'`)}`,
    ),
  ],
);

/**
 * Permit blueprint owned by a Markt (`event_preset`, ADR 0026): what this market needs per season or per Termin.
 * Free-text title so any specialized permit works without a schema enum.
 */
export const marketPermitBlueprint = app.table(
  "market_permit_blueprint",
  {
    id: id(),
    presetId: uuid()
      .notNull()
      .references(() => eventPreset.id, { onDelete: "cascade" }),
    title: text().notNull(),
    category: permitCategory().notNull().default("city"),
    scope: permitBlueprintScope().notNull().default("per_season"),
    authorityContactId: uuid().references(() => contact.id, { onDelete: "set null" }),
    leadTimeDays: integer().notNull().default(180),
    /** Optional fixed calendar deadline ("MM-DD", e.g. "11-30"). */
    applyByMd: text(),
    typicalFeeCents: integer(),
    notes: text(),
    sort: integer().notNull().default(0),
    ...timestamps,
    archivedAt: archivedAt(),
  },
  (t) => [
    index().on(t.presetId),
    index().on(t.authorityContactId),
    check("market_permit_blueprint_lead_time", sql`${t.leadTimeDays} >= 0`),
    check(
      "market_permit_blueprint_fee",
      sql`${t.typicalFeeCents} is null or ${t.typicalFeeCents} >= 0`,
    ),
    check(
      "market_permit_blueprint_apply_by_md",
      sql`${t.applyByMd} is null or ${t.applyByMd} ~ ${sql.raw(`'${MONTH_DAY}'`)}`,
    ),
  ],
);

/**
 * Reusable template for cross-market seasonal bookings (e.g. "Toiletten", "Veranstalter-Haftpflicht", ADR 0026).
 * When a season's dates are planned for any linked market, one `season_bundle` permit is created for that season.
 */
export const seasonBundleTemplate = app.table(
  "season_bundle_template",
  {
    id: id(),
    title: text().notNull(),
    category: permitCategory().notNull().default("external"),
    authorityContactId: uuid().references(() => contact.id, { onDelete: "set null" }),
    leadTimeDays: integer().notNull().default(60),
    applyByMd: text(),
    typicalFeeCents: integer(),
    notes: text(),
    sort: integer().notNull().default(0),
    ...timestamps,
    archivedAt: archivedAt(),
  },
  (t) => [
    index().on(t.authorityContactId),
    check("season_bundle_template_lead_time", sql`${t.leadTimeDays} >= 0`),
    check(
      "season_bundle_template_fee",
      sql`${t.typicalFeeCents} is null or ${t.typicalFeeCents} >= 0`,
    ),
    check(
      "season_bundle_template_apply_by_md",
      sql`${t.applyByMd} is null or ${t.applyByMd} ~ ${sql.raw(`'${MONTH_DAY}'`)}`,
    ),
  ],
);

/** Default markets covered by a reusable `season_bundle_template`. */
export const seasonBundleTemplateMarket = app.table(
  "season_bundle_template_market",
  {
    templateId: uuid()
      .notNull()
      .references(() => seasonBundleTemplate.id, { onDelete: "cascade" }),
    presetId: uuid()
      .notNull()
      .references(() => eventPreset.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.templateId, t.presetId] }), index().on(t.presetId)],
);

/**
 * A concrete permit or seasonal booking (ADR 0026).
 * - `market_season`: belongs to (`preset_id`, `season`), covers all non-cancelled Termine of that market in that season.
 * - `event`: belongs to `event_id` (e.g. Halteverbot / PVBT for one Termin); cascades on event delete.
 * - `season_bundle`: belongs to `season`, covers the markets listed in `permit_market` (e.g. Toiletten 2027).
 *
 * Fees live in `payable` (`payable.permit_id`) and PDFs in `document` (`document.permit_id`).
 */
export const permit = app.table(
  "permit",
  {
    id: id(),
    scope: permitScope().notNull(),
    presetId: uuid().references(() => eventPreset.id, { onDelete: "cascade" }),
    eventId: uuid().references(() => event.id, { onDelete: "cascade" }),
    /** Season (calendar year) for `market_season` and `season_bundle` permits. */
    season: integer(),
    blueprintId: uuid().references(() => marketPermitBlueprint.id, { onDelete: "set null" }),
    bundleTemplateId: uuid().references(() => seasonBundleTemplate.id, { onDelete: "set null" }),
    title: text().notNull(),
    category: permitCategory().notNull().default("city"),
    authorityContactId: uuid().references(() => contact.id, { onDelete: "set null" }),
    status: permitStatus().notNull().default("open"),
    applyBy: date(),
    appliedAt: date(),
    expectedDecisionOn: date(),
    grantedAt: date(),
    validFrom: date(),
    validUntil: date(),
    referenceNo: text(),
    /**
     * Set when a covered Termin is added, moved, or cancelled while the permit is already `applied` or `granted`.
     * Cleared when the user marks it "Nachgemeldet".
     */
    datesChangedAt: timestamp({ withTimezone: true }),
    notes: text(),
    ...timestamps,
    archivedAt: archivedAt(),
  },
  (t) => [
    index().on(t.presetId, t.season),
    index().on(t.eventId),
    index().on(t.season),
    index().on(t.blueprintId),
    index().on(t.bundleTemplateId),
    index().on(t.status, t.applyBy),
    index().on(t.validUntil),
    check(
      "permit_scope_owner",
      sql`(${t.scope} = 'market_season' and ${t.presetId} is not null and ${t.season} is not null and ${t.eventId} is null)
        or (${t.scope} = 'event' and ${t.eventId} is not null)
        or (${t.scope} = 'season_bundle' and ${t.season} is not null and ${t.presetId} is null and ${t.eventId} is null)`,
    ),
    check(
      "permit_validity",
      sql`${t.validFrom} is null or ${t.validUntil} is null or ${t.validUntil} >= ${t.validFrom}`,
    ),
  ],
);

/** Markets covered by a `season_bundle` permit (e.g. Toiletten Saison 2027). */
export const permitMarket = app.table(
  "permit_market",
  {
    permitId: uuid()
      .notNull()
      .references(() => permit.id, { onDelete: "cascade" }),
    presetId: uuid()
      .notNull()
      .references(() => eventPreset.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.permitId, t.presetId] }), index().on(t.presetId)],
);
