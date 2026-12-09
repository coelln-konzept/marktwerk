import { auditLog, contact, document, event, permit } from "@marktwerk/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import {
  archiveDocumentFacets,
  listActivity,
  listActivityActors,
  listArchiveDocuments,
  listOldPermits,
  oldPermitFacets,
  SYSTEM_ACTOR,
} from "@/server/queries/archive";
import { getPermit } from "@/server/queries/permits";
import { createEventsFromPreset } from "@/server/services/events";
import {
  archivePermit,
  createPermit,
  restorePermit,
  setPermitStatus,
} from "@/server/services/permits";
import { createActor, resetDatabase, seedCatalogue } from "../helpers/fixtures";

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

const newPermit = (title: string) =>
  createPermit(owner, {
    scope: "market_season",
    presetId: cat.presets.flea.id,
    category: "city",
    title,
    season: 2026,
    applyBy: null,
  });

describe("Archiv: Dokumente", () => {
  it("lists live documents with what they belong to, paged, searchable; finance ones stay out while hidden", async () => {
    const [held] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2026-05-02"]);
    const file = (n: number, link: Partial<typeof document.$inferInsert>) => ({
      fileName: `datei-${n}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 10,
      sha256: String(n).padStart(64, "0"),
      storageKey: `test/${n}`,
      ...link,
    });
    await db
      .insert(document)
      .values([
        ...Array.from({ length: 3 }, (_, i) => file(i, { eventId: held?.id })),
        file(9, { eventId: held?.id, archivedAt: new Date() }),
      ]);
    const page1 = await listArchiveDocuments(owner, { page: 1, size: 2 });
    expect(page1.total).toBe(3);
    expect(page1.rows).toHaveLength(2);
    expect(page1.rows[0]).toMatchObject({ eventId: held?.id, eventName: "Testflohmarkt" });
    const page2 = await listArchiveDocuments(owner, { page: 2, size: 2 });
    expect(page2.rows).toHaveLength(1);
    const found = await listArchiveDocuments(owner, { q: "datei-1", page: 1, size: 50 });
    expect(found.rows.map((r) => r.fileName)).toEqual(["datei-1.pdf"]);
  });
});

describe("Archiv: Dokumente finden", () => {
  it("searches what a file belongs to (umlauts folded), filters by Markt and year, and lists removed ones", async () => {
    const [nippes] = await createEventsFromPreset(owner, cat.presets.flea.id, ["2025-06-07"]);
    const [fest] = await createEventsFromPreset(owner, cat.presets.festival.id, ["2026-05-02"]);
    if (!nippes || !fest) throw new Error("events");
    await db.update(event).set({ name: "Trödelmarkt Nippes" }).where(eq(event.id, nippes.id));
    const season = await newPermit("Sondernutzung Rhein");
    const file = (n: number, link: Partial<typeof document.$inferInsert>) => ({
      fileName: `scan-${n}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 10,
      sha256: String(n).padStart(64, "0"),
      storageKey: `test/find/${n}`,
      ...link,
    });
    await db
      .insert(document)
      .values([
        file(1, { eventId: nippes.id, createdAt: new Date("2026-01-10T10:00:00Z") }),
        file(2, { eventId: fest.id, caption: "Lageplan" }),
        file(3, { permitId: season.id }),
        file(4, { venueId: cat.venue.id, createdAt: new Date("2024-03-01T10:00:00Z") }),
        file(5, { eventId: nippes.id, archivedAt: new Date() }),
      ]);
    const names = async (filters: Parameters<typeof listArchiveDocuments>[1]) =>
      (await listArchiveDocuments(owner, filters)).rows.map((r) => r.fileName).sort();
    const base = { page: 1, size: 50 };

    // Owner names, word by word, without umlauts: the event, the Markt, the permit, the Ort.
    expect(await names({ ...base, q: "trodel nippes" })).toEqual(["scan-1.pdf"]);
    expect(await names({ ...base, q: "Teststadtfest" })).toEqual(["scan-2.pdf"]);
    expect(await names({ ...base, q: "lageplan" })).toEqual(["scan-2.pdf"]);
    expect(await names({ ...base, q: "Rhein" })).toEqual(["scan-3.pdf"]);
    expect(await names({ ...base, q: "messeplatz" })).toEqual(["scan-4.pdf"]);
    expect(await names({ ...base, q: "nippes rhein" })).toEqual([]);
    // AU24: the ASCII spellings fold like the palette ("troedel" finds "Trödel").
    expect(await names({ ...base, q: "troedel nippes" })).toEqual(["scan-1.pdf"]);

    // Markt and year: the event's season, else the permit's, else the upload year.
    expect(await names({ ...base, presetId: cat.presets.flea.id })).toEqual(["scan-1.pdf"]);
    expect(await names({ ...base, year: 2025 })).toEqual(["scan-1.pdf"]);
    expect(await names({ ...base, year: 2026 })).toEqual(["scan-2.pdf", "scan-3.pdf"]);
    expect(await names({ ...base, year: 2024 })).toEqual(["scan-4.pdf"]);

    const facets = await archiveDocumentFacets(owner);
    expect(facets.years).toEqual([2026, 2025, 2024]);
    expect(facets.presets.map((p) => p.name)).toEqual(["Testflohmarkt", "Teststadtfest"]);

    const [nippesRow] = (await listArchiveDocuments(owner, { ...base, q: "scan-1" })).rows;
    expect(nippesRow).toMatchObject({
      eventName: "Trödelmarkt Nippes",
      eventStartsOn: "2025-06-07",
      eventEndsOn: "2025-06-07",
      presetName: "Testflohmarkt",
    });

    const removed = await listArchiveDocuments(owner, { ...base, removed: true });
    expect(removed.rows.map((r) => [r.fileName, r.canWrite])).toEqual([["scan-5.pdf", true]]);
    expect(removed.rows[0]?.archivedAt).not.toBeNull();
    // The filters of "Entfernte" offer the Märkte and years of the removed documents.
    const removedFacets = await archiveDocumentFacets(owner, { removed: true });
    expect(removedFacets.years).toEqual([2025]);
    expect(removedFacets.presets.map((p) => p.name)).toEqual(["Testflohmarkt"]);

    // Accents fold to their own letter on both sides: typed as stored or without the marks.
    await db
      .insert(document)
      .values(file(6, { venueId: cat.venue.id, caption: "Angebot Café René, Façade" }));
    for (const q of ["café rené", "cafe rene", "CAFÉ", "facade"])
      expect(await names({ ...base, q })).toEqual(["scan-6.pdf"]);
  });
});

describe("Archiv: Aktivität", () => {
  it("shows every audit entry newest first for owner and manager, nothing for staff", async () => {
    const created = await newPermit("Sonderfall");
    await setPermitStatus(owner, created.id, "applied");
    const all = await listActivity(owner, { page: 1, size: 50 });
    expect(all.rows[0]).toMatchObject({ action: "permit.status", permitTitle: "Sonderfall" });
    expect(all.total).toBeGreaterThanOrEqual(2);
    const permits = await listActivity(owner, { area: "permit", page: 1, size: 50 });
    expect(permits.rows.every((r) => r.entityType.startsWith("permit"))).toBe(true);
    const staff = await createActor("staff");
    expect(await listActivity(staff, { page: 1, size: 50 })).toEqual({
      rows: [],
      total: 0,
      page: 1,
    });
  });

  it("searches, narrows by person and Berlin days, sorts by person, and shows the last page for a page past the end", async () => {
    const other = await createActor("manager");
    await db.insert(auditLog).values([
      {
        actorId: owner.id,
        action: "vehicle.archive",
        entityType: "vehicle",
        diff: { name: "Großer Sprinter" },
        // 1 Nov, 00:30 in Berlin (still 31 Oct in UTC).
        at: new Date("2026-10-31T23:30:00Z"),
      },
      {
        actorId: other.id,
        action: "venue.update",
        entityType: "venue",
        entityId: cat.venue.id,
        at: new Date("2026-11-02T10:00:00Z"),
      },
      {
        actorId: null,
        action: "settings.update",
        entityType: "settings",
        at: new Date("2026-11-03T10:00:00Z"),
      },
    ]);
    const base = { page: 1, size: 50 };
    const actions = async (f: Partial<Parameters<typeof listActivity>[1]>) =>
      (await listActivity(owner, { ...base, ...f })).rows.map((r) => r.action);

    // Values in the entry, umlauts folded; JSON keys ("name") are not text of the entry.
    expect(await actions({ q: "grosser sprinter" })).toEqual(["vehicle.archive"]);
    expect(await actions({ q: "name" })).toEqual([]);
    expect(await actions({ actorId: other.id })).toEqual(["venue.update"]);
    expect(await actions({ actorId: SYSTEM_ACTOR })).toEqual(["settings.update"]);
    expect(await actions({ from: "2026-11-01", to: "2026-11-01" })).toEqual(["vehicle.archive"]);
    expect(await actions({ from: "2026-11-02", to: "2026-11-03" })).toEqual([
      "settings.update",
      "venue.update",
    ]);
    expect(await actions({ sort: { by: "wann", dir: "asc" } })).toEqual([
      "vehicle.archive",
      "venue.update",
      "settings.update",
    ]);
    const byPerson = await listActivity(owner, { ...base, sort: { by: "wer", dir: "asc" } });
    expect(byPerson.rows.at(-1)?.actorName).toBeNull();

    const past = await listActivity(owner, { page: 9, size: 2 });
    expect(past.page).toBe(2);
    expect(past.rows).toHaveLength(1);
    expect((await listActivityActors(owner)).map((a) => a.id).sort()).toEqual(
      [owner.id, other.id].sort(),
    );
  });
});

describe("Archiv: Aktivität, Betrifft", () => {
  it("names and links the record of every entry, and falls back to the name in the entry", async () => {
    const [person] = await db
      .insert(contact)
      .values({ kind: "authority", name: "Ordnungsamt Köln" })
      .returning();
    if (!person) throw new Error("contact");
    const gone = "00000000-0000-4000-8000-000000000001";
    await db.insert(auditLog).values([
      { actorId: owner.id, action: "contact.create", entityType: "contact", entityId: person.id },
      { actorId: owner.id, action: "venue.update", entityType: "venue", entityId: cat.venue.id },
      {
        actorId: owner.id,
        action: "preset.update",
        entityType: "event_preset",
        entityId: cat.presets.flea.id,
      },
      {
        actorId: owner.id,
        action: "vehicle.archive",
        entityType: "vehicle",
        entityId: gone,
        diff: { name: "Alter Sprinter" },
      },
      { actorId: owner.id, action: "settings.update", entityType: "settings", entityId: null },
      { actorId: owner.id, action: "season.create", entityType: "event_season", entityId: gone },
    ]);
    const { rows } = await listActivity(owner, { page: 1, size: 50 });
    const byAction = Object.fromEntries(rows.map((r) => [r.action, r.target]));
    expect(byAction["contact.create"]).toEqual({
      label: "Ordnungsamt Köln",
      href: `/kontakte?vorschau=${person.id}`,
    });
    expect(byAction["venue.update"]).toEqual({
      label: "Messeplatz Test",
      href: `/orte/${cat.venue.id}`,
    });
    expect(byAction["preset.update"]).toEqual({
      label: "Testflohmarkt",
      href: `/vorlagen/${cat.presets.flea.id}`,
    });
    expect(byAction["vehicle.archive"]).toEqual({ label: "Alter Sprinter" });
    expect(byAction["settings.update"]).toBeNull();

    const contacts = await listActivity(owner, { area: "contact", page: 1, size: 50 });
    expect(contacts.rows.map((r) => r.action)).toEqual(["contact.create"]);
    // A Saison belongs to a Markt: "Märkte und Vorlagen", not "Veranstaltungen".
    const templates = await listActivity(owner, { area: "template", page: 1, size: 50 });
    expect(templates.rows.map((r) => r.action).sort()).toEqual(["preset.update", "season.create"]);
    const events = await listActivity(owner, { area: "event", page: 1, size: 50 });
    expect(events.rows.map((r) => r.action)).toEqual([]);
  });
});

describe("Archiv: Alte Genehmigungen", () => {
  it("lists not_required and run-out permits; current ones stay out", async () => {
    const skipped = await newPermit("Nicht nötig");
    await setPermitStatus(owner, skipped.id, "not_required");
    const expired = await newPermit("Abgelaufen");
    await setPermitStatus(owner, expired.id, "granted");
    await db.update(permit).set({ validUntil: "2026-01-31" }).where(eq(permit.id, expired.id));
    const current = await newPermit("Läuft noch");
    await setPermitStatus(owner, current.id, "granted");

    const old = await listOldPermits(owner, "2026-11-03", { page: 1, size: 50 });
    expect(old.rows.map((r) => [r.title, r.status]).sort()).toEqual([
      ["Abgelaufen", "granted"],
      ["Nicht nötig", "not_required"],
    ]);
    const searched = await listOldPermits(owner, "2026-11-03", {
      q: "Abgelaufen",
      page: 1,
      size: 50,
    });
    expect(searched.total).toBe(1);
  });

  it("narrows by category and season, counts per category, and sorts by any column", async () => {
    const make = async (title: string, category: "city" | "external", season: number) => {
      const p = await createPermit(owner, {
        scope: "market_season",
        presetId: cat.presets.flea.id,
        category,
        title,
        season,
        applyBy: null,
      });
      await setPermitStatus(owner, p.id, "not_required");
    };
    await make("Bauamt", "city", 2025);
    await make("Zeltverleih", "external", 2026);
    await make("Ordnungsamt", "city", 2026);
    const base = { page: 1, size: 50 };
    const titles = async (f: Partial<Parameters<typeof listOldPermits>[2]>) =>
      (await listOldPermits(owner, "2026-11-03", { ...base, ...f })).rows.map((r) => r.title);

    expect(await titles({ category: "external" })).toEqual(["Zeltverleih"]);
    expect((await titles({ season: 2026 })).sort()).toEqual(["Ordnungsamt", "Zeltverleih"]);
    expect(await titles({ sort: { by: "genehmigung", dir: "asc" } })).toEqual([
      "Bauamt",
      "Ordnungsamt",
      "Zeltverleih",
    ]);
    expect(await titles({ sort: { by: "saison", dir: "asc" } })).toEqual([
      "Bauamt",
      "Ordnungsamt",
      "Zeltverleih",
    ]);
    expect(await oldPermitFacets(owner, "2026-11-03", {})).toEqual({
      seasons: [2026, 2025],
      categories: { city: 2, external: 1 },
    });
    expect((await oldPermitFacets(owner, "2026-11-03", { season: 2025 })).categories).toEqual({
      city: 1,
      external: 0,
    });
    // An unknown season counts like no season.
    expect((await oldPermitFacets(owner, "2026-11-03", { season: 1999 })).categories.city).toBe(2);
  });

  it("lists archived permits too; their drawer opens only from here, and restoring takes them out (2026-12-08)", async () => {
    const gone = await newPermit("Archiviert");
    await archivePermit(owner, gone.id);
    await newPermit("Offen");

    const old = await listOldPermits(owner, "2026-11-03", { page: 1, size: 50 });
    expect(old.rows.map((r) => [r.title, r.archived])).toEqual([["Archiviert", true]]);
    expect(await getPermit(owner, gone.id, "2026-11-03")).toBeNull();
    expect(
      (await getPermit(owner, gone.id, "2026-11-03", { includeArchived: true }))?.archivedAt,
    ).toBeInstanceOf(Date);

    await restorePermit(owner, gone.id);
    expect((await listOldPermits(owner, "2026-11-03", { page: 1, size: 50 })).total).toBe(0);
    expect((await getPermit(owner, gone.id, "2026-11-03"))?.archivedAt).toBeNull();
  });
});
