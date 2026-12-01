import "server-only";
import { checklistTemplate, eventType, templateVersion } from "@marktwerk/db/schema";
import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "../db";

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
