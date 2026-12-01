import { auditLog, checklist, event, task, templateItem } from "@marktwerk/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import {
  createEventsFromPreset,
  createManualEvent,
  EventInputError,
  type ManualEventInput,
} from "@/server/services/events";
import { createMarket, type MarketInput } from "@/server/services/presets";
import type { StartWith } from "@/server/services/task-sources";
import { previewTemplateApplication } from "@/server/services/template-propagation";
import {
  addTemplateItem,
  createDraft,
  createMasterTemplate,
  createTypeTemplate,
  publishDraft,
} from "@/server/services/templates";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";
import { baseItem } from "../helpers/templates";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Awaited<ReturnType<typeof createActor>>;

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
});

afterAll(async () => {
  await db.$client.end();
});

/** The Grundvorlage with three published items: permit (-60), posters (-14), setup (0) with a child item. */
async function seedMaster() {
  const { id, versionId } = await createMasterTemplate(owner);
  await addTemplateItem(
    owner,
    versionId,
    baseItem({ title: "Genehmigung beantragen", offsetDays: -60 }),
  );
  await addTemplateItem(owner, versionId, baseItem({ title: "Plakate", offsetDays: -14 }));
  const setup = await addTemplateItem(
    owner,
    versionId,
    baseItem({ title: "Aufbau", phase: "live", offsetDays: 0 }),
  );
  await addTemplateItem(
    owner,
    versionId,
    baseItem({ title: "Tische zählen", phase: "live", offsetDays: 0, parentKey: setup.key }),
  );
  await publishDraft(owner, versionId, "Erste Fassung");
  return { id, versionId };
}

const market = (patch: Partial<MarketInput> = {}): MarketInput => ({
  name: "Flohmarkt Nippes",
  eventTypeId: cat.type.id,
  venueId: cat.venue.id,
  pricePerMCents: 1500,
  bookingFeeCents: 500,
  rrule: null,
  ...patch,
});

const single = (
  startWith?: StartWith,
  patch: Partial<ManualEventInput & { startsOn: string }> = {},
): ManualEventInput & { startsOn: string; startWith?: StartWith } => ({
  name: "Sonderflohmarkt",
  eventTypeId: cat.type.id,
  venueId: cat.venue.id,
  startsOn: "2027-06-12",
  durationDays: 1,
  pricePerMCents: 1500,
  bookingFeeCents: 0,
  ...(startWith ? { startWith } : {}),
  ...patch,
});

const tasksOf = (eventId: string) =>
  db.select().from(task).where(eq(task.eventId, eventId)).orderBy(asc(task.title));

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof EventInputError) return error.message;
    throw error;
  }
};

describe("Einzeltermin „Starten mit …“ (spec B1)", () => {
  it("from a market: an unlinked copy of the market's template, no market link, recorded in the audit", async () => {
    await seedMaster();
    const created = await createMarket(owner, market());
    const marketTemplateId = created.template?.templateId as string;

    const { id } = await createManualEvent(owner, single({ kind: "market", id: created.id }));

    const [row] = await db.select().from(event).where(eq(event.id, id));
    // No market: no Kürzel, not in the market's season, no carry-forward.
    expect(row?.presetId).toBeNull();

    const lists = await db.select().from(checklist).where(eq(checklist.eventId, id));
    expect(lists).toHaveLength(1);
    expect(lists[0]).toMatchObject({
      templateId: null,
      templateVersionId: null,
      name: "Flohmarkt Nippes – Aufgaben",
    });

    const tasks = await tasksOf(id);
    expect(tasks.map((t) => t.title)).toEqual([
      "Aufbau",
      "Genehmigung beantragen",
      "Plakate",
      "Tische zählen",
    ]);
    for (const t of tasks) {
      expect(t.templateItemId).toBeNull();
      expect(t.templateStableKey).not.toBeNull();
      expect(t.checklistId).toBe(lists[0]?.id);
    }
    // Due dates from this date's anchors; the child item is a subtask of its parent's task.
    const byTitle = new Map(tasks.map((t) => [t.title, t]));
    expect(byTitle.get("Tische zählen")?.parentTaskId).toBe(byTitle.get("Aufbau")?.id);
    expect(byTitle.get("Plakate")?.offsetDays).toBe(-14);

    const [created_] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "event.create"), eq(auditLog.entityId, id)));
    const marketVersion = await db
      .select({ versionId: checklist.templateVersionId })
      .from(checklist)
      .where(eq(checklist.templateId, marketTemplateId));
    expect(marketVersion).toEqual([]); // the market has no dates yet
    expect((created_?.diff as { startedFrom?: unknown } | undefined)?.startedFrom).toMatchObject({
      templateId: marketTemplateId,
    });
  });

  it("is never offered by „Auf Veranstaltungen anwenden…“ of the source template", async () => {
    const master = await seedMaster();
    const created = await createMarket(owner, market());
    const marketTemplateId = created.template?.templateId as string;
    const [dated] = await createEventsFromPreset(owner, created.id, ["2027-06-19"]);
    const { id } = await createManualEvent(owner, single({ kind: "market", id: created.id }));
    const { id: fromMaster } = await createManualEvent(owner, single({ kind: "master" }));
    // New versions: the market's real date is now behind and is offered; the copies never are.
    for (const templateId of [marketTemplateId, master.id]) {
      const draft = await createDraft(owner, templateId);
      await addTemplateItem(owner, draft.versionId, baseItem({ title: "Neu" }));
      await publishDraft(owner, draft.versionId, null);
    }

    for (const templateId of [marketTemplateId, master.id]) {
      const preview = await previewTemplateApplication(owner, templateId);
      const ids = preview.events.map((e) => e.eventId);
      expect(ids).not.toContain(id);
      expect(ids).not.toContain(fromMaster);
    }
    expect(
      (await previewTemplateApplication(owner, marketTemplateId)).events.map((e) => e.eventId),
    ).toContain(dated?.id);
  });

  it("from the type's Typvorlage, the Grundvorlage, or empty", async () => {
    await seedMaster();
    expect(await codeOf(createManualEvent(owner, single({ kind: "type" })))).toBe("invalid_start");
    const typeTemplate = await createTypeTemplate(owner, cat.type.id);

    const fromType = await createManualEvent(owner, single({ kind: "type" }));
    const [typeList] = await db.select().from(checklist).where(eq(checklist.eventId, fromType.id));
    expect(typeList?.templateId).toBeNull();
    const [typeAudit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "event.create"), eq(auditLog.entityId, fromType.id)));
    expect(
      (typeAudit?.diff as { startedFrom?: { templateId: string } } | undefined)?.startedFrom
        ?.templateId,
    ).toBe(typeTemplate.id);
    expect(await tasksOf(fromType.id)).toHaveLength(4);

    const fromMaster = await createManualEvent(owner, single({ kind: "master" }));
    expect(await tasksOf(fromMaster.id)).toHaveLength(4);

    // "Leer" and the old call without a choice: no tasks, no checklist, no `startedFrom`.
    for (const startWith of [{ kind: "empty" } as const, undefined]) {
      const empty = await createManualEvent(owner, single(startWith));
      expect(await tasksOf(empty.id)).toEqual([]);
      expect(await db.select().from(checklist).where(eq(checklist.eventId, empty.id))).toEqual([]);
      const [entry] = await db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.action, "event.create"), eq(auditLog.entityId, empty.id)));
      expect(entry?.diff).not.toHaveProperty("startedFrom");
    }
  });

  it("refuses an unknown market or a missing Grundvorlage, and writes nothing", async () => {
    const before = (await db.select().from(event)).length;
    expect(await codeOf(createManualEvent(owner, single({ kind: "master" })))).toBe(
      "invalid_start",
    );
    expect(
      await codeOf(
        createManualEvent(
          owner,
          single({ kind: "market", id: "00000000-0000-4000-8000-000000000000" }),
        ),
      ),
    ).toBe("invalid_start");
    expect(
      await codeOf(createManualEvent(owner, single({ kind: "nonsense" } as unknown as StartWith))),
    ).toBe("invalid_start");
    expect(await db.select().from(event)).toHaveLength(before);
  });

  it("keeps the items' stable keys, so the same item is recognised later", async () => {
    await seedMaster();
    const created = await createMarket(owner, market());
    const { id } = await createManualEvent(owner, single({ kind: "market", id: created.id }));
    const keys = (await tasksOf(id)).map((t) => t.templateStableKey).sort();
    const items = await db
      .select({ key: templateItem.stableKey })
      .from(templateItem)
      .innerJoin(checklist, eq(checklist.templateVersionId, templateItem.versionId))
      .where(inArray(checklist.eventId, [id]));
    expect(items).toEqual([]); // nothing links back to a template version
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
  });
});
