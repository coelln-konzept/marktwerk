import { escalationLog, event, notification } from "@marktwerk/db/schema";
import { JOBS, taskRollover } from "@marktwerk/jobs";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDatabase, seedCatalogue } from "../helpers/fixtures";
import { dueOn, getTask, insertEvent, insertStaff, insertTask } from "../helpers/tasks";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let eventId: string;
let manager: Awaited<ReturnType<typeof insertStaff>>;

/** 00:05 Europe/Berlin on the given day (CEST until 24.10., CET after). */
const nightOf = (date: string) =>
  new Date(`${date}T00:05:00${date >= "2026-10-25" ? "+01:00" : "+02:00"}`);

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  eventId = (await insertEvent(cat, "Testmarkt", "2026-11-14")).id;
  manager = await insertStaff("Marta Chefin", { userId: "user-mgr", role: "manager" });
});

afterAll(async () => {
  await db.$client.end();
});

const escalations = () => db.select().from(escalationLog);

describe("taskRollover", () => {
  it("is registered as a nightly job at 00:05", () => {
    expect(JOBS["task-rollover"].cron).toBe("5 0 * * *");
  });

  it("carries over overdue unfinished tasks and writes no notification (SIM3)", async () => {
    const overdue = await insertTask({
      title: "Schilder abholen",
      eventId,
      dueAt: dueOn("2026-10-20"),
      assigneeId: cat.staff.anna.id,
    });
    const unassigned = await insertTask({
      title: "Ohne Person",
      eventId,
      dueAt: dueOn("2026-10-18"),
    });

    const result = await taskRollover(db, nightOf("2026-10-21"));
    expect(result).toEqual({ rolled: 2, escalated: 0 });

    const row = await getTask(overdue.id);
    expect(row.rolloverCount).toBe(1);
    expect(row.lastRolledAt?.toISOString()).toBe(nightOf("2026-10-21").toISOString());
    expect((await getTask(unassigned.id)).rolloverCount).toBe(1);
    expect(await db.select().from(notification)).toHaveLength(0);
  });

  it("does not carry over a task waiting for somebody else", async () => {
    const waiting = await insertTask({
      title: "Antrag",
      eventId,
      dueAt: dueOn("2026-10-19"),
      status: "waiting_external",
      assigneeId: cat.staff.ben.id,
    });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 0, escalated: 0 });
    const row = await getTask(waiting.id);
    expect(row.rolloverCount).toBe(0);
    expect(row.lastRolledAt).toBeNull();
  });

  it("leaves finished, future, today's and undated tasks alone", async () => {
    const ids = [
      await insertTask({
        title: "done",
        eventId,
        dueAt: dueOn("2026-10-10"),
        status: "done",
        completedAt: new Date(),
      }),
      await insertTask({
        title: "skipped",
        eventId,
        dueAt: dueOn("2026-10-10"),
        status: "skipped",
      }),
      await insertTask({
        title: "cancelled",
        eventId,
        dueAt: dueOn("2026-10-10"),
        status: "cancelled",
      }),
      await insertTask({ title: "today", eventId, dueAt: dueOn("2026-10-21") }),
      await insertTask({ title: "future", eventId, dueAt: dueOn("2026-11-01") }),
      await insertTask({ title: "undated", eventId }),
    ];
    // a task of a cancelled event is not nagged about either
    const cancelled = await insertEvent(cat, "Abgesagt", "2026-10-30");
    await db.update(event).set({ status: "cancelled" }).where(eq(event.id, cancelled.id));
    const orphan = await insertTask({
      title: "event abgesagt",
      eventId: cancelled.id,
      dueAt: dueOn("2026-10-10"),
    });

    expect((await taskRollover(db, nightOf("2026-10-21"))).rolled).toBe(0);
    for (const t of [...ids, orphan]) expect((await getTask(t.id)).rolloverCount).toBe(0);
  });

  it("rolls event-less tasks too", async () => {
    const t = await insertTask({
      title: "Büro",
      dueAt: dueOn("2026-10-20"),
      assigneeId: cat.staff.anna.id,
    });
    await taskRollover(db, nightOf("2026-10-21"));
    expect((await getTask(t.id)).rolloverCount).toBe(1);
  });

  it("counts a task once per Berlin day, however often the job runs", async () => {
    const t = await insertTask({
      title: "A",
      eventId,
      dueAt: dueOn("2026-10-20"),
      assigneeId: cat.staff.anna.id,
    });
    await taskRollover(db, nightOf("2026-10-21"));
    const again = await taskRollover(db, new Date(nightOf("2026-10-21").getTime() + 6 * 3_600_000));
    expect(again).toEqual({ rolled: 0, escalated: 0 });
    expect((await getTask(t.id)).rolloverCount).toBe(1);

    // the next nights count again; the escalation is recorded once, at the third carry-over
    for (const night of ["2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25"])
      await taskRollover(db, nightOf(night));
    expect((await getTask(t.id)).rolloverCount).toBe(5);
    expect((await escalations()).map((l) => l.dedupeKey)).toEqual([
      `task:${t.id}:escalated:3:${manager.id}`,
    ]);
    expect(await db.select().from(notification)).toHaveLength(0);
  });

  it("counts a day the job missed only once", async () => {
    const t = await insertTask({ title: "A", eventId, dueAt: dueOn("2026-10-14") });
    await taskRollover(db, nightOf("2026-10-21"));
    expect((await getTask(t.id)).rolloverCount).toBe(1);
  });

  it("records an escalation to the manager when a task reaches its third carry-over, once", async () => {
    const t = await insertTask({
      title: "Hängt fest",
      eventId,
      dueAt: dueOn("2026-10-18"),
      assigneeId: cat.staff.ben.id,
      rolloverCount: 2,
    });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 1, escalated: 1 });
    const log = await escalations();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      subjectType: "task",
      subjectId: t.id,
      level: 2,
      escalatedToStaffMemberId: manager.id,
      reason: "rollover:3",
    });
    expect(await db.select().from(notification)).toHaveLength(0);

    // the 4th night records nothing
    expect(await taskRollover(db, nightOf("2026-10-22"))).toEqual({ rolled: 1, escalated: 0 });
    expect(await escalations()).toHaveLength(1);
    expect((await getTask(t.id)).rolloverCount).toBe(4);
  });

  it("does not escalate a subtask on its own", async () => {
    const parent = await insertTask({ title: "Eltern", eventId, dueAt: dueOn("2026-11-10") });
    await insertTask({
      title: "Kind",
      eventId,
      dueAt: dueOn("2026-10-18"),
      parentTaskId: parent.id,
      rolloverCount: 2,
    });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 1, escalated: 0 });
    expect(await escalations()).toHaveLength(0);
  });

  describe("uses the deadline sweep's filters: counted, but no escalation", () => {
    it("for a snoozed task reaching its third carry-over", async () => {
      const t = await insertTask({
        title: "Zurückgestellt",
        eventId,
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
        snoozedUntil: "2026-10-26",
      });
      expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 1, escalated: 0 });
      expect((await getTask(t.id)).rolloverCount).toBe(3);
      expect(await escalations()).toHaveLength(0);
    });

    it("but once the snooze ends on the day of the third carry-over", async () => {
      const t = await insertTask({
        title: "Zurückgestellt",
        eventId,
        dueAt: dueOn("2026-10-20"),
        assigneeId: cat.staff.anna.id,
        snoozedUntil: "2026-10-23",
      });
      await taskRollover(db, nightOf("2026-10-21"));
      await taskRollover(db, nightOf("2026-10-22"));
      await taskRollover(db, nightOf("2026-10-23"));
      expect((await getTask(t.id)).rolloverCount).toBe(3);
      expect((await escalations()).map((l) => l.subjectId)).toEqual([t.id]);
    });

    it("for leftovers of a market that is over (more than 7 days ago)", async () => {
      const past = await insertEvent(cat, "Vorbei", "2026-10-10");
      const recent = await insertEvent(cat, "Gerade vorbei", "2026-10-15");
      const leftoverAtThree = await insertTask({
        title: "Reste 3",
        eventId: past.id,
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
      });
      const followUpAtThree = await insertTask({
        title: "Belege zuordnen",
        eventId: recent.id,
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.ben.id,
        rolloverCount: 2,
      });
      expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 2, escalated: 1 });
      expect((await getTask(leftoverAtThree.id)).rolloverCount).toBe(3);
      // the market that ended 6 days ago is still current
      expect((await escalations()).map((l) => l.subjectId)).toEqual([followUpAtThree.id]);
    });

    it("for tasks more than 30 days overdue", async () => {
      const oldAtThree = await insertTask({
        title: "Uralt 3",
        eventId,
        dueAt: dueOn("2026-09-19"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
      });
      expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 1, escalated: 0 });
      expect((await getTask(oldAtThree.id)).rolloverCount).toBe(3);
      expect(await escalations()).toHaveLength(0);
    });
  });

  it("escalates to managers only, and to the owners when there is no manager", async () => {
    await insertStaff("Otto Büro", { userId: "user-off", role: "staff" });
    const t = await insertTask({
      title: "A",
      eventId,
      dueAt: dueOn("2026-10-18"),
      rolloverCount: 2,
    });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 1, escalated: 1 });
    expect((await escalations()).map((l) => l.escalatedToStaffMemberId)).toEqual([manager.id]);
    expect((await getTask(t.id)).rolloverCount).toBe(3);

    await resetDatabase();
    cat = await seedCatalogue();
    const e = await insertEvent(cat, "Ohne Chef", "2026-11-14");
    await insertTask({ title: "B", eventId: e.id, dueAt: dueOn("2026-10-18"), rolloverCount: 2 });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({ rolled: 1, escalated: 0 });

    const owner = await insertStaff("Olga Inhaberin", { userId: "user-own", role: "owner" });
    await insertTask({ title: "C", eventId: e.id, dueAt: dueOn("2026-10-19"), rolloverCount: 2 });
    expect(await taskRollover(db, nightOf("2026-10-22"))).toEqual({ rolled: 2, escalated: 1 });
    expect((await escalations()).map((l) => l.escalatedToStaffMemberId)).toEqual([owner.id]);
  });

  it("uses the Berlin day: right after midnight Berlin a task due yesterday is overdue", async () => {
    const t = await insertTask({ title: "A", eventId, dueAt: dueOn("2026-10-21") });
    // 2026-10-21 23:30 UTC = 2026-10-22 01:30 Berlin
    await taskRollover(db, new Date("2026-10-21T23:30:00Z"));
    expect((await getTask(t.id)).rolloverCount).toBe(1);
    // 2026-10-21 21:30 UTC = 23:30 Berlin on the 21st: still the due day
    const u = await insertTask({ title: "B", eventId, dueAt: dueOn("2026-10-22") });
    await taskRollover(db, new Date("2026-10-22T21:30:00Z"));
    expect((await getTask(u.id)).rolloverCount).toBe(0);
  });
});
