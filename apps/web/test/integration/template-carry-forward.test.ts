import { auditLog, checklist, task, templateItem, templateVersion } from "@marktwerk/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createEventsFromPreset } from "@/server/services/events";
import { createTask, updateTask } from "@/server/services/task-edit";
import { setTaskStatus } from "@/server/services/task-status";
import { deleteTask } from "@/server/services/task-undo";
import {
  CarryForwardError,
  carryTaskChangeForward,
  previousDateChanges,
  undoCarryForward,
} from "@/server/services/template-carry-forward";
import { createDraft } from "@/server/services/templates";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";
import { flohmarktItems, seedPublishedTemplate } from "../helpers/templates";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Awaited<ReturnType<typeof createActor>>;
let templateId: string;
let e1: string; // 13.03.2027
let e2: string; // 10.04.2027
let e3: string; // 08.05.2027

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  ({ templateId } = await seedPublishedTemplate(owner, flohmarktItems(cat), {
    presetIds: [cat.presets.flea.id],
  }));
  const created = await createEventsFromPreset(owner, cat.presets.flea.id, [
    "2027-03-13",
    "2027-04-10",
    "2027-05-08",
  ]);
  [e1, e2, e3] = created.map((c) => c.id) as [string, string, string];
});

afterAll(async () => {
  await db.$client.end();
});

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof CarryForwardError) return error.code;
    if (String((error as { digest?: unknown })?.digest ?? "").includes("403")) return "forbidden";
    throw error;
  }
};

const taskOf = async (eventId: string, key: string) => {
  const [row] = await db
    .select()
    .from(task)
    .where(and(eq(task.eventId, eventId), eq(task.templateStableKey, key)));
  return row;
};

const versionsOf = () =>
  db
    .select()
    .from(templateVersion)
    .where(eq(templateVersion.templateId, templateId))
    .orderBy(asc(templateVersion.version));

const publishedItems = async () => {
  const [published] = (await versionsOf()).filter((v) => v.status === "published");
  if (!published) throw new Error("no published version");
  return db
    .select()
    .from(templateItem)
    .where(eq(templateItem.versionId, published.id))
    .orderBy(asc(templateItem.sort));
};

describe("carryTaskChangeForward: an edited task", () => {
  it("publishes version n+1 with the change note and applies it to the later dates only", async () => {
    const on2 = await taskOf(e2, "plakate_aufhaengen");
    await updateTask(owner, on2?.id ?? "", { title: "Plakate früh aufhängen" });
    const result = await carryTaskChangeForward(owner, on2?.id ?? "", "upsert");
    expect(result).toMatchObject({ changed: true, version: 2, dates: 1, updated: 1, created: 0 });

    const versions = await versionsOf();
    expect(versions.map((v) => [v.version, v.status])).toEqual([
      [1, "retired"],
      [2, "published"],
    ]);
    expect(versions[1]?.changeNote).toBe("Vom Termin 10.04. übernommen: Plakate früh aufhängen");
    const item = (await publishedItems()).find((i) => i.stableKey === "plakate_aufhaengen");
    expect(item).toMatchObject({
      title: "Plakate früh aufhängen",
      dayMode: "business",
      offsetDays: -14,
    });

    // The later date takes it over, the earlier one does not.
    expect((await taskOf(e3, "plakate_aufhaengen"))?.title).toBe("Plakate früh aufhängen");
    expect((await taskOf(e1, "plakate_aufhaengen"))?.title).toBe("Plakate aufhängen");
    // The source task now stands for the item again.
    const source = await taskOf(e2, "plakate_aufhaengen");
    expect(source).toMatchObject({ customized: false, templateItemId: item?.id });

    const [entry] = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "template.carry_forward"));
    expect(entry?.entityId).toBe(on2?.id);
    expect(entry?.diff).toMatchObject({
      kind: "upsert",
      key: "plakate_aufhaengen",
      changes: ["title"],
      version: { from: 1, to: 2 },
      later: [{ eventId: e3, updated: [{ id: (await taskOf(e3, "plakate_aufhaengen"))?.id }] }],
    });
  });

  it("turns a hand-set due date into an offset from the event day", async () => {
    const on1 = await taskOf(e1, "aufbau");
    // Event day 13.03.2027; moved by hand to 06.03.2027.
    await updateTask(owner, on1?.id ?? "", { dueOn: "2027-03-06" });
    await carryTaskChangeForward(owner, on1?.id ?? "", "upsert");
    const item = (await publishedItems()).find((i) => i.stableKey === "aufbau");
    expect(item).toMatchObject({ anchorKey: "event_day", offsetDays: -7, dayMode: "calendar" });
    const on2 = await taskOf(e2, "aufbau");
    expect(on2?.dueAt?.toISOString().slice(0, 10)).toBe("2027-04-03");
  });

  it("leaves done and customised tasks on later dates alone", async () => {
    const on3 = await taskOf(e3, "aufbau");
    await setTaskStatus(owner, on3?.id ?? "", "done");
    const on2 = await taskOf(e2, "abrechnung");
    await updateTask(owner, on2?.id ?? "", { description: "eigene Notiz" });
    const on1Aufbau = await taskOf(e1, "aufbau");
    const on1Abrechnung = await taskOf(e1, "abrechnung");
    await updateTask(owner, on1Aufbau?.id ?? "", { title: "Aufbau (neu)" });
    await updateTask(owner, on1Abrechnung?.id ?? "", { title: "Abrechnung (neu)" });
    await carryTaskChangeForward(owner, on1Aufbau?.id ?? "", "upsert");
    await carryTaskChangeForward(owner, on1Abrechnung?.id ?? "", "upsert");

    expect(await taskOf(e3, "aufbau")).toMatchObject({ title: "Aufbau", status: "done" });
    expect((await taskOf(e2, "aufbau"))?.title).toBe("Aufbau (neu)");
    expect((await taskOf(e2, "abrechnung"))?.title).toBe("Abrechnung");
    expect((await taskOf(e3, "abrechnung"))?.title).toBe("Abrechnung (neu)");
    expect((await versionsOf()).at(-1)?.version).toBe(3);
  });

  it("applies the same change to an open draft, which stays the newest version", async () => {
    const draft = await createDraft(owner, templateId);
    const on1 = await taskOf(e1, "plakate_aufhaengen");
    await updateTask(owner, on1?.id ?? "", { title: "Plakate drucken lassen" });
    await carryTaskChangeForward(owner, on1?.id ?? "", "upsert");
    const versions = await versionsOf();
    expect(versions.map((v) => [v.version, v.status])).toEqual([
      [1, "retired"],
      [2, "published"],
      [3, "draft"],
    ]);
    expect(versions[2]?.id).toBe(draft.versionId);
    const [drafted] = await db
      .select()
      .from(templateItem)
      .where(
        and(
          eq(templateItem.versionId, draft.versionId),
          eq(templateItem.stableKey, "plakate_aufhaengen"),
        ),
      );
    expect(drafted?.title).toBe("Plakate drucken lassen");
  });
});

describe("carryTaskChangeForward: a manual task", () => {
  it("becomes a new item with a new key, linked to the task, and reaches the later dates with its subtasks", async () => {
    const { id } = await createTask(owner, {
      title: "Kaffee bestellen",
      eventId: e1,
      dueOn: "2027-03-10",
      category: "office",
    });
    await createTask(owner, { title: "Milch", parentId: id });
    const result = await carryTaskChangeForward(owner, id, "upsert");
    expect(result).toMatchObject({ version: 2, dates: 2, created: 4 });

    const items = await publishedItems();
    const coffee = items.find((i) => i.title === "Kaffee bestellen");
    expect(coffee).toMatchObject({
      stableKey: "kaffee_bestellen",
      anchorKey: "event_day",
      offsetDays: -3,
      category: "office",
      phase: "pre",
    });
    expect(items.find((i) => i.title === "Milch")).toMatchObject({
      parentKey: "kaffee_bestellen",
      ownDue: false,
    });

    const [source] = await db.select().from(task).where(eq(task.id, id));
    const [list] = await db
      .select()
      .from(checklist)
      .where(and(eq(checklist.eventId, e1), eq(checklist.templateId, templateId)));
    expect(source).toMatchObject({
      templateStableKey: "kaffee_bestellen",
      templateItemId: coffee?.id,
      checklistId: list?.id,
      source: "manual",
    });
    const on3 = await taskOf(e3, "kaffee_bestellen");
    expect(on3?.dueAt?.toISOString().slice(0, 10)).toBe("2027-05-05");
    const children = await db
      .select()
      .from(task)
      .where(eq(task.parentTaskId, on3?.id ?? ""));
    expect(children.map((c) => c.title)).toEqual(["Milch"]);
  });

  it("undo reverts the template as a new version, deletes the created tasks and unlinks the task", async () => {
    const { id } = await createTask(owner, { title: "Kaffee bestellen", eventId: e1 });
    const result = await carryTaskChangeForward(owner, id, "upsert");
    // Someone works on one of the new tasks meanwhile: it stays.
    const worked = await taskOf(e3, "kaffee_bestellen");
    await setTaskStatus(owner, worked?.id ?? "", "in_progress");

    await undoCarryForward(owner, result.auditId ?? "");
    const versions = await versionsOf();
    expect(versions.map((v) => [v.version, v.status])).toEqual([
      [1, "retired"],
      [2, "retired"],
      [3, "published"],
    ]);
    expect(versions[2]?.changeNote).toBe(
      "Rückgängig: Vom Termin 13.03. übernommen: Kaffee bestellen",
    );
    expect((await publishedItems()).map((i) => i.stableKey)).not.toContain("kaffee_bestellen");
    expect(await taskOf(e2, "kaffee_bestellen")).toBeUndefined();
    expect(await taskOf(e3, "kaffee_bestellen")).toBeDefined();
    const [source] = await db.select().from(task).where(eq(task.id, id));
    expect(source).toMatchObject({
      templateStableKey: null,
      templateItemId: null,
      checklistId: null,
    });

    expect(await codeOf(undoCarryForward(owner, result.auditId ?? ""))).toBe("not_undoable");
  });

  it("undo puts the open draft's rows back as they were", async () => {
    const draft = await createDraft(owner, templateId);
    const { id } = await createTask(owner, { title: "Kaffee bestellen", eventId: e1 });
    const on1 = await taskOf(e1, "aufbau");
    await updateTask(owner, on1?.id ?? "", { title: "Aufbau früh" });
    const added = await carryTaskChangeForward(owner, id, "upsert");
    const edited = await carryTaskChangeForward(owner, on1?.id ?? "", "upsert");
    const draftRows = () =>
      db
        .select()
        .from(templateItem)
        .where(eq(templateItem.versionId, draft.versionId))
        .orderBy(asc(templateItem.sort));
    expect((await draftRows()).map((r) => r.title)).toEqual(
      expect.arrayContaining(["Kaffee bestellen", "Aufbau früh"]),
    );
    // Only the newest one can be undone: the older one's version is no longer the published one.
    expect(await codeOf(undoCarryForward(owner, added.auditId ?? ""))).toBe("not_undoable");
    await undoCarryForward(owner, edited.auditId ?? "");
    const rows = await draftRows();
    expect(rows.find((r) => r.stableKey === "aufbau")?.title).toBe("Aufbau");
    expect(rows.map((r) => r.title)).toContain("Kaffee bestellen");
    expect((await versionsOf()).at(-1)).toMatchObject({ id: draft.versionId, status: "draft" });
  });

  it("undo puts updated tasks of later dates back", async () => {
    const on1 = await taskOf(e1, "aufbau");
    await updateTask(owner, on1?.id ?? "", { title: "Aufbau früh" });
    const result = await carryTaskChangeForward(owner, on1?.id ?? "", "upsert");
    expect((await taskOf(e2, "aufbau"))?.title).toBe("Aufbau früh");
    await undoCarryForward(owner, result.auditId ?? "");
    expect((await taskOf(e2, "aufbau"))?.title).toBe("Aufbau");
    expect(await taskOf(e1, "aufbau")).toMatchObject({ title: "Aufbau früh", customized: true });
  });
});

describe("carryTaskChangeForward: a deleted task", () => {
  it("removes the item and cancels its open, untouched tasks on later dates", async () => {
    const on2 = await taskOf(e2, "aufbau");
    await deleteTask(owner, on2?.id ?? "");
    const result = await carryTaskChangeForward(owner, on2?.id ?? "", "remove");
    expect(result).toMatchObject({ version: 2, cancelled: 1 });
    expect((await publishedItems()).map((i) => i.stableKey)).not.toContain("aufbau");
    expect((await taskOf(e3, "aufbau"))?.status).toBe("cancelled");
    expect((await taskOf(e1, "aufbau"))?.status).toBe("todo");
    expect((await versionsOf()).at(-1)?.changeNote).toBe(
      "Vom Termin 10.04. übernommen: Aufbau (entfernt)",
    );

    await undoCarryForward(owner, result.auditId ?? "");
    expect((await taskOf(e3, "aufbau"))?.status).toBe("todo");
    expect((await publishedItems()).map((i) => i.stableKey)).toContain("aufbau");
  });

  it("refuses a remove of a task that is not deleted or not in the template", async () => {
    const on2 = await taskOf(e2, "aufbau");
    expect(await codeOf(carryTaskChangeForward(owner, on2?.id ?? "", "remove"))).toBe(
      "invalid_state",
    );
    const { id } = await createTask(owner, { title: "Einmalig", eventId: e2 });
    await deleteTask(owner, id);
    expect(await codeOf(carryTaskChangeForward(owner, id, "remove"))).toBe("not_in_template");
  });
});

describe("carryTaskChangeForward: who and where", () => {
  it("needs template:write", async () => {
    const staff = await createActor("staff");
    const on1 = await taskOf(e1, "aufbau");
    expect(await codeOf(carryTaskChangeForward(staff, on1?.id ?? "", "upsert"))).toBe("forbidden");
  });

  it("refuses tasks of an Einzeltermin and subtasks", async () => {
    const { id } = await createTask(owner, { title: "Ohne Markt" });
    expect(await codeOf(carryTaskChangeForward(owner, id, "upsert"))).toBe("no_market");
    const parent = await taskOf(e1, "aufbau");
    const child = await createTask(owner, { title: "Kind", parentId: parent?.id ?? "" });
    expect(await codeOf(carryTaskChangeForward(owner, child.id, "upsert"))).toBe("subtask");
  });

  it("does nothing when the template and the later dates have it already", async () => {
    const on1 = await taskOf(e1, "aufbau");
    const result = await carryTaskChangeForward(owner, on1?.id ?? "", "upsert");
    expect(result).toMatchObject({ changed: false, auditId: null });
    expect(await versionsOf()).toHaveLength(1);
  });
});

describe("catch-up in Markt planen", () => {
  async function divergeOn3() {
    const manual = await createTask(owner, { title: "Kaffee bestellen", eventId: e3 });
    const edited = await taskOf(e3, "plakate_aufhaengen");
    await updateTask(owner, edited?.id ?? "", { title: "Plakate groß aufhängen" });
    const removed = await taskOf(e3, "abrechnung");
    await deleteTask(owner, removed?.id ?? "");
    return { manual: manual.id, edited: edited?.id ?? "", removed: removed?.id ?? "" };
  }

  it("lists the previous date's changes that are not in the template", async () => {
    const ids = await divergeOn3();
    const catchUp = await previousDateChanges(owner, cat.presets.flea.id, "2027-06-12");
    expect(catchUp?.eventId).toBe(e3);
    expect(catchUp?.rows.map((r) => [r.kind, r.taskId])).toEqual(
      expect.arrayContaining([
        ["added", ids.manual],
        ["edited", ids.edited],
        ["removed", ids.removed],
      ]),
    );
    expect(catchUp?.rows).toHaveLength(3);
    // Dates before e3 look at e2, which has no changes.
    expect((await previousDateChanges(owner, cat.presets.flea.id, "2027-05-01"))?.rows).toEqual([]);
    // Not for people who can't change templates.
    expect(
      await previousDateChanges(await createActor("staff"), cat.presets.flea.id, "2027-06-12"),
    ).toBeNull();
  });

  it("carries the ticked changes before the new date is made; unticked ones stay out", async () => {
    const ids = await divergeOn3();
    const [fresh] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2027-06-12"], {
      carry: [
        { taskId: ids.manual, kind: "upsert" },
        { taskId: ids.removed, kind: "remove" },
      ],
    });
    const freshTasks = await db
      .select()
      .from(task)
      .where(eq(task.eventId, fresh?.id ?? ""));
    const titles = freshTasks.map((t) => t.title);
    expect(titles).toContain("Kaffee bestellen");
    expect(titles).not.toContain("Abrechnung");
    expect(titles).toContain("Plakate aufhängen");
    expect(titles).not.toContain("Plakate groß aufhängen");
    // The carried ones are no longer listed; the unticked one is, while e3 stays the previous date.
    const catchUp = await previousDateChanges(owner, cat.presets.flea.id, "2027-06-12");
    expect(catchUp?.rows.map((r) => r.taskId)).toEqual([ids.edited]);
  });

  it("refuses a pick from another market", async () => {
    const other = await createEventsFromPreset(owner, cat.presets.festival.id, ["2027-07-03"]);
    const { id } = await createTask(owner, { title: "Fremd", eventId: other[0]?.id ?? "" });
    expect(
      await codeOf(
        createEventsFromPreset(owner, cat.presets.flea.id, ["2027-06-12"], {
          carry: [{ taskId: id, kind: "upsert" }],
        }),
      ),
    ).toBe("wrong_market");
  });
});
