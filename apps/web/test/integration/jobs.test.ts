import {
  escalationLog,
  event,
  eventPermit,
  notification,
  notificationPreference,
  obligation,
  outboundMessage,
  permit,
  settings,
  staffMember,
  task,
} from "@marktwerk/db/schema";
import {
  CLAIM_TIMEOUT_MS,
  createMailTransport,
  dailyDigest,
  deadlineSweep,
  type MailTransport,
  sendQueuedEmails,
} from "@marktwerk/jobs";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { fakeSmtpServer, parseReceived } from "../helpers/fake-smtp";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

/** Wed 21.10.2026, 12:00 Berlin (CEST). */
const NOW = new Date("2026-10-21T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(NOW.getTime() + days * DAY);

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let annaId: string;
let benId: string;
let olgaId: string;
let fieldId: string;

/** Writes the company settings row (the jobs read the email switches from it). */
const setEmail = async (emailEnabled: boolean, dailyDigestEnabled = true) => {
  await db
    .insert(settings)
    .values({ id: 1, companyName: "Test GmbH", emailEnabled, dailyDigestEnabled })
    .onConflictDoUpdate({ target: settings.id, set: { emailEnabled, dailyDigestEnabled } });
};

beforeEach(async () => {
  await resetDatabase();
  await setEmail(true);
  cat = await seedCatalogue();
  // Anna works in the office (staff), Ben is the manager, Olga the owner, Fritz is field crew.
  await createActor("staff");
  await createActor("manager");
  await createActor("owner");
  await createActor("field");
  annaId = cat.staff.anna.id;
  benId = cat.staff.ben.id;
  const [olga, fritz] = await db
    .insert(staffMember)
    .values([
      { displayName: "Olga Test", firstName: "Olga", lastName: "Test" },
      { displayName: "Fritz Test", firstName: "Fritz", lastName: "Test" },
    ])
    .returning();
  olgaId = olga?.id ?? "";
  fieldId = fritz?.id ?? "";
  const link = (id: string, userId: string, email: string) =>
    db.update(staffMember).set({ userId, email }).where(eq(staffMember.id, id));
  await link(annaId, "user-staff", "anna@test.local");
  await link(benId, "user-manager", "ben@test.local");
  await link(olgaId, "user-owner", "olga@test.local");
  await link(fieldId, "user-field", "fritz@test.local");
});

afterAll(async () => {
  await db.$client.end();
});

type NewTask = typeof task.$inferInsert;
const addTask = async (values: NewTask) => {
  const [row] = await db.insert(task).values(values).returning();
  if (!row) throw new Error("no task");
  return row;
};
type NewPermit = Partial<typeof permit.$inferInsert>;
const addPermit = async (values: NewPermit = {}) => {
  const [row] = await db
    .insert(permit)
    .values({
      venueId: cat.venue.id,
      category: "city",
      permitType: "water",
      title: "Wasser 2027",
      ...values,
    })
    .returning();
  if (!row) throw new Error("no permit");
  return row;
};
const notificationsOf = async (staffId: string) =>
  db
    .select()
    .from(notification)
    .where(eq(notification.recipientStaffMemberId, staffId))
    .orderBy(asc(notification.createdAt), asc(notification.id));

describe("deadline sweep: tasks", () => {
  it("reminds the assignee at the stage of the priority and does it once", async () => {
    const t = await addTask({
      title: "Plakate bestellen",
      assigneeId: annaId,
      dueAt: daysFromNow(2),
    });
    await addTask({ title: "Ohne Person", dueAt: daysFromNow(-3) });
    await addTask({ title: "Weit weg", assigneeId: annaId, dueAt: daysFromNow(20) });
    await addTask({
      title: "Erledigt",
      assigneeId: annaId,
      dueAt: daysFromNow(-3),
      status: "done",
      completedAt: NOW,
    });
    await addTask({
      title: "Beantragen",
      assigneeId: annaId,
      dueAt: daysFromNow(-3),
      source: "permit",
    });

    const first = await deadlineSweep(db, NOW);
    expect(first).toMatchObject({ created: 1, escalated: 0, emails: 0 });
    const rows = await notificationsOf(annaId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: "due_soon",
      severity: "info",
      subjectType: "task",
      subjectId: t.id,
      link: `/?aufgabe=${t.id}`,
    });
    expect(rows[0]?.title).toBe("Fällig in 2 Tagen: Plakate bestellen");
    expect(rows[0]?.dedupeKey).toBe(`task:${t.id}:due-3d:${daysFromNow(2).toISOString()}`);

    // Idempotent: a second and third sweep add nothing.
    expect(await deadlineSweep(db, NOW)).toMatchObject({ created: 0, escalated: 0, emails: 0 });
    expect(await deadlineSweep(db, new Date(NOW.getTime() + 60 * 60 * 1000))).toMatchObject({
      created: 0,
    });

    // Closer to the deadline the next stage fires, once.
    const later = new Date(daysFromNow(2).getTime() - 12 * 60 * 60 * 1000);
    expect((await deadlineSweep(db, later)).created).toBe(1);
    expect((await deadlineSweep(db, later)).created).toBe(0);
    const stages = (await notificationsOf(annaId)).map((r) => r.dedupeKey?.split(":")[2]);
    expect(stages).toEqual(["due-3d", "due-1d"]);
  });

  it("re-arms the reminders when the due date moves", async () => {
    const t = await addTask({ title: "Aufgabe", assigneeId: annaId, dueAt: daysFromNow(2) });
    await deadlineSweep(db, NOW);
    await db
      .update(task)
      .set({ dueAt: daysFromNow(2.5) })
      .where(eq(task.id, t.id));
    expect((await deadlineSweep(db, NOW)).created).toBe(1);
  });

  it("an overdue high-priority task: assignee gets critical + immediate email, manager only gets the escalation", async () => {
    const t = await addTask({
      title: "Halteverbot aufstellen",
      assigneeId: annaId,
      priority: "high",
      dueAt: daysFromNow(-2),
      eventId: null,
    });
    const result = await deadlineSweep(db, NOW);
    expect(result).toMatchObject({ created: 2, escalated: 1, emails: 2 });

    const anna = await notificationsOf(annaId);
    expect(anna).toHaveLength(1);
    expect(anna[0]).toMatchObject({ reason: "overdue", severity: "critical" });

    const ben = await notificationsOf(benId);
    expect(ben).toHaveLength(1);
    expect(ben[0]).toMatchObject({
      reason: "escalated",
      severity: "critical",
      subjectType: "task",
      subjectId: t.id,
    });
    expect(ben[0]?.title).toBe("Eskaliert: Halteverbot aufstellen ist seit 2 Tagen überfällig");
    expect(ben[0]?.body).toContain("zuständig: Anna Test");
    // The owner and the field user are not told.
    expect(await notificationsOf(olgaId)).toHaveLength(0);
    expect(await notificationsOf(fieldId)).toHaveLength(0);

    const log = await db.select().from(escalationLog);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      subjectType: "task",
      subjectId: t.id,
      level: 2,
      escalatedToStaffMemberId: benId,
    });

    const mails = await db
      .select()
      .from(outboundMessage)
      .orderBy(asc(outboundMessage.recipientAddress));
    expect(mails.map((m) => [m.recipientAddress, m.templateKey, m.status])).toEqual([
      ["anna@test.local", "notification.immediate", "queued"],
      ["ben@test.local", "notification.immediate", "queued"],
    ]);
    expect(mails[1]?.subject).toContain("Eskaliert: Halteverbot aufstellen");
    expect(mails[1]?.renderedText).toContain("http://localhost:3000/?aufgabe=");

    // Nothing again on the next sweeps.
    expect(await deadlineSweep(db, NOW)).toMatchObject({ created: 0, escalated: 0, emails: 0 });
    expect(await deadlineSweep(db, daysFromNow(0.1))).toMatchObject({
      created: 0,
      escalated: 0,
      emails: 0,
    });
    expect(await db.select().from(outboundMessage)).toHaveLength(2);
  });

  it("leaves snoozed tasks alone until their snooze date", async () => {
    const reminded = await addTask({
      title: "Plakate bestellen",
      assigneeId: annaId,
      dueAt: daysFromNow(2),
      snoozedUntil: "2026-10-23",
    });
    const overdue = await addTask({
      title: "Halteverbot aufstellen",
      assigneeId: annaId,
      priority: "high",
      dueAt: daysFromNow(-2),
      snoozedUntil: "2026-10-22",
    });
    expect(await deadlineSweep(db, NOW)).toMatchObject({ created: 0, escalated: 0, emails: 0 });
    expect(await notificationsOf(annaId)).toHaveLength(0);
    expect(await notificationsOf(benId)).toHaveLength(0);

    // on the snooze date the next sweep picks them up (Thu 22.10. is the overdue one's date)
    const result = await deadlineSweep(db, daysFromNow(1));
    expect(result.created).toBeGreaterThan(0);
    const subjects = (await notificationsOf(annaId)).map((n) => n.subjectId);
    expect(subjects).toContain(overdue.id);
    expect(subjects).not.toContain(reminded.id);
    expect((await notificationsOf(benId)).map((n) => n.reason)).toEqual(["escalated"]);
  });

  it("does not escalate on the day it became overdue, nor normal-priority tasks", async () => {
    await addTask({
      title: "Frisch",
      assigneeId: annaId,
      priority: "high",
      dueAt: new Date(NOW.getTime() - 3 * 60 * 60 * 1000),
    });
    await addTask({
      title: "Normal",
      assigneeId: annaId,
      priority: "normal",
      dueAt: daysFromNow(-5),
    });
    const result = await deadlineSweep(db, NOW);
    expect(result.escalated).toBe(0);
    expect(await notificationsOf(benId)).toHaveLength(0);
    // The normal task is overdue for its assignee, without an immediate email; "Frisch" is due today (its due
    // time passed, but overdue goes by the Berlin day, AU17).
    expect((await notificationsOf(annaId)).map((n) => n.severity).sort()).toEqual([
      "info",
      "warning",
    ]);
    expect(result.emails).toBe(0);
  });

  it("AU17: a task due today 09:00 is not 'Überfällig' at 09:07, but the next day", async () => {
    const nine = new Date("2026-10-21T07:00:00Z"); // 09:00 Berlin
    const t = await addTask({
      title: "Kasse zählen",
      assigneeId: annaId,
      priority: "high",
      dueAt: nine,
    });
    await deadlineSweep(db, new Date("2026-10-21T07:07:00Z"));
    const today = await notificationsOf(annaId);
    expect(today.map((n) => n.title)).toEqual(["Fällig heute: Kasse zählen"]);
    expect(today.some((n) => n.reason === "overdue")).toBe(false);
    expect(await db.select().from(outboundMessage)).toHaveLength(0);
    // Still the due day at 23:59 Berlin: nothing new.
    expect((await deadlineSweep(db, new Date("2026-10-21T21:59:00Z"))).created).toBe(0);
    // 00:00 Berlin on the next day: overdue (no escalation yet, that needs a full day).
    const next = await deadlineSweep(db, new Date("2026-10-21T22:00:00Z"));
    expect(next).toMatchObject({ created: 1, escalated: 0 });
    const overdue = (await notificationsOf(annaId)).filter((n) => n.reason === "overdue");
    expect(overdue.map((n) => [n.subjectId, n.title])).toEqual([
      [t.id, "Überfällig: Kasse zählen"],
    ]);
  });

  it("AU17: a task waiting for somebody else is never overdue and never escalates", async () => {
    await addTask({
      title: "Antwort Ordnungsamt",
      assigneeId: annaId,
      priority: "high",
      status: "waiting_external",
      dueAt: daysFromNow(-3),
    });
    expect(await deadlineSweep(db, NOW)).toMatchObject({ created: 0, escalated: 0, emails: 0 });
    expect(await notificationsOf(annaId)).toHaveLength(0);
    expect(await notificationsOf(benId)).toHaveLength(0);
    expect(await db.select().from(escalationLog)).toHaveLength(0);
  });

  it("leaves old backlog (overdue for over 30 days) to the digest instead of flooding people", async () => {
    await addTask({
      title: "Uralt",
      assigneeId: annaId,
      priority: "high",
      dueAt: daysFromNow(-40),
    });
    await addPermit({
      status: "not_started",
      applyBy: "2026-08-01",
      responsibleStaffMemberId: annaId,
    });
    expect(await deadlineSweep(db, NOW)).toMatchObject({ created: 0, escalated: 0, emails: 0 });
    // personal reminders only: the backlog is in the center (company-wide), not in anybody's inbox
    expect(
      await db.select().from(notification).where(isNotNull(notification.recipientStaffMemberId)),
    ).toHaveLength(0);
    await dailyDigest(db, NOW);
    const [mail] = await db
      .select()
      .from(outboundMessage)
      .where(eq(outboundMessage.recipientAddress, "anna@test.local"));
    expect(mail?.renderedText).toContain("Uralt");
    expect(mail?.renderedText).toContain("Wasser 2027");
  });

  it("falls back to the owner when there is no manager", async () => {
    await db.update(staffMember).set({ userId: null }).where(eq(staffMember.id, benId));
    await addTask({
      title: "Kritisch",
      assigneeId: annaId,
      priority: "high",
      dueAt: daysFromNow(-2),
    });
    await deadlineSweep(db, NOW);
    expect((await notificationsOf(olgaId)).map((n) => n.reason)).toEqual(["escalated"]);
  });

  it("skips tasks of cancelled events", async () => {
    const [ev] = await db
      .insert(event)
      .values({
        eventTypeId: cat.type.id,
        venueId: cat.venue.id,
        name: "Abgesagt",
        season: 2026,
        startsOn: "2026-10-25",
        endsOn: "2026-10-25",
        schedule: cat.schedule,
        status: "cancelled",
        pricePerMCents: 0,
        bookingFeeCents: 0,
      })
      .returning();
    await addTask({
      title: "Aufgabe",
      assigneeId: annaId,
      dueAt: daysFromNow(-4),
      eventId: ev?.id,
    });
    expect((await deadlineSweep(db, NOW)).created).toBe(0);
  });
});

describe("deadline sweep: permits", () => {
  async function upcomingEvent(day = "2026-12-05") {
    const [ev] = await db
      .insert(event)
      .values({
        eventTypeId: cat.type.id,
        venueId: cat.venue.id,
        name: "Flohmarkt",
        season: Number(day.slice(0, 4)),
        startsOn: day,
        endsOn: day,
        schedule: cat.schedule,
        pricePerMCents: 0,
        bookingFeeCents: 0,
      })
      .returning();
    if (!ev) throw new Error("no event");
    return ev;
  }

  it("reminds the responsible person about apply-by and escalates the overdue permit to the manager", async () => {
    const p = await addPermit({
      status: "not_started",
      applyBy: "2026-10-18",
      responsibleStaffMemberId: annaId,
    });
    const result = await deadlineSweep(db, NOW);
    expect(result).toMatchObject({ created: 2, escalated: 1, emails: 2 });
    const anna = await notificationsOf(annaId);
    expect(anna).toHaveLength(1);
    expect(anna[0]).toMatchObject({
      reason: "permit_apply_by",
      severity: "critical",
      subjectType: "permit",
      subjectId: p.id,
      link: `/genehmigungen?genehmigung=${p.id}`,
      // The Ort tells the many applications of a season apart (SAI8).
      title: "Antrag überfällig: Wasser 2027 · Messeplatz Test",
    });
    const ben = await notificationsOf(benId);
    expect(ben.map((n) => n.reason)).toEqual(["escalated"]);
    expect(ben[0]?.title).toContain("Wasser 2027 · Messeplatz Test ist seit 3 Tagen überfällig");
    expect(await deadlineSweep(db, NOW)).toMatchObject({ created: 0, escalated: 0, emails: 0 });
  });

  it("permit without a responsible person: the manager gets the reminder", async () => {
    await addPermit({ status: "not_started", applyBy: "2026-11-08" });
    const result = await deadlineSweep(db, NOW);
    expect(result.created).toBe(1);
    expect((await notificationsOf(benId)).map((n) => [n.reason, n.severity])).toEqual([
      ["permit_apply_by", "info"],
    ]);
    expect(await notificationsOf(olgaId)).toHaveLength(0);
  });

  it("reminds about a pending decision and about expiry, only for permits that still matter", async () => {
    const ev = await upcomingEvent();
    const waiting = await addPermit({
      status: "applied",
      expectedDecisionOn: "2026-10-26",
      responsibleStaffMemberId: annaId,
      title: "Markt",
    });
    const expiring = await addPermit({
      status: "granted",
      validUntil: "2026-11-15",
      responsibleStaffMemberId: annaId,
      title: "Toiletten",
    });
    await db.insert(eventPermit).values([
      { eventId: ev.id, permitId: waiting.id },
      { eventId: ev.id, permitId: expiring.id },
    ]);
    // History: covers only a past event.
    const past = await upcomingEvent("2026-06-07");
    const old = await addPermit({
      status: "not_started",
      applyBy: "2026-05-01",
      responsibleStaffMemberId: annaId,
      title: "Alt",
    });
    await db.insert(eventPermit).values({ eventId: past.id, permitId: old.id });

    await deadlineSweep(db, NOW);
    const anna = await notificationsOf(annaId);
    expect(anna.map((n) => n.reason).sort()).toEqual(["due_soon", "permit_decision_due"]);
    expect(anna.find((n) => n.reason === "due_soon")?.title).toContain(
      "Genehmigung läuft ab (15.11.2026): Toiletten",
    );
    expect(anna.find((n) => n.reason === "permit_decision_due")?.title).toContain(
      "Entscheidung erwartet bis 26.10.2026: Markt",
    );
    expect(await notificationsOf(benId)).toHaveLength(0);
  });

  it("respects the email preference for a reason", async () => {
    await db.insert(notificationPreference).values({
      staffMemberId: benId,
      reason: "escalated",
      channel: "email",
      enabled: false,
    });
    await addTask({
      title: "Kritisch",
      assigneeId: annaId,
      priority: "high",
      dueAt: daysFromNow(-2),
    });
    const result = await deadlineSweep(db, NOW);
    // Anna's overdue mail only; Ben still sees the in-app escalation.
    expect(result.emails).toBe(1);
    expect((await notificationsOf(benId)).map((n) => n.reason)).toEqual(["escalated"]);
  });
});

describe("daily digest", () => {
  it("leaves out snoozed tasks until their snooze date", async () => {
    await addTask({
      title: "Zurückgestellt",
      assigneeId: annaId,
      dueAt: daysFromNow(-1),
      snoozedUntil: "2026-10-22",
    });
    await addTask({ title: "Sichtbar", assigneeId: annaId, dueAt: daysFromNow(-1) });
    expect((await dailyDigest(db, NOW)).queued).toBe(1);
    const [mail] = await db.select().from(outboundMessage);
    expect(mail?.renderedText).toContain("Sichtbar");
    expect(mail?.renderedText).not.toContain("Zurückgestellt");

    // the next morning (22.10.) it is back
    expect((await dailyDigest(db, daysFromNow(1))).queued).toBe(1);
    const texts = (await db.select().from(outboundMessage)).map((m) => m.renderedText ?? "");
    expect(texts.some((t) => t.includes("Zurückgestellt"))).toBe(true);
  });

  it("sends office users their overdue, today and this-week items, once a day", async () => {
    await addTask({ title: "Überfälliges", assigneeId: annaId, dueAt: daysFromNow(-1) });
    await addTask({
      title: "Heutiges",
      assigneeId: annaId,
      dueAt: new Date("2026-10-21T20:00:00Z"),
    });
    await addTask({ title: "Nächste Woche", assigneeId: annaId, dueAt: daysFromNow(6) });
    await addTask({ title: "Später", assigneeId: annaId, dueAt: daysFromNow(30) });
    await addTask({ title: "Fremd", assigneeId: benId, dueAt: daysFromNow(-1) });
    await addTask({
      title: "Beantragen",
      assigneeId: annaId,
      dueAt: daysFromNow(-1),
      source: "permit",
    });
    await addPermit({
      status: "not_started",
      applyBy: "2026-10-23",
      responsibleStaffMemberId: annaId,
      title: "Wasser",
    });
    // Field crew gets no digest even with items.
    await addTask({ title: "Feld", assigneeId: fieldId, dueAt: daysFromNow(-1) });

    const result = await dailyDigest(db, NOW);
    expect(result.queued).toBe(2);
    const mails = await db
      .select()
      .from(outboundMessage)
      .orderBy(asc(outboundMessage.recipientAddress));
    expect(mails.map((m) => m.recipientAddress)).toEqual(["anna@test.local", "ben@test.local"]);

    const anna = mails[0];
    expect(anna).toMatchObject({
      channel: "email",
      templateKey: "digest.daily",
      status: "queued",
      recipientStaffMemberId: annaId,
    });
    expect(anna?.subject).toBe(
      "marktwerk · 21.10.2026: 1 überfällig, 1 heute fällig, 2 diese Woche",
    );
    const text = anna?.renderedText ?? "";
    expect(text).toContain("Guten Morgen Anna,");
    expect(text).toContain("Überfälliges");
    expect(text).toContain("Heutiges");
    expect(text).toContain("Nächste Woche");
    expect(text).toContain("Genehmigung: Wasser · Messeplatz Test (fällig 23.10.2026)");
    expect(text).not.toContain("Später");
    expect(text).not.toContain("Fremd");
    expect(text).not.toContain("Beantragen");
    expect(text).toContain("http://localhost:3000/genehmigungen?genehmigung=");

    // Ben's digest only has his own task.
    expect(mails[1]?.renderedText).toContain("Fremd");
    expect(mails[1]?.renderedText).not.toContain("Überfälliges");

    // Idempotent per day; Olga and Fritz have nothing / are not office users.
    expect((await dailyDigest(db, NOW)).queued).toBe(0);
    expect(await db.select().from(outboundMessage)).toHaveLength(2);
    // The next morning is a new digest.
    expect((await dailyDigest(db, daysFromNow(1))).queued).toBe(2);
  });

  it("AU14: lists a granted permit that ends before an upcoming date by that date's first day", async () => {
    const [ev] = await db
      .insert(event)
      .values({
        eventTypeId: cat.type.id,
        venueId: cat.venue.id,
        name: "Flohmarkt",
        season: 2026,
        startsOn: "2026-10-25",
        endsOn: "2026-10-25",
        schedule: cat.schedule,
        pricePerMCents: 0,
        bookingFeeCents: 0,
      })
      .returning();
    const p = await addPermit({
      status: "granted",
      validUntil: "2026-10-24",
      responsibleStaffMemberId: annaId,
      title: "Markt",
    });
    await db.insert(eventPermit).values({ eventId: ev?.id as string, permitId: p.id });
    // Valid on the date: nothing to report.
    await addPermit({
      status: "granted",
      validUntil: "2026-10-25",
      responsibleStaffMemberId: annaId,
      title: "Reicht",
    }).then((q) => db.insert(eventPermit).values({ eventId: ev?.id as string, permitId: q.id }));
    expect((await dailyDigest(db, NOW)).queued).toBe(1);
    const [mail] = await db.select().from(outboundMessage);
    const text = mail?.renderedText ?? "";
    expect(text).toContain(
      "Genehmigung: Markt (endet vor dem Termin) · Messeplatz Test (fällig 25.10.2026)",
    );
    expect(text).not.toContain("Reicht");
  });

  it("AU17: lists no waiting task as overdue", async () => {
    await addTask({
      title: "Wartet aufs Amt",
      assigneeId: annaId,
      status: "waiting_external",
      dueAt: daysFromNow(-2),
    });
    await addTask({
      title: "Wartet, morgen",
      assigneeId: annaId,
      status: "waiting_external",
      dueAt: daysFromNow(1),
    });
    expect((await dailyDigest(db, NOW)).queued).toBe(1);
    const [mail] = await db.select().from(outboundMessage);
    expect(mail?.subject).toBe("marktwerk · 21.10.2026: 1 diese Woche");
    expect(mail?.renderedText).not.toContain("Wartet aufs Amt");
    expect(mail?.renderedText).toContain("Wartet, morgen");
  });

  it("SAI9: lists Pflichten from their 'Erinnerung ab' day on, to the responsible person, else the managers", async () => {
    await db.insert(obligation).values([
      // reminder runs from 30 days before 20.11. = today (21.10.)
      {
        kind: "insurance",
        title: "Betriebshaftpflicht",
        scope: "company",
        nextDueOn: "2026-11-20",
        leadDays: 30,
        responsibleStaffMemberId: annaId,
      },
      // reminder starts 17.11.: not yet
      {
        kind: "other",
        title: "Marketing planen",
        scope: "company",
        nextDueOn: "2026-12-01",
        leadDays: 14,
        responsibleStaffMemberId: annaId,
      },
      // archived: never
      {
        kind: "other",
        title: "Alte Pflicht",
        scope: "company",
        nextDueOn: "2026-10-20",
        leadDays: 14,
        responsibleStaffMemberId: annaId,
        archivedAt: NOW,
      },
      // overdue, at an Ort, responsible is field crew (no digest): the manager gets it
      {
        kind: "other",
        title: "Toiletten bestellen",
        scope: "venue",
        venueId: cat.venue.id,
        nextDueOn: "2026-10-19",
        leadDays: 14,
        responsibleStaffMemberId: fieldId,
      },
    ]);
    expect((await dailyDigest(db, NOW)).queued).toBe(2);
    const mails = await db
      .select()
      .from(outboundMessage)
      .orderBy(asc(outboundMessage.recipientAddress));
    expect(mails.map((m) => m.recipientAddress)).toEqual(["anna@test.local", "ben@test.local"]);
    const anna = mails[0]?.renderedText ?? "";
    expect(mails[0]?.subject).toBe("marktwerk · 21.10.2026: 1 heute fällig");
    expect(anna).toContain("- Pflicht: Betriebshaftpflicht · Ganze Firma (fällig 20.11.2026)");
    expect(anna).toContain("http://localhost:3000/firma/pflichten/");
    expect(anna).not.toContain("Marketing planen");
    expect(anna).not.toContain("Alte Pflicht");
    expect(anna).not.toContain("Toiletten");
    const ben = mails[1]?.renderedText ?? "";
    expect(mails[1]?.subject).toBe("marktwerk · 21.10.2026: 1 überfällig");
    expect(ben).toContain("- Pflicht: Toiletten bestellen · Messeplatz Test (fällig 19.10.2026)");
    expect(ben).not.toContain("Betriebshaftpflicht");
  });

  it("sends nothing when there is nothing, and honours the opt-out", async () => {
    expect((await dailyDigest(db, NOW)).queued).toBe(0);
    await addTask({ title: "Aufgabe", assigneeId: annaId, dueAt: daysFromNow(-1) });
    await db.insert(notificationPreference).values([
      { staffMemberId: annaId, reason: "overdue", channel: "email", enabled: false },
      { staffMemberId: annaId, reason: "due_soon", channel: "email", enabled: false },
    ]);
    expect((await dailyDigest(db, NOW)).queued).toBe(0);
  });
});

describe("sending queued emails", () => {
  function fake(behaviour: (to: string, n: number) => void = () => {}) {
    const sent: { to: string; subject: string; text: string }[] = [];
    let calls = 0;
    const transport: MailTransport = {
      name: "fake",
      async send(message) {
        calls += 1;
        behaviour(message.to, calls);
        sent.push(message);
        return { externalId: `id-${calls}` };
      },
    };
    return { transport, sent };
  }
  const queue = async (patch: Partial<typeof outboundMessage.$inferInsert> = {}) => {
    const [row] = await db
      .insert(outboundMessage)
      .values({
        channel: "email",
        recipientStaffMemberId: annaId,
        recipientAddress: "anna@test.local",
        templateKey: "digest.daily",
        subject: "Betreff",
        renderedText: "Text",
        sendAfter: new Date(NOW.getTime() - 1000),
        ...patch,
      })
      .returning();
    if (!row) throw new Error("no message");
    return row;
  };

  it("delivers due messages once and marks them sent", async () => {
    const a = await queue();
    await queue({ sendAfter: daysFromNow(1) });
    await queue({ channel: "in_app" });
    const { transport, sent } = fake();
    expect(await sendQueuedEmails(db, transport, NOW)).toEqual({ sent: 1, failed: 0, retrying: 0 });
    expect(sent).toEqual([{ to: "anna@test.local", subject: "Betreff", text: "Text" }]);
    const [row] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, a.id));
    expect(row).toMatchObject({ status: "sent", externalId: "id-1", attempts: 1, error: null });
    expect(row?.sentAt).toBeInstanceOf(Date);
    expect(await sendQueuedEmails(db, transport, NOW)).toEqual({ sent: 0, failed: 0, retrying: 0 });
    expect(sent).toHaveLength(1);
  });

  /** A transport whose sends wait until `release()`; `started` resolves once the first send has begun. */
  function gated() {
    const sent: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let begin = () => {};
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const transport: MailTransport = {
      name: "gated",
      async send(message) {
        begin();
        await gate;
        sent.push(message.to);
        return { externalId: `gated-${sent.length}` };
      },
    };
    return { transport, sent, started, release };
  }

  it("a run that starts while another is still sending does not send the claimed message again", async () => {
    const m = await queue();
    const first = gated();
    const running = sendQueuedEmails(db, first.transport, NOW);
    await first.started;
    // Mid-send the message is still `queued`; before the fix the second run picked it up and sent it, too.
    const { transport, sent } = fake();
    expect(await sendQueuedEmails(db, transport, NOW)).toEqual({ sent: 0, failed: 0, retrying: 0 });
    first.release();
    expect(await running).toEqual({ sent: 1, failed: 0, retrying: 0 });
    expect(sent).toHaveLength(0);
    expect(first.sent).toEqual(["anna@test.local"]);
    const [row] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, m.id));
    expect(row).toMatchObject({ status: "sent", attempts: 1, externalId: "gated-1" });
    // `send_after` is back at when the message was due, not at the claim marker.
    expect(row?.sendAfter.toISOString()).toBe(new Date(NOW.getTime() - 1000).toISOString());
  });

  it("two concurrent runs send every message exactly once", async () => {
    const ids = [];
    for (let i = 0; i < 12; i++)
      ids.push((await queue({ recipientAddress: `p${i}@test.local` })).id);
    const delivered: string[] = [];
    const slow: MailTransport = {
      name: "slow",
      async send(message) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        delivered.push(message.to);
        return { externalId: message.to };
      },
    };
    const [a, b] = await Promise.all([
      sendQueuedEmails(db, slow, NOW),
      sendQueuedEmails(db, slow, NOW),
    ]);
    expect(a.sent + b.sent).toBe(12);
    // Both runs got work, so they really overlapped.
    expect(a.sent).toBeGreaterThan(0);
    expect(b.sent).toBeGreaterThan(0);
    expect(delivered).toHaveLength(12);
    expect(new Set(delivered).size).toBe(12);
    const rows = await db.select().from(outboundMessage);
    expect(rows.every((r) => r.status === "sent" && r.attempts === 1)).toBe(true);
  });

  it("a message whose run died mid-send is sent again once the claim has run out", async () => {
    const m = await queue();
    const crashed = gated(); // never released: the run hangs like a killed process
    const stale = sendQueuedEmails(db, crashed.transport, NOW);
    await crashed.started;
    const { transport, sent } = fake();
    const soon = new Date(NOW.getTime() + CLAIM_TIMEOUT_MS - 1000);
    expect((await sendQueuedEmails(db, transport, soon)).sent).toBe(0);
    const later = new Date(NOW.getTime() + CLAIM_TIMEOUT_MS + 1000);
    expect((await sendQueuedEmails(db, transport, later)).sent).toBe(1);
    expect(sent).toHaveLength(1);
    const [row] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, m.id));
    expect(row).toMatchObject({ status: "sent", attempts: 2, externalId: "id-1" });
    // The stale run finishing late does not overwrite what the later run recorded.
    crashed.release();
    await stale;
    const [after] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, m.id));
    expect(after).toMatchObject({ status: "sent", attempts: 2, externalId: "id-1" });
  });

  it("retries a failure later and gives up after five attempts", async () => {
    const m = await queue();
    const { transport } = fake(() => {
      throw new Error("connection refused");
    });
    expect(await sendQueuedEmails(db, transport, NOW)).toEqual({ sent: 0, failed: 0, retrying: 1 });
    let [row] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, m.id));
    expect(row).toMatchObject({ status: "queued", attempts: 1, error: "connection refused" });
    expect(row?.sendAfter.toISOString()).toBe(
      new Date(NOW.getTime() + 10 * 60 * 1000).toISOString(),
    );
    // Not before the delay is over.
    expect((await sendQueuedEmails(db, transport, NOW)).retrying).toBe(0);

    let clock = NOW;
    for (let attempt = 2; attempt <= 5; attempt++) {
      clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
      await sendQueuedEmails(db, transport, clock);
    }
    [row] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, m.id));
    expect(row).toMatchObject({ status: "failed", attempts: 5, error: "connection refused" });
    clock = new Date(clock.getTime() + 24 * 60 * 60 * 1000);
    expect(await sendQueuedEmails(db, transport, clock)).toEqual({
      sent: 0,
      failed: 0,
      retrying: 0,
    });
  });

  it("outside production a queued mail to an address off the allowlist lands in the catch-all", async () => {
    const m = await queue({ recipientAddress: "anna@example.test", subject: "Überfällig" });
    const smtp = await fakeSmtpServer();
    try {
      const transport = createMailTransport({
        APP_ENV: "preview",
        MAIL_ALLOWLIST: "arda@firma.test",
        MAIL_CATCH_ALL: "catch-all@marktwerk.test",
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: String(smtp.port),
      });
      expect(await sendQueuedEmails(db, transport, NOW)).toEqual({
        sent: 1,
        failed: 0,
        retrying: 0,
      });
      expect(smtp.received).toContain("RCPT TO:<catch-all@marktwerk.test>");
      const mail = parseReceived(smtp.data());
      expect(mail.header("To")).toBe("catch-all@marktwerk.test");
      expect(mail.header("X-Marktwerk-Original-To")).toBe("anna@example.test");
      expect(mail.text).toBe("Text");
      // The queue keeps the intended recipient; only the delivery was fenced.
      const [row] = await db.select().from(outboundMessage).where(eq(outboundMessage.id, m.id));
      expect(row).toMatchObject({ status: "sent", recipientAddress: "anna@example.test" });
    } finally {
      await smtp.close();
    }
  });

  it("fails a message without an address right away", async () => {
    const m = await queue({ recipientAddress: null });
    const { transport, sent } = fake();
    expect((await sendQueuedEmails(db, transport, NOW)).failed).toBe(1);
    expect(sent).toHaveLength(0);
    const [row] = await db
      .select()
      .from(outboundMessage)
      .where(and(eq(outboundMessage.id, m.id)));
    expect(row).toMatchObject({ status: "failed", error: "no recipient address" });
  });
});

describe("email master switch", () => {
  const overdueHigh = () =>
    addTask({
      title: "Halteverbot aufstellen",
      assigneeId: annaId,
      priority: "high",
      dueAt: daysFromNow(-2),
      eventId: null,
    });
  const queuedMail = (id = "anna@test.local") => ({
    channel: "email" as const,
    recipientStaffMemberId: annaId,
    recipientAddress: id,
    templateKey: "digest.daily",
    subject: "Betreff",
    renderedText: "Text",
    sendAfter: new Date(NOW.getTime() - 1000),
  });
  const counting = () => {
    const sent: string[] = [];
    const transport: MailTransport = {
      name: "fake",
      async send(message) {
        sent.push(message.to);
        return { externalId: "x" };
      },
    };
    return { transport, sent };
  };

  it("off: the sweep still notifies in-app but queues no email", async () => {
    await setEmail(false);
    await overdueHigh();
    const result = await deadlineSweep(db, NOW);
    expect(result).toMatchObject({ created: 2, escalated: 1, emails: 0 });
    // company-wide notifications (recipient null) are the center's and counted elsewhere
    expect(
      await db.select().from(notification).where(isNotNull(notification.recipientStaffMemberId)),
    ).toHaveLength(2);
    expect(await db.select().from(outboundMessage)).toHaveLength(0);
  });

  it("off: no settings row counts as off", async () => {
    await db.delete(settings);
    await overdueHigh();
    expect((await deadlineSweep(db, NOW)).emails).toBe(0);
    expect(await dailyDigest(db, NOW)).toEqual({ people: 0, queued: 0 });
    expect(await db.select().from(outboundMessage)).toHaveLength(0);
  });

  it("off: the digest queues nothing, and turning it on later does not bring back old mails", async () => {
    await setEmail(false);
    await addTask({ title: "Überfälliges", assigneeId: annaId, dueAt: daysFromNow(-1) });
    expect(await dailyDigest(db, NOW)).toEqual({ people: 0, queued: 0 });
    expect(await db.select().from(outboundMessage)).toHaveLength(0);
    await setEmail(true);
    // The next day's run only queues that day's mail; nothing from the off period was held back.
    const result = await dailyDigest(db, daysFromNow(1));
    expect(result.queued).toBe(1);
    const mails = await db.select().from(outboundMessage);
    expect(mails.map((m) => m.dedupeKey)).toEqual([`digest:${annaId}:2026-10-22`]);
  });

  it("on, but the digest switch off: no digest, immediate emails still go out", async () => {
    await setEmail(true, false);
    await addTask({ title: "Überfälliges", assigneeId: annaId, dueAt: daysFromNow(-1) });
    expect(await dailyDigest(db, NOW)).toEqual({ people: 0, queued: 0 });
    await overdueHigh();
    expect((await deadlineSweep(db, NOW)).emails).toBe(2);
    expect(await db.select().from(outboundMessage)).toHaveLength(2);
  });

  it("on: digest and sweep queue mails as before", async () => {
    await addTask({ title: "Überfälliges", assigneeId: annaId, dueAt: daysFromNow(-1) });
    expect((await dailyDigest(db, NOW)).queued).toBe(1);
    await overdueHigh();
    expect((await deadlineSweep(db, NOW)).emails).toBe(2);
  });

  it("off: the sender delivers nothing and leaves queued messages queued; on: delivers them", async () => {
    await db.insert(outboundMessage).values(queuedMail());
    await setEmail(false);
    const off = counting();
    expect(await sendQueuedEmails(db, off.transport, NOW)).toEqual({
      sent: 0,
      failed: 0,
      retrying: 0,
    });
    expect(off.sent).toHaveLength(0);
    const [row] = await db.select().from(outboundMessage);
    expect(row).toMatchObject({ status: "queued", attempts: 0 });

    await setEmail(true);
    const on = counting();
    expect((await sendQueuedEmails(db, on.transport, NOW)).sent).toBe(1);
    expect(on.sent).toEqual(["anna@test.local"]);
  });
});
