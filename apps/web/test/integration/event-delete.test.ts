import {
  auditLog,
  checklist,
  document,
  escalationLog,
  event,
  eventDuty,
  expense,
  marketPermitBlueprint,
  notification,
  payable,
  permit,
  shift,
  task,
} from "@marktwerk/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db";
import { deleteEvent, getEventDeleteInfo } from "@/server/services/event-lifecycle";
import { createEventsFromPreset } from "@/server/services/events";
import { setPermitStatus } from "@/server/services/permits";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";
import { insertEvent, insertTask } from "../helpers/tasks";

/** "Veranstaltung löschen": permanent, confirmed by typing the name, blocked by restricting rows. */

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Actor;
let eventId: string;
const NAME = "Flohmarkt Bilk";

const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");
const exists = async (id: string) =>
  (await db.select({ id: event.id }).from(event).where(eq(event.id, id))).length === 1;

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  eventId = (await insertEvent(cat, NAME, "2026-11-14", [])).id;
});

afterAll(async () => {
  await db.$client.end();
});

describe("deleteEvent", () => {
  it("removes the event with its tasks, checklists, duties and permit links; the permit stays", async () => {
    const [list] = await db.insert(checklist).values({ eventId, name: "Checkliste" }).returning();
    await insertTask({ title: "A", eventId, checklistId: list?.id });
    await insertTask({ title: "B", eventId });
    const other = await insertEvent(cat, "Anderer", "2026-11-15");
    const kept = await insertTask({ title: "Bleibt", eventId: other.id });
    await db.insert(eventDuty).values({
      eventId,
      dutyRoleId: cat.roles.lead.id,
      staffMemberId: cat.staff.anna.id,
    });
    await db.insert(permit).values([
      {
        scope: "market_season",
        presetId: cat.presets.flea.id,
        season: 2026,
        category: "city",
        title: "Marktgenehmigung",
      },
      {
        scope: "event",
        eventId,
        season: 2026,
        category: "city",
        title: "Halteverbot",
      },
    ]);

    await expect(deleteEvent(owner, eventId, NAME)).resolves.toEqual({ name: NAME });

    expect(await exists(eventId)).toBe(false);
    expect(await db.select().from(task).where(eq(task.eventId, eventId))).toHaveLength(0);
    expect(await db.select().from(checklist).where(eq(checklist.eventId, eventId))).toHaveLength(0);
    expect(await db.select().from(eventDuty).where(eq(eventDuty.eventId, eventId))).toHaveLength(0);
    // Per-event permit cascades; market season permit stays.
    const remainingPermits = await db.select().from(permit);
    expect(remainingPermits.map((r) => r.title)).toEqual(["Marktgenehmigung"]);
    expect(await exists(other.id)).toBe(true);
    expect(await db.select().from(task).where(eq(task.id, kept.id))).toHaveLength(1);
  });

  it("leaves no notification or escalation row about the event or its tasks (AU44)", async () => {
    const own = await insertTask({ title: "Plakate", eventId });
    const other = await insertEvent(cat, "Anderer", "2026-11-15");
    const kept = await insertTask({ title: "Bleibt", eventId: other.id });
    const about = (subjectType: string, subjectId: string, recipient: string | null) => ({
      recipientStaffMemberId: recipient,
      reason: "overdue" as const,
      subjectType,
      subjectId,
      title: "Überfällig",
      dedupeKey: `t:${subjectType}:${subjectId}:${recipient ?? "company"}`,
    });
    await db
      .insert(notification)
      .values([
        about("task", own.id, cat.staff.anna.id),
        about("task", own.id, null),
        about("event", eventId, cat.staff.ben.id),
        about("task", kept.id, cat.staff.anna.id),
      ]);
    await db.insert(escalationLog).values([
      { subjectType: "task", subjectId: own.id, level: 2, dedupeKey: "e:own" },
      { subjectType: "task", subjectId: kept.id, level: 2, dedupeKey: "e:kept" },
    ]);

    await deleteEvent(owner, eventId, NAME);

    const left = await db.select().from(notification);
    expect(left.map((n) => n.subjectId)).toEqual([kept.id]);
    const logs = await db.select().from(escalationLog);
    expect(logs.map((l) => l.subjectId)).toEqual([kept.id]);
  });

  it("writes the audit entry first, with a snapshot and the cascaded counts", async () => {
    await insertTask({ title: "A", eventId });
    await insertTask({ title: "B", eventId });
    await deleteEvent(owner, eventId, `  ${NAME}  `);
    const [row] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "event.delete"), eq(auditLog.entityId, eventId)));
    expect(row).toMatchObject({ actorId: owner.id, entityType: "event" });
    expect(row?.diff).toMatchObject({
      name: NAME,
      startsOn: "2026-11-14",
      status: "planned",
      cascaded: { tasks: 2, checklists: 0, duties: 0, permits: 0 },
    });
  });

  it("rejects a wrong name (case-sensitive) and deletes nothing", async () => {
    for (const typed of ["", "flohmarkt bilk", "Flohmarkt", `${NAME}x`])
      await expect(deleteEvent(owner, eventId, typed)).rejects.toMatchObject({
        code: "name_mismatch",
      });
    expect(await exists(eventId)).toBe(true);
    expect(
      await db.select().from(auditLog).where(eq(auditLog.action, "event.delete")),
    ).toHaveLength(0);
  });

  it("says not_found for an unknown event", async () => {
    await expect(
      deleteEvent(owner, "00000000-0000-4000-8000-000000000000", NAME),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("is blocked by payables, expenses, shifts and documents (archived ones too), with counts", async () => {
    await db.insert(payable).values({
      title: "Standmiete",
      scope: "event",
      eventId,
      category: "other",
      totalGrossCents: 1000,
      archivedAt: new Date(),
    });
    await db
      .insert(expense)
      .values({ spentOn: "2026-11-01", amountCents: 500, description: "Nägel", eventId });
    await db.insert(shift).values([
      { eventId, staffMemberId: cat.staff.anna.id, workDate: "2026-11-14" },
      { eventId, staffMemberId: cat.staff.ben.id, workDate: "2026-11-14" },
    ]);
    const file = (n: number, link: Partial<typeof document.$inferInsert>) => ({
      kind: "other" as const,
      fileName: `f${n}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 1,
      sha256: String(n).repeat(64),
      storageKey: `k/${n}.pdf`,
      ...link,
    });
    await db.insert(document).values(file(1, { eventId }));

    const expected = { payables: 1, expenses: 1, shifts: 2, documents: 1 };
    await expect(deleteEvent(owner, eventId, NAME)).rejects.toMatchObject({
      code: "blocked",
      detail: expected,
    });
    expect((await getEventDeleteInfo(owner, eventId)).blockers).toEqual(expected);
    expect(await exists(eventId)).toBe(true);
    expect(
      await db.select().from(auditLog).where(eq(auditLog.action, "event.delete")),
    ).toHaveLength(0);
  });

  it("counts a document attached to one of the event's tasks as a blocker", async () => {
    const t = await insertTask({ title: "Mit Beleg", eventId });
    await db.insert(document).values({
      kind: "other",
      fileName: "t.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1,
      sha256: "b".repeat(64),
      storageKey: "k/t.pdf",
      taskId: t.id,
    });
    await expect(deleteEvent(owner, eventId, NAME)).rejects.toMatchObject({
      code: "blocked",
      detail: { documents: 1 },
    });
    expect(await exists(eventId)).toBe(true);
  });

  it("reports no blockers for a clean event, with its dates and nothing to lose", async () => {
    expect(await getEventDeleteInfo(owner, eventId)).toEqual({
      name: NAME,
      startsOn: "2026-11-14",
      endsOn: "2026-11-14",
      blockers: { payables: 0, expenses: 0, shifts: 0, documents: 0 },
      losses: { tasks: 0, permitLinks: 0, permits: 0, duties: 0, checklists: 0, notes: false },
    });
  });

  it("names what the deletion takes with it (UX-061): tasks incl. subtasks, links, duties, notes", async () => {
    const [list] = await db.insert(checklist).values({ eventId, name: "Checkliste" }).returning();
    const parent = await insertTask({ title: "A", eventId, checklistId: list?.id });
    await insertTask({ title: "A.1", eventId, parentTaskId: parent.id });
    await insertTask({ title: "B", eventId, status: "skipped" });
    await db.insert(eventDuty).values({
      eventId,
      dutyRoleId: cat.roles.lead.id,
      staffMemberId: cat.staff.anna.id,
    });
    await db.insert(permit).values({
      scope: "event",
      eventId,
      season: 2026,
      category: "city",
      title: "Halteverbot",
    });
    await db.update(event).set({ notes: "Schlüssel bei Herrn K." }).where(eq(event.id, eventId));

    expect((await getEventDeleteInfo(owner, eventId)).losses).toEqual({
      tasks: 3,
      permitLinks: 0,
      permits: 1,
      duties: 1,
      checklists: 1,
      notes: true,
    });
  });

  it.each(["staff", "field"] as const)("is forbidden for the %s role", async (role) => {
    const actor = await createActor(role);
    expect(isForbidden(await deleteEvent(actor, eventId, NAME).catch((e) => e))).toBe(true);
    expect(isForbidden(await getEventDeleteInfo(actor, eventId).catch((e) => e))).toBe(true);
    expect(await exists(eventId)).toBe(true);
  });

  it("lets a manager delete", async () => {
    const manager = await createActor("manager");
    await deleteEvent(manager, eventId, NAME);
    expect(await exists(eventId)).toBe(false);
  });
});

describe("deleteEvent cascades per-event permits and flags applied season permits (ADR 0026)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-26T10:00:00+01:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function blueprints() {
    await db.insert(marketPermitBlueprint).values([
      {
        presetId: cat.presets.flea.id,
        category: "city",
        title: "Standrohr",
        scope: "per_season",
        leadTimeDays: 120,
      },
      {
        presetId: cat.presets.flea.id,
        category: "city",
        title: "Halteverbot",
        scope: "per_event",
        leadTimeDays: 21,
      },
    ]);
  }
  async function dates(...days: string[]) {
    const made = await createEventsFromPreset(owner, cat.presets.flea.id, days);
    return made.map((m) => m.id);
  }
  const eventName = async (id: string) =>
    (await db.select({ name: event.name }).from(event).where(eq(event.id, id)))[0]?.name as string;

  it("cascades per-event permits and flags an applied season permit with datesChangedAt", async () => {
    await blueprints();
    const [first] = (await dates("2031-05-18", "2031-06-15")) as [string, string];
    const [seasonPermit] = await db.select().from(permit).where(eq(permit.scope, "market_season"));
    expect(seasonPermit?.title).toBe("Standrohr");
    await setPermitStatus(owner, seasonPermit?.id as string, "applied");

    expect((await getEventDeleteInfo(owner, first)).losses.permits).toBe(1);
    await deleteEvent(owner, first, await eventName(first));

    // Per-event permit for `first` was deleted; second date's Halteverbot remains.
    expect(await db.select().from(permit).where(eq(permit.eventId, first))).toHaveLength(0);
    // Applied season permit is flagged for follow-up notification.
    const [reloaded] = await db
      .select()
      .from(permit)
      .where(eq(permit.id, seasonPermit?.id as string));
    expect(reloaded?.datesChangedAt).not.toBeNull();
  });

  it("removes the notifications about the date's own permits it deletes; the season permit's stay (AU44)", async () => {
    await blueprints();
    const [first] = (await dates("2031-05-18", "2031-06-15")) as [string, string];
    const [own] = await db.select().from(permit).where(eq(permit.eventId, first));
    const [season] = await db.select().from(permit).where(eq(permit.scope, "market_season"));
    const about = (subjectId: string, key: string) => ({
      recipientStaffMemberId: cat.staff.anna.id,
      reason: "permit_apply_by" as const,
      subjectType: "permit",
      subjectId,
      title: "Frist",
      dedupeKey: key,
    });
    await db
      .insert(notification)
      .values([about(own?.id as string, "p:own"), about(season?.id as string, "p:season")]);

    await deleteEvent(owner, first, await eventName(first));

    const left = await db
      .select()
      .from(notification)
      .where(inArray(notification.dedupeKey, ["p:own", "p:season"]));
    expect(left.map((n) => n.dedupeKey)).toEqual(["p:season"]);
  });
});
