import { marketPermitBlueprint, permit, permitStarterItem } from "@marktwerk/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db";
import {
  countActionablePermits,
  getPermit,
  listEventPermits,
  listOverviewPermits,
  listPermitsHub,
  permitSummaryByEvent,
} from "@/server/queries/permits";
import { moveEvent } from "@/server/services/event-details";
import { changeEventStatus } from "@/server/services/event-lifecycle";
import { createEventsFromPreset, undoGeneratedEvents } from "@/server/services/events";
import {
  archiveMarketBlueprint,
  createMarketBlueprint,
  createSeasonBundleTemplate,
  createStarterItem,
} from "@/server/services/permit-blueprints";
import {
  archivePermit,
  createPermit,
  markPermitDatesNotified,
  restorePermit,
  restorePermitStatus,
  setPermitStatus,
  updatePermit,
} from "@/server/services/permits";
import { createPreset } from "@/server/services/presets";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

/**
 * Permits (ADR 0026): market-owned blueprints, customizable starter list, season bundles (Toiletten),
 * 3-step lifecycle, automatic creation on event generation, date-change flagging & notification clearing.
 */

let cat: Awaited<ReturnType<typeof seedCatalogue>>;
let owner: Actor;
let field: Actor;

const isForbidden = (error: unknown) =>
  String((error as { digest?: unknown })?.digest ?? "").includes("403");

beforeEach(async () => {
  await resetDatabase();
  cat = await seedCatalogue();
  owner = await createActor("owner");
  field = await createActor("field");
});

afterAll(async () => {
  await db.$client.end();
});

describe("starter items & market blueprints", () => {
  it("seeds preselected starter items onto a newly created Markt based on venue kind", async () => {
    await createStarterItem(owner, {
      title: "Festsetzung (§ 69 GewO)",
      category: "city",
      scope: "per_season",
      defaultForVenueKind: "all",
      leadTimeDays: 180,
      applyByMd: null,
    });
    await createStarterItem(owner, {
      title: "Ordnungsbehördliche Erlaubnis",
      category: "city",
      scope: "per_season",
      defaultForVenueKind: "municipal",
      leadTimeDays: 120,
      applyByMd: null,
    });
    await createStarterItem(owner, {
      title: "Einverständnis Eigentümer",
      category: "external",
      scope: "per_season",
      defaultForVenueKind: "private",
      leadTimeDays: 90,
      applyByMd: null,
    });

    const created = await createPreset(owner, {
      name: "Neuer Markt",
      eventTypeId: cat.type.id,
      venueId: cat.venue.id, // municipal by default in seedCatalogue
      durationDays: 1,
      publicTitle: "Neuer Flohmarkt",
      publicText: "",
      schedule: cat.schedule,
      pricePerMCents: 1000,
      bookingFeeCents: 0,
      rrule: null,
      defaultDuties: {},
      active: true,
    });

    const bps = await db
      .select()
      .from(marketPermitBlueprint)
      .where(eq(marketPermitBlueprint.presetId, created.id));
    expect(bps.map((b) => b.title).sort()).toEqual([
      "Festsetzung (§ 69 GewO)",
      "Ordnungsbehördliche Erlaubnis",
    ]);
    expect(await db.select().from(permitStarterItem)).toHaveLength(3);
  });

  it("creates, archives, and applies blueprints on event generation without duplicating season permits", async () => {
    const seasonBp = await createMarketBlueprint(owner, cat.presets.flea.id, {
      title: "Festsetzung (§ 69 GewO)",
      category: "city",
      scope: "per_season",
      leadTimeDays: 180,
      applyByMd: null,
      authorityContactId: null,
    });
    const eventBp = await createMarketBlueprint(owner, cat.presets.flea.id, {
      title: "Halteverbot (PVBT)",
      category: "city",
      scope: "per_event",
      leadTimeDays: 21,
      applyByMd: null,
      authorityContactId: null,
    });

    const events = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2027-05-09",
      "2027-06-13",
    ]);
    expect(events).toHaveLength(2);

    const allPermits = await db.select().from(permit);
    const seasonPermits = allPermits.filter((p) => p.scope === "market_season");
    const eventPermits = allPermits.filter((p) => p.scope === "event");
    expect(seasonPermits).toHaveLength(1);
    expect(seasonPermits[0]?.blueprintId).toBe(seasonBp.id);
    expect(eventPermits).toHaveLength(2);
    expect(eventPermits.every((p) => p.blueprintId === eventBp.id)).toBe(true);

    // Event tab query returns both the market_season permit and this event's per-event permit.
    const firstEventPermits = await listEventPermits(
      owner,
      {
        id: events[0]?.id as string,
        presetId: cat.presets.flea.id,
        season: 2027,
        startsOn: "2027-05-09",
        endsOn: "2027-05-09",
      },
      "2026-12-01",
    );
    const titles = [
      ...firstEventPermits.seasonPermits.map((p) => p.title),
      ...firstEventPermits.eventPermits.map((p) => p.title),
    ].sort();
    expect(titles).toEqual(["Festsetzung (§ 69 GewO)", "Halteverbot (PVBT)"]);

    await archiveMarketBlueprint(owner, eventBp.id);
    const [archived] = await db
      .select()
      .from(marketPermitBlueprint)
      .where(eq(marketPermitBlueprint.id, eventBp.id));
    expect(archived?.archivedAt).not.toBeNull();
  });
});

describe("season bundles (Toiletten), lifecycle & date-change flag", () => {
  it("supports season_bundle across markets, 3-step transitions + undo, and flags date changes", async () => {
    const events = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2027-05-09",
      "2027-06-13",
    ]);
    await createSeasonBundleTemplate(owner, {
      title: "Toiletten",
      category: "external",
      leadTimeDays: 60,
      applyByMd: null,
      authorityContactId: null,
      presetIds: [cat.presets.flea.id],
    });
    const bundle = await createPermit(owner, {
      scope: "season_bundle",
      season: 2027,
      title: "Toiletten Saison 2027",
      category: "external",
      presetIds: [cat.presets.flea.id],
    });

    const today = "2026-12-01";
    // Transition open -> applied -> granted, then undo back to applied
    const applied = await setPermitStatus(owner, bundle.id, "applied", {
      appliedAt: "2026-11-15",
      expectedDecisionOn: "2026-12-15",
    });
    expect(applied.changed).toBe(true);

    const granted = await setPermitStatus(owner, bundle.id, "granted", {
      grantedAt: "2026-12-01",
      validFrom: "2027-01-01",
      validUntil: "2027-12-31",
      referenceNo: "WC-2027",
    });
    expect(granted.changed).toBe(true);

    await restorePermitStatus(owner, bundle.id, "granted");
    const afterUndo = await getPermit(owner, bundle.id, today);
    expect(afterUndo?.status).toBe("applied");
    expect(afterUndo?.coveredEvents).toHaveLength(2);

    // Moving an event flags the applied bundle with datesChangedAt
    await moveEvent(owner, events[0]?.id as string, "2027-05-16", "2027-05-09");
    const flagged = await getPermit(owner, bundle.id, today);
    expect(flagged?.datesChangedAt).not.toBeNull();

    // Overview surfaces the date-change alert
    const overview = await listOverviewPermits(owner, today);
    expect(overview.some((p) => p.id === bundle.id && p.reason === "dates_changed")).toBe(true);
    expect(await countActionablePermits(owner, today)).toBeGreaterThanOrEqual(1);

    // Clearing the flag ("Als nachgemeldet markieren") resets datesChangedAt
    await markPermitDatesNotified(owner, bundle.id);
    expect((await getPermit(owner, bundle.id, today))?.datesChangedAt).toBeNull();

    // Cancelling an event flags it again
    await changeEventStatus(owner, events[1]?.id as string, "cancelled", "Unwetter");
    expect((await getPermit(owner, bundle.id, today))?.datesChangedAt).not.toBeNull();

    // Hub query lists the season bundle
    const hub = await listPermitsHub(owner, { season: 2027 }, today);
    expect(hub.bundles.map((b) => b.id)).toContain(bundle.id);

    // Edit, archive & restore
    await updatePermit(owner, bundle.id, { notes: "Nachgemeldet per Mail" });
    expect((await getPermit(owner, bundle.id, today))?.notes).toBe("Nachgemeldet per Mail");
    await archivePermit(owner, bundle.id);
    expect(await getPermit(owner, bundle.id, today)).toBeNull();
    await restorePermit(owner, bundle.id);
    expect(await getPermit(owner, bundle.id, today)).not.toBeNull();
  });

  it("forbids field users from reading or mutating permits", async () => {
    const p = await createPermit(owner, {
      scope: "market_season",
      presetId: cat.presets.flea.id,
      season: 2027,
      title: "Festsetzung",
      category: "city",
    });
    expect(await getPermit(field, p.id, "2026-12-01")).toBeNull();
    expect(await countActionablePermits(field, "2026-12-01")).toBe(0);
    const err = await setPermitStatus(field, p.id, "applied").catch((e) => e);
    expect(isForbidden(err)).toBe(true);
  });
});

describe("Wave 2 fixes carried over to the redesign", () => {
  async function blueprints() {
    await createMarketBlueprint(owner, cat.presets.flea.id, {
      title: "Festsetzung",
      category: "city",
      scope: "per_season",
      leadTimeDays: 180,
      applyByMd: null,
      authorityContactId: null,
    });
    await createMarketBlueprint(owner, cat.presets.flea.id, {
      title: "Halteverbot",
      category: "city",
      scope: "per_event",
      leadTimeDays: 21,
      applyByMd: null,
      authorityContactId: null,
    });
  }
  const live = async () =>
    (await db.select().from(permit).where(isNull(permit.archivedAt))).map((p) => p.title).sort();

  it("undo of a status step takes the previous state from the audit entry, and refuses after a newer change (AU11)", async () => {
    const p = await createPermit(owner, {
      scope: "market_season",
      presetId: cat.presets.flea.id,
      season: 2027,
      title: "Festsetzung",
      category: "city",
    });
    await setPermitStatus(owner, p.id, "applied", { appliedAt: "2026-11-15" });
    await setPermitStatus(owner, p.id, "granted", { referenceNo: "AZ-1", grantedAt: "2026-12-01" });
    await restorePermitStatus(owner, p.id, "granted");
    const [back] = await db.select().from(permit).where(eq(permit.id, p.id));
    expect(back).toMatchObject({ status: "applied", referenceNo: null, appliedAt: "2026-11-15" });
    // The undo entry itself is not undoable, and an undo for a status the permit no longer has is refused.
    await expect(restorePermitStatus(owner, p.id, "applied")).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(restorePermitStatus(owner, p.id, "granted")).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("gives field users no permit health or missing count (AU13)", async () => {
    await blueprints();
    const [made] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2027-05-09"]);
    const ev = {
      id: made?.id as string,
      presetId: cat.presets.flea.id,
      season: 2027,
      startsOn: "2027-05-09",
      endsOn: "2027-05-09",
    };
    expect((await permitSummaryByEvent(field, [ev], "2026-12-08")).get(ev.id)).toEqual({
      health: null,
      missing: 0,
    });
    expect(
      (await permitSummaryByEvent(owner, [ev], "2026-12-08")).get(ev.id)?.missing,
    ).toBeGreaterThan(0);
  });

  it("undo of a run archives the permits it made for the undone dates only, and keeps worked-on ones (AU21)", async () => {
    await blueprints();
    const first = await createEventsFromPreset(owner, cat.presets.flea.id, ["2027-05-09"]);
    const run = await createEventsFromPreset(owner, cat.presets.flea.id, [
      "2027-06-13",
      "2028-05-14",
    ]);
    // The 2028 Halteverbot was worked on: it stays.
    const [worked] = await db
      .select()
      .from(permit)
      .where(and(eq(permit.scope, "event"), eq(permit.eventId, run[1]?.id as string)));
    await updatePermit(owner, worked?.id as string, { notes: "Formular liegt bereit" });

    expect(
      await undoGeneratedEvents(
        owner,
        run.map((e) => e.id),
      ),
    ).toBe(2);

    // 2027: the season permit stays (the first date still needs it), the run's Halteverbot goes.
    // 2028: its season permit goes (no 2028 date left), the edited Halteverbot stays.
    const rows = await db.select().from(permit).where(isNull(permit.archivedAt));
    expect(rows.map((r) => `${r.title} ${r.season}`).sort()).toEqual([
      "Festsetzung 2027",
      "Halteverbot 2027",
      "Halteverbot 2028",
    ]);
    expect(rows.find((r) => r.title === "Halteverbot" && r.season === 2027)?.eventId).toBe(
      first[0]?.id,
    );
  });

  it("two runs for the same Markt at once make one season permit (AU22)", async () => {
    await blueprints();
    await Promise.all([
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-05-09"]),
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-06-13"]),
      createEventsFromPreset(owner, cat.presets.flea.id, ["2027-07-11"]),
    ]);
    expect((await live()).filter((t) => t === "Festsetzung")).toHaveLength(1);
  });
});
