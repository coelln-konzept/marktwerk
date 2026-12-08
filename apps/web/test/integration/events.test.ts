import { addDays } from "@marktwerk/core";
import {
  auditLog,
  checklist,
  dutyRole,
  event,
  eventAnchor,
  eventDuty,
  eventPermit,
  eventPreset,
  notification,
  permit,
  permitRequirement,
  task,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { getPresetSource, listEvents } from "@/server/queries/events";
import { previewGeneration } from "@/server/queries/generation-preview";
import { changeEventStatus, updateEventNotes } from "@/server/services/event-lifecycle";
import {
  createEventsFromPreset,
  EventInputError,
  MAX_DATES_PER_RUN,
  MAX_SEASON_DATES,
  undoGeneratedEvents,
} from "@/server/services/events";
import { restorePermit } from "@/server/services/permit-archive";
import { setPermitStatus } from "@/server/services/permit-status";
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

const counts = async () => ({
  events: (await db.select().from(event)).length,
  audit: (await db.select().from(auditLog)).length,
});

/** `forbidden()` from next/navigation throws an error carrying a 403 digest. */
const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");

describe("createEventsFromPreset", () => {
  it("creates one planned event per date, copied from the preset", async () => {
    const created = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2026-11-14",
      "2026-11-28",
    ]);
    expect(created.map((c) => c.startsOn)).toEqual(["2026-11-14", "2026-11-28"]);

    const rows = await db.select().from(event).orderBy(asc(event.startsOn));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({
        presetId: cat.presets.flea.id,
        eventTypeId: cat.type.id,
        venueId: cat.venue.id,
        name: "Testflohmarkt",
        season: 2026,
        status: "planned",
        pricePerMCents: 1200,
        bookingFeeCents: 500,
        schedule: cat.schedule,
        archivedAt: null,
      });
    }
    expect(rows.map((r) => [r.startsOn, r.endsOn])).toEqual([
      ["2026-11-14", "2026-11-14"],
      ["2026-11-28", "2026-11-28"],
    ]);
  });

  it("sorts and de-duplicates the dates and sets the season from the year", async () => {
    const created = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2027-01-09",
      "2026-12-12",
      "2027-01-09",
    ]);
    expect(created.map((c) => c.startsOn)).toEqual(["2026-12-12", "2027-01-09"]);
    const rows = await db.select().from(event).orderBy(asc(event.startsOn));
    expect(rows.map((r) => r.season)).toEqual([2026, 2027]);
  });

  it("sets the four anchors; booking cutoff is the Monday before the event", async () => {
    // 2026-11-14 is a Saturday, 2026-11-15 a Sunday.
    const [sat, sun] = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2026-11-14",
      "2026-11-15",
    ]);
    const anchorsOf = async (id: string) =>
      Object.fromEntries(
        (await db.select().from(eventAnchor).where(eq(eventAnchor.eventId, id))).map((a) => [
          a.key,
          a.date,
        ]),
      );
    expect(await anchorsOf(sat?.id ?? "")).toEqual({
      event_day: "2026-11-14",
      setup_day: "2026-11-14",
      teardown_day: "2026-11-14",
      booking_cutoff: "2026-11-09",
    });
    expect((await anchorsOf(sun?.id ?? "")).booking_cutoff).toBe("2026-11-09");
  });

  it("handles multi-day presets: end date, setup the day before, teardown on the last day", async () => {
    const [created] = await createEventsFromPreset(owner, cat.presets.festival.id, ["2026-12-04"]);
    const [row] = await db
      .select()
      .from(event)
      .where(eq(event.id, created?.id ?? ""));
    expect(row).toMatchObject({
      startsOn: "2026-12-04",
      endsOn: "2026-12-06",
      pricePerMCents: 2000,
    });
    const anchors = Object.fromEntries(
      (
        await db
          .select()
          .from(eventAnchor)
          .where(eq(eventAnchor.eventId, created?.id ?? ""))
      ).map((a) => [a.key, a.date]),
    );
    expect(anchors).toEqual({
      event_day: "2026-12-04",
      setup_day: "2026-12-03",
      teardown_day: "2026-12-06",
      booking_cutoff: "2026-11-30",
    });
  });

  it("merges consecutive dates into one event when asked (Sa + So → one two-day event)", async () => {
    const created = await createEventsFromPreset(
      owner,
      cat.presets.flea.id,
      ["2026-11-15", "2026-11-14", "2026-11-21"],
      { merge: true },
    );
    expect(created.map((c) => c.startsOn)).toEqual(["2026-11-14", "2026-11-21"]);
    const rows = await db
      .select({ startsOn: event.startsOn, endsOn: event.endsOn })
      .from(event)
      .orderBy(asc(event.startsOn));
    expect(rows).toEqual([
      { startsOn: "2026-11-14", endsOn: "2026-11-15" },
      { startsOn: "2026-11-21", endsOn: "2026-11-21" },
    ]);
    const anchors = Object.fromEntries(
      (
        await db
          .select()
          .from(eventAnchor)
          .where(eq(eventAnchor.eventId, created[0]?.id ?? ""))
      ).map((a) => [a.key, a.date]),
    );
    // Two days: setup the day before, teardown on the Sunday.
    expect(anchors).toMatchObject({ setup_day: "2026-11-13", teardown_day: "2026-11-15" });
    // Without `merge` consecutive dates stay separate one-day events, as before.
    const separate = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2027-01-09",
      "2027-01-10",
    ]);
    expect(separate).toHaveLength(2);
  });

  it("copies default duties by role key and skips keys without a duty role", async () => {
    const [created] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14"]);
    const duties = await db
      .select()
      .from(eventDuty)
      .where(eq(eventDuty.eventId, created?.id ?? ""));
    expect(duties.map((d) => [d.dutyRoleId, d.staffMemberId]).sort()).toEqual(
      [
        [cat.roles.lead.id, cat.staff.anna.id],
        [cat.roles.setup.id, cat.staff.ben.id],
      ].sort(),
    );
  });

  it("writes one audit_log row per event, in the same run", async () => {
    const created = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2026-11-14",
      "2026-11-28",
      "2026-12-12",
    ]);
    const entries = await db.select().from(auditLog);
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.action === "event.create" && e.entityType === "event")).toBe(
      true,
    );
    expect(entries.every((e) => e.actorId === owner.id)).toBe(true);
    expect(new Set(entries.map((e) => e.entityId))).toEqual(new Set(created.map((c) => c.id)));
    expect(entries.map((e) => e.diff)).toContainEqual({
      presetId: cat.presets.flea.id,
      startsOn: "2026-11-14",
      source: "preset",
    });
  });

  it("allows managers too", async () => {
    const manager = await createActor("manager");
    await expect(
      createEventsFromPreset(manager, cat.presets.flea.id, ["2026-11-14"]),
    ).resolves.toHaveLength(1);
  });

  describe("rejects bad input without writing anything", () => {
    it.each([
      ["no dates", [], "no_dates"],
      ["a malformed date", ["14.11.2026"], "invalid_date"],
      ["a non-existent calendar day", ["2026-02-30"], "invalid_date"],
    ])("%s", async (_label, dates, code) => {
      await expect(createEventsFromPreset(owner, cat.presets.flea.id, dates)).rejects.toThrow(
        new EventInputError(code),
      );
      expect(await counts()).toEqual({ events: 0, audit: 0 });
    });

    it("more than the maximum number of dates", async () => {
      const dates = Array.from({ length: MAX_DATES_PER_RUN + 1 }, (_, i) =>
        addDays("2026-11-01", i * 7),
      );
      await expect(createEventsFromPreset(owner, cat.presets.flea.id, dates)).rejects.toThrow(
        new EventInputError("too_many_dates"),
      );
      expect(await counts()).toEqual({ events: 0, audit: 0 });
    });

    it("accepts exactly the maximum number of dates", async () => {
      const dates = Array.from({ length: MAX_DATES_PER_RUN }, (_, i) =>
        addDays("2026-11-01", i * 7),
      );
      await expect(createEventsFromPreset(owner, cat.presets.flea.id, dates)).resolves.toHaveLength(
        MAX_DATES_PER_RUN,
      );
    });

    it("an inactive preset", async () => {
      await db
        .update(eventPreset)
        .set({ active: false })
        .where(eq(eventPreset.id, cat.presets.flea.id));
      await expect(
        createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14"]),
      ).rejects.toThrow(new EventInputError("preset_not_found"));
      expect(await counts()).toEqual({ events: 0, audit: 0 });
    });

    it("an archived preset", async () => {
      await db
        .update(eventPreset)
        .set({ archivedAt: new Date() })
        .where(eq(eventPreset.id, cat.presets.flea.id));
      await expect(
        createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14"]),
      ).rejects.toThrow(new EventInputError("preset_not_found"));
    });

    it("an unknown preset", async () => {
      await expect(
        createEventsFromPreset(owner, "019f0000-0000-7000-8000-000000000000", ["2026-11-14"]),
      ).rejects.toThrow(new EventInputError("preset_not_found"));
    });
  });

  it.each(["staff", "field"] as const)("is forbidden for the %s role", async (role) => {
    const actor = await createActor(role);
    const error = await createEventsFromPreset(actor, cat.presets.flea.id, ["2026-11-14"]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isForbidden(error)).toBe(true);
    expect(await counts()).toEqual({ events: 0, audit: 0 });
  });

  it("is all or nothing: a failure in the transaction rolls every event back", async () => {
    // A default duty pointing at a staff member that doesn't exist violates the FK on event_duty.
    await db
      .update(eventPreset)
      .set({ defaultDuties: { market_lead: "019f0000-0000-7000-8000-000000000000" } })
      .where(eq(eventPreset.id, cat.presets.flea.id));
    await expect(
      createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14", "2026-11-28"]),
    ).rejects.toThrow();
    expect(await counts()).toEqual({ events: 0, audit: 0 });
    expect(await db.select().from(eventAnchor)).toHaveLength(0);
  });

  it("refuses dates outside the plannable years, like the Einzeltermin (AU22)", async () => {
    for (const day of ["9999-05-18", "0001-01-01"]) {
      await expect(createEventsFromPreset(owner, cat.presets.flea.id, [day])).rejects.toThrow(
        new EventInputError("date_out_of_range"),
      );
      await expect(previewGeneration(cat.presets.flea.id, [day])).rejects.toThrow(
        new EventInputError("date_out_of_range"),
      );
    }
    // One bad date refuses the whole run.
    await expect(
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-05-16", "9999-05-18"]),
    ).rejects.toThrow(new EventInputError("date_out_of_range"));
    expect(await counts()).toEqual({ events: 0, audit: 0 });
  });

  it("two runs at one Ort at the same time make one season permit and one checklist per event (AU22)", async () => {
    await db.insert(permitRequirement).values({
      venueId: cat.venue.id,
      category: "city",
      permitType: "water",
      title: "Standrohr",
      cadence: "per_season",
      leadTimeDays: 120,
    });
    await seedPublishedTemplate(owner, [baseItem({ title: "Plakate" })], {
      presetIds: [cat.presets.flea.id],
    });
    const runs = await Promise.all([
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-05-16", "2027-06-13"]),
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-07-11", "2027-08-08"]),
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-09-12"]),
    ]);
    const ids = runs.flat().map((c) => c.id);
    expect(ids).toHaveLength(5);

    const permits = await db.select().from(permit).where(isNull(permit.archivedAt));
    expect(permits).toHaveLength(1);
    const links = await db
      .select()
      .from(eventPermit)
      .where(eq(eventPermit.permitId, permits[0]?.id as string));
    expect(links.map((l) => l.eventId).sort()).toEqual([...ids].sort());
    // One own "… beantragen" task for it, not one per run.
    expect(
      await db
        .select()
        .from(task)
        .where(and(eq(task.permitId, permits[0]?.id as string), eq(task.source, "permit"))),
    ).toHaveLength(1);
    const lists = await db.select().from(checklist).where(inArray(checklist.eventId, ids));
    expect(lists).toHaveLength(5);
    expect(new Set(lists.map((l) => l.eventId)).size).toBe(5);
  });
});

describe("undoGeneratedEvents", () => {
  it("archives freshly created events only; events anyone changed since stay", async () => {
    const created = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2026-11-14",
      "2026-11-28",
      "2026-12-12",
      "2026-12-19",
    ]);
    const [fresh, moved, fresh2, noted] = created.map((c) => c.id) as [
      string,
      string,
      string,
      string,
    ];
    // Someone confirmed one by hand and edited the notes of another after the run.
    await changeEventStatus(owner, moved, "confirmed");
    await updateEventNotes(owner, noted, "Bitte Strom klären");
    await db.delete(notification);
    const auditBefore = await db.select().from(auditLog);

    const archived = await undoGeneratedEvents(owner, [fresh, moved, fresh2, noted]);
    expect(archived).toBe(2);

    const rows = await db
      .select()
      .from(event)
      .where(inArray(event.id, [fresh, moved, fresh2, noted]));
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(fresh)?.archivedAt).toBeInstanceOf(Date);
    expect(byId.get(fresh2)?.archivedAt).toBeInstanceOf(Date);
    expect(byId.get(moved)?.archivedAt).toBeNull();
    expect(byId.get(moved)?.status).toBe("confirmed");
    expect(byId.get(noted)?.archivedAt).toBeNull();

    const entries = (await db.select().from(auditLog)).filter((e) => e.action === "event.archive");
    expect(entries).toHaveLength(2);
    expect(auditBefore.some((e) => e.action === "event.archive")).toBe(false);
    expect(entries.every((e) => e.actorId === owner.id)).toBe(true);
    expect(entries.map((e) => e.diff)).toEqual([{ reason: "undo" }, { reason: "undo" }]);
    expect(new Set(entries.map((e) => e.entityId))).toEqual(new Set([fresh, fresh2]));
  });

  it("also undoes an event that was confirmed right away by an existing permit", async () => {
    const [created] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14"]);
    const id = created?.id ?? "";
    // Simulate the automatic confirmation of the creation run (see permits.test.ts for the real flow).
    await db.update(event).set({ status: "confirmed" }).where(eq(event.id, id));
    await db.insert(auditLog).values({
      actorId: owner.id,
      action: "event.status",
      entityType: "event",
      entityId: id,
      diff: { from: "planned", to: "confirmed", auto: true, source: "logbook_fill" },
    });
    expect(await undoGeneratedEvents(owner, [id])).toBe(1);
  });

  it("is idempotent: already archived events are not archived or audited again", async () => {
    const [created] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14"]);
    const ids = [created?.id ?? ""];
    expect(await undoGeneratedEvents(owner, ids)).toBe(1);
    const before = await counts();
    expect(await undoGeneratedEvents(owner, ids)).toBe(0);
    expect(await counts()).toEqual(before);
  });

  describe("takes back what the run made for the undone dates (AU21)", () => {
    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-26T10:00:00+01:00"));
      // A season permit (one per Ort and season, own task without an event) and a per-date one.
      await db.insert(permitRequirement).values([
        {
          venueId: cat.venue.id,
          category: "city",
          permitType: "water",
          title: "Standrohr",
          cadence: "per_season",
          leadTimeDays: 120,
        },
        {
          venueId: cat.venue.id,
          category: "city",
          permitType: "no_parking",
          title: "Halteverbot",
          cadence: "per_event",
          leadTimeDays: 21,
        },
      ]);
      // The person the "… beantragen" tasks go to (and who is told about them).
      await db.insert(dutyRole).values({
        key: "permits",
        nameDe: "Genehmigungen",
        nameEn: "Permits",
        defaultStaffMemberId: cat.staff.ben.id,
      });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const openApplyTasks = () =>
      db
        .select()
        .from(task)
        .where(and(eq(task.source, "permit"), inArray(task.status, ["todo", "in_progress"])));
    /** "Kommend" permits: live, and none of their dates is a live date. */
    const permitsWithoutLiveDates = async () => {
      const live = await db.select().from(permit).where(isNull(permit.archivedAt));
      const links = await db
        .select({ permitId: eventPermit.permitId })
        .from(eventPermit)
        .innerJoin(event, eq(event.id, eventPermit.eventId))
        .where(isNull(event.archivedAt));
      const linked = new Set(links.map((l) => l.permitId));
      return live.filter((p) => !linked.has(p.id));
    };

    it("archives the permits only these dates had, cancels their tasks and closes the notifications", async () => {
      const ids = (
        await createEventsFromPreset(owner, cat.presets.flea.id, ["2031-05-18", "2031-06-15"])
      ).map((c) => c.id);
      // The run made one Standrohr for the season, two Halteverbote, three "… beantragen" tasks, and told Ben.
      expect(await db.select().from(permit)).toHaveLength(3);
      expect(await openApplyTasks()).toHaveLength(3);
      const told = await db
        .select()
        .from(notification)
        .where(eq(notification.subjectType, "permit"));
      expect(told.length).toBeGreaterThan(0);

      expect(await undoGeneratedEvents(owner, ids)).toBe(2);

      expect(await permitsWithoutLiveDates()).toEqual([]);
      expect(await openApplyTasks()).toEqual([]);
      const open = await db
        .select()
        .from(notification)
        .where(and(eq(notification.subjectType, "permit"), ne(notification.state, "done")));
      expect(open).toEqual([]);
      const archives = await db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "permit.archive"));
      expect(archives).toHaveLength(3);
      expect(archives.every((a) => (a.diff as { source?: string }).source === "event_undo")).toBe(
        true,
      );

      // Restorable like any archived permit: the season permit's task comes back open.
      const standrohr = (await db.select().from(permit)).find((p) => p.permitType === "water");
      await restorePermit(owner, standrohr?.id as string);
      expect(await openApplyTasks()).toHaveLength(1);
    });

    it("keeps a permit another date still needs, and one somebody worked on", async () => {
      const [first] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2031-05-18"]);
      const run = await createEventsFromPreset(owner, cat.presets.flea.id, [
        "2031-06-15",
        "2031-07-13",
      ]);
      const [june, july] = run.map((r) => r.id) as [string, string];
      const halteverbotOf = async (eventId: string) =>
        (
          await db
            .select({ id: permit.id })
            .from(permit)
            .innerJoin(eventPermit, eq(eventPermit.permitId, permit.id))
            .where(and(eq(eventPermit.eventId, eventId), eq(permit.permitType, "no_parking")))
        )[0]?.id as string;
      const worked = await halteverbotOf(june);
      const fresh = await halteverbotOf(july);
      await setPermitStatus(owner, worked, "applied");

      expect(await undoGeneratedEvents(owner, [june, july])).toBe(2);

      const live = new Set(
        (await db.select().from(permit).where(isNull(permit.archivedAt))).map((p) => p.id),
      );
      // The Standrohr of the season stays for the first date; the filed Halteverbot stays; the fresh one goes.
      const standrohr = (await db.select().from(permit)).find((p) => p.permitType === "water");
      expect(live.has(standrohr?.id as string)).toBe(true);
      expect(live.has(worked)).toBe(true);
      expect(live.has(fresh)).toBe(false);
      expect(first).toBeDefined();
    });
  });

  it("rejects an empty or oversized selection", async () => {
    await expect(undoGeneratedEvents(owner, [])).rejects.toThrow(
      new EventInputError("invalid_selection"),
    );
    // Up to a whole "Saison planen" run can be undone at once.
    const many = Array.from({ length: MAX_SEASON_DATES + 1 }, (_, i) => String(i));
    await expect(undoGeneratedEvents(owner, many)).rejects.toThrow(
      new EventInputError("invalid_selection"),
    );
  });

  it("is forbidden without event:write and leaves the events alone", async () => {
    const [created] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2026-11-14"]);
    const staff = await createActor("staff");
    const error = await undoGeneratedEvents(staff, [created?.id ?? ""]).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isForbidden(error)).toBe(true);
    const [row] = await db
      .select()
      .from(event)
      .where(eq(event.id, created?.id ?? ""));
    expect(row?.archivedAt).toBeNull();
  });
});

describe("Archiv queries", () => {
  it("endedBefore keeps only events that are over; getPresetSource returns what the form copies", async () => {
    const created = await createEventsFromPreset(owner, cat.presets.festival.id, [
      "2026-10-30",
      "2026-11-13",
    ]);
    // 30.10.–01.11. is over on 03.11.; 13.–15.11. is not.
    const past = await listEvents(owner, { endedBefore: "2026-11-03" });
    expect(past.map((r) => r.startsOn)).toEqual(["2026-10-30"]);
    const source = await getPresetSource(owner, created[0]?.id ?? "");
    expect(source).toMatchObject({
      startsOn: "2026-10-30",
      endsOn: "2026-11-01",
      venueId: cat.venue.id,
      pricePerMCents: 2000,
    });
    expect(await getPresetSource(owner, "nope")).toBeNull();
  });
});
