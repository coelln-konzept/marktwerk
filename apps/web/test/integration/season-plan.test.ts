import {
  auditLog,
  event,
  eventPermit,
  eventPreset,
  permit,
  permitRequirement,
  task,
} from "@marktwerk/db/schema";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db";
import { getSeasonPlan } from "@/server/queries/season-plan";
import {
  createEventsFromPreset,
  EventInputError,
  undoGeneratedEvents,
} from "@/server/services/events";
import { planSeason } from "@/server/services/season-plan";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

/*
 * "Saison planen" (UX-D16): every market's dates of the source season moved to the same weekday and KW of the
 * target season, created through the one instantiation path (tasks, logbook fill with the season permits, audit).
 * Business "today" is Tuesday 1 Dec 2026; the 2027 season is being planned.
 */

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Actor;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T10:00:00+01:00"));
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await db.$client.end();
});

const TODAY = "2026-12-01";

/** `forbidden()` from next/navigation throws an error carrying a 403 digest. */
const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");

/** The 2026 season of the two test markets, plus one 2027 date of the Flohmarkt planned during the year. */
async function season2026() {
  // Flohmarkt: three Sundays (KW 18, 23, 27). Stadtfest: Friday to Sunday in KW 33.
  await createEventsFromPreset(owner, cat.presets.flea.id, [
    "2026-05-03",
    "2026-06-07",
    "2026-07-05",
  ]);
  await createEventsFromPreset(owner, cat.presets.festival.id, ["2026-08-14"]);
  // Already planned with "Markt planen": Saturday 12.6.2027, the same KW 23 as the proposal Sunday 13.6.2027.
  await createEventsFromPreset(owner, cat.presets.flea.id, ["2027-06-12"]);
}

describe("getSeasonPlan", () => {
  it("proposes the same weekday in the same KW, skips weeks the market has a date in, leaves out inactive markets", async () => {
    await season2026();
    // An inactive and an archived market with 2026 dates are not part of the run.
    const [inactive, archived] = await db
      .insert(eventPreset)
      .values(
        ["inactive", "archived"].map((key) => ({
          key: `test-${key}`,
          eventTypeId: cat.type.id,
          venueId: cat.venue.id,
          name: `Markt ${key}`,
          pricePerMCents: 1000,
          bookingFeeCents: 0,
          schedule: cat.schedule,
          rules: cat.type.rules,
        })),
      )
      .returning();
    if (!inactive || !archived) throw new Error("seed failed");
    await createEventsFromPreset(owner, inactive.id, ["2026-09-06"]);
    await createEventsFromPreset(owner, archived.id, ["2026-09-13"]);
    await db.update(eventPreset).set({ active: false }).where(eq(eventPreset.id, inactive.id));
    await db
      .update(eventPreset)
      .set({ archivedAt: new Date() })
      .where(eq(eventPreset.id, archived.id));

    const view = await getSeasonPlan(2027);
    expect(view.sourceSeason).toBe(2026); // the latest season before 2027 with dates
    expect(view.sourceSeasons).toEqual([2026]);
    expect(view.markets.map((m) => m.name)).toEqual(["Testflohmarkt", "Teststadtfest"]);
    const [flea, festival] = view.markets;
    expect(flea?.plan.proposals).toEqual([
      { fromStartsOn: "2026-05-03", startsOn: "2027-05-09", durationDays: 1 },
      { fromStartsOn: "2026-07-05", startsOn: "2027-07-11", durationDays: 1 },
    ]);
    expect(flea?.plan.skipped).toEqual([
      {
        fromStartsOn: "2026-06-07",
        startsOn: "2027-06-13",
        durationDays: 1,
        existingStartsOn: "2027-06-12",
      },
    ]);
    expect(flea?.existing.map((e) => e.startsOn)).toEqual(["2027-06-12"]);
    expect(festival?.plan.proposals).toEqual([
      { fromStartsOn: "2026-08-14", startsOn: "2027-08-20", durationDays: 3 },
    ]);
    // Nothing of the run is written by looking at it.
    expect(await db.select().from(event).where(eq(event.season, 2027))).toHaveLength(1);
  });

  it("an older source season can be picked; without any dates before the target there is nothing to propose", async () => {
    await season2026();
    const from2026 = await getSeasonPlan(2028, 2026);
    expect(from2026.sourceSeason).toBe(2026);
    expect(from2026.markets[0]?.plan.proposals[0]).toMatchObject({
      fromStartsOn: "2026-05-03",
      startsOn: "2028-05-07", // Sunday of KW 18 in 2028
    });
    // Default for 2028: the latest season with dates, 2027 (only the one Flohmarkt date).
    const latest = await getSeasonPlan(2028);
    expect(latest.sourceSeason).toBe(2027);
    expect(latest.markets.map((m) => m.name)).toEqual(["Testflohmarkt"]);
    expect(latest.withoutSource.map((m) => m.name)).toEqual(["Teststadtfest"]);

    const none = await getSeasonPlan(2026);
    expect(none.sourceSeason).toBeNull();
    expect(none.markets).toEqual([]);
  });
});

describe("planSeason", () => {
  it("creates the ticked dates of two markets in one run, with tasks, season permits and audit entries", async () => {
    await season2026();
    const [requirement] = await db
      .insert(permitRequirement)
      .values({
        venueId: cat.venue.id,
        category: "city",
        permitType: "market_permit",
        title: "Ordnungsbehördliche Erlaubnis",
        cadence: "per_season",
        leadTimeDays: 120,
      })
      .returning();
    if (!requirement) throw new Error("no requirement");

    const result = await planSeason(
      owner,
      {
        season: 2027,
        markets: [
          {
            presetId: cat.presets.flea.id,
            days: [
              { startsOn: "2027-05-09", durationDays: 1 },
              // Moved by hand from Sunday 11.7. to Saturday 10.7.
              { startsOn: "2027-07-10", durationDays: 1 },
            ],
          },
          {
            presetId: cat.presets.festival.id,
            days: [{ startsOn: "2027-08-20", durationDays: 3 }],
          },
        ],
      },
      TODAY,
    );
    expect(result.markets).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.created.map((c) => c.startsOn)).toEqual([
      "2027-05-09",
      "2027-07-10",
      "2027-08-20",
    ]);

    const ids = result.created.map((c) => c.id);
    const rows = await db
      .select()
      .from(event)
      .where(inArray(event.id, ids))
      .orderBy(asc(event.startsOn));
    expect(rows.map((r) => [r.presetId, r.season, r.startsOn, r.endsOn, r.status])).toEqual([
      [cat.presets.flea.id, 2027, "2027-05-09", "2027-05-09", "planned"],
      [cat.presets.flea.id, 2027, "2027-07-10", "2027-07-10", "planned"],
      [cat.presets.festival.id, 2027, "2027-08-20", "2027-08-22", "planned"],
    ]);

    // One audit entry per date, marked as made by "Saison planen".
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, "event.create"), inArray(auditLog.entityId, ids)));
    expect(audits).toHaveLength(3);
    for (const a of audits) expect(a.diff).toMatchObject({ source: "season" });

    // The logbook fill made the Ort's 2027 season permit once, linked to all three new dates, with its own task.
    const permits = await db
      .select()
      .from(permit)
      .where(and(eq(permit.requirementId, requirement.id), eq(permit.season, 2027)));
    expect(permits).toHaveLength(1);
    const links = await db
      .select({ eventId: eventPermit.eventId })
      .from(eventPermit)
      .where(eq(eventPermit.permitId, permits[0]?.id as string));
    expect(links.map((l) => l.eventId)).toEqual(expect.arrayContaining(ids));
    const applyTasks = await db
      .select()
      .from(task)
      .where(eq(task.permitId, permits[0]?.id as string));
    expect(applyTasks).toHaveLength(1);

    // A second run with the same ticks creates nothing: every week has its date now.
    const again = await planSeason(
      owner,
      {
        season: 2027,
        markets: [
          {
            presetId: cat.presets.flea.id,
            days: [
              { startsOn: "2027-05-09", durationDays: 1 },
              { startsOn: "2027-07-11", durationDays: 1 },
            ],
          },
          {
            presetId: cat.presets.festival.id,
            days: [{ startsOn: "2027-08-20", durationDays: 3 }],
          },
        ],
      },
      TODAY,
    );
    expect(again).toEqual({ markets: 0, created: [], skipped: 3 });
    expect(await db.select().from(event).where(eq(event.season, 2027))).toHaveLength(4);
    // …and the proposal is empty now.
    const view = await getSeasonPlan(2027);
    expect(view.markets.flatMap((m) => m.plan.proposals)).toEqual([]);

    // The toast's Rückgängig takes the whole run back.
    expect(await undoGeneratedEvents(owner, ids)).toBe(3);
  });

  it("skips only the dates whose week is taken and creates the rest", async () => {
    await season2026();
    const result = await planSeason(
      owner,
      {
        season: 2027,
        markets: [
          {
            presetId: cat.presets.flea.id,
            days: [
              { startsOn: "2027-06-13", durationDays: 1 }, // KW 23 has 12.6. already
              { startsOn: "2027-07-11", durationDays: 1 },
            ],
          },
        ],
      },
      TODAY,
    );
    expect(result.skipped).toBe(1);
    expect(result.created.map((c) => c.startsOn)).toEqual(["2027-07-11"]);
  });

  it("rejects dates outside the season, inactive markets and users without event:write, writing nothing", async () => {
    await season2026();
    const before = (await db.select().from(event)).length;
    const run = (actor: Actor, presetId: string, startsOn: string) =>
      planSeason(
        actor,
        { season: 2027, markets: [{ presetId, days: [{ startsOn, durationDays: 1 }] }] },
        TODAY,
      );

    await expect(run(owner, cat.presets.flea.id, "2028-01-02")).rejects.toThrow(
      new EventInputError("date_out_of_season"),
    );
    await expect(planSeason(owner, { season: 2027, markets: [] }, TODAY)).rejects.toThrow(
      new EventInputError("no_dates"),
    );
    await db
      .update(eventPreset)
      .set({ active: false })
      .where(eq(eventPreset.id, cat.presets.festival.id));
    await expect(
      planSeason(
        owner,
        {
          season: 2027,
          markets: [
            { presetId: cat.presets.flea.id, days: [{ startsOn: "2027-05-09", durationDays: 1 }] },
            {
              presetId: cat.presets.festival.id,
              days: [{ startsOn: "2027-08-20", durationDays: 3 }],
            },
          ],
        },
        TODAY,
      ),
    ).rejects.toThrow(new EventInputError("preset_not_found"));

    const staff = await createActor("staff");
    const error = await run(staff, cat.presets.flea.id, "2027-05-09").catch((e: unknown) => e);
    expect(isForbidden(error)).toBe(true);

    expect(await db.select().from(event)).toHaveLength(before);
  });
});
