import { businessDate } from "@marktwerk/core";
import {
  contact,
  event,
  eventPermit,
  payable,
  permit,
  permitRequirement,
  settings,
  task,
} from "@marktwerk/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db";
import { listEvents } from "@/server/queries/events";
import {
  calendarItems,
  dueItems,
  getPermit,
  listEventPermits,
  listLogbook,
  missingPermitCount,
  permitHealthByEvent,
  permitLinesByEvent,
  permitSummaryByEvent,
} from "@/server/queries/permits";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

const TODAY = "2026-10-21";

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Awaited<ReturnType<typeof createActor>>;
let field: Actor;

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  field = await createActor("field");
});

afterAll(async () => {
  await db.$client.end();
});

async function makeEvent(startsOn: string, name = "Flohmarkt") {
  const [row] = await db
    .insert(event)
    .values({
      eventTypeId: cat.type.id,
      venueId: cat.venue.id,
      name,
      season: Number(startsOn.slice(0, 4)),
      startsOn,
      endsOn: startsOn,
      schedule: cat.schedule,
      pricePerMCents: 0,
      bookingFeeCents: 0,
    })
    .returning();
  if (!row) throw new Error("no event");
  return row;
}

type NewPermit = Partial<typeof permit.$inferInsert>;
async function makePermit(patch: NewPermit = {}) {
  const [row] = await db
    .insert(permit)
    .values({
      venueId: cat.venue.id,
      category: "city",
      permitType: "water",
      title: "Wasser",
      season: 2026,
      ...patch,
    })
    .returning();
  if (!row) throw new Error("no permit");
  return row;
}

describe("logbook query", () => {
  it("lists permits with state, counts, fee and event numbers; filters by season, state and focus", async () => {
    const ev = await makeEvent("2026-11-08");
    const [authority] = await db
      .insert(contact)
      .values({ kind: "authority", name: "Stadtwerke" })
      .returning();
    const [req] = await db
      .insert(permitRequirement)
      .values({
        venueId: cat.venue.id,
        category: "city",
        permitType: "water",
        title: "Wasser",
        cadence: "per_season",
        leadTimeDays: 30,
        typicalFeeCents: 12000,
      })
      .returning();
    const missing = await makePermit({
      requirementId: req?.id,
      status: "not_started",
      applyBy: "2026-10-30",
      authorityContactId: authority?.id,
      responsibleStaffMemberId: cat.staff.anna.id,
    });
    const held = await makePermit({
      permitType: "market_permit",
      title: "Markt",
      status: "granted",
      validFrom: "2026-01-01",
      validUntil: "2026-12-31",
      deliverablesReceived: { stickers: 100 },
    });
    await makePermit({
      permitType: "toilets",
      category: "external",
      title: "Toiletten",
      status: "granted",
      validUntil: "2026-11-15",
    });
    await makePermit({ title: "Letztes Jahr", season: 2025, status: "granted" });
    await makePermit({
      title: "Mehrjährig",
      season: null,
      permitType: "landowner_ok",
      category: "external",
      status: "granted",
      validFrom: "2024-01-01",
      validUntil: "2029-12-31",
    });
    await makePermit({ title: "Ersetzt", status: "superseded" });
    await db.insert(eventPermit).values([
      { eventId: ev.id, permitId: missing.id },
      { eventId: ev.id, permitId: held.id },
    ]);
    await db.insert(payable).values({
      title: "Gebühr Wasser",
      scope: "venue_season",
      venueId: cat.venue.id,
      season: 2026,
      permitId: missing.id,
      category: "permit",
      totalGrossCents: 6400,
    });

    const all = await listLogbook(owner, { season: 2026 }, TODAY);
    expect(all.rows.map((r) => r.title).sort()).toEqual([
      "Markt",
      "Mehrjährig",
      "Toiletten",
      "Wasser",
    ]);
    expect(all.counts).toMatchObject({ missing: 1, granted: 2, expiring: 1 });
    expect(all.seasons).toEqual([2026, 2025]);
    expect(all.venues).toEqual([{ id: cat.venue.id, name: "Messeplatz Test" }]);

    const water = all.rows.find((r) => r.title === "Wasser");
    expect(water).toMatchObject({
      state: "missing",
      venueName: "Messeplatz Test",
      authorityName: "Stadtwerke",
      responsibleName: "Anna Test",
      cadence: "per_season",
      typicalFeeCents: 12000,
      feeCents: 6400,
      upcomingEvents: 1,
      linkedEvents: 1,
      nextEventOn: "2026-11-08",
    });
    const market = all.rows.find((r) => r.title === "Markt");
    expect(market).toMatchObject({ state: "granted", stickers: 100, feeCents: null });

    expect((await listLogbook(owner, { season: null }, TODAY)).rows).toHaveLength(5);
    expect((await listLogbook(owner, { season: 2026, state: "missing" }, TODAY)).rows).toHaveLength(
      1,
    );
    expect(
      (await listLogbook(owner, { season: 2026, focus: "fehlt" }, TODAY)).rows.map((r) => r.title),
    ).toEqual(["Wasser"]);
    // The focus counts permits that are missing for an upcoming market, whatever the season.
    expect(all.needsAction).toBe(1);
    expect(
      (await listLogbook(owner, { season: 2025, focus: "fehlt" }, TODAY)).rows.map((r) => r.title),
    ).toEqual(["Wasser"]);
    expect(
      (await listLogbook(owner, { season: 2026, category: "external" }, TODAY)).rows,
    ).toHaveLength(2);
    expect(
      (
        await listLogbook(
          owner,
          { season: 2026, venueId: "11111111-1111-4111-8111-111111111111" },
          TODAY,
        )
      ).rows,
    ).toHaveLength(0);
    // The counts ignore the state filter, so the chips stay meaningful.
    expect(
      (await listLogbook(owner, { season: 2026, state: "missing" }, TODAY)).counts.granted,
    ).toBe(2);

    // The sidebar badge is the same number as the focus chip of the Genehmigungen page.
    expect(await missingPermitCount(owner, TODAY)).toBe(all.needsAction);
    expect(await missingPermitCount(owner, TODAY)).toBe(1);
    expect((await listLogbook(field, { season: 2026 }, TODAY)).rows).toEqual([]);
    expect(await missingPermitCount(field, TODAY)).toBe(0);
  });

  it("opens one permit with events, tasks, fees and events that could still be added", async () => {
    const e1 = await makeEvent("2026-11-08", "Eins");
    await makeEvent("2026-11-15", "Zwei");
    await makeEvent("2025-05-01", "Vorbei");
    const p = await makePermit({ status: "not_started", conditions: ["Schilder aufstellen"] });
    await db.insert(eventPermit).values({ eventId: e1.id, permitId: p.id, required: false });
    await db.insert(task).values({
      permitId: p.id,
      source: "permit",
      title: "Wasser beantragen",
      dueAt: new Date("2026-10-30T22:59:00Z"),
      assigneeId: cat.staff.ben.id,
    });

    const detail = await getPermit(owner, p.id, TODAY);
    expect(detail).toMatchObject({
      id: p.id,
      state: "missing",
      venueName: "Messeplatz Test",
      conditions: ["Schilder aufstellen"],
    });
    expect(detail?.events.map((e) => [e.name, e.required])).toEqual([["Eins", false]]);
    expect(detail?.tasks.map((t) => [t.title, t.assigneeName])).toEqual([
      ["Wasser beantragen", "Ben Test"],
    ]);
    expect(detail?.linkableEvents.map((e) => e.name)).toEqual(["Zwei"]);
    expect(await getPermit(owner, "nope", TODAY)).toBeNull();
    expect(await getPermit(field, p.id, TODAY)).toBeNull();

    // A deleted (cancelled) task, e.g. a season permit's duplicate apply task, is not listed.
    await db.insert(task).values({
      permitId: p.id,
      source: "template",
      title: "Wasser beantragen (Duplikat)",
      status: "cancelled",
    });
    expect((await getPermit(owner, p.id, TODAY))?.tasks).toHaveLength(1);
  });

  it("shows 'Antwort überfällig' for a filed permit past its expected decision date", async () => {
    const e = await makeEvent("2026-12-06", "Advent");
    const overdue = await makePermit({
      title: "Überfällig",
      status: "applied",
      expectedDecisionOn: "2026-10-20",
    });
    const today = await makePermit({
      title: "Heute",
      status: "applied",
      expectedDecisionOn: TODAY,
    });
    await makePermit({ title: "Ohne Datum", status: "applied" });
    await makePermit({ title: "Erteilt", status: "granted", expectedDecisionOn: "2026-10-01" });
    await db.insert(eventPermit).values([
      { eventId: e.id, permitId: overdue.id },
      { eventId: e.id, permitId: today.id },
    ]);

    const logbook = await listLogbook(owner, { season: 2026 }, TODAY);
    expect(Object.fromEntries(logbook.rows.map((r) => [r.title, r.state]))).toEqual({
      Überfällig: "answer_overdue",
      Heute: "applied",
      "Ohne Datum": "applied",
      Erteilt: "granted",
    });
    expect(logbook.counts.answer_overdue).toBe(1);
    expect(
      (await listLogbook(owner, { season: 2026, state: "answer_overdue" }, TODAY)).rows.map(
        (r) => r.title,
      ),
    ).toEqual(["Überfällig"]);
    // Chasing the authority is "Jetzt zu tun" and counts in the sidebar badge (product owner 2026-11-13);
    // the one decided today is not overdue yet.
    expect(logbook.needsAction).toBe(1);
    expect((await listLogbook(owner, { focus: "fehlt" }, TODAY)).rows.map((r) => r.title)).toEqual([
      "Überfällig",
    ]);
    expect(await missingPermitCount(owner, TODAY)).toBe(1);
    // The drawer reads the same; a day later the one due today is overdue too.
    expect((await getPermit(owner, overdue.id, TODAY))?.state).toBe("answer_overdue");
    expect((await getPermit(owner, today.id, TODAY))?.state).toBe("applied");
    expect((await getPermit(owner, today.id, "2026-10-22"))?.state).toBe("answer_overdue");
  });

  it("names an Ort with upcoming events but no requirements as 'noch nicht geklärt' (UX-011)", async () => {
    await makeEvent("2026-12-06", "Advent");
    await makeEvent("2026-11-08", "Herbst");
    // A past event does not count.
    await makeEvent("2026-09-01", "Sommer");
    const unclear = (await listLogbook(owner, { season: "upcoming" }, TODAY)).unclearVenues;
    expect(unclear).toEqual([
      { id: cat.venue.id, name: cat.venue.name, nextEventOn: "2026-11-08" },
    ]);
    // The Ort filter narrows it.
    expect(
      (await listLogbook(owner, { venueId: "11111111-1111-4111-8111-111111111111" }, TODAY))
        .unclearVenues,
    ).toEqual([]);

    // A requirement (or a permit) settles it.
    await db.insert(permitRequirement).values({
      venueId: cat.venue.id,
      category: "city",
      permitType: "water",
      title: "Wasser",
      cadence: "per_event",
      leadTimeDays: 14,
    });
    expect((await listLogbook(owner, {}, TODAY)).unclearVenues).toEqual([]);
  });

  it("gives the drawer the requirement's usual decision day for the 'beantragt' step", async () => {
    const [req] = await db
      .insert(permitRequirement)
      .values({
        venueId: cat.venue.id,
        category: "city",
        permitType: "market_permit",
        title: "Marktgenehmigung",
        cadence: "per_season",
        leadTimeDays: 120,
        expectedDecisionMd: "01-15",
      })
      .returning();
    const p = await makePermit({ requirementId: req?.id ?? null });
    expect((await getPermit(owner, p.id, TODAY))?.requirement?.expectedDecisionMd).toBe("01-15");
  });
});

describe("event permits and health", () => {
  it("summarises held/required and derives the health dimension", async () => {
    const ev = await makeEvent("2026-12-06");
    const granted = await makePermit({
      status: "granted",
      title: "Markt",
      permitType: "market_permit",
    });
    // Filed, but the expected decision has passed: somebody has to ask (warn; just waiting would be ok).
    const applied = await makePermit({
      status: "applied",
      title: "Wasser",
      applyBy: "2026-09-01",
      expectedDecisionOn: "2026-10-01",
    });
    await db.insert(eventPermit).values([
      { eventId: ev.id, permitId: granted.id },
      { eventId: ev.id, permitId: applied.id },
    ]);
    const summary = await listEventPermits(owner, ev, TODAY);
    expect(summary.rows.map((r) => [r.title, r.state])).toEqual([
      ["Markt", "granted"],
      ["Wasser", "applied"],
    ]);
    expect([summary.held, summary.required, summary.health]).toEqual([1, 2, "warn"]);
    expect((await listEventPermits(field, ev, TODAY)).rows).toEqual([]);

    const healthy = await permitHealthByEvent(owner, [{ id: ev.id, startsOn: ev.startsOn }], TODAY);
    expect(healthy.get(ev.id)).toBe("warn");
    // AU13: without permit:read the health stays neutral, like permitLinesByEvent.
    const blind = await permitHealthByEvent(field, [{ id: ev.id, startsOn: ev.startsOn }], TODAY);
    expect(blind.get(ev.id)).toBeNull();

    // The events list carries it as the permit dimension. The list judges by the real today (not TODAY), so it
    // is compared with the same query for that day: a fixed date here turns critical once the event is near.
    const rows = await listEvents(owner, {});
    const asOfNow = await permitHealthByEvent(
      owner,
      [{ id: ev.id, startsOn: ev.startsOn }],
      businessDate(),
    );
    expect(rows.find((r) => r.id === ev.id)?.health.permits).toBe(asOfNow.get(ev.id));

    // Nothing applied for and close to the event: critical. An event without permits: not tracked.
    const soon = await makeEvent("2026-10-25", "Bald");
    const open = await makePermit({ status: "not_started", title: "Offen", applyBy: "2026-10-30" });
    await db.insert(eventPermit).values({ eventId: soon.id, permitId: open.id });
    const other = await makeEvent("2027-03-07", "Ohne");
    const map = await permitHealthByEvent(
      owner,
      [
        { id: soon.id, startsOn: soon.startsOn },
        { id: other.id, startsOn: other.startsOn },
      ],
      TODAY,
    );
    expect(map.get(soon.id)).toBe("critical");
    expect(map.get(other.id)).toBeNull();
  });
});

describe("feeds for Übersicht and Kalender", () => {
  it("dueItems: unfiled by apply-by, applied by expected decision, within seven days, with urgency", async () => {
    await makePermit({
      title: "Überfällig",
      status: "not_started",
      applyBy: "2026-10-18",
      responsibleStaffMemberId: cat.staff.anna.id,
    });
    await makePermit({ title: "Heute", status: "not_started", applyBy: TODAY });
    await makePermit({ title: "Bald", status: "not_started", applyBy: "2026-10-27" });
    await makePermit({ title: "Später", status: "not_started", applyBy: "2026-11-30" });
    await makePermit({ title: "Entscheid", status: "applied", expectedDecisionOn: "2026-10-24" });
    await makePermit({ title: "Erteilt", status: "granted", applyBy: "2026-10-18" });
    const ev = await makeEvent("2026-04-01", "Alt");
    const stale = await makePermit({
      title: "Nur Vergangenheit",
      status: "not_started",
      applyBy: "2026-03-01",
    });
    await db.insert(eventPermit).values({ eventId: ev.id, permitId: stale.id });

    const items = await dueItems(owner, TODAY);
    expect(items.map((i) => [i.title, i.urgency, i.kind])).toEqual([
      ["Überfällig", "overdue", "permit"],
      ["Heute", "today", "permit"],
      ["Entscheid", "soon", "permit"],
      ["Bald", "soon", "permit"],
    ]);
    expect(items[0]).toMatchObject({
      dueOn: "2026-10-18",
      assigneeName: "Anna Test",
      permitStep: "apply",
      meta: "Messeplatz Test",
    });
    expect(items[0]?.href).toBe(`/genehmigungen?genehmigung=${items[0]?.id}`);
    expect(await dueItems(field, TODAY)).toEqual([]);
  });

  describe("permit horizon (company setting, default 30 days)", () => {
    const setHorizon = (permitHorizonDays: number) =>
      db
        .insert(settings)
        .values({ id: 1, companyName: "Test GmbH", permitHorizonDays })
        .onConflictDoUpdate({ target: settings.id, set: { permitHorizonDays } });

    it("shows a permit with apply-by in 20 days by default, as upcoming and after this week's items", async () => {
      await makePermit({ title: "Bald", status: "not_started", applyBy: "2026-10-27" });
      await makePermit({ title: "In 20 Tagen", status: "not_started", applyBy: "2026-11-10" });
      await makePermit({ title: "In 31 Tagen", status: "not_started", applyBy: "2026-11-21" });
      const items = await dueItems(owner, TODAY);
      expect(items.map((i) => [i.title, i.urgency])).toEqual([
        ["Bald", "soon"],
        ["In 20 Tagen", "upcoming"],
      ]);
    });

    it("hides it with a horizon of 14 days, and a bigger horizon reaches further", async () => {
      await makePermit({ title: "In 20 Tagen", status: "not_started", applyBy: "2026-11-10" });
      await makePermit({
        title: "In 60 Tagen",
        status: "applied",
        expectedDecisionOn: "2026-12-20",
      });
      await setHorizon(14);
      expect(await dueItems(owner, TODAY)).toEqual([]);
      await setHorizon(60);
      expect((await dueItems(owner, TODAY)).map((i) => [i.title, i.urgency])).toEqual([
        ["In 20 Tagen", "upcoming"],
        ["In 60 Tagen", "upcoming"],
      ]);
    });

    it("carries the events a permit is required for", async () => {
      const ev = await makeEvent("2026-11-14", "Novembermarkt");
      const p = await makePermit({ title: "Wasser", status: "not_started", applyBy: "2026-11-10" });
      await db.insert(eventPermit).values({ eventId: ev.id, permitId: p.id });
      const [item] = await dueItems(owner, TODAY);
      expect(item?.eventIds).toEqual([ev.id]);
    });
  });

  describe("market distance no longer matters (decision 2026-10-29)", () => {
    it("the Übersicht lists a permit by its apply-by date, whatever the market date", async () => {
      // Today is 2026-10-21, default horizon 30 days: up to 2026-11-20.
      const near = await makeEvent("2027-04-21", "Im April");
      const far = await makeEvent("2027-09-05", "Spätsommer");
      const p1 = await makePermit({ title: "Nah", status: "not_started", applyBy: "2026-10-19" });
      const p2 = await makePermit({ title: "Fern", status: "not_started", applyBy: "2026-10-19" });
      const p3 = await makePermit({
        title: "Später",
        status: "not_started",
        applyBy: "2026-11-21",
      });
      await db.insert(eventPermit).values([
        { eventId: near.id, permitId: p1.id },
        { eventId: far.id, permitId: p2.id },
        { eventId: far.id, permitId: p3.id },
      ]);

      // Same set as the badge: overdue, or apply-by within the horizon; "Später" stays quiet.
      expect((await dueItems(owner, TODAY)).map((i) => i.title).sort()).toEqual(["Fern", "Nah"]);
      expect(await missingPermitCount(owner, TODAY)).toBe(2);
      const logbook = await listLogbook(owner, { season: null }, TODAY);
      expect(logbook.rows.map((r) => r.title).sort()).toEqual(["Fern", "Nah", "Später"]);
    });
  });

  describe("badge and chip count by apply-by date (decision 2026-10-29)", () => {
    it("counts overdue and within the horizon, not later ones, whatever the market date", async () => {
      // Today is 2026-10-21; the default horizon is 30 days, i.e. up to 2026-11-20.
      const ev = await makeEvent("2027-09-05", "Spätsommer");
      const rows = [
        ["Überfällig", "2026-10-19"],
        ["Grenze", "2026-11-20"],
        ["Später", "2026-11-21"],
      ] as const;
      for (const [title, applyBy] of rows) {
        const p = await makePermit({ title, status: "not_started", applyBy });
        await db.insert(eventPermit).values({ eventId: ev.id, permitId: p.id });
      }
      expect(await missingPermitCount(owner, TODAY)).toBe(2);
      expect(await missingPermitCount(owner, TODAY, 7)).toBe(1);
      expect(await missingPermitCount(owner, TODAY, 60)).toBe(3);
      const book = await listLogbook(owner, { season: null, focus: "fehlt" }, TODAY);
      expect(book.rows.map((r) => r.title).sort()).toEqual(["Grenze", "Überfällig"]);
      expect(book.needsAction).toBe(2);
      expect(book.notDue).toBe(1);
      // "Kommend": all three cover an upcoming market, whatever their season.
      expect((await listLogbook(owner, { season: "upcoming" }, TODAY)).rows).toHaveLength(3);
    });
  });

  it("calendarItems: apply-by, decision and expiry in the range, with tones", async () => {
    await makePermit({ title: "A", status: "not_started", applyBy: "2026-11-05" });
    await makePermit({ title: "B", status: "applied", expectedDecisionOn: "2026-11-10" });
    await makePermit({ title: "C", status: "granted", validUntil: "2026-11-20" });
    await makePermit({ title: "D", status: "not_started", applyBy: "2026-12-24" });
    const items = await calendarItems(owner, "2026-11-01", "2026-11-30", TODAY);
    expect(items.map((i) => [i.date, i.layer, i.permitStep, i.title, i.meta, i.tone])).toEqual([
      ["2026-11-05", "permits", "apply", "A", "Messeplatz Test", "neutral"],
      ["2026-11-10", "permits", "decision", "B", "Messeplatz Test", "neutral"],
      ["2026-11-20", "permits", "expires", "C", "Messeplatz Test", "warn"],
    ]);
    expect(await calendarItems(field, "2026-11-01", "2026-11-30")).toEqual([]);
  });
});

describe("a permit judged for its event (UX pass 2026-10-22)", () => {
  it("a one-day permit valid exactly on the market day is granted for it, not 'Läuft ab'", async () => {
    const ev = await makeEvent("2026-11-01");
    const p = await makePermit({
      title: "Tag",
      status: "granted",
      validFrom: "2026-11-01",
      validUntil: "2026-11-01",
    });
    await db.insert(eventPermit).values({ eventId: ev.id, permitId: p.id });

    const summary = await listEventPermits(owner, ev, TODAY);
    expect(summary.rows.map((r) => r.state)).toEqual(["granted"]);
    expect([summary.held, summary.required, summary.health]).toEqual([1, 1, "ok"]);
    // The events list (weekend table) agrees: no 'Achtung' because of the expiry.
    expect((await listEvents(owner, {})).find((r) => r.id === ev.id)?.health.permits).toBe("ok");
    // The permit itself is shown as granted in the company-wide list too.
    expect((await listLogbook(owner, { season: null }, TODAY)).rows[0]?.state).toBe("granted");
    // And no 'Läuft ab' chip in the calendar for a permit that covers its event.
    expect(await calendarItems(owner, "2026-10-01", "2026-11-30", TODAY)).toEqual([]);
  });

  it("a permit that ends before the last day of a multi-day event keeps its warning and chip", async () => {
    const [ev] = await db
      .insert(event)
      .values({
        eventTypeId: cat.type.id,
        venueId: cat.venue.id,
        name: "Stadtfest",
        season: 2026,
        startsOn: "2026-11-06",
        endsOn: "2026-11-08",
        schedule: cat.schedule,
        pricePerMCents: 0,
        bookingFeeCents: 0,
      })
      .returning();
    if (!ev) throw new Error("no event");
    const p = await makePermit({ status: "granted", validUntil: "2026-11-07" });
    await db.insert(eventPermit).values({ eventId: ev.id, permitId: p.id });
    const summary = await listEventPermits(owner, ev, TODAY);
    expect(summary.rows[0]?.state).toBe("expiring");
    expect(summary.health).toBe("warn");
    const items = await calendarItems(owner, "2026-11-01", "2026-11-30", TODAY);
    expect(items.map((i) => [i.permitStep, i.title, i.meta])).toEqual([
      ["expires", "Wasser", "Messeplatz Test"],
    ]);
  });

  it("a past one-day permit whose events are over is history, not an 'Abgelaufen' warning", async () => {
    const ev = await makeEvent("2026-10-04");
    const p = await makePermit({
      title: "Vorbei",
      status: "granted",
      validFrom: "2026-10-04",
      validUntil: "2026-10-04",
    });
    await db.insert(eventPermit).values({ eventId: ev.id, permitId: p.id });
    const stale = await makePermit({
      title: "Ohne Markt",
      status: "granted",
      validUntil: "2026-09-01",
    });
    const book = await listLogbook(owner, { season: null }, TODAY);
    const state = (title: string) => book.rows.find((r) => r.title === title)?.state;
    expect(state("Vorbei")).toBe("past");
    expect(state("Ohne Markt")).toBe("expired");
    expect(book.counts.past).toBe(1);
    expect(book.counts.expired).toBe(1);
    expect(book.needsAction).toBe(0);
    expect(await missingPermitCount(owner, TODAY)).toBe(0);
    expect(stale.id).toBeTruthy();
    expect((await getPermit(owner, p.id, TODAY))?.state).toBe("past");
  });

  it("an expired permit that an upcoming event still needs stays a warning", async () => {
    const ev = await makeEvent("2026-11-08");
    const p = await makePermit({ title: "Alt", status: "granted", validUntil: "2026-10-01" });
    await db.insert(eventPermit).values({ eventId: ev.id, permitId: p.id });
    const book = await listLogbook(owner, { season: null }, TODAY);
    expect(book.rows[0]?.state).toBe("expired");
    expect(book.needsAction).toBe(1);
  });
});

describe("AU14: a granted permit that ends before a date starts is missing for that date", () => {
  it("health, missing counts, permit line, event tab, badge, chip and Übersicht agree", async () => {
    // Today is 2026-10-21. The permit runs until 31.08.2027 (more than 60 days ahead: its own state is plain
    // "Genehmigt"), the late-summer market starts on 05.09.2027, the spring one on 02.05.2027.
    const late = await makeEvent("2027-09-05", "Spätsommer");
    const spring = await makeEvent("2027-05-02", "Frühling");
    const p = await makePermit({
      title: "Markt",
      permitType: "market_permit",
      status: "granted",
      season: 2027,
      validUntil: "2027-08-31",
    });
    await db.insert(eventPermit).values([
      { eventId: late.id, permitId: p.id },
      { eventId: spring.id, permitId: p.id },
    ]);
    const dates = [late, spring].map((e) => ({ id: e.id, startsOn: e.startsOn, endsOn: e.endsOn }));

    const summary = await permitSummaryByEvent(owner, dates, TODAY);
    expect(summary.get(late.id)).toEqual({ health: "critical", missing: 1 });
    expect(summary.get(spring.id)).toEqual({ health: "ok", missing: 0 });

    const lines = await permitLinesByEvent(owner, dates, TODAY);
    expect(lines.get(late.id)).toEqual({ line: "missing", missing: 1 });
    expect(lines.get(spring.id)).toEqual({ line: "ok", missing: 0 });

    const tab = await listEventPermits(owner, late, TODAY);
    expect(tab.rows.map((r) => r.state)).toEqual(["missing"]);
    expect([tab.held, tab.required, tab.health]).toEqual([0, 1, "critical"]);
    expect((await listEventPermits(owner, spring, TODAY)).rows.map((r) => r.state)).toEqual([
      "granted",
    ]);

    // The sidebar badge and the "Jetzt zu tun" chip count it (a new permit is needed); the logbook keeps the
    // permit's own state.
    expect(await missingPermitCount(owner, TODAY)).toBe(1);
    const book = await listLogbook(owner, { season: null, focus: "fehlt" }, TODAY);
    expect(book.needsAction).toBe(1);
    expect(book.rows.map((r) => [r.title, r.state, r.tier])).toEqual([
      ["Markt", "granted", "apply_now"],
    ]);

    // The Übersicht lists it by the uncovered date's first day once that is within the permit horizon.
    expect(await dueItems(owner, TODAY)).toEqual([]);
    const [item] = await dueItems(owner, "2027-08-20");
    expect(item).toMatchObject({
      kind: "permit",
      id: p.id,
      title: "Markt",
      dueOn: "2027-09-05",
      urgency: "upcoming",
    });
    expect(item?.permitStep).toBe("endsBefore");

    // Valid through the late-summer date: nothing is missing anywhere.
    await db.update(permit).set({ validUntil: "2027-09-05" }).where(eq(permit.id, p.id));
    expect((await permitSummaryByEvent(owner, dates, TODAY)).get(late.id)).toEqual({
      health: "ok",
      missing: 0,
    });
    expect(await missingPermitCount(owner, TODAY)).toBe(0);
    expect(await dueItems(owner, "2027-08-20")).toEqual([]);
  });
});
