import "server-only";
import type { Schedule } from "@marktwerk/core";
import {
  checklistTemplate,
  eventPreset,
  eventType,
  templateVersion,
  venue,
} from "@marktwerk/db/schema";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db";
import { marketTemplateOf, masterTemplateWithVersion } from "../services/task-sources";

export type EventTypeOption = {
  id: string;
  key: string;
  nameDe: string;
  nameEn: string;
  /** Prefill for the price fields, from the type's rules. */
  defaultPricePerMCents: number | null;
  defaultBookingFeeCents: number | null;
  /**
   * The type has a Typvorlage with a published version (ADR 0025): a new market of this type copies it instead of
   * the Grundvorlage ("Aufgaben aus: Typvorlage …").
   */
  hasTypeTemplate: boolean;
};

/** Event types for the "Einzeltermin" form, with the price defaults from their rules. */
export async function listEventTypeOptions(): Promise<EventTypeOption[]> {
  const [rows, typed] = await Promise.all([
    db
      .select({
        id: eventType.id,
        key: eventType.key,
        nameDe: eventType.nameDe,
        nameEn: eventType.nameEn,
        rules: eventType.rules,
      })
      .from(eventType)
      .where(isNull(eventType.archivedAt))
      .orderBy(asc(eventType.sort)),
    db
      .selectDistinct({ typeId: checklistTemplate.typeTemplateForId })
      .from(checklistTemplate)
      .innerJoin(
        templateVersion,
        and(
          eq(templateVersion.templateId, checklistTemplate.id),
          eq(templateVersion.status, "published"),
        ),
      )
      .where(
        and(isNotNull(checklistTemplate.typeTemplateForId), isNull(checklistTemplate.archivedAt)),
      ),
  ]);
  const withTemplate = new Set(typed.map((r) => r.typeId));
  return rows.map(({ rules, ...type }) => ({
    ...type,
    defaultPricePerMCents: rules.defaultPricePerMCents,
    defaultBookingFeeCents: rules.defaultBookingFeeCents,
    hasTypeTemplate: withTemplate.has(type.id),
  }));
}

/** A market the Einzeltermin can start with ("Starten mit: Markt …", spec B1), with what it prefills. */
export type MarketStartOption = {
  id: string;
  name: string;
  venueName: string;
  eventTypeId: string;
  venueId: string;
  durationDays: number;
  schedule: Schedule;
  pricePerMCents: number;
  bookingFeeCents: number;
  /** The template its tasks are copied from (its Markt-Vorlage, else the first linked one). */
  templateName: string;
};

/**
 * "Starten mit" of the Einzeltermin form: the active markets that have a template with a published version, and
 * whether there is a published Grundvorlage (the Typvorlagen are on the event type options).
 */
export async function listStartOptions(): Promise<{
  master: boolean;
  markets: MarketStartOption[];
}> {
  const [master, presets] = await Promise.all([
    masterTemplateWithVersion(db),
    db
      .select({
        id: eventPreset.id,
        name: eventPreset.name,
        venueName: venue.name,
        eventTypeId: eventPreset.eventTypeId,
        venueId: eventPreset.venueId,
        durationDays: eventPreset.durationDays,
        schedule: eventPreset.schedule,
        pricePerMCents: eventPreset.pricePerMCents,
        bookingFeeCents: eventPreset.bookingFeeCents,
      })
      .from(eventPreset)
      .innerJoin(venue, eq(venue.id, eventPreset.venueId))
      .where(and(isNull(eventPreset.archivedAt), eq(eventPreset.active, true)))
      .orderBy(asc(eventPreset.name)),
  ]);
  const markets: MarketStartOption[] = [];
  for (const p of presets) {
    const template = await marketTemplateOf(db, p.id);
    if (template) markets.push({ ...p, templateName: template.name });
  }
  return { master: master !== null, markets };
}
