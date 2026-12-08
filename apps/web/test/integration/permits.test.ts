import { addDays, businessDate } from "@marktwerk/core";
import {
  auditLog,
  dutyRole,
  event,
  eventPermit,
  eventPreset,
  eventType,
  notification,
  permit,
  permitRequirement,
  task,
  venue,
} from "@marktwerk/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { getTaskDetail } from "@/server/queries/tasks";
import { changeEventStatus } from "@/server/services/event-lifecycle";
import { createEventsFromPreset, undoGeneratedEvents } from "@/server/services/events";
import { archivePermit, restorePermit } from "@/server/services/permit-archive";
import { createPermit, updatePermit } from "@/server/services/permit-edit";
import {
  linkEventsToPermit,
  setEventPermitRequired,
  unlinkEventFromPermit,
} from "@/server/services/permit-event-links";
import { fillLogbookForEvents } from "@/server/services/permit-logbook";
import { restoreRequirement } from "@/server/services/permit-requirements";
import {
  reinstatePermit,
  restorePermitStatus,
  setPermitStatus,
} from "@/server/services/permit-status";
import { PermitInputError } from "@/server/services/permits";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Awaited<ReturnType<typeof createActor>>;
let permitsRoleId: string;

const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  const [role] = await db
    .insert(dutyRole)
    .values({ key: "permits", nameDe: "Genehmigungen", nameEn: "Permits" })
    .returning();
  if (!role) throw new Error("no role");
  permitsRoleId = role.id;
  // The "permits" holder of every event made from the flea preset is Anna.
  await db
    .update(eventPreset)
    .set({ defaultDuties: { permits: cat.staff.anna.id } })
    .where(eq(eventPreset.id, cat.presets.flea.id));
});

afterAll(async () => {
  await db.$client.end();
});

type Requirement = typeof permitRequirement.$inferInsert;

async function requirement(patch: Partial<Requirement> = {}) {
  const [row] = await db
    .insert(permitRequirement)
    .values({
      venueId: cat.venue.id,
      category: "city",
      permitType: "market_permit",
      title: "Marktgenehmigung",
      cadence: "per_season",
      leadTimeDays: 120,
      submissionWindowStartMd: "10-01",
      submissionWindowEndMd: "11-30",
      expectedDecisionMd: "01-15",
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

describe("logbook fill on event creation", () => {
  // A season permit's apply-by depends on whether its season has started (core `fillApplyBy`): fix the day.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T10:00:00+01:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates one season permit for several events, with apply-by from the window, a task and links", async () => {
    const req = await requirement();
    const ids = await generate("2027-05-02", "2027-06-06");

    const permits = await db.select().from(permit);
    expect(permits).toHaveLength(1);
    expect(permits[0]).toMatchObject({
      requirementId: req.id,
      venueId: cat.venue.id,
      season: 2027,
      category: "city",
      permitType: "market_permit",
      // One permit per Ort and season, named after the requirement (ADR 0024), also where two markets share the Ort.
      title: "Marktgenehmigung",
      status: "not_started",
      // 120 days before 02.05.2027 is 02.01.2027: the city collected applications until 30.11.2026.
      applyBy: "2026-11-30",
      expectedDecisionOn: "2027-01-15",
      responsibleStaffMemberId: cat.staff.anna.id,
    });

    const links = await db.select().from(eventPermit);
    expect(links.map((l) => l.eventId).sort()).toEqual([...ids].sort());
    expect(links.every((l) => l.required)).toBe(true);

    const tasks = await db.select().from(task);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      permitId: permits[0]?.id,
      eventId: null,
      source: "permit",
      category: "permits",
      title: "Marktgenehmigung beantragen",
      assigneeId: cat.staff.anna.id,
      dutyRoleId: permitsRoleId,
      status: "todo",
    });
    expect(tasks[0]?.dueAt?.toISOString()).toBe("2026-11-30T22:59:00.000Z");
    const entries = await db.select().from(auditLog).where(eq(auditLog.action, "permit.create"));
    expect(entries).toHaveLength(1);
  });

  it("AU15: a window open on the season start gives the day before it minus the lead time, in the season's year", async () => {
    // The authority collects applications 01.02.–30.04.: before, the fill gave 30.04.2026 (overdue at creation).
    await requirement({
      leadTimeDays: 14,
      submissionWindowStartMd: "02-01",
      submissionWindowEndMd: "04-30",
      expectedDecisionMd: null,
    });
    await generate("2027-05-02", "2027-06-06");
    const [p] = await db.select().from(permit);
    expect(p).toMatchObject({ season: 2027, status: "not_started", applyBy: "2027-02-14" });
    const [own] = await db
      .select()
      .from(task)
      .where(eq(task.permitId, p?.id as string));
    // End of 14.02.2027 in Berlin (winter time, UTC+1).
    expect(own?.dueAt?.toISOString()).toBe("2027-02-14T22:59:00.000Z");
  });

  it("AU15: a long lead time never goes before the window opens", async () => {
    await requirement({
      leadTimeDays: 120,
      submissionWindowStartMd: "02-01",
      submissionWindowEndMd: "04-30",
      expectedDecisionMd: null,
    });
    await generate("2027-05-02");
    const [p] = await db.select().from(permit);
    expect(p?.applyBy).toBe("2027-02-01");
  });

  it("attaches an existing valid permit instead of creating a new one (covered vs missing)", async () => {
    const req = await requirement({ submissionWindowStartMd: null, submissionWindowEndMd: null });
    const [held] = await db
      .insert(permit)
      .values({
        requirementId: req.id,
        venueId: cat.venue.id,
        season: 2027,
        category: "city",
        permitType: "market_permit",
        title: "Marktgenehmigung",
        status: "granted",
        validFrom: "2027-01-01",
        validUntil: "2027-12-31",
      })
      .returning();
    const ids = await generate("2027-05-02", "2028-05-07");

    const permits = await db.select().from(permit).orderBy(asc(permit.season));
    // 2027 is covered; 2028 is missing and gets its own application, due 120 days before the season starts.
    expect(permits).toHaveLength(2);
    expect(permits[0]?.id).toBe(held?.id);
    expect(permits[1]).toMatchObject({
      season: 2028,
      status: "not_started",
      applyBy: "2027-11-02",
    });

    const links = await db.select().from(eventPermit);
    const covered = links.find((l) => l.eventId === ids[0]);
    expect(covered?.permitId).toBe(held?.id);
    // Only the missing permit has a task.
    const tasks = await db.select().from(task);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.permitId).toBe(permits[1]?.id);
    // The granted permit is not touched.
    expect(permits[0]?.status).toBe("granted");
  });

  it("does not let a permit cover days outside its entered validity", async () => {
    const req = await requirement({ submissionWindowStartMd: null, submissionWindowEndMd: null });
    await db.insert(permit).values({
      requirementId: req.id,
      venueId: cat.venue.id,
      season: 2027,
      category: "city",
      permitType: "market_permit",
      title: "Marktgenehmigung",
      status: "granted",
      validFrom: "2027-01-01",
      validUntil: "2027-06-30",
    });
    await generate("2027-09-05");
    expect(await db.select().from(permit)).toHaveLength(2);
  });

  it("covers multi-year permits inside their validity and keeps tasks only for missing ones", async () => {
    const owner_ = await requirement({
      category: "external",
      permitType: "landowner_ok",
      title: "Einverständnis Eigentümer",
      cadence: "multi_year",
      leadTimeDays: 30,
      submissionWindowStartMd: null,
      submissionWindowEndMd: null,
      expectedDecisionMd: null,
    });
    const [held] = await db
      .insert(permit)
      .values({
        requirementId: owner_.id,
        venueId: cat.venue.id,
        season: null,
        category: "external",
        permitType: "landowner_ok",
        title: "Einverständnis Eigentümer",
        status: "granted",
        validFrom: "2026-01-01",
        validUntil: "2028-12-31",
      })
      .returning();
    await generate("2027-05-02", "2029-05-06");
    const permits = await db.select().from(permit).orderBy(asc(permit.createdAt));
    expect(permits).toHaveLength(2);
    expect(permits[0]?.id).toBe(held?.id);
    // 2029 is outside the validity: a new multi-year permit with no season, due 30 days before 1 March 2029.
    expect(permits[1]).toMatchObject({
      season: null,
      status: "not_started",
      applyBy: "2029-01-30",
    });
  });

  it("creates one permit per event for per-event requirements, with the event on the task", async () => {
    await requirement({
      permitType: "no_parking",
      title: "Halteverbot",
      cadence: "per_event",
      leadTimeDays: 21,
      submissionWindowStartMd: null,
      submissionWindowEndMd: null,
      expectedDecisionMd: null,
    });
    const ids = await generate("2027-05-02", "2027-06-06");
    const permits = await db.select().from(permit).orderBy(asc(permit.applyBy));
    expect(permits.map((p) => [p.title, p.season, p.applyBy])).toEqual([
      ["Halteverbot – 2027-05-02", 2027, "2027-04-11"],
      ["Halteverbot – 2027-06-06", 2027, "2027-05-16"],
    ]);
    const tasks = await db.select().from(task);
    expect(tasks.map((t) => t.eventId).sort()).toEqual([...ids].sort());
  });

  it("respects the event type narrowing", async () => {
    const [other] = await db
      .insert(eventType)
      .values({
        key: "food",
        nameDe: "Food & Wine",
        nameEn: "Food & Wine",
        rules: cat.type.rules,
      })
      .returning();
    await requirement({ eventTypeId: other?.id, title: "Schankgenehmigung" });
    await requirement({ eventTypeId: cat.type.id, title: "Marktgenehmigung" });
    await generate("2027-05-02");
    const permits = await db.select().from(permit);
    expect(permits.map((p) => p.title)).toEqual(["Marktgenehmigung"]);
  });

  it("is idempotent and moves the deadline when a date before the season start joins an unfiled permit", async () => {
    await requirement({
      title: "Wasser",
      permitType: "water",
      leadTimeDays: 30,
      submissionWindowStartMd: null,
      submissionWindowEndMd: null,
      expectedDecisionMd: null,
    });
    const [first] = await generate("2027-06-06");
    expect(first).toBeDefined();
    const before = await db.select().from(permit);
    // Fixed in the calendar: 30 days before the season starts on 1 March (SAI8), not before the date.
    expect(before[0]?.applyBy).toBe("2027-01-30");

    // Same event again: nothing new.
    await db.transaction((tx) => fillLogbookForEvents(tx, [first as string], owner));
    expect(await db.select().from(permit)).toHaveLength(1);
    expect(await db.select().from(eventPermit)).toHaveLength(1);

    // A date after 1 March changes nothing; one in January needs the permit earlier.
    await generate("2027-05-02");
    expect((await db.select().from(permit))[0]?.applyBy).toBe("2027-01-30");
    await generate("2027-01-17");
    const after = await db.select().from(permit);
    expect(after).toHaveLength(1);
    expect(after[0]?.applyBy).toBe("2026-12-18");
    const [t] = await db.select().from(task);
    expect(t?.dueAt?.toISOString()).toBe("2026-12-18T22:59:00.000Z");
    expect(await db.select().from(eventPermit)).toHaveLength(3);
  });

  it("creates events without requirements untouched and sends one grouped notification", async () => {
    await generate("2027-05-02");
    expect(await db.select().from(permit)).toHaveLength(0);

    await requirement({ title: "A" });
    await requirement({ permitType: "water", title: "B", cadence: "per_event" });
    await generate("2027-06-06");
    const rows = await db.select().from(notification);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recipientStaffMemberId: cat.staff.anna.id,
      reason: "assigned",
      title: "2 neue Aufgaben: Genehmigungen beantragen",
    });
  });

  it("an event with no 'permits' duty holder gets unassigned tasks", async () => {
    await requirement();
    await createEventsFromPreset(owner, cat.presets.festival.id, ["2027-07-02"]);
    const [t] = await db.select().from(task);
    expect(t?.assigneeId).toBeNull();
    const [p] = await db.select().from(permit);
    expect(p?.responsibleStaffMemberId).toBeNull();
  });
});

describe("permit status flow", () => {
  async function newPermit() {
    await requirement({ submissionWindowStartMd: null, submissionWindowEndMd: null });
    await generate("2027-05-02");
    const [p] = await db.select().from(permit);
    if (!p) throw new Error("no permit");
    return p;
  }

  it("walks not_started → applied → granted and stamps dates", async () => {
    const p = await newPermit();
    const applied = await setPermitStatus(owner, p.id, "applied");
    // Applying completes the "beantragen" task.
    expect(applied.closedTaskIds).toHaveLength(1);
    const [done] = await db.select().from(task).where(eq(task.permitId, p.id));
    expect(done?.status).toBe("done");
    expect(done?.completedAt).toBeInstanceOf(Date);
    await setPermitStatus(owner, p.id, "granted");
    const [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row?.status).toBe("granted");
    expect(row?.appliedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row?.grantedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const entries = await db.select().from(auditLog).where(eq(auditLog.action, "permit.status"));
    expect(entries).toHaveLength(2);
    // Back from "Genehmigt": "Erteilt am" is cleared, "Beantragt am" stays.
    const back = await setPermitStatus(owner, p.id, "applied");
    expect(back.previous.grantedAt).toBe(row?.grantedAt);
    const [again] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(again?.status).toBe("applied");
    expect(again?.grantedAt).toBeNull();
    expect(again?.appliedAt).toBe(row?.appliedAt);
  });

  it("takes the details of a step: dates when applied, Aktenzeichen and validity when granted", async () => {
    const p = await newPermit();
    const today = businessDate();
    const decision = addDays(today, 30);
    const applied = await setPermitStatus(owner, p.id, "applied", {
      appliedAt: today,
      expectedDecisionOn: decision,
      // Not part of this step: ignored.
      validUntil: "2030-01-01",
    });
    expect(applied.previous).toMatchObject({
      appliedAt: null,
      expectedDecisionOn: p.expectedDecisionOn,
    });
    let [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ appliedAt: today, expectedDecisionOn: decision, validUntil: null });
    const [entry] = await db.select().from(auditLog).where(eq(auditLog.action, "permit.status"));
    expect(entry?.diff).toMatchObject({
      details: { appliedAt: today, expectedDecisionOn: decision },
    });

    // Undo writes the expected decision back; left empty, the answer is not watched.
    await restorePermitStatus(owner, p.id, "applied");
    [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ status: "not_started", appliedAt: null });
    expect(row?.expectedDecisionOn).toBe(p.expectedDecisionOn);
    await setPermitStatus(owner, p.id, "applied", { expectedDecisionOn: null });
    [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ appliedAt: today, expectedDecisionOn: null });

    await setPermitStatus(owner, p.id, "granted", {
      referenceNo: "  OA-77  ",
      grantedAt: today,
      validFrom: "2027-01-01",
      validUntil: "2027-12-31",
    });
    [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({
      status: "granted",
      referenceNo: "OA-77",
      grantedAt: today,
      validFrom: "2027-01-01",
      validUntil: "2027-12-31",
    });
    await restorePermitStatus(owner, p.id, "granted");
    [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({
      status: "applied",
      referenceNo: null,
      grantedAt: null,
      validFrom: null,
      validUntil: null,
    });
  });

  it("refuses step dates that contradict each other or today", async () => {
    const p = await newPermit();
    const today = businessDate();
    await expect(
      setPermitStatus(owner, p.id, "applied", { appliedAt: addDays(today, 1) }),
    ).rejects.toMatchObject({ code: "applied_in_future" });
    await expect(
      setPermitStatus(owner, p.id, "applied", {
        appliedAt: today,
        expectedDecisionOn: addDays(today, -12),
      }),
    ).rejects.toMatchObject({ code: "decision_before_applied" });
    await setPermitStatus(owner, p.id, "applied", { appliedAt: today, expectedDecisionOn: null });
    await expect(
      setPermitStatus(owner, p.id, "granted", { grantedAt: addDays(today, -1) }),
    ).rejects.toMatchObject({ code: "granted_before_applied" });
    await expect(
      setPermitStatus(owner, p.id, "granted", {
        validFrom: "2027-02-01",
        validUntil: "2027-01-01",
      }),
    ).rejects.toMatchObject({ code: "invalid_period" });
    const [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row?.status).toBe("applied");
  });

  it("keeps the application date when the step sends an empty one", async () => {
    const today = businessDate();
    // Filed now: an empty "Beantragt am" counts as left out, so today is stamped.
    const p = await newPermit();
    const applied = await setPermitStatus(owner, p.id, "applied", { appliedAt: null });
    expect(applied.previous).not.toHaveProperty("expectedDecisionOn");
    let [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ status: "applied", appliedAt: today });

    // A date already on the permit is not cleared by an empty one.
    const q = await newPermit();
    await updatePermit(owner, q.id, { appliedAt: addDays(today, -3) });
    await setPermitStatus(owner, q.id, "applied", { appliedAt: "" });
    [row] = await db.select().from(permit).where(eq(permit.id, q.id));
    expect(row).toMatchObject({ status: "applied", appliedAt: addDays(today, -3) });
  });

  it("does not invent an application date when stepping back from granted", async () => {
    const p = await newPermit();
    // Held without applying (a permit that simply exists).
    await setPermitStatus(owner, p.id, "granted");
    await setPermitStatus(owner, p.id, "applied");
    const [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ status: "applied", appliedAt: null, grantedAt: null });
  });

  it("refuses transitions the flow does not allow and unknown statuses", async () => {
    const p = await newPermit();
    // The retired values are never written again (2026-12-01).
    for (const retired of ["rejected", "preparing"])
      await expect(setPermitStatus(owner, p.id, retired)).rejects.toMatchObject({
        code: "invalid_transition",
      });
    await expect(setPermitStatus(owner, p.id, "bogus")).rejects.toMatchObject({
      code: "invalid_status",
    });
    await expect(setPermitStatus(owner, "nope", "preparing")).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await setPermitStatus(owner, p.id, "not_started")).changed).toBe(false);
  });

  it("marking not required cancels the task, and undo restores status, dates and task", async () => {
    const p = await newPermit();
    const moved = await setPermitStatus(owner, p.id, "applied");
    expect(moved.previous.status).toBe("not_started");
    const restored = await restorePermitStatus(owner, p.id, "applied");
    expect(restored.changed).toBe(true);
    const [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ status: "not_started", appliedAt: null });
    const [t] = await db.select().from(task).where(eq(task.permitId, p.id));
    expect(t).toMatchObject({ status: "todo", completedAt: null });
    // The toast is only valid while the status is still the one it was made for.
    await expect(restorePermitStatus(owner, p.id, "applied")).rejects.toMatchObject({
      code: "conflict",
    });

    const skipped = await setPermitStatus(owner, p.id, "not_required");
    expect(skipped.closedTaskIds).toHaveLength(1);
    const [cancelled] = await db.select().from(task).where(eq(task.permitId, p.id));
    expect(cancelled?.status).toBe("cancelled");
  });

  it("undo takes the previous state from the audit entry, never from the client (AU11)", async () => {
    const p = await newPermit();
    await setPermitStatus(owner, p.id, "applied");
    await setPermitStatus(owner, p.id, "granted");
    // Undo of "Erteilt" goes back to "Beantragt" (the recorded step), not to anything further back.
    await restorePermitStatus(owner, p.id, "granted");
    expect((await db.select().from(permit).where(eq(permit.id, p.id)))[0]?.status).toBe("applied");
    // The undo entry is the newest now: it cannot be undone again as if it were the step.
    await expect(restorePermitStatus(owner, p.id, "applied")).rejects.toMatchObject({
      code: "conflict",
    });
    // An entry without the recorded previous state (older data) is not undoable.
    const q = await newPermit();
    await db.update(permit).set({ status: "granted" }).where(eq(permit.id, q.id));
    await db.insert(auditLog).values({
      actorId: owner.id,
      action: "permit.status",
      entityType: "permit",
      entityId: q.id,
      diff: { from: "applied", to: "granted", closedTaskIds: [] },
    });
    await expect(restorePermitStatus(owner, q.id, "granted")).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await db.select().from(permit).where(eq(permit.id, q.id)))[0]?.status).toBe("granted");
  });

  it("a superseded permit can be made valid again: back to the status before, tasks reopened", async () => {
    const p = await newPermit();
    await setPermitStatus(owner, p.id, "granted");
    const [granted] = await db.select().from(permit).where(eq(permit.id, p.id));
    const superseded = await setPermitStatus(owner, p.id, "superseded");
    expect(superseded.changed).toBe(true);

    const back = await reinstatePermit(owner, p.id);
    expect(back).toMatchObject({ changed: true, status: "granted" });
    const [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({ status: "granted", grantedAt: granted?.grantedAt });
    const entries = await db
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(and(eq(auditLog.action, "permit.status"), eq(auditLog.entityId, p.id)));
    expect(entries.at(-1)?.diff).toMatchObject({ from: "superseded", to: "granted", undo: true });

    // Only a superseded permit can be reinstated.
    await expect(reinstatePermit(owner, p.id)).rejects.toMatchObject({ code: "conflict" });

    // A permit replaced while it still had a retired status (before migration 0030) comes back as Fehlt, never as
    // "abgelehnt", and the cancelled task opens again.
    const q = await newPermit();
    await db.update(permit).set({ status: "rejected" }).where(eq(permit.id, q.id));
    const closed = await setPermitStatus(owner, q.id, "superseded");
    await reinstatePermit(owner, q.id);
    expect((await db.select().from(permit).where(eq(permit.id, q.id)))[0]?.status).toBe(
      "not_started",
    );
    for (const id of closed.closedTaskIds) {
      const [t] = await db.select().from(task).where(eq(task.id, id));
      expect(t?.status).toBe("todo");
    }
  });

  it("undo / reinstate leaves the tasks of a cancelled event alone", async () => {
    const p = await newPermit();
    const [linked] = await db.select().from(task).where(eq(task.permitId, p.id));
    const [ev] = await db.select().from(event);
    if (!linked || !ev) throw new Error("fixture");
    await db.update(task).set({ eventId: ev.id }).where(eq(task.id, linked.id));

    const skipped = await setPermitStatus(owner, p.id, "not_required");
    expect(skipped.closedTaskIds).toContain(linked.id);
    await changeEventStatus(owner, ev.id, "cancelled", "Sturm");
    const restored = await restorePermitStatus(owner, p.id, "not_required");
    expect(restored.changed).toBe(true);
    expect((await db.select().from(task).where(eq(task.id, linked.id)))[0]?.status).toBe(
      "cancelled",
    );

    // reinstate path (superseded -> back): the cancelled event's task stays cancelled as well.
    await db.update(task).set({ status: "todo" }).where(eq(task.id, linked.id));
    await setPermitStatus(owner, p.id, "granted");
    await setPermitStatus(owner, p.id, "superseded");
    await db.update(event).set({ status: "cancelled" }).where(eq(event.id, ev.id));
    await db.update(task).set({ status: "cancelled" }).where(eq(task.id, linked.id));
    await reinstatePermit(owner, p.id);
    expect((await db.select().from(task).where(eq(task.id, linked.id)))[0]?.status).toBe(
      "cancelled",
    );
  });

  it("allows staff to change status but only owner/manager to archive; field is forbidden", async () => {
    const p = await newPermit();
    const staff = await createActor("staff");
    const field = await createActor("field");
    await setPermitStatus(staff, p.id, "applied");
    await expect(archivePermit(staff, p.id)).rejects.toSatisfy(isForbidden);
    await expect(setPermitStatus(field, p.id, "applied")).rejects.toSatisfy(isForbidden);
    await expect(updatePermit(field, p.id, { notes: "x" })).rejects.toSatisfy(isForbidden);
    await expect(
      createPermit(field, {
        venueId: cat.venue.id,
        category: "city",
        permitType: "other",
        title: "x",
        season: null,
        applyBy: null,
      }),
    ).rejects.toSatisfy(isForbidden);

    expect((await archivePermit(owner, p.id)).title).toBe("Marktgenehmigung");
    await expect(setPermitStatus(owner, p.id, "applied")).rejects.toMatchObject({
      code: "not_found",
    });
    await restorePermit(owner, p.id);
    expect((await setPermitStatus(owner, p.id, "granted")).changed).toBe(true);
  });

  it("refuses to archive an archived permit (undo of a new permit someone already removed)", async () => {
    const p = await newPermit();
    await archivePermit(owner, p.id);
    await expect(archivePermit(owner, p.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("editing a permit", () => {
  async function newPermit() {
    await requirement({ submissionWindowStartMd: null, submissionWindowEndMd: null });
    await generate("2027-05-02");
    const [p] = await db.select().from(permit);
    if (!p) throw new Error("no permit");
    return p;
  }

  it("saves fields, audits the diff and returns the previous values for undo", async () => {
    const p = await newPermit();
    const result = await updatePermit(owner, p.id, {
      referenceNo: "  OA-2027-1  ",
      validFrom: "2027-01-01",
      validUntil: "2027-12-31",
      deliverablesReceived: { stickers: 100 },
      notes: "Rückruf Frau Meier",
    });
    expect(result.changed).toBe(true);
    expect(result.previous).toMatchObject({ referenceNo: null, validFrom: null, notes: null });
    const [row] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(row).toMatchObject({
      referenceNo: "OA-2027-1",
      validUntil: "2027-12-31",
      deliverablesReceived: { stickers: 100 },
    });
    const [entry] = await db.select().from(auditLog).where(eq(auditLog.action, "permit.update"));
    expect(entry?.diff).toMatchObject({
      changes: { referenceNo: { from: null, to: "OA-2027-1" } },
    });

    expect((await updatePermit(owner, p.id, { referenceNo: "OA-2027-1" })).changed).toBe(false);
    await updatePermit(owner, p.id, result.previous, { undo: true });
    const [back] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(back).toMatchObject({ referenceNo: null, validUntil: null, deliverablesReceived: {} });
  });

  it("validates input", async () => {
    const p = await newPermit();
    await expect(updatePermit(owner, p.id, { title: "  " })).rejects.toMatchObject({
      code: "invalid_title",
    });
    await expect(updatePermit(owner, p.id, { applyBy: "31.12.2026" })).rejects.toMatchObject({
      code: "invalid_date",
    });
    await expect(
      updatePermit(owner, p.id, { validFrom: "2027-02-01", validUntil: "2027-01-01" }),
    ).rejects.toMatchObject({ code: "invalid_period" });
    await expect(
      updatePermit(owner, p.id, { deliverablesReceived: { stickers: -1 } }),
    ).rejects.toMatchObject({ code: "invalid_deliverables" });
    // Dates that contradict each other (UX-008).
    const today = businessDate();
    await expect(
      updatePermit(owner, p.id, { appliedAt: today, expectedDecisionOn: addDays(today, -12) }),
    ).rejects.toMatchObject({ code: "decision_before_applied" });
    await expect(
      updatePermit(owner, p.id, { appliedAt: addDays(today, -1), grantedAt: addDays(today, -30) }),
    ).rejects.toMatchObject({ code: "granted_before_applied" });
    await expect(updatePermit(owner, p.id, { appliedAt: addDays(today, 3) })).rejects.toMatchObject(
      {
        code: "applied_in_future",
      },
    );
    await expect(updatePermit(owner, p.id, { grantedAt: addDays(today, 3) })).rejects.toMatchObject(
      {
        code: "granted_in_future",
      },
    );
    await expect(
      updatePermit(owner, p.id, {
        responsibleStaffMemberId: "11111111-1111-4111-8111-111111111111",
      }),
    ).rejects.toBeInstanceOf(PermitInputError);
    await expect(
      updatePermit(owner, p.id, { authorityContactId: "not-a-uuid" }),
    ).rejects.toMatchObject({ code: "invalid_contact" });
  });

  it("moves the open task when apply-by changes and the assignee when the responsible person does", async () => {
    const p = await newPermit();
    await updatePermit(owner, p.id, {
      applyBy: "2027-03-01",
      responsibleStaffMemberId: cat.staff.ben.id,
    });
    const [t] = await db.select().from(task).where(eq(task.permitId, p.id));
    expect(t?.dueAt?.toISOString()).toBe("2027-03-01T22:59:00.000Z");
    expect(t?.assigneeId).toBe(cat.staff.ben.id);
  });

  it("turns conditions into tasks once, keeps them on edits, cancels removed ones", async () => {
    const p = await newPermit();
    await updatePermit(owner, p.id, {
      conditions: ["Schilder 24 Stunden vorher aufstellen", "Standrohr zurückgeben"],
      responsibleStaffMemberId: cat.staff.ben.id,
    });
    const conditionTasks = () =>
      db
        .select()
        .from(task)
        .where(and(eq(task.permitId, p.id), eq(task.source, "permit_condition")))
        .orderBy(asc(task.title));
    let rows = await conditionTasks();
    expect(rows.map((r) => r.title)).toEqual([
      "Schilder 24 Stunden vorher aufstellen",
      "Standrohr zurückgeben",
    ]);
    expect(rows[0]?.assigneeId).toBe(cat.staff.ben.id);
    // Due the day before the first upcoming event it covers (02.05.2027 → 01.05.2027).
    expect(rows[0]?.dueAt?.toISOString()).toBe("2027-05-01T21:59:00.000Z");

    // Saving again with one more and one fewer condition.
    await updatePermit(owner, p.id, {
      conditions: ["Standrohr zurückgeben", "Müll mitnehmen", "  Müll mitnehmen "],
    });
    rows = await conditionTasks();
    expect(rows.map((r) => [r.title, r.status])).toEqual([
      ["Müll mitnehmen", "todo"],
      ["Schilder 24 Stunden vorher aufstellen", "cancelled"],
      ["Standrohr zurückgeben", "todo"],
    ]);
  });
});

describe("events of a permit", () => {
  it("links, unlinks and marks single events as not required", async () => {
    const created = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "external",
      permitType: "toilets",
      title: "Toiletten 2027",
      season: 2027,
      applyBy: "2027-03-01",
    });
    const ids = await generate("2027-05-02", "2027-06-06");
    expect((await linkEventsToPermit(owner, created.id, ids)).added).toBe(2);
    expect((await linkEventsToPermit(owner, created.id, ids)).added).toBe(0);
    await expect(linkEventsToPermit(owner, created.id, ["nope"])).rejects.toMatchObject({
      code: "invalid_event",
    });
    const [first] = ids;
    expect((await setEventPermitRequired(owner, created.id, first as string, false)).changed).toBe(
      true,
    );
    const [link] = await db
      .select()
      .from(eventPermit)
      .where(and(eq(eventPermit.permitId, created.id), eq(eventPermit.eventId, first as string)));
    expect(link?.required).toBe(false);
    expect((await unlinkEventFromPermit(owner, created.id, first as string)).removed).toBe(true);
    expect(
      await db.select().from(eventPermit).where(eq(eventPermit.permitId, created.id)),
    ).toHaveLength(1);
    // A cancelled event cannot be added.
    await db
      .update(event)
      .set({ status: "cancelled" })
      .where(eq(event.id, ids[1] as string));
    await expect(linkEventsToPermit(owner, created.id, [ids[1] as string])).rejects.toMatchObject({
      code: "invalid_event",
    });
  });

  it("a permit added from the event's Genehmigungen tab is linked to that event at once", async () => {
    const [eventId] = await generate("2027-05-02", "2027-05-02");
    const created = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "external",
      permitType: "other",
      title: "Lärmschutz",
      season: 2027,
      applyBy: null,
      eventId,
    });
    const links = await db.select().from(eventPermit).where(eq(eventPermit.permitId, created.id));
    expect(links).toEqual([expect.objectContaining({ eventId, required: true })]);
    const [entry] = await db
      .select({ diff: auditLog.diff })
      .from(auditLog)
      .where(and(eq(auditLog.action, "permit.create"), eq(auditLog.entityId, created.id)));
    expect(entry?.diff).toMatchObject({ eventId });
    // Only an event at the permit's venue.
    const [other] = await db
      .insert(venue)
      .values({ name: "Anderswo", kind: "municipal", city: "Köln" })
      .returning();
    await expect(
      createPermit(owner, {
        venueId: other?.id ?? "",
        category: "city",
        permitType: "other",
        title: "Falsch",
        season: null,
        applyBy: null,
        eventId,
      }),
    ).rejects.toMatchObject({ code: "invalid_event" });
  });

  it("an ad-hoc permit with apply-by gets its task; without it none", async () => {
    const withDate = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Sondergenehmigung",
      season: null,
      applyBy: "2027-02-01",
    });
    await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Ohne Frist",
      season: null,
      applyBy: null,
    });
    const tasks = await db.select().from(task);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.permitId).toBe(withDate.id);
  });
});

describe("auto-confirmation of planned events", () => {
  const statusOf = async (id: string) =>
    (await db.select({ status: event.status }).from(event).where(eq(event.id, id)))[0]?.status;
  const autoAudit = async () =>
    (await db.select().from(auditLog).where(eq(auditLog.action, "event.status"))).filter(
      (a) => (a.diff as { auto?: boolean }).auto === true,
    );
  const permitOf = async (title: string) =>
    (await db.select().from(permit).where(eq(permit.title, title)))[0]?.id ?? "";

  it("confirms the event when its last required permit is granted (audit + notification)", async () => {
    await requirement();
    const [id] = await generate("2027-05-02");
    const permitId = (await db.select().from(permit))[0]?.id ?? "";
    expect(await statusOf(id ?? "")).toBe("planned");

    await setPermitStatus(owner, permitId, "granted");

    expect(await statusOf(id ?? "")).toBe("confirmed");
    const entries = await autoAudit();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      actorId: owner.id,
      entityType: "event",
      entityId: id,
      diff: {
        from: "planned",
        to: "confirmed",
        auto: true,
        reason: "alle Genehmigungen erteilt",
        source: "permit_status",
      },
    });
    const notes = (await db.select().from(notification)).filter(
      (n) => n.reason === "event_confirmed",
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      recipientStaffMemberId: cat.staff.anna.id,
      subjectType: "event",
      subjectId: id,
      link: `/veranstaltungen/${id}/genehmigungen`,
    });
  });

  it("stays planned while one of two required permits is still open", async () => {
    await requirement();
    await requirement({ title: "Sondernutzung", permitType: "other" });
    const [id] = await generate("2027-05-02");
    await setPermitStatus(owner, await permitOf("Marktgenehmigung"), "granted");
    expect(await statusOf(id ?? "")).toBe("planned");
    expect(await autoAudit()).toHaveLength(0);

    await setPermitStatus(owner, await permitOf("Sondernutzung"), "granted");
    expect(await statusOf(id ?? "")).toBe("confirmed");
  });

  it("leaves an event without any required permit planned", async () => {
    const [id] = await generate("2027-05-02");
    expect(await statusOf(id ?? "")).toBe("planned");
    const other = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Nicht verknüpft",
      season: 2027,
      applyBy: null,
    });
    await setPermitStatus(owner, other.id, "granted");
    expect(await statusOf(id ?? "")).toBe("planned");
    // Once linked and granted it is a required permit and confirms; "not needed" removes it again.
    await linkEventsToPermit(owner, other.id, [id ?? ""]);
    expect(await statusOf(id ?? "")).toBe("confirmed");
    await db
      .update(event)
      .set({ status: "planned" })
      .where(eq(event.id, id ?? ""));
    await setEventPermitRequired(owner, other.id, id ?? "", false);
    expect(await statusOf(id ?? "")).toBe("planned");
  });

  it("does not touch draft or cancelled events", async () => {
    await requirement();
    const [draftId, cancelledId] = await generate("2027-05-02", "2027-06-06");
    await changeEventStatus(owner, draftId ?? "", "draft");
    await changeEventStatus(owner, cancelledId ?? "", "cancelled", "Regen");
    await setPermitStatus(owner, (await db.select().from(permit))[0]?.id ?? "", "granted");
    expect(await statusOf(draftId ?? "")).toBe("draft");
    expect(await statusOf(cancelledId ?? "")).toBe("cancelled");
    expect(await autoAudit()).toHaveLength(0);
  });

  it("never moves a confirmed event back when the permit is withdrawn later", async () => {
    await requirement();
    const [id] = await generate("2027-05-02");
    const permitId = (await db.select().from(permit))[0]?.id ?? "";
    await setPermitStatus(owner, permitId, "granted");
    await setPermitStatus(owner, permitId, "applied");
    expect(await statusOf(id ?? "")).toBe("confirmed");
  });

  it("confirms the event of a granted permit that is linked afterwards", async () => {
    const [id] = await generate("2027-05-02");
    const created = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "other",
      title: "Vorab erteilt",
      season: 2027,
      applyBy: null,
    });
    await setPermitStatus(owner, created.id, "granted");
    await linkEventsToPermit(owner, created.id, [id ?? ""]);
    expect(await statusOf(id ?? "")).toBe("confirmed");
    expect((await autoAudit())[0]?.diff).toMatchObject({ source: "permit_link" });
  });

  it("creates a new event as confirmed right away when an existing permit covers it", async () => {
    await requirement();
    await generate("2027-05-02");
    await setPermitStatus(owner, (await db.select().from(permit))[0]?.id ?? "", "granted");
    await db.delete(notification);
    await db.delete(auditLog);

    const [second] = await generate("2027-06-06");
    expect(await statusOf(second ?? "")).toBe("confirmed");
    const links = await db
      .select()
      .from(eventPermit)
      .where(eq(eventPermit.eventId, second ?? ""));
    expect(links).toHaveLength(1);
    expect(await db.select().from(permit)).toHaveLength(1); // linked, no second application
    expect((await autoAudit())[0]).toMatchObject({
      entityId: second,
      diff: { auto: true, source: "logbook_fill" },
    });
    // The generation can still be undone for it.
    expect(await undoGeneratedEvents(owner, [second ?? ""])).toBe(1);
  });
});

describe("AU27: task side effects are in the task's Verlauf; restore checks 'archived' first", () => {
  const entriesOf = async (taskId: string) =>
    (
      await db
        .select({ action: auditLog.action, diff: auditLog.diff, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.entityType, "task"), eq(auditLog.entityId, taskId)))
        .orderBy(asc(auditLog.at), asc(auditLog.id))
    ).map((e) => ({ ...e, diff: e.diff as Record<string, unknown> }));
  const auditCount = async () => (await db.select({ id: auditLog.id }).from(auditLog)).length;

  async function ownPermit() {
    const { id } = await createPermit(owner, {
      venueId: cat.venue.id,
      category: "city",
      permitType: "market_permit",
      title: "Sondernutzung",
      season: 2027,
      applyBy: "2027-01-10",
    });
    const [own] = await db
      .select()
      .from(task)
      .where(and(eq(task.permitId, id), eq(task.source, "permit")));
    if (!own) throw new Error("no own task");
    return { id, own };
  }

  it("condition tasks: created, cancelled and reopened with an entry each", async () => {
    const { id } = await ownPermit();
    await updatePermit(owner, id, { conditions: ["Toiletten", "Absperrung"] });
    const conditionTasks = await db
      .select()
      .from(task)
      .where(and(eq(task.permitId, id), eq(task.source, "permit_condition")));
    expect(conditionTasks).toHaveLength(2);
    for (const t of conditionTasks)
      expect(await entriesOf(t.id)).toEqual([
        {
          action: "task.create",
          actorId: owner.id,
          diff: { cause: "permit_condition", permitId: id },
        },
      ]);

    await updatePermit(owner, id, { conditions: ["Toiletten"] });
    const gone = conditionTasks.find((t) => t.title === "Absperrung");
    expect((await entriesOf(gone?.id as string)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: {
        cause: "permit_condition",
        before: { status: "todo" },
        after: { status: "cancelled" },
        permitId: id,
      },
    });
    await updatePermit(owner, id, { conditions: ["Toiletten", "Absperrung"] });
    expect((await entriesOf(gone?.id as string)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { before: { status: "cancelled" }, after: { status: "todo" } },
    });
    // The drawer's Verlauf lists them (newest first).
    const detail = await getTaskDetail(owner, gone?.id as string);
    expect(detail?.activity.map((a) => a.action)).toEqual([
      "task.effect",
      "task.effect",
      "task.create",
    ]);
  });

  it("the permit's own task: created, closed by the status, reopened by the undo, moved by the date", async () => {
    const { id, own } = await ownPermit();
    expect(await entriesOf(own.id)).toEqual([
      { action: "task.create", actorId: owner.id, diff: { cause: "permit", permitId: id } },
    ]);
    await setPermitStatus(owner, id, "not_required");
    expect((await entriesOf(own.id)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { cause: "permit_status", before: { status: "todo" }, after: { status: "cancelled" } },
    });
    await restorePermitStatus(owner, id, "not_required");
    expect((await entriesOf(own.id)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { cause: "permit_status", before: { status: "cancelled" }, after: { status: "todo" } },
    });
    await updatePermit(owner, id, { applyBy: "2027-01-20" });
    expect((await entriesOf(own.id)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { cause: "permit", after: { dueAt: expect.stringContaining("2027-01-") } },
    });
  });

  it("archive and restore of a permit write task entries; restoring one that is not archived does nothing", async () => {
    const { id, own } = await ownPermit();
    await archivePermit(owner, id);
    expect((await entriesOf(own.id)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { cause: "permit_archive", after: { status: "cancelled" } },
    });
    await restorePermit(owner, id);
    expect((await entriesOf(own.id)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { cause: "permit_archive", after: { status: "todo" } },
    });
    const before = await auditCount();
    const [row] = await db.select().from(permit).where(eq(permit.id, id));
    expect((await restorePermit(owner, id)).title).toBe("Sondernutzung");
    expect(await auditCount()).toBe(before);
    expect((await db.select().from(permit).where(eq(permit.id, id)))[0]).toEqual(row);
  });

  it("restoring a requirement that is not archived writes nothing", async () => {
    const req = await requirement();
    const before = await auditCount();
    await restoreRequirement(owner, req.id);
    expect(await auditCount()).toBe(before);
    const [row] = await db.select().from(permitRequirement).where(eq(permitRequirement.id, req.id));
    expect(row?.archivedAt).toBeNull();
  });

  it("cancelling an event writes an entry on each task it cancels", async () => {
    const [eventId] = await generate("2027-05-02");
    const [t] = await db.insert(task).values({ title: "Schilder", eventId }).returning();
    await changeEventStatus(owner, eventId as string, "cancelled", "Sturm");
    expect((await entriesOf(t?.id as string)).at(-1)).toMatchObject({
      action: "task.effect",
      diff: { cause: "event_status", after: { status: "cancelled" }, eventId },
    });
  });
});
