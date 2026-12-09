import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { addDays, businessDate, resolveRelativeDue } from "@marktwerk/core";
import {
  auditLog,
  checklistTemplate,
  event,
  eventType,
  task,
  templateItem,
  templateVersion,
} from "@marktwerk/db/schema";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { listEventTypeOptions } from "@/server/queries/event-form";
import { listEventTemplates, listTypeTemplates } from "@/server/queries/templates";
import { createEventsFromPreset } from "@/server/services/events";
import { createMarket, type MarketInput } from "@/server/services/presets";
import {
  previewTemplatePush,
  pushTemplate,
  TemplatePushError,
} from "@/server/services/template-push";
import {
  addTemplateItem,
  createDraft,
  createMasterTemplate,
  createTypeTemplate,
  deleteTemplateItem,
  promoteTypeTemplate,
  publishDraft,
  setTemplateArchived,
  TemplateInputError,
  updateTemplate,
  updateTemplateItem,
} from "@/server/services/templates";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";
import { baseItem, seedPublishedTemplate } from "../helpers/templates";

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

const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof TemplateInputError || error instanceof TemplatePushError)
      return error.code;
    return error;
  }
};

const market = (patch: Partial<MarketInput> = {}): MarketInput => ({
  name: "Flohmarkt Nippes",
  eventTypeId: cat.type.id,
  venueId: cat.venue.id,
  pricePerMCents: 1500,
  bookingFeeCents: 500,
  rrule: null,
  ...patch,
});

/** The Grundvorlage with three published items: permit (-60), posters (-14), setup (0). */
async function seedMaster() {
  const { id, versionId } = await createMasterTemplate(owner);
  await addTemplateItem(
    owner,
    versionId,
    baseItem({ title: "Genehmigung beantragen", offsetDays: -60 }),
  );
  await addTemplateItem(owner, versionId, baseItem({ title: "Plakate", offsetDays: -14 }));
  await addTemplateItem(
    owner,
    versionId,
    baseItem({ title: "Aufbau", phase: "live", offsetDays: 0 }),
  );
  await publishDraft(owner, versionId, "Erste Fassung");
  return { id, versionId };
}

const templateRow = async (id: string) => {
  const [row] = await db.select().from(checklistTemplate).where(eq(checklistTemplate.id, id));
  return row;
};

const publishedOf = async (templateId: string) => {
  const [row] = await db
    .select()
    .from(templateVersion)
    .where(
      and(eq(templateVersion.templateId, templateId), eq(templateVersion.status, "published")),
    );
  return row;
};

const itemsOf = async (templateId: string) => {
  const version = await publishedOf(templateId);
  return db
    .select()
    .from(templateItem)
    .where(eq(templateItem.versionId, version?.id as string))
    .orderBy(asc(templateItem.sort));
};

const audits = (action: string) => db.select().from(auditLog).where(eq(auditLog.action, action));

/** A new published version of a template, made through the draft workflow. */
async function edit(templateId: string, change: (draftId: string) => Promise<unknown>) {
  const draft = await createDraft(owner, templateId);
  await change(draft.versionId);
  await publishDraft(owner, draft.versionId, null);
}

describe("Typvorlage", () => {
  it("is created as a copy of the Grundvorlage's published version, with its base", async () => {
    const master = await seedMaster();
    const created = await createTypeTemplate(owner, cat.type.id);
    expect(created.items).toBe(3);
    expect(await templateRow(created.id)).toMatchObject({
      name: "Flohmarkt – Aufgaben",
      eventTypeId: cat.type.id,
      typeTemplateForId: cat.type.id,
      syncedFromVersionId: master.versionId,
      isMaster: false,
      ownerPresetId: null,
    });
    expect(await publishedOf(created.id)).toMatchObject({ version: 1, status: "published" });
    expect((await itemsOf(created.id)).map((i) => i.stableKey)).toEqual([
      "genehmigung_beantragen",
      "plakate",
      "aufbau",
    ]);
    const entry = (await audits("template.create")).find((a) => a.entityId === created.id);
    expect(entry?.diff).toMatchObject({
      typeTemplateForId: cat.type.id,
      copiedFromTemplateId: master.id,
      copiedFromVersion: 1,
    });

    const rows = await listTypeTemplates();
    expect(rows).toEqual([
      expect.objectContaining({
        type: expect.objectContaining({ id: cat.type.id }),
        template: expect.objectContaining({ id: created.id, itemCount: 3, markets: 0 }),
      }),
    ]);
  });

  it("allows one live Typvorlage per type and needs a published Grundvorlage", async () => {
    expect(await codeOf(createTypeTemplate(owner, cat.type.id))).toBe("no_master");
    await seedMaster();
    const first = await createTypeTemplate(owner, cat.type.id);
    expect(await codeOf(createTypeTemplate(owner, cat.type.id))).toBe("type_template_exists");
    expect(await codeOf(createTypeTemplate(owner, "nope"))).toBe("invalid_type");
    // The type is fixed.
    expect(
      await codeOf(
        updateTemplate(owner, first.id, { name: "X", description: null, eventTypeId: null }),
      ),
    ).toBe("invalid_type");
    // Archiving frees the type; restoring the old one then clashes.
    await setTemplateArchived(owner, first.id, true);
    await createTypeTemplate(owner, cat.type.id);
    expect(await codeOf(setTemplateArchived(owner, first.id, false))).toBe("type_template_exists");
    const staff = await createActor("staff", "staff@test.local");
    expect(isForbidden(await createTypeTemplate(staff, cat.type.id).catch((e: unknown) => e))).toBe(
      true,
    );
  });

  it("is guarded by the database: unique per type, and at most one level per template", async () => {
    await seedMaster();
    await createTypeTemplate(owner, cat.type.id);
    await expect(
      db.insert(checklistTemplate).values({
        name: "Zweite",
        eventTypeId: cat.type.id,
        typeTemplateForId: cat.type.id,
      }),
    ).rejects.toThrow();
    const [other] = await db
      .insert(eventType)
      .values({
        key: "street_fair",
        nameDe: "Stadtfest",
        nameEn: "Street fair",
        rules: cat.type.rules,
      })
      .returning();
    await expect(
      db.insert(checklistTemplate).values({
        name: "Beides",
        isMaster: true,
        typeTemplateForId: other?.id,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(checklistTemplate).values({
        name: "Markt und Typ",
        ownerPresetId: cat.presets.flea.id,
        typeTemplateForId: other?.id,
      }),
    ).rejects.toThrow();
  });

  it("can be an older per-type template ('Als Typvorlage verwenden')", async () => {
    const old = await seedPublishedTemplate(owner, [baseItem({ title: "Alt" })], {
      name: "Ablauf Flohmarkt",
      eventTypeId: cat.type.id,
    });
    const untyped = await seedPublishedTemplate(owner, [baseItem()], { name: "Ohne Art" });
    expect((await listEventTemplates()).map((t) => [t.name, t.promotable])).toEqual([
      ["Ablauf Flohmarkt", true],
      ["Ohne Art", false],
    ]);
    expect(await codeOf(promoteTypeTemplate(owner, untyped.templateId))).toBe("not_promotable");
    expect(await promoteTypeTemplate(owner, old.templateId)).toEqual({ eventTypeId: cat.type.id });
    expect(await templateRow(old.templateId)).toMatchObject({
      typeTemplateForId: cat.type.id,
      syncedFromVersionId: null,
    });
    expect(await audits("template.promote")).toHaveLength(1);
    // It moved to the Typvorlagen section; another one for the type is refused.
    expect((await listEventTemplates()).map((t) => t.name)).toEqual(["Ohne Art"]);
    const again = await seedPublishedTemplate(owner, [baseItem()], {
      name: "Noch eine",
      eventTypeId: cat.type.id,
    });
    expect(await codeOf(promoteTypeTemplate(owner, again.templateId))).toBe("type_template_exists");
  });
});

describe("createMarket and the template chain", () => {
  it("copies the type's published Typvorlage, else the Grundvorlage", async () => {
    const master = await seedMaster();
    expect((await listEventTypeOptions())[0]?.hasTypeTemplate).toBe(false);
    const before = await createMarket(owner, market({ name: "Vorher" }));
    expect(before.template).toMatchObject({ items: 3, source: "master" });
    expect(await templateRow(before.template?.templateId as string)).toMatchObject({
      syncedFromVersionId: master.versionId,
    });

    const type = await createTypeTemplate(owner, cat.type.id);
    await edit(type.id, (draft) =>
      addTemplateItem(owner, draft, baseItem({ title: "Flohmarkt-Schild", offsetDays: -3 })),
    );
    expect((await listEventTypeOptions())[0]?.hasTypeTemplate).toBe(true);
    const after = await createMarket(owner, market({ name: "Nachher" }));
    expect(after.template).toMatchObject({ items: 4, source: "type_template" });
    const typePublished = await publishedOf(type.id);
    const copy = await templateRow(after.template?.templateId as string);
    expect(copy).toMatchObject({ syncedFromVersionId: typePublished?.id, typeTemplateForId: null });
    expect((await itemsOf(copy?.id as string)).map((i) => i.stableKey)).toContain(
      "flohmarkt_schild",
    );
    const [version] = await db
      .select()
      .from(templateVersion)
      .where(eq(templateVersion.templateId, copy?.id as string));
    expect(version?.changeNote).toBe("Kopie von „Flohmarkt – Aufgaben“ (Version 2)");

    // Archived Typvorlage → back to the Grundvorlage.
    await setTemplateArchived(owner, type.id, true);
    expect((await createMarket(owner, market({ name: "Danach" }))).template?.source).toBe("master");
  });
});

describe("An Märkte weitergeben…", () => {
  /** Grundvorlage → Typvorlage Flohmarkt → two markets copied from it. */
  async function chain() {
    const master = await seedMaster();
    const type = await createTypeTemplate(owner, cat.type.id);
    const nippes = await createMarket(owner, market({ name: "Nippes" }));
    const ehrenfeld = await createMarket(owner, market({ name: "Ehrenfeld" }));
    return {
      master,
      type,
      nippes: nippes.template?.templateId as string,
      nippesPreset: nippes.id,
      ehrenfeld: ehrenfeld.template?.templateId as string,
    };
  }

  it("lists the copies one level down, nothing more", async () => {
    const c = await chain();
    // A market copied straight from the Grundvorlage before the Typvorlage existed would be a master target;
    // these were copied from the Typvorlage.
    const fromMaster = await previewTemplatePush(owner, c.master.id);
    expect(fromMaster.level).toBe("master");
    expect(fromMaster.targets.map((t) => [t.name, t.level, t.upToDate])).toEqual([
      ["Flohmarkt – Aufgaben", "type_template", true],
    ]);
    const fromType = await previewTemplatePush(owner, c.type.id);
    expect(fromType.typeName).toBe("Flohmarkt");
    expect(fromType.targets.map((t) => [t.name, t.level, t.ownerName])).toEqual([
      ["Ehrenfeld – Aufgaben", "market", "Ehrenfeld"],
      ["Nippes – Aufgaben", "market", "Nippes"],
    ]);
    expect(await codeOf(previewTemplatePush(owner, c.nippes))).toBe("not_a_source");
  });

  it("adds, updates, keeps the market's own change, offers removals unticked; moves the base", async () => {
    const c = await chain();
    // The market changes the posters itself.
    await edit(c.nippes, (draft) =>
      updateTemplateItem(
        owner,
        draft,
        "plakate",
        baseItem({ title: "Plakate (Nippes)", offsetDays: -10 }),
      ),
    );
    // The Typvorlage: posters and setup change, the permit goes, a new item comes.
    await edit(c.type.id, async (draft) => {
      await updateTemplateItem(
        owner,
        draft,
        "plakate",
        baseItem({ title: "Plakate", offsetDays: -21 }),
      );
      await updateTemplateItem(
        owner,
        draft,
        "aufbau",
        baseItem({ title: "Aufbau", phase: "live", offsetDays: 0, dueTime: "05:00" }),
      );
      await deleteTemplateItem(owner, draft, "genehmigung_beantragen");
      await addTemplateItem(owner, draft, baseItem({ title: "Schild", offsetDays: -2 }));
    });

    const preview = await previewTemplatePush(owner, c.type.id);
    const nippes = preview.targets.find((t) => t.templateId === c.nippes);
    expect(nippes).toMatchObject({
      baseVersion: 1,
      targetVersion: 2,
      hasDraft: false,
      add: [{ key: "schild", title: "Schild" }],
      update: [{ key: "aufbau", title: "Aufbau", fields: ["dueTime"] }],
      conflict: [{ key: "plakate", title: "Plakate (Nippes)", reason: "changed_both" }],
      remove: [{ key: "genehmigung_beantragen", title: "Genehmigung beantragen", parentKey: null }],
      size: 3,
    });

    // Push to Nippes only, removal not ticked.
    const result = await pushTemplate(
      owner,
      c.type.id,
      [{ templateId: c.nippes, removeKeys: [] }],
      {
        applyToDates: false,
      },
    );
    expect(result).toMatchObject({
      targets: 1,
      added: 1,
      updated: 1,
      removed: 0,
      kept: 1,
      dates: null,
    });
    const items = await itemsOf(c.nippes);
    expect(items.map((i) => [i.stableKey, i.title])).toEqual([
      ["genehmigung_beantragen", "Genehmigung beantragen"],
      ["plakate", "Plakate (Nippes)"],
      ["aufbau", "Aufbau"],
      ["schild", "Schild"],
    ]);
    expect(items.find((i) => i.stableKey === "aufbau")?.dueTime).toBe("05:00:00");
    const version = await publishedOf(c.nippes);
    expect(version).toMatchObject({
      version: 3,
      changeNote: "Aus Typvorlage Flohmarkt v2 übernommen",
    });
    const typeVersion = await publishedOf(c.type.id);
    expect((await templateRow(c.nippes))?.syncedFromVersionId).toBe(typeVersion?.id);
    const [entry] = await audits("template.push");
    expect(entry).toMatchObject({ entityId: c.nippes });
    expect(entry?.diff).toMatchObject({
      sourceVersion: 2,
      version: 3,
      added: ["schild"],
      updated: ["aufbau"],
      removed: [],
      kept: ["plakate"],
    });

    // Ehrenfeld is untouched; Nippes is now up to date (the unticked removal is not offered again).
    expect((await publishedOf(c.ehrenfeld))?.version).toBe(1);
    const again = await previewTemplatePush(owner, c.type.id);
    expect(again.targets.find((t) => t.templateId === c.nippes)).toMatchObject({
      upToDate: true,
      size: 0,
    });
    // Ehrenfeld did not touch the posters: they update there.
    expect(again.targets.find((t) => t.templateId === c.ehrenfeld)?.size).toBe(4);
    expect(
      await codeOf(
        pushTemplate(owner, c.type.id, [{ templateId: c.nippes, removeKeys: [] }], {
          applyToDates: false,
        }),
      ),
    ).toBe("not_applicable");
  });

  it("removes only ticked items, refuses drafts, and does not cascade", async () => {
    const c = await chain();
    await edit(c.master.id, (draft) => deleteTemplateItem(owner, draft, "plakate"));
    // Typvorlage push from the Grundvorlage: removal ticked.
    const preview = await previewTemplatePush(owner, c.master.id);
    expect(preview.targets[0]?.remove.map((r) => r.key)).toEqual(["plakate"]);
    await pushTemplate(owner, c.master.id, [{ templateId: c.type.id, removeKeys: ["plakate"] }], {
      applyToDates: false,
    });
    expect((await itemsOf(c.type.id)).map((i) => i.stableKey)).toEqual([
      "genehmigung_beantragen",
      "aufbau",
    ]);
    expect((await publishedOf(c.type.id))?.changeNote).toBe("Aus der Grundvorlage v2 übernommen");
    // No cascade: the markets still have the posters.
    expect((await itemsOf(c.nippes)).map((i) => i.stableKey)).toContain("plakate");

    // A market with an open draft cannot take a push.
    await createDraft(owner, c.ehrenfeld);
    const fromType = await previewTemplatePush(owner, c.type.id);
    expect(fromType.targets.find((t) => t.templateId === c.ehrenfeld)?.hasDraft).toBe(true);
    expect(
      await codeOf(
        pushTemplate(owner, c.type.id, [{ templateId: c.ehrenfeld, removeKeys: ["plakate"] }], {
          applyToDates: false,
        }),
      ),
    ).toBe("not_applicable");
    expect(await codeOf(pushTemplate(owner, c.type.id, [], { applyToDates: false }))).toBe(
      "no_targets",
    );
    const staff = await createActor("staff", "staff@test.local");
    expect(isForbidden(await previewTemplatePush(staff, c.type.id).catch((e: unknown) => e))).toBe(
      true,
    );
  });

  it("takes the upcoming dates along only when asked", async () => {
    const c = await chain();
    const [soon, later] = await createEventsFromPreset(owner, c.nippesPreset, [
      "2030-05-04",
      "2030-06-01",
    ]);
    await edit(c.type.id, (draft) =>
      addTemplateItem(owner, draft, baseItem({ title: "Schild", offsetDays: -2 })),
    );
    const schild = (eventId: string) =>
      db
        .select()
        .from(task)
        .where(and(eq(task.eventId, eventId), eq(task.templateStableKey, "schild")));

    const result = await pushTemplate(
      owner,
      c.type.id,
      [{ templateId: c.nippes, removeKeys: [] }],
      {
        applyToDates: true,
      },
    );
    expect(result.dates).toMatchObject({ events: 2, added: 2 });
    expect(await schild(soon?.id as string)).toHaveLength(1);
    expect(await schild(later?.id as string)).toHaveLength(1);
    expect(await audits("template.apply")).toHaveLength(2);

    // Without the box the dates stay as they are.
    await edit(c.type.id, (draft) =>
      addTemplateItem(owner, draft, baseItem({ title: "Kasse", offsetDays: -1 })),
    );
    await pushTemplate(owner, c.type.id, [{ templateId: c.nippes, removeKeys: [] }], {
      applyToDates: false,
    });
    const kasse = await db
      .select()
      .from(task)
      .where(and(eq(task.eventId, soon?.id as string), eq(task.templateStableKey, "kasse")));
    expect(kasse).toHaveLength(0);
    const [stillThere] = await db
      .select()
      .from(event)
      .where(eq(event.id, soon?.id as string));
    expect(stillThere).toBeDefined();
  });
  it("creates new tasks of the dates due today when their date has passed, and the preview counts them (UX-D17)", async () => {
    const c = await chain();
    const today = businessDate();
    const [soon, later] = await createEventsFromPreset(owner, c.nippesPreset, [
      addDays(today, 3),
      addDays(today, 40),
    ]);
    await edit(c.type.id, (draft) =>
      addTemplateItem(
        owner,
        draft,
        baseItem({ title: "Schild", offsetDays: -10, dueTime: "07:15" }),
      ),
    );
    const preview = await previewTemplatePush(owner, c.type.id);
    const target = (id: string) => preview.targets.find((x) => x.templateId === id);
    // Only the date 3 days ahead: for the one 40 days ahead T-10 has not passed.
    expect(target(c.nippes)?.dueNowOnDates).toBe(1);
    expect(target(c.ehrenfeld)?.dueNowOnDates).toBe(0);

    const result = await pushTemplate(
      owner,
      c.type.id,
      [{ templateId: c.nippes, removeKeys: [] }],
      {
        applyToDates: true,
      },
    );
    expect(result.dates).toMatchObject({ events: 2, added: 2 });
    const schild = async (eventId: string) => {
      const [row] = await db
        .select()
        .from(task)
        .where(and(eq(task.eventId, eventId), eq(task.templateStableKey, "schild")));
      return row;
    };
    expect((await schild(soon?.id as string))?.dueAt).toEqual(
      resolveRelativeDue(today, 0, "07:15"),
    );
    expect(businessDate((await schild(later?.id as string))?.dueAt as Date)).toBe(
      addDays(today, 30),
    );
  });
});

describe("migration 0029 backfill", () => {
  it("sets the base of old market copies to the master version published when they were made", async () => {
    const master = await seedMaster();
    const old = await createMarket(owner, market({ name: "Alt" }));
    await edit(master.id, (draft) => addTemplateItem(owner, draft, baseItem({ title: "Neu" })));
    const v2 = await publishedOf(master.id);
    const newer = await createMarket(owner, market({ name: "Neu" }));
    const archiv = await seedPublishedTemplate(owner, [baseItem()], { name: "Kopie aus Archiv" });
    // Pretend the copies predate the column: base unknown; an Archiv copy names another source.
    await db.update(checklistTemplate).set({ syncedFromVersionId: null });
    await db
      .update(checklistTemplate)
      .set({ ownerPresetId: cat.presets.festival.id })
      .where(eq(checklistTemplate.id, archiv.templateId));
    await db.insert(auditLog).values({
      action: "template.create",
      entityType: "checklist_template",
      entityId: archiv.templateId,
      diff: { copiedFromTemplateId: old.template?.templateId },
    });
    // A clear timeline: v1 two days ago, the old copy yesterday, v2 and the newer copy now.
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
    await db
      .update(templateVersion)
      .set({ publishedAt: daysAgo(2) })
      .where(eq(templateVersion.id, master.versionId));
    await db
      .update(checklistTemplate)
      .set({ createdAt: daysAgo(1) })
      .where(eq(checklistTemplate.id, old.template?.templateId as string));

    const file = readFileSync(
      fileURLToPath(
        new URL("../../../../packages/db/drizzle/0029_typvorlagen.sql", import.meta.url),
      ),
      "utf8",
    );
    const backfill = file.slice(file.indexOf('UPDATE "app"'), file.indexOf("-- HAND-WRITTEN END"));
    await db.execute(sql.raw(backfill));

    expect((await templateRow(old.template?.templateId as string))?.syncedFromVersionId).toBe(
      master.versionId,
    );
    expect((await templateRow(newer.template?.templateId as string))?.syncedFromVersionId).toBe(
      v2?.id,
    );
    expect((await templateRow(archiv.templateId))?.syncedFromVersionId).toBeNull();
  });
});
