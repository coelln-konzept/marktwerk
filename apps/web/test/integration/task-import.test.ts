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
import { createTask } from "@/server/services/task-edit";
import {
  importTasks,
  listImportSources,
  previewTaskImport,
  TaskImportError,
  undoTaskImport,
} from "@/server/services/task-import";
import type { StartWith } from "@/server/services/task-sources";
import { setTaskStatus } from "@/server/services/task-status";
import { deleteTask } from "@/server/services/task-undo";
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

const importCode = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof TaskImportError) return error.code;
    throw error;
  }
};

/** A market from the Grundvorlage with two dates; the first one has a hand-made task with a subtask. */
async function marketWithDates() {
  await seedMaster();
  const created = await createMarket(owner, market());
  const [first, second] = await createEventsFromPreset(owner, created.id, [
    "2027-05-08",
    "2027-06-12",
  ]);
  const source = first?.id as string;
  // Hand-made on the first date, due a week before (hand-set date → offset from the event day).
  const manual = await createTask(owner, {
    title: "Kaffeemaschine leihen",
    eventId: source,
    dueOn: "2027-05-01",
  });
  await createTask(owner, { title: "Filter kaufen", parentId: manual.id });
  // Deleted on the first date: not offered.
  const plakate = (await tasksOf(source)).find((t) => t.title === "Plakate");
  await deleteTask(owner, plakate?.id as string);
  return {
    marketId: created.id,
    marketTemplateId: created.template?.templateId as string,
    source,
    second: second?.id as string,
    manualId: manual.id,
  };
}

describe("Aufgaben importieren… (spec B2)", () => {
  it("lists the sources: Grundvorlage, market templates and the other dates with tasks", async () => {
    const m = await marketWithDates();
    const target = await createManualEvent(owner, single({ kind: "empty" }));
    const sources = await listImportSources(owner, target.id);
    expect(sources.master?.name).toBe("Grundvorlage");
    expect(sources.markets).toEqual([
      expect.objectContaining({ templateId: m.marketTemplateId, marketName: "Flohmarkt Nippes" }),
    ]);
    const ids = sources.events.map((e) => e.id);
    expect(ids).toContain(m.source);
    // Not itself, and not a date without tasks.
    expect(ids).not.toContain(target.id);
  });

  it("from another date: manual copies with anchor + offset, subtasks included, nothing else copied", async () => {
    const m = await marketWithDates();
    const target = await createManualEvent(owner, single({ kind: "empty" }));
    const preview = await previewTaskImport(owner, target.id, { kind: "event", eventId: m.source });
    const titles = preview.rows.map((r) => r.title).sort();
    expect(titles).toEqual(["Aufbau", "Genehmigung beantragen", "Kaffeemaschine leihen"]);
    expect(preview.rows.every((r) => !r.present)).toBe(true);
    const coffee = preview.rows.find((r) => r.title === "Kaffeemaschine leihen");
    expect(coffee?.children.map((c) => c.title)).toEqual(["Filter kaufen"]);

    const keys = preview.rows.map((r) => r.key);
    const result = await importTasks(owner, target.id, { kind: "event", eventId: m.source }, keys);
    expect(result.created).toBe(5); // 3 tasks + "Tische zählen" + "Filter kaufen"

    const tasks = await tasksOf(target.id);
    const byTitle = new Map(tasks.map((t) => [t.title, t]));
    for (const t of tasks) {
      expect(t.source).toBe("manual");
      expect(t.templateItemId).toBeNull();
      expect(t.checklistId).toBeNull();
      expect(t.assigneeId).toBeNull();
      expect(t.status).toBe("todo");
    }
    // The hand-set date (7 days before the 08.05.) is 7 days before this date's event day (12.06.).
    expect(byTitle.get("Kaffeemaschine leihen")).toMatchObject({
      anchorKey: "event_day",
      offsetDays: -7,
      dueOverridden: false,
    });
    expect(byTitle.get("Kaffeemaschine leihen")?.dueAt?.toISOString().slice(0, 10)).toBe(
      "2027-06-05",
    );
    expect(byTitle.get("Genehmigung beantragen")?.offsetDays).toBe(-60);
    expect(byTitle.get("Filter kaufen")?.parentTaskId).toBe(
      byTitle.get("Kaffeemaschine leihen")?.id,
    );
    expect(byTitle.get("Tische zählen")?.parentTaskId).toBe(byTitle.get("Aufbau")?.id);
    // Template tasks keep their stable key, so they are recognised next time.
    expect(byTitle.get("Aufbau")?.templateStableKey).not.toBeNull();

    const [entry] = await db.select().from(auditLog).where(eq(auditLog.action, "task.import"));
    expect(entry).toMatchObject({ entityType: "event", entityId: target.id });
    expect((entry?.diff as { taskIds?: string[] } | undefined)?.taskIds).toHaveLength(5);
  });

  it("refuses duplicates: rows with the same stable key are „schon vorhanden“", async () => {
    const m = await marketWithDates();
    // The second date of the market has every template task already.
    const preview = await previewTaskImport(owner, m.second, { kind: "event", eventId: m.source });
    const present = preview.rows
      .filter((r) => r.present)
      .map((r) => r.title)
      .sort();
    expect(present).toEqual(["Aufbau", "Genehmigung beantragen"]);
    const aufbau = preview.rows.find((r) => r.title === "Aufbau")?.key as string;
    const before = (await tasksOf(m.second)).length;
    expect(
      await importCode(
        importTasks(owner, m.second, { kind: "event", eventId: m.source }, [aufbau]),
      ),
    ).toBe("already_present");
    expect(await tasksOf(m.second)).toHaveLength(before);
    // The hand-made one is not there yet and can be imported.
    await importTasks(owner, m.second, { kind: "event", eventId: m.source }, [m.manualId]);
    expect((await tasksOf(m.second)).length).toBe(before + 2);

    // An Einzeltermin started from the market recognises all of the market's items.
    const copy = await createManualEvent(owner, single({ kind: "market", id: m.marketId }));
    const fromTemplate = await previewTaskImport(owner, copy.id, {
      kind: "template",
      templateId: m.marketTemplateId,
    });
    expect(fromTemplate.rows.every((r) => r.present)).toBe(true);
  });

  it("from a template: tasks linked to the item, in a checklist for that template", async () => {
    const m = await marketWithDates();
    const target = await createManualEvent(owner, single({ kind: "empty" }));
    const source = { kind: "template" as const, templateId: m.marketTemplateId };
    const preview = await previewTaskImport(owner, target.id, source);
    expect(preview.rows.map((r) => r.title)).toEqual([
      "Genehmigung beantragen",
      "Plakate",
      "Aufbau",
    ]);
    const keys = preview.rows.filter((r) => r.title !== "Plakate").map((r) => r.key);
    const result = await importTasks(owner, target.id, source, keys);
    expect(result.created).toBe(3);
    const [list] = await db.select().from(checklist).where(eq(checklist.eventId, target.id));
    expect(list?.templateId).toBe(m.marketTemplateId);
    for (const t of await tasksOf(target.id)) {
      expect(t.source).toBe("template");
      expect(t.templateItemId).not.toBeNull();
      expect(t.checklistId).toBe(list?.id);
    }
    const again = await previewTaskImport(owner, target.id, source);
    expect(again.rows.map((r) => [r.title, r.present])).toEqual([
      ["Genehmigung beantragen", true],
      ["Plakate", false],
      ["Aufbau", true],
    ]);
  });

  it("undo cancels the imported tasks nobody touched", async () => {
    const m = await marketWithDates();
    const target = await createManualEvent(owner, single({ kind: "empty" }));
    const source = { kind: "event" as const, eventId: m.source };
    const preview = await previewTaskImport(owner, target.id, source);
    const result = await importTasks(
      owner,
      target.id,
      source,
      preview.rows.map((r) => r.key),
    );
    const touched = (await tasksOf(target.id)).find((t) => t.title === "Genehmigung beantragen");
    await setTaskStatus(owner, touched?.id as string, "in_progress");

    const undone = await undoTaskImport(owner, result.auditId);
    expect(undone).toBe(4);
    const after = await tasksOf(target.id);
    expect(after.filter((t) => t.status !== "cancelled").map((t) => t.title)).toEqual([
      "Genehmigung beantragen",
    ]);
    // A second undo finds nothing left to cancel.
    expect(await undoTaskImport(owner, result.auditId)).toBe(0);
    // Cancelled imports are no longer "schon vorhanden": they can be imported again.
    const again = await previewTaskImport(owner, target.id, source);
    expect(again.rows.find((r) => r.title === "Aufbau")?.present).toBe(false);
  });

  it("brings back a deleted task of the same item instead of making a second one", async () => {
    const m = await marketWithDates();
    const source = { kind: "template" as const, templateId: m.marketTemplateId };
    // "Plakate" was deleted on the first date: importing it again revives that task.
    const deleted = (await tasksOf(m.source)).find((t) => t.title === "Plakate");
    const preview = await previewTaskImport(owner, m.source, source);
    const plakate = preview.rows.find((r) => r.title === "Plakate");
    expect(plakate?.present).toBe(false);
    const result = await importTasks(owner, m.source, source, [plakate?.key as string]);
    expect(result.taskIds).toEqual([deleted?.id]);
    const rows = (await tasksOf(m.source)).filter((t) => t.title === "Plakate");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("todo");
  });

  it("checks permissions, the source and the selection", async () => {
    const m = await marketWithDates();
    const field = await createActor("field", "field@test.local");
    await expect(
      previewTaskImport(field, m.second, { kind: "event", eventId: m.source }),
    ).rejects.toThrow();
    expect(
      await importCode(previewTaskImport(owner, m.source, { kind: "event", eventId: m.source })),
    ).toBe("invalid_source");
    expect(
      await importCode(importTasks(owner, m.second, { kind: "event", eventId: m.source }, [])),
    ).toBe("nothing_chosen");
    expect(
      await importCode(
        importTasks(owner, m.second, { kind: "event", eventId: m.source }, ["nope"]),
      ),
    ).toBe("invalid_selection");
  });
});
