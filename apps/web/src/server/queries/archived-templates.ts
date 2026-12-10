import "server-only";
import { can } from "@marktwerk/core";
import { checklistTemplate, eventPreset, eventType, venue } from "@marktwerk/db/schema";
import { aliasedTable, and, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { Actor } from "../actor";
import { db } from "../db";

/*
 * Archiv › Märkte und Vorlagen (decision 2026-12-10): what "Löschen" took away in Märkte & Vorlagen and the
 * Bibliothek, so it can be brought back after the undo toast is gone. Both lists are short (deleted markets and
 * templates of one company), so they are not paged.
 */

export type ArchivedMarket = {
  id: string;
  name: string;
  shortCode: string | null;
  color: string | null;
  typeKey: string;
  typeNameDe: string;
  typeNameEn: string;
  venueName: string;
  archivedAt: Date;
};

export type ArchivedTemplate = {
  id: string;
  name: string;
  kind: "event" | "permit";
  /** Set for a Typvorlage: the event type it is for. */
  typeNameDe: string | null;
  typeNameEn: string | null;
  /** Set for a Markt-Vorlage whose market is still active. */
  marketName: string | null;
  archivedAt: Date;
};

/** Deleted (archived) markets, most recently deleted first. */
export async function listArchivedMarkets(actor: Actor): Promise<ArchivedMarket[]> {
  if (!can(actor.role, "template", "read")) return [];
  const rows = await db
    .select({
      id: eventPreset.id,
      name: eventPreset.name,
      shortCode: eventPreset.shortCode,
      color: eventPreset.color,
      typeKey: eventType.key,
      typeNameDe: eventType.nameDe,
      typeNameEn: eventType.nameEn,
      venueName: venue.name,
      archivedAt: eventPreset.archivedAt,
    })
    .from(eventPreset)
    .innerJoin(eventType, eq(eventType.id, eventPreset.eventTypeId))
    .innerJoin(venue, eq(venue.id, eventPreset.venueId))
    .where(isNotNull(eventPreset.archivedAt))
    .orderBy(desc(eventPreset.archivedAt), eventPreset.name);
  return rows.map((r) => ({ ...r, archivedAt: r.archivedAt as Date }));
}

/**
 * Deleted (archived) checklist templates that come back on their own: library templates, Typvorlagen and a
 * Markt-Vorlage of a market that is still active. A deleted market's own template is left out; restoring the
 * market brings it back.
 */
export async function listArchivedTemplates(actor: Actor): Promise<ArchivedTemplate[]> {
  if (!can(actor.role, "template", "read")) return [];
  const forType = aliasedTable(eventType, "for_type");
  const rows = await db
    .select({
      id: checklistTemplate.id,
      name: checklistTemplate.name,
      kind: checklistTemplate.kind,
      typeNameDe: forType.nameDe,
      typeNameEn: forType.nameEn,
      marketName: eventPreset.name,
      archivedAt: checklistTemplate.archivedAt,
    })
    .from(checklistTemplate)
    .leftJoin(forType, eq(forType.id, checklistTemplate.typeTemplateForId))
    .leftJoin(eventPreset, eq(eventPreset.id, checklistTemplate.ownerPresetId))
    .where(
      and(
        isNotNull(checklistTemplate.archivedAt),
        eq(checklistTemplate.isMaster, false),
        or(isNull(checklistTemplate.ownerPresetId), isNull(eventPreset.archivedAt)),
      ),
    )
    .orderBy(desc(checklistTemplate.archivedAt), checklistTemplate.name);
  return rows.map((r) => ({ ...r, archivedAt: r.archivedAt as Date }));
}
