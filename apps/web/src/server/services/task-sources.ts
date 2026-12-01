import "server-only";
import {
  checklistTemplate,
  eventPreset,
  eventPresetTemplate,
  templateVersion,
} from "@marktwerk/db/schema";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { db } from "../db";

type Reader = Pick<typeof db, "select">;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where an Einzeltermin's tasks come from ("Starten mit", spec B1): a market's template, the chosen event type's
 * Typvorlage, the Grundvorlage, or nothing.
 */
export type StartWith =
  | { kind: "market"; id: string }
  | { kind: "type" }
  | { kind: "master" }
  | { kind: "empty" };

export const START_KINDS = ["market", "type", "master", "empty"] as const;

/** A template that can be copied: it is live and has a published version. */
export type SourceTemplate = { templateId: string; name: string; versionId: string };

const published = () =>
  and(
    eq(templateVersion.templateId, checklistTemplate.id),
    eq(templateVersion.status, "published"),
  );

/**
 * The template a market's dates are made from: its own Markt-Vorlage, else the first template linked to it (seeded
 * markets still use shared ones), each only with a published version. Null for an unknown or archived market.
 */
export async function marketTemplateOf(
  tx: Reader,
  presetId: string,
): Promise<SourceTemplate | null> {
  if (!UUID.test(presetId)) return null;
  const [row] = await tx
    .select({
      templateId: checklistTemplate.id,
      name: checklistTemplate.name,
      versionId: templateVersion.id,
    })
    .from(eventPresetTemplate)
    .innerJoin(eventPreset, eq(eventPreset.id, eventPresetTemplate.presetId))
    .innerJoin(checklistTemplate, eq(checklistTemplate.id, eventPresetTemplate.templateId))
    .innerJoin(templateVersion, published())
    .where(
      and(
        eq(eventPresetTemplate.presetId, presetId),
        isNull(eventPreset.archivedAt),
        eq(checklistTemplate.kind, "event"),
        isNull(checklistTemplate.archivedAt),
      ),
    )
    .orderBy(
      desc(sql`${checklistTemplate.ownerPresetId} is not distinct from ${presetId}`),
      asc(eventPresetTemplate.sort),
      asc(checklistTemplate.name),
    )
    .limit(1);
  return row ?? null;
}

/** The live Typvorlage of an event type with a published version, or null. */
export async function typeTemplateWithVersion(
  tx: Reader,
  eventTypeId: string,
): Promise<SourceTemplate | null> {
  if (!UUID.test(eventTypeId)) return null;
  const [row] = await tx
    .select({
      templateId: checklistTemplate.id,
      name: checklistTemplate.name,
      versionId: templateVersion.id,
    })
    .from(checklistTemplate)
    .innerJoin(templateVersion, published())
    .where(
      and(
        eq(checklistTemplate.typeTemplateForId, eventTypeId),
        isNull(checklistTemplate.archivedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** The Grundvorlage with a published version, or null. */
export async function masterTemplateWithVersion(tx: Reader): Promise<SourceTemplate | null> {
  const [row] = await tx
    .select({
      templateId: checklistTemplate.id,
      name: checklistTemplate.name,
      versionId: templateVersion.id,
    })
    .from(checklistTemplate)
    .innerJoin(templateVersion, published())
    .where(and(eq(checklistTemplate.isMaster, true), isNull(checklistTemplate.archivedAt)))
    .limit(1);
  return row ?? null;
}

/** Is `value` a well-formed "Starten mit" choice? */
export function parseStartWith(value: unknown): StartWith | null {
  if (!value || typeof value !== "object") return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "market") {
    const id = (value as { id?: unknown }).id;
    return typeof id === "string" && UUID.test(id) ? { kind, id } : null;
  }
  if (kind === "type" || kind === "master" || kind === "empty") return { kind };
  return null;
}

/**
 * The template an Einzeltermin starts with (spec B1); null for "Leer". Undefined when the choice names no usable
 * template (unknown market, a type without a published Typvorlage, no published Grundvorlage).
 */
export async function resolveStartTemplate(
  tx: Reader,
  startWith: StartWith,
  eventTypeId: string,
): Promise<SourceTemplate | null | undefined> {
  switch (startWith.kind) {
    case "empty":
      return null;
    case "market":
      return (await marketTemplateOf(tx, startWith.id)) ?? undefined;
    case "type":
      return (await typeTemplateWithVersion(tx, eventTypeId)) ?? undefined;
    case "master":
      return (await masterTemplateWithVersion(tx)) ?? undefined;
  }
}
