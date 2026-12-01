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

const mails = (reason: "rolled_over" | "escalated") =>
  db.select().from(notification).where(eq(notification.reason, reason));

describe("taskRollover", () => {
  it("is registered as a nightly job at 00:05", () => {
    expect(JOBS["task-rollover"].cron).toBe("5 0 * * *");
  });

  it("carries over overdue unfinished tasks and tells the assignee", async () => {
    const overdue = await insertTask({
      title: "Schilder abholen",
      eventId,
      dueAt: dueOn("2026-10-20"),
      assigneeId: cat.staff.anna.id,
      boardColumn: "this_week",
    });
    const unassigned = await insertTask({
      title: "Ohne Person",
      eventId,
      dueAt: dueOn("2026-10-18"),
    });

    const result = await taskRollover(db, nightOf("2026-10-21"));
    expect(result).toEqual({ rolled: 2, notified: 1, escalated: 0 });

    const row = await getTask(overdue.id);
    expect(row.rolloverCount).toBe(1);
    expect(row.lastRolledAt?.toISOString()).toBe(nightOf("2026-10-21").toISOString());
    // the manual-move override lapses with the due date
    expect(row.boardColumn).toBeNull();
    expect((await getTask(unassigned.id)).rolloverCount).toBe(1);

    const notes = await mails("rolled_over");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      recipientStaffMemberId: cat.staff.anna.id,
      subjectType: "task",
      subjectId: overdue.id,
      severity: "info",
      dedupeKey: `task:${overdue.id}:rolled-over:1`,
      link: `/veranstaltungen/${eventId}/board?aufgabe=${overdue.id}`,
    });
    expect(notes[0]?.title).toContain("Schilder abholen");
  });

  it("does not carry over a task waiting for somebody else, but its column override lapses", async () => {
    const waiting = await insertTask({
      title: "Antrag",
      eventId,
      dueAt: dueOn("2026-10-19"),
      status: "waiting_external",
      assigneeId: cat.staff.ben.id,
      boardColumn: "this_week",
    });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({
      rolled: 0,
      notified: 0,
      escalated: 0,
    });
    const row = await getTask(waiting.id);
    expect(row.rolloverCount).toBe(0);
    expect(row.lastRolledAt).toBeNull();
    expect(row.boardColumn).toBeNull();
    expect(await mails("rolled_over")).toHaveLength(0);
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
    expect((await mails("rolled_over"))[0]?.link).toBe(`/?aufgabe=${t.id}`);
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
    expect(again).toEqual({ rolled: 0, notified: 0, escalated: 0 });
    expect((await getTask(t.id)).rolloverCount).toBe(1);
    expect(await mails("rolled_over")).toHaveLength(1);

    // the next nights count again, but the assignee was told once (no nightly repeats)
    for (const night of ["2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25"])
      await taskRollover(db, nightOf(night));
    expect((await getTask(t.id)).rolloverCount).toBe(5);
    expect((await mails("rolled_over")).map((n) => n.dedupeKey)).toEqual([
      `task:${t.id}:rolled-over:1`,
    ]);
    // and the managers once, at the third carry-over
    expect((await mails("escalated")).map((n) => n.dedupeKey)).toEqual([
      `task:${t.id}:escalated:3`,
    ]);
  });

  it("counts a day the job missed only once", async () => {
    const t = await insertTask({ title: "A", eventId, dueAt: dueOn("2026-10-14") });
    await taskRollover(db, nightOf("2026-10-21"));
    expect((await getTask(t.id)).rolloverCount).toBe(1);
  });

  it("tells the manager when a task reaches its third carry-over, once", async () => {
    const t = await insertTask({
      title: "Hängt fest",
      eventId,
      dueAt: dueOn("2026-10-18"),
      assigneeId: cat.staff.ben.id,
      rolloverCount: 2,
    });
    const result = await taskRollover(db, nightOf("2026-10-21"));
    expect(result.escalated).toBe(1);
    const [escalation] = await mails("escalated");
    expect(escalation).toMatchObject({
      recipientStaffMemberId: manager.id,
      subjectId: t.id,
      dedupeKey: `task:${t.id}:escalated:3`,
      severity: "warning",
    });
    expect(escalation?.title).toContain("3×");
    expect(escalation?.body).toContain("Ben Test");
    const log = await db.select().from(escalationLog);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      subjectId: t.id,
      level: 2,
      escalatedToStaffMemberId: manager.id,
    });

    // the assignee is not told again at the third carry-over (only at the first)
    expect(result.notified).toBe(0);
    expect(await mails("rolled_over")).toHaveLength(0);

    // the 4th night notifies nobody
    const next = await taskRollover(db, nightOf("2026-10-22"));
    expect(next).toEqual({ rolled: 1, notified: 0, escalated: 0 });
    expect(await mails("escalated")).toHaveLength(1);
    expect(await mails("rolled_over")).toHaveLength(0);
    expect((await getTask(t.id)).rolloverCount).toBe(4);
  });

  describe("uses the deadline sweep's filters: counted, but no notice", () => {
    it("for a permit's own task (decision 2026-12-01): no rolled_over, no escalation", async () => {
      const apply = await insertTask({
        title: "Sondernutzung beantragen",
        eventId,
        source: "permit",
        dueAt: dueOn("2026-10-20"),
        assigneeId: cat.staff.anna.id,
        boardColumn: "this_week",
      });
      const applyAtThree = await insertTask({
        title: "Standrohr beantragen",
        eventId,
        source: "permit",
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.ben.id,
        rolloverCount: 2,
      });
      const normal = await insertTask({
        title: "Schilder abholen",
        eventId,
        dueAt: dueOn("2026-10-20"),
        assigneeId: cat.staff.ben.id,
      });
      const normalAtThree = await insertTask({
        title: "Hängt fest",
        eventId,
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
      });

      expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({
        rolled: 4,
        notified: 1,
        escalated: 1,
      });
      // still counted like any other task, and the board override lapses
      const row = await getTask(apply.id);
      expect(row.rolloverCount).toBe(1);
      expect(row.lastRolledAt?.toISOString()).toBe(nightOf("2026-10-21").toISOString());
      expect(row.boardColumn).toBeNull();
      expect((await getTask(applyAtThree.id)).rolloverCount).toBe(3);
      // only the normal tasks notify
      expect((await mails("rolled_over")).map((n) => n.subjectId)).toEqual([normal.id]);
      expect((await mails("escalated")).map((n) => n.subjectId)).toEqual([normalAtThree.id]);
      expect((await db.select().from(escalationLog)).map((l) => l.subjectId)).toEqual([
        normalAtThree.id,
      ]);
    });

    it("for a snoozed task, and not later once the snooze ends", async () => {
      const t = await insertTask({
        title: "Zurückgestellt",
        eventId,
        dueAt: dueOn("2026-10-20"),
        assigneeId: cat.staff.anna.id,
        snoozedUntil: "2026-10-23",
      });
      expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({
        rolled: 1,
        notified: 0,
        escalated: 0,
      });
      expect((await getTask(t.id)).rolloverCount).toBe(1);
      // back on the snooze date, but the first carry-over is gone: told once means at most once
      await taskRollover(db, nightOf("2026-10-22"));
      await taskRollover(db, nightOf("2026-10-23"));
      expect((await getTask(t.id)).rolloverCount).toBe(3);
      expect(await mails("rolled_over")).toHaveLength(0);
      // the third carry-over falls on the snooze date: the task is back, so the managers are told
      expect((await mails("escalated")).map((n) => n.subjectId)).toEqual([t.id]);
    });

    it("for a snoozed task reaching its third carry-over: no escalation", async () => {
      const t = await insertTask({
        title: "Zurückgestellt",
        eventId,
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
        snoozedUntil: "2026-10-26",
      });
      expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({
        rolled: 1,
        notified: 0,
        escalated: 0,
      });
      expect((await getTask(t.id)).rolloverCount).toBe(3);
      expect(await mails("escalated")).toHaveLength(0);
      expect(await db.select().from(escalationLog)).toHaveLength(0);
    });

    it("for leftovers of a market that is over (more than 7 days ago)", async () => {
      const past = await insertEvent(cat, "Vorbei", "2026-10-10");
      const recent = await insertEvent(cat, "Gerade vorbei", "2026-10-15");
      const leftover = await insertTask({
        title: "Reste",
        eventId: past.id,
        dueAt: dueOn("2026-10-20"),
        assigneeId: cat.staff.anna.id,
      });
      const leftoverAtThree = await insertTask({
        title: "Reste 3",
        eventId: past.id,
        dueAt: dueOn("2026-10-18"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
      });
      const followUp = await insertTask({
        title: "Belege zuordnen",
        eventId: recent.id,
        dueAt: dueOn("2026-10-20"),
        assigneeId: cat.staff.ben.id,
      });
      const result = await taskRollover(db, nightOf("2026-10-21"));
      expect(result).toEqual({ rolled: 3, notified: 1, escalated: 0 });
      expect((await getTask(leftover.id)).rolloverCount).toBe(1);
      expect((await getTask(leftoverAtThree.id)).rolloverCount).toBe(3);
      // the market that ended 6 days ago is still current
      expect((await mails("rolled_over")).map((n) => n.subjectId)).toEqual([followUp.id]);
      expect(await mails("escalated")).toHaveLength(0);
    });

    it("for tasks more than 30 days overdue", async () => {
      const old = await insertTask({
        title: "Uralt",
        eventId,
        dueAt: dueOn("2026-09-20"),
        assigneeId: cat.staff.anna.id,
      });
      const oldAtThree = await insertTask({
        title: "Uralt 3",
        eventId,
        dueAt: dueOn("2026-09-19"),
        assigneeId: cat.staff.anna.id,
        rolloverCount: 2,
      });
      const thirty = await insertTask({
        title: "Genau 30 Tage",
        eventId,
        dueAt: dueOn("2026-09-21"),
        assigneeId: cat.staff.ben.id,
      });
      const result = await taskRollover(db, nightOf("2026-10-21"));
      expect(result).toEqual({ rolled: 3, notified: 1, escalated: 0 });
      expect((await getTask(old.id)).rolloverCount).toBe(1);
      expect((await getTask(oldAtThree.id)).rolloverCount).toBe(3);
      expect((await mails("rolled_over")).map((n) => n.subjectId)).toEqual([thirty.id]);
      expect(await mails("escalated")).toHaveLength(0);
    });
  });

  it("does not escalate to people who are not managers, and copes with no manager at all", async () => {
    await db.delete(notification);
    await insertStaff("Otto Büro", { userId: "user-off", role: "staff" });
    const t = await insertTask({
      title: "A",
      eventId,
      dueAt: dueOn("2026-10-18"),
      rolloverCount: 2,
    });
    const result = await taskRollover(db, nightOf("2026-10-21"));
    expect(result.escalated).toBe(1); // only the manager from the fixture
    expect((await mails("escalated")).map((n) => n.recipientStaffMemberId)).toEqual([manager.id]);
    expect((await getTask(t.id)).rolloverCount).toBe(3);

    await resetDatabase();
    cat = await seedCatalogue();
    const e = await insertEvent(cat, "Ohne Chef", "2026-11-14");
    await insertTask({ title: "B", eventId: e.id, dueAt: dueOn("2026-10-18"), rolloverCount: 2 });
    expect(await taskRollover(db, nightOf("2026-10-21"))).toEqual({
      rolled: 1,
      notified: 0,
      escalated: 0,
    });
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
