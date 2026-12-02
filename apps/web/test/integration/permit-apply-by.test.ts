import { readFileSync } from "node:fs";
import { permitApplyDueAt } from "@marktwerk/core";
import {
  auditLog,
  dutyRole,
  eventPreset,
  permit,
  permitRequirement,
  task,
} from "@marktwerk/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { moveEvent, previewEventMove } from "@/server/services/event-details";
import { createEventsFromPreset } from "@/server/services/events";
import { createPermit, updatePermit } from "@/server/services/permit-edit";
import { setPermitStatus } from "@/server/services/permit-status";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Awaited<ReturnType<typeof createActor>>;

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  await db.insert(dutyRole).values({ key: "permits", nameDe: "Genehmigungen", nameEn: "Permits" });
  await db
    .update(eventPreset)
    .set({ defaultDuties: { permits: cat.staff.anna.id } })
    .where(eq(eventPreset.id, cat.presets.flea.id));
});

afterAll(async () => {
  await db.$client.end();
});

async function requirement(patch: Partial<typeof permitRequirement.$inferInsert> = {}) {
  const [row] = await db
    .insert(permitRequirement)
    .values({
      venueId: cat.venue.id,
      category: "city",
      permitType: "no_parking",
      title: "Halteverbot",
      cadence: "per_event",
      leadTimeDays: 14,
      ...patch,
    })
    .returning();
  if (!row) throw new Error("no requirement");
  return row;
}

async function generate(...days: string[]) {
  const created = await createEventsFromPreset(owner, cat.presets.flea.id, days);
  return created.map((c) => c.id as string);
}

const permitOf = async (requirementId: string) =>
  (await db.select().from(permit).where(eq(permit.requirementId, requirementId)))[0];
const ownTask = async (permitId: string) =>
  (
    await db
      .select()
      .from(task)
      .where(and(eq(task.permitId, permitId), eq(task.source, "permit")))
  )[0];

describe("UX-D3: moving a Termin moves 'Antrag bis'", () => {
  it("a per-date permit and its task follow the date; the preview lists it; undo restores both", async () => {
    const req = await requirement();
    const [id] = await generate("2027-05-02");
    const p = await permitOf(req.id);
    expect(p?.applyBy).toBe("2027-04-18");

    const preview = await previewEventMove(owner, id as string, "2027-05-09");
    expect(preview.permitsMoving).toEqual([
      { id: p?.id, title: p?.title, from: "2027-04-18", to: "2027-04-25" },
    ]);
    expect(preview.permitsKept).toEqual([]);

    const moved = await moveEvent(owner, id as string, "2027-05-09", "2027-05-02");
    expect(moved.permitsShifted).toBe(1);
    expect((await permitOf(req.id))?.applyBy).toBe("2027-04-25");
    expect((await ownTask(p?.id as string))?.dueAt?.toISOString()).toBe(
      permitApplyDueAt("2027-04-25").toISOString(),
    );
    const [entry] = await db
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(eq(auditLog.action, "event.move"));
    expect((entry?.diff as { permits?: unknown[] } | undefined)?.permits).toMatchObject([
      { id: p?.id, from: "2027-04-18", to: "2027-04-25", tasks: [{ id: expect.any(String) }] },
    ]);

    const undone = await moveEvent(owner, id as string, "2027-05-02", "2027-05-09", { undo: true });
    expect(undone.permitsShifted).toBe(1);
    expect((await permitOf(req.id))?.applyBy).toBe("2027-04-18");
    expect((await ownTask(p?.id as string))?.dueAt?.toISOString()).toBe(
      permitApplyDueAt("2027-04-18").toISOString(),
    );
  });

  it("a hand-set 'Antrag bis' stays and is named in the preview; its undo removes the mark again", async () => {
    const req = await requirement();
    const [id] = await generate("2027-05-02");
    const p = (await permitOf(req.id)) as typeof permit.$inferSelect;
    expect(p.applyByOverridden).toBe(false);
    const edit = await updatePermit(owner, p.id, { applyBy: "2027-04-10" });
    expect((await permitOf(req.id))?.applyByOverridden).toBe(true);

    const preview = await previewEventMove(owner, id as string, "2027-05-09");
    expect(preview.permitsMoving).toEqual([]);
    expect(preview.permitsKept).toEqual([{ id: p.id, title: p.title, applyBy: "2027-04-10" }]);
    await moveEvent(owner, id as string, "2027-05-09", "2027-05-02");
    expect((await permitOf(req.id))?.applyBy).toBe("2027-04-10");

    // Undo of the hand edit: the date and the mark go back; the next move moves it again.
    await updatePermit(owner, p.id, edit.previous, { undo: true });
    expect(await permitOf(req.id)).toMatchObject({
      applyBy: "2027-04-18",
      applyByOverridden: false,
    });
    await moveEvent(owner, id as string, "2027-05-16", "2027-05-09");
    expect((await permitOf(req.id))?.applyBy).toBe("2027-05-02");
  });

  it("leaves filed permits and hand-made ones without a rule alone", async () => {
    const req = await requirement();
    const [id] = await generate("2027-05-02");
    const p = (await permitOf(req.id)) as typeof permit.$inferSelect;
    await setPermitStatus(owner, p.id, "applied");
    const own = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Sonderfall",
      season: 2027,
      applyBy: "2027-03-01",
      eventId: id,
    });
    const preview = await previewEventMove(owner, id as string, "2027-05-09");
    expect(preview.permitsMoving).toEqual([]);
    expect(preview.permitsKept.map((k) => k.id)).toEqual([own.id]);
    await moveEvent(owner, id as string, "2027-05-09", "2027-05-02");
    expect((await permitOf(req.id))?.applyBy).toBe("2027-04-18");
    expect((await db.select().from(permit).where(eq(permit.id, own.id)))[0]?.applyBy).toBe(
      "2027-03-01",
    );
  });

  describe("a permit covering several dates", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("keeps its calendar deadline before the season starts", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-26T10:00:00+01:00"));
      const req = await requirement({
        cadence: "per_season",
        permitType: "market_permit",
        title: "Marktgenehmigung",
        leadTimeDays: 120,
      });
      const [first] = await generate("2027-05-02", "2027-06-06");
      expect((await permitOf(req.id))?.applyBy).toBe("2026-11-01");
      const preview = await previewEventMove(owner, first as string, "2027-05-09");
      expect(preview.permitsMoving).toEqual([]);
      await moveEvent(owner, first as string, "2027-05-09", "2027-05-02");
      expect((await permitOf(req.id))?.applyBy).toBe("2026-11-01");
    });

    it("in the season only follows when its earliest date moves", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-03-10T10:00:00+01:00"));
      const req = await requirement({
        cadence: "per_season",
        permitType: "market_permit",
        title: "Marktgenehmigung",
        leadTimeDays: 120,
      });
      const [first, second] = await generate("2027-05-02", "2027-06-06");
      expect((await permitOf(req.id))?.applyBy).toBe("2027-01-02");
      // The later date moves: nothing changes.
      await moveEvent(owner, second as string, "2027-06-13", "2027-06-06");
      expect((await permitOf(req.id))?.applyBy).toBe("2027-01-02");
      // The earliest moves by a week: the deadline follows by a week.
      expect(
        (await previewEventMove(owner, first as string, "2027-05-09")).permitsMoving.map((m) => [
          m.from,
          m.to,
        ]),
      ).toEqual([["2027-01-02", "2027-01-09"]]);
      await moveEvent(owner, first as string, "2027-05-09", "2027-05-02");
      expect((await permitOf(req.id))?.applyBy).toBe("2027-01-09");
    });
  });
});

describe("AU19: permit tasks", () => {
  it("createPermit gives its task the system's shape; a date set later makes the task; clearing it clears the due date", async () => {
    const withDate = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Lärmschutz",
      season: 2027,
      applyBy: "2027-03-01",
    });
    expect(await ownTask(withDate.id)).toMatchObject({
      title: "Lärmschutz beantragen",
      priority: "normal",
      category: "permits",
      phase: "pre",
      eventId: null,
    });

    const later = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Plakate",
      season: 2027,
      applyBy: null,
    });
    expect(await ownTask(later.id)).toBeUndefined();
    await updatePermit(owner, later.id, { applyBy: "2027-02-15" });
    const created = await ownTask(later.id);
    expect(created).toMatchObject({ title: "Plakate beantragen", status: "todo" });
    expect(created?.dueAt?.toISOString()).toBe(permitApplyDueAt("2027-02-15").toISOString());
    // Set again: no second task.
    await updatePermit(owner, later.id, { applyBy: "2027-02-20" });
    expect(
      await db
        .select()
        .from(task)
        .where(and(eq(task.permitId, later.id), eq(task.source, "permit"))),
    ).toHaveLength(1);

    await updatePermit(owner, later.id, { applyBy: null });
    expect((await ownTask(later.id))?.dueAt).toBeNull();
  });

  it("a filed permit gets no new task when its date is set", async () => {
    const p = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Schon beantragt",
      season: 2027,
      applyBy: null,
    });
    await setPermitStatus(owner, p.id, "applied");
    await updatePermit(owner, p.id, { applyBy: "2027-02-15" });
    expect(await ownTask(p.id)).toBeUndefined();
  });

  it("the undo of a removed Auflage reopens its task", async () => {
    const p = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Mit Auflagen",
      season: 2027,
      applyBy: null,
    });
    await updatePermit(owner, p.id, { conditions: ["Schilder aufstellen", "Wasser prüfen"] });
    const removed = await updatePermit(owner, p.id, { conditions: ["Wasser prüfen"] });
    const conditionTasks = () =>
      db
        .select({ title: task.title, status: task.status })
        .from(task)
        .where(and(eq(task.permitId, p.id), eq(task.source, "permit_condition")))
        .orderBy(task.title);
    expect(await conditionTasks()).toEqual([
      { title: "Schilder aufstellen", status: "cancelled" },
      { title: "Wasser prüfen", status: "todo" },
    ]);
    await updatePermit(owner, p.id, removed.previous, { undo: true });
    expect(await conditionTasks()).toEqual([
      { title: "Schilder aufstellen", status: "todo" },
      { title: "Wasser prüfen", status: "todo" },
    ]);
  });
});

class Rollback extends Error {}

describe("migration 0031: hand-set apply-by dates", () => {
  it("marks the permits whose apply-by somebody edited", async () => {
    const rows = await db
      .insert(permit)
      .values(
        ["Bearbeitet", "Anderes Feld", "Nie"].map((title) => ({
          venueId: cat.venue.id,
          category: "city" as const,
          permitType: "other" as const,
          title,
        })),
      )
      .returning();
    const id = (title: string) => rows.find((r) => r.title === title)?.id as string;
    await db.insert(auditLog).values([
      {
        action: "permit.update",
        entityType: "permit",
        entityId: id("Bearbeitet"),
        diff: { changes: { applyBy: { from: "2027-01-01", to: "2027-02-01" } } },
      },
      {
        action: "permit.update",
        entityType: "permit",
        entityId: id("Anderes Feld"),
        diff: { changes: { notes: { from: null, to: "x" } } },
      },
    ]);
    const file = new URL(
      "../../../../packages/db/drizzle/0031_permit_apply_by_overridden.sql",
      import.meta.url,
    );
    const statements = readFileSync(file, "utf8")
      .split("--> statement-breakpoint")
      .map((part) => part.trim())
      .filter((part) => part !== "" && !part.startsWith("ALTER TABLE"));
    let after: (typeof permit.$inferSelect)[] = [];
    await db
      .transaction(async (tx) => {
        for (const statement of statements) await tx.execute(sql.raw(statement));
        after = await tx.select().from(permit);
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });
    expect(Object.fromEntries(after.map((r) => [r.title, r.applyByOverridden]))).toEqual({
      Bearbeitet: true,
      "Anderes Feld": false,
      Nie: false,
    });
  });
});
