import { readFileSync } from "node:fs";
import { businessDate } from "@marktwerk/core";
import {
  auditLog,
  dutyRole,
  event,
  eventPermit,
  eventPreset,
  permit,
  permitRequirement,
  task,
} from "@marktwerk/db/schema";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createEventsFromPreset } from "@/server/services/events";
import { archivePermit, restorePermit } from "@/server/services/permit-archive";
import { updatePermit } from "@/server/services/permit-edit";
import { linkEventsToPermit, unlinkEventFromPermit } from "@/server/services/permit-event-links";
import {
  rejectPermit,
  restorePermitStatus,
  setPermitStatus,
} from "@/server/services/permit-status";
import { setTaskStatus } from "@/server/services/task-status";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Awaited<ReturnType<typeof createActor>>;

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  await db
    .insert(dutyRole)
    .values({ key: "permits", nameDe: "Genehmigungen", nameEn: "Permits" })
    .returning();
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
      permitType: "market_permit",
      title: "Marktgenehmigung",
      cadence: "per_season",
      leadTimeDays: 120,
      ...patch,
    })
    .returning();
  if (!row) throw new Error("no requirement");
  return row;
}

async function generate(...days: string[]) {
  const created = await createEventsFromPreset(owner, cat.presets.flea.id, days);
  return created.map((c) => c.id);
}

const permitRow = async (id: string) =>
  (await db.select().from(permit).where(eq(permit.id, id)))[0];
const tasksOf = (permitId: string) => db.select().from(task).where(eq(task.permitId, permitId));
const statusOf = async (id: string) =>
  (await db.select({ status: event.status }).from(event).where(eq(event.id, id)))[0]?.status;

/** One per-season permit with its own open "… beantragen" task, covering one date. */
async function newPermit() {
  const req = await requirement();
  const [eventId] = await generate("2027-05-02");
  const [p] = await db.select().from(permit).where(eq(permit.requirementId, req.id));
  if (!p || !eventId) throw new Error("no permit");
  return { permit: p, eventId };
}

class Rollback extends Error {}

/** The statements of migration 0030 after its ALTER TABLE (the data migration), exactly as shipped. */
function dataMigration(): string[] {
  const file = new URL(
    "../../../../packages/db/drizzle/0030_permit_three_statuses.sql",
    import.meta.url,
  );
  return readFileSync(file, "utf8")
    .split("--> statement-breakpoint")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !part.startsWith("ALTER TABLE"));
}

describe("migration 0030: Fehlt · Beantragt · Erteilt", () => {
  it("moves preparing and rejected to not_started, rejected_on from the log, else updated_at (Berlin)", async () => {
    const values = (title: string, status: typeof permit.$inferInsert.status) => ({
      venueId: cat.venue.id,
      category: "city" as const,
      permitType: "other" as const,
      title,
      status,
    });
    const rows = await db
      .insert(permit)
      .values([
        values("Vorbereitet", "preparing"),
        values("Abgelehnt mit Log", "rejected"),
        values("Abgelehnt ohne Log", "rejected"),
        values("Beantragt", "applied"),
        values("Erteilt", "granted"),
      ])
      .returning();
    const id = (title: string) => rows.find((r) => r.title === title)?.id as string;
    // 31.03. 22:30 UTC is already 01.04. in Berlin (summer time); the later entry is an older undo to "applied".
    await db.insert(auditLog).values([
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id("Abgelehnt mit Log"),
        diff: { from: "applied", to: "rejected" },
        at: new Date("2026-02-01T10:00:00Z"),
      },
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id("Abgelehnt mit Log"),
        diff: { from: "applied", to: "rejected" },
        at: new Date("2026-03-31T22:30:00Z"),
      },
      {
        action: "permit.status",
        entityType: "permit",
        entityId: id("Abgelehnt mit Log"),
        diff: { from: "rejected", to: "applied", undo: true },
        at: new Date("2026-03-30T08:00:00Z"),
      },
    ]);
    // 25.10. 23:30 UTC is 26.10. 00:30 in Berlin (winter time again).
    await db
      .update(permit)
      .set({ updatedAt: new Date("2026-10-25T23:30:00Z") })
      .where(eq(permit.id, id("Abgelehnt ohne Log")));

    let after: (typeof permit.$inferSelect)[] = [];
    await db
      .transaction(async (tx) => {
        for (const statement of dataMigration()) await tx.execute(sql.raw(statement));
        after = await tx.select().from(permit);
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });

    const byTitle = Object.fromEntries(after.map((r) => [r.title, [r.status, r.rejectedOn]]));
    expect(byTitle).toEqual({
      Vorbereitet: ["not_started", null],
      "Abgelehnt mit Log": ["not_started", "2026-04-01"],
      "Abgelehnt ohne Log": ["not_started", "2026-10-26"],
      Beantragt: ["applied", null],
      Erteilt: ["granted", null],
    });
    expect(after.filter((r) => r.status === "preparing" || r.status === "rejected")).toEqual([]);
  });
});

describe("Abgelehnt", () => {
  it("sends a filed permit back to Fehlt with rejected_on; applying again clears it", async () => {
    const { permit: p } = await newPermit();
    await expect(rejectPermit(owner, p.id)).rejects.toMatchObject({ code: "invalid_transition" });

    await setPermitStatus(owner, p.id, "applied", { expectedDecisionOn: "2027-01-15" });
    const rejected = await rejectPermit(owner, p.id);
    expect(rejected.previous).toMatchObject({ status: "applied", rejectedOn: null });
    expect(await permitRow(p.id)).toMatchObject({
      status: "not_started",
      rejectedOn: businessDate(),
      appliedAt: null,
      expectedDecisionOn: null,
    });
    const [entry] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "permit.reject"), eq(auditLog.entityId, p.id)));
    expect(entry?.diff).toMatchObject({
      from: "applied",
      to: "not_started",
      rejectedOn: businessDate(),
      expectedDecisionOn: "2027-01-15",
    });

    // Undo writes the filed state back, with its dates.
    await restorePermitStatus(owner, p.id, "not_started");
    expect(await permitRow(p.id)).toMatchObject({
      status: "applied",
      rejectedOn: null,
      appliedAt: businessDate(),
      expectedDecisionOn: "2027-01-15",
    });

    // Rejected again, then applied for again: the hint is gone; undo of that brings it back.
    await rejectPermit(owner, p.id);
    const again = await setPermitStatus(owner, p.id, "applied");
    expect(again.previous.rejectedOn).toBe(businessDate());
    expect(await permitRow(p.id)).toMatchObject({ status: "applied", rejectedOn: null });
    await restorePermitStatus(owner, p.id, "applied");
    expect(await permitRow(p.id)).toMatchObject({
      status: "not_started",
      rejectedOn: businessDate(),
    });
  });

  it("ticking the permit's own task files it again and clears rejected_on", async () => {
    const { permit: p } = await newPermit();
    await db.update(permit).set({ rejectedOn: "2026-11-02" }).where(eq(permit.id, p.id));
    const [own] = await tasksOf(p.id);
    const result = await setTaskStatus(owner, own?.id as string, "done");
    expect(result.permitFiled).toBe(p.title);
    expect(await permitRow(p.id)).toMatchObject({ status: "applied", rejectedOn: null });
  });

  it("never writes a retired value back, not even from an old undo toast", async () => {
    const { permit: p } = await newPermit();
    await setPermitStatus(owner, p.id, "applied");
    // An entry written before 2026-12-01 may name a retired value as the status to go back to.
    await db.insert(auditLog).values({
      actorId: owner.id,
      action: "permit.status",
      entityType: "permit",
      entityId: p.id,
      diff: {
        from: "preparing",
        to: "applied",
        closedTaskIds: [],
        previous: { status: "preparing", appliedAt: null, grantedAt: null },
      },
    });
    await restorePermitStatus(owner, p.id, "applied");
    expect((await permitRow(p.id))?.status).toBe("not_started");
  });
});

describe("AU20: nicht nötig, unlink, archive", () => {
  it("nicht nötig re-runs the auto-confirm of its dates like granted", async () => {
    await requirement({ title: "Sondernutzung", permitType: "other" });
    const { permit: p, eventId } = await newPermit();
    const [other] = await db.select().from(permit).where(ne(permit.id, p.id));
    await setPermitStatus(owner, other?.id as string, "granted");
    expect(await statusOf(eventId)).toBe("planned");
    const moved = await setPermitStatus(owner, p.id, "not_required");
    expect(await statusOf(eventId)).toBe("confirmed");
    const [auto] = (await db.select().from(auditLog).where(eq(auditLog.action, "event.status")))
      .map((a) => a.diff as { auto?: boolean; source?: string })
      .filter((d) => d.auto);
    expect(auto).toMatchObject({ source: "permit_status" });
    // "Doch nötig" leaves the confirmed date as it is (never moved back automatically).
    await restorePermitStatus(owner, p.id, "not_required");
    expect(await statusOf(eventId)).toBe("confirmed");
  });

  it("nicht nötig on every required permit confirms the date (product owner 2026-12-01)", async () => {
    const { permit: p, eventId } = await newPermit();
    expect(await statusOf(eventId)).toBe("planned");
    await setPermitStatus(owner, p.id, "not_required");
    expect(await statusOf(eventId)).toBe("confirmed");
    const [auto] = (await db.select().from(auditLog).where(eq(auditLog.action, "event.status")))
      .map((a) => a.diff as { auto?: boolean; source?: string; reason?: string })
      .filter((d) => d.auto);
    expect(auto).toMatchObject({ source: "permit_status", reason: "keine Genehmigung nötig" });
  });

  it("a date with no permit requirements stays geplant", async () => {
    const [eventId] = await generate("2027-05-02");
    expect(await db.select().from(permit)).toHaveLength(0);
    expect(await statusOf(eventId as string)).toBe("planned");
  });

  it("AU14: a granted permit that ends before the date starts does not confirm it", async () => {
    const { permit: p, eventId } = await newPermit();
    await updatePermit(owner, p.id, { validUntil: "2027-04-30" });
    await setPermitStatus(owner, p.id, "granted");
    expect(await statusOf(eventId)).toBe("planned");
  });

  it("unlinking a permit from a date clears the permit link of that date's tasks; undo restores it", async () => {
    await requirement({ cadence: "per_event", permitType: "no_parking", title: "Halteverbot" });
    const [a, b] = await generate("2027-05-02", "2027-06-06");
    const own = await db
      .select({ id: task.id, eventId: task.eventId, permitId: task.permitId })
      .from(task)
      .where(eq(task.source, "permit"));
    const ofA = own.find((t) => t.eventId === a);
    const ofB = own.find((t) => t.eventId === b);
    if (!ofA?.permitId || !ofB?.permitId) throw new Error("no per-date tasks");
    // Link B's permit to date A as well, then take date A off it again.
    await linkEventsToPermit(owner, ofB.permitId, [a as string]);
    const [templateLike] = await db
      .insert(task)
      .values({ eventId: a, permitId: ofB.permitId, title: "Schilder holen", source: "manual" })
      .returning();
    const removed = await unlinkEventFromPermit(owner, ofB.permitId, a as string);
    expect(removed).toEqual({ removed: true, unlinkedTaskIds: [templateLike?.id] });
    expect(
      (
        await db
          .select()
          .from(task)
          .where(eq(task.id, templateLike?.id as string))
      )[0],
    ).toMatchObject({ permitId: null });
    // B's own task (its own date) keeps the link; A's own permit is untouched.
    expect((await db.select().from(task).where(eq(task.id, ofB.id)))[0]?.permitId).toBe(
      ofB.permitId,
    );
    expect((await db.select().from(task).where(eq(task.id, ofA.id)))[0]?.permitId).toBe(
      ofA.permitId,
    );
    const [entry] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "permit.unlink"), eq(auditLog.entityId, ofB.permitId)));
    expect(entry?.diff).toEqual({ eventId: a, unlinkedTaskIds: [templateLike?.id] });

    // Undo: linked again, the task gets its permit back.
    await linkEventsToPermit(owner, ofB.permitId, [a as string], removed.unlinkedTaskIds);
    expect(
      (
        await db
          .select()
          .from(task)
          .where(eq(task.id, templateLike?.id as string))
      )[0],
    ).toMatchObject({ permitId: ofB.permitId });

    // Taking a per-date permit off its own date unlinks its own task as well.
    const own2 = await unlinkEventFromPermit(owner, ofA.permitId, a as string);
    expect(own2.unlinkedTaskIds).toEqual([ofA.id]);
    const links = await db.select().from(eventPermit).where(eq(eventPermit.permitId, ofA.permitId));
    expect(links).toEqual([]);
  });

  it("archiving a permit cancels its own open tasks; restoring reopens them as they were", async () => {
    const { permit: p } = await newPermit();
    await updatePermit(owner, p.id, { conditions: ["Schilder aufstellen", "Wasser prüfen"] });
    const before = await tasksOf(p.id);
    expect(before).toHaveLength(3);
    const condition = before.find((t) => t.source === "permit_condition");
    await setTaskStatus(owner, condition?.id as string, "in_progress");
    const done = before.find(
      (t) => t.source === "permit_condition" && t.id !== condition?.id,
    ) as (typeof before)[number];
    await setTaskStatus(owner, done.id, "done");

    const archived = await archivePermit(owner, p.id);
    expect(archived.cancelledTaskIds).toHaveLength(2);
    const after = await tasksOf(p.id);
    expect(Object.fromEntries(after.map((t) => [t.id, t.status]))).toEqual(
      Object.fromEntries(before.map((t) => [t.id, t.id === done.id ? "done" : "cancelled"])),
    );
    const [entry] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "permit.archive"), eq(auditLog.entityId, p.id)));
    expect((entry?.diff as { cancelledTasks?: unknown[] } | undefined)?.cancelledTasks).toEqual(
      expect.arrayContaining([
        { id: condition?.id, from: "in_progress" },
        { id: before.find((t) => t.source === "permit")?.id, from: "todo" },
      ]),
    );

    await restorePermit(owner, p.id);
    const restored = await db
      .select({ id: task.id, status: task.status })
      .from(task)
      .where(inArray(task.id, archived.cancelledTaskIds));
    expect(Object.fromEntries(restored.map((t) => [t.id, t.status]))).toEqual({
      [condition?.id as string]: "in_progress",
      [before.find((t) => t.source === "permit")?.id as string]: "todo",
    });
  });
});
