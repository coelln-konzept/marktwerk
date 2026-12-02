import { expect, type Page, test } from "@playwright/test";

/** The "Rückgängig" button of a toast (the top bar has its own "Rückgängig: …" button). */
const toastUndo = (page: Page) =>
  page.getByRole("region", { name: "Hinweise" }).getByRole("button", { name: "Rückgängig" });

/**
 * Local runs against `next dev` only: even with `devIndicators: false` the Next.js DevTools still put an insight toast
 * (e.g. the framework's upgrade reminder) bottom left, over the profile button. Production builds (CI) have no
 * `nextjs-portal`, so this does nothing there.
 */
const hideDevOverlay = (page: Page) =>
  page.locator("nextjs-portal").evaluateAll((portals) => {
    for (const portal of portals) portal.remove();
  });

/**
 * A month that always has markets in the seed: it holds this year's and next year's seasons (January–November), so
 * May of next year has dates whatever today is (in December the current month has none).
 */
const BUSY_MONTH = `${new Date().getFullYear() + 1}-05`;

test("Übersicht loads after login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Hauptnavigation" }).first()).toBeVisible();
});

test('Übersicht: the main panel (Überfällig, Heute, Nächste Tage) left, the weekend box right with its link, Genehmigungen last, no "Diese Woche"; "+ N weitere" opens in place; no KPI or season strip', async ({
  page,
}) => {
  await page.goto("/");
  const due = page.getByRole("heading", { level: 2, name: "Heute & nächste Tage" });
  const weekend = page.getByRole("heading", { level: 2, name: "Dieses Wochenende" });
  const permits = page.getByRole("heading", { level: 2, name: "Genehmigungen", exact: true });
  for (const heading of [due, weekend, permits]) await expect(heading).toBeVisible();
  const [dueBox, weekendBox, permitsBox] = await Promise.all(
    [due, weekend, permits].map((h) => h.boundingBox()),
  );
  // Desktop: the main panel left, the weekend box right, their headings on one line (decision 2026-11-13).
  expect(dueBox?.x ?? 0).toBeLessThan(weekendBox?.x ?? 0);
  expect(Math.abs((weekendBox?.y ?? 0) - (dueBox?.y ?? 0))).toBeLessThan(24);

  // The headings sit above their cards (option C): each section is named by its h2, the card follows it.
  const main = page.getByRole("region", { name: "Heute & nächste Tage" });
  const box = page.getByRole("region", { name: "Dieses Wochenende" });

  // The main panel holds the groups Überfällig, Heute and Nächste Tage (the former "Diese Woche"), in
  // that order; each band names its count. The seed always has overdue and today's items; Nächste Tage only
  // when something falls due in the next 7 days (not in December, between the seasons).
  const bandNamed = (name: string) =>
    main.getByRole("heading", { level: 3, name: new RegExp(`^${name}\\s*\\d+$`) });
  const bands = [bandNamed("Überfällig"), bandNamed("Heute")];
  if ((await bandNamed("Nächste Tage").count()) > 0) bands.push(bandNamed("Nächste Tage"));
  let above = 0;
  for (const band of bands) {
    await expect(band).toBeVisible();
    const y = (await band.boundingBox())?.y ?? 0;
    expect(y).toBeGreaterThan(above);
    above = y;
  }
  await expect(main.getByText("je Markt gebündelt")).toHaveCount(0);

  // "Diese Woche" is no section of its own any more.
  await expect(page.getByRole("heading", { name: "Diese Woche", exact: true })).toHaveCount(0);

  // The weekend box is an information card: events with their Checkliste status, a link to all events, no
  // date-range line and no task rows of its own.
  await expect(box.getByRole("link", { name: "Alle Veranstaltungen" })).toHaveAttribute(
    "href",
    "/veranstaltungen",
  );
  await expect(box.getByText(/^Sa \d\d\.\d\d\.–So \d\d\.\d\d\. · KW/)).toHaveCount(0);
  await expect(box.getByRole("button", { name: /als erledigt markieren$/ })).toHaveCount(0);
  const events = box.locator("li[data-row]");
  if ((await events.count()) > 0) {
    await expect(events.first().getByRole("heading", { level: 3 })).toBeVisible();
    await expect(events.first()).toContainText(/\d+ von \d+ erledigt|Noch keine Aufgaben/);
  } else {
    await expect(box).toContainText("An diesem Wochenende ist nichts geplant");
  }

  // "Genehmigungen" (season applications and the permits coming up) is the last section, below both columns.
  expect(permitsBox?.y ?? 0).toBeGreaterThan(Math.max(dueBox?.y ?? 0, weekendBox?.y ?? 0));
  await expect(page.locator("main h2").last()).toHaveText("Genehmigungen");

  // "+ N weitere" opens the rest in place instead of navigating away.
  const more = page
    .locator("main summary")
    .filter({ hasText: /weitere/ })
    .first();
  if ((await more.count()) > 0) {
    const url = page.url();
    await more.click();
    await expect(more.locator("xpath=..")).toHaveAttribute("open", "");
    expect(page.url()).toBe(url);
  }

  // Every market heading carries a visible eye that opens its Vorschau in place (HN-06).
  const eye = page.getByRole("link", { name: /^Vorschau: / }).first();
  await expect(eye).toBeVisible();
  await eye.click();
  await expect(page).toHaveURL(/[?&]vorschau=/);
  await page.goto("/");

  // No KPI strip (the group bands carry the counts), no season strip, no filter chips, no estimate legend.
  await expect(page.locator('dl[aria-label="Kennzahlen"]')).toHaveCount(0);
  await expect(page.getByText(/^Saison 2026/)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Filter" })).toHaveCount(0);
  await expect(page.getByText(/Aufwand =/)).toHaveCount(0);

  // Phone (390 px): main panel, weekend box, permits stack in that order, except that a market running today
  // moves the weekend box to the top (UX-006); nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const [dueY = 0, weekendY = 0, permitsY = 0] = await Promise.all(
    [due, weekend, permits].map(async (h) => (await h.boundingBox())?.y ?? 0),
  );
  const marketToday = (await page.locator("section[data-market-today]").count()) > 0;
  if (marketToday) expect(weekendY).toBeLessThan(dueY);
  else expect(dueY).toBeLessThan(weekendY);
  expect(Math.max(dueY, weekendY)).toBeLessThan(permitsY);

  // Phone: Heute comes first; Überfällig is one line with its count, its rows hidden until "Anzeigen".
  const today = main.getByRole("heading", { level: 3, name: /^Heute\s*\d+$/ });
  const overdueToggle = main.getByRole("button", { name: /^Überfällig\s*\d+/ });
  await expect(today).toBeVisible();
  await expect(overdueToggle).toBeVisible();
  await expect(overdueToggle).toHaveAttribute("aria-expanded", "false");
  await expect(overdueToggle).toContainText("Anzeigen");
  expect((await today.boundingBox())?.y ?? 0).toBeLessThan(
    (await overdueToggle.boundingBox())?.y ?? 0,
  );
  const overdueRows = page.locator(`[id="${await overdueToggle.getAttribute("aria-controls")}"]`);
  await expect(overdueRows).toBeHidden();
  // The toggle is a client component: wait for hydration before clicking it.
  await page.waitForLoadState("networkidle");
  await overdueToggle.click();
  await expect(overdueToggle).toHaveAttribute("aria-expanded", "true");
  await expect(overdueToggle).toContainText("Ausblenden");
  await expect(overdueRows.locator("li[data-row]").first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test("Übersicht: one Genehmigungen section; Saison-Anträge first, one line per Ort that opens in place; a row opens its permit; its task is in no task list here (SAI8)", async ({
  page,
}) => {
  await page.goto("/");
  // One permit section (2026-11-26): its first group is Saison-Anträge, "Demnächst" follows when there is any.
  const permits = page.getByRole("region", { name: "Genehmigungen", exact: true });
  await expect(permits).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Genehmigungen demnächst" }),
  ).toHaveCount(0);
  await expect(permits.getByRole("link", { name: "Zu den Genehmigungen" })).toHaveAttribute(
    "href",
    "/genehmigungen",
  );
  const panel = permits.getByRole("region", { name: /^Saison-Anträge/ });
  await expect(panel).toBeVisible();
  const bands = permits.getByRole("heading", { level: 3 });
  await expect(bands.first()).toHaveText(/^Saison-Anträge\s*\d+$/);
  if ((await bands.count()) > 1) await expect(bands.nth(1)).toHaveText(/^Demnächst\s*\d+$/);

  // One line per Ort and season, closed: "<Ort> · Saison 2027 · 3 Anträge offen".
  const line = panel.locator("details[data-season-line]").first();
  const summary = line.locator("summary");
  await expect(summary).toContainText(/ · Saison \d{4} · \d+ Antr(ag|äge) offen/);
  await expect(line).not.toHaveAttribute("open", "");
  const url = page.url();
  await summary.click();
  await expect(line).toHaveAttribute("open", "");
  expect(page.url()).toBe(url);
  await expect(line.getByRole("link", { name: /^Alle Genehmigungen in / })).toHaveAttribute(
    "href",
    /\/genehmigungen\?ort=/,
  );

  // Its "… beantragen" task is not among the Übersicht's tasks: the permit shows once.
  const link = line.getByRole("link", { name: /^Genehmigung öffnen: / }).first();
  const title = ((await link.textContent()) ?? "").trim();
  expect(title).not.toBe("");
  const main = page.getByRole("region", { name: "Heute & nächste Tage" });
  await expect(main.getByRole("link", { name: `Öffnen: ${title} beantragen` })).toHaveCount(0);

  // A row opens the permit drawer on Genehmigungen.
  await link.click();
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  await expect(permitDrawer(page)).toContainText(title);
});

test("Übersicht: tasks of past markets are one calm line; Aufräumen skips a market and undoes", async ({
  page,
}) => {
  await page.goto("/");
  const line = page.getByText(/offene Aufgaben? aus vergangenen Märkten/);
  await expect(line).toBeVisible();
  // Below everything else: "Genehmigungen" is the last section, the line comes after it.
  const permits = page.getByRole("region", { name: "Genehmigungen", exact: true });
  const permitsBox = await permits.boundingBox();
  expect((await line.boundingBox())?.y ?? 0).toBeGreaterThan(
    (permitsBox?.y ?? 0) + (permitsBox?.height ?? 0),
  );
  await page.getByRole("link", { name: "Aufräumen", exact: true }).click();
  await expect(page).toHaveURL(/aufraeumen=1/);
  // The drawer is a non-modal dialog labelled by its title.
  const drawer = page.getByRole("dialog", {
    name: "Offene Aufgaben aus vergangenen Märkten",
  });
  await expect(drawer.getByText("Offene Aufgaben aus vergangenen Märkten")).toBeVisible();

  // One row per market (each lists its open tasks as a nested list, so count the rows with a skip button).
  const markets = drawer.getByRole("listitem").filter({
    has: page.getByRole("button", { name: /^Offene Aufgaben von .+ überspringen$/ }),
  });
  const before = await markets.count();
  expect(before).toBeGreaterThan(0);
  await markets
    .first()
    .getByRole("button", { name: /^Offene Aufgaben von .+ überspringen$/ })
    .click();
  await expect(page.getByText(/Aufgaben? von .+ übersprungen/)).toBeVisible();
  await expect(markets).toHaveCount(before - 1);

  // The toast names the market; its undo brings the market back.
  await toastUndo(page).click();
  await expect(markets).toHaveCount(before);

  // The drawer is a linkable page state: a reload keeps it, Esc closes it.
  await page.reload();
  await expect(drawer).toBeVisible();
  // The drawer is server-rendered; its Esc handler needs the page hydrated first.
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/aufraeumen=/);
});

/** The module pages; each has to render with its own heading (owner login, seeded data). */
const MODULE_PAGES = [
  { path: "/board", heading: "Board" },
  { path: "/genehmigungen", heading: "Genehmigungen" },
  { path: "/firma", heading: "Fuhrpark & Pflichten" },
] as const;

for (const { path, heading } of MODULE_PAGES) {
  test(`${path} renders`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  });
}

/** Team and Finance are hidden in the UI for now (src/lib/modules.ts); their data and services stay. */
test("Team and Finanzen are hidden: no navigation entries, direct visits do not render them", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" }).first();
  await expect(nav.getByRole("link", { name: "Team", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Finanzen", exact: true })).toHaveCount(0);

  // The app-wide loading.tsx makes the response stream, so notFound() no longer changes the HTTP status
  // (200); what the page renders is what counts: the German not-found page and none of the module.
  for (const path of ["/team", "/team/stunden", "/finanzen", "/finanzen/neu"]) {
    await page.goto(path);
    // The only h1 is the not-found page's, so no Team/Finanzen content is rendered.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nicht gefunden");
    await expect(page.getByText("Diesen Eintrag gibt es nicht")).toBeVisible();
  }
});

test("Event page: no Team and Geld tabs, Dokumente is a tab, Notizen/Verlauf sit under Mehr", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const first = page.locator("tbody tr[data-row]").first();
  const href = (await first.getAttribute("data-href")) as string;
  await page.goto(href);
  const tabs = page.getByRole("navigation", { name: "Bereiche der Veranstaltung" });
  await expect(tabs.getByRole("link", { name: "Checkliste" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: /^Team/ })).toHaveCount(0);
  await expect(tabs.getByRole("link", { name: /^Geld/ })).toHaveCount(0);
  // Dokumente is a tab of its own (UX-039); Notizen and Verlauf are not.
  await expect(tabs.getByRole("link", { name: /^Dokumente/ })).toBeVisible();
  await expect(tabs.getByRole("link", { name: /^Notizen/ })).toHaveCount(0);

  // Direct visits to the hidden tabs land on the Überblick.
  for (const tab of ["team", "geld"]) {
    await page.goto(`${href}/${tab}`);
    await expect(page).toHaveURL(new RegExp(`${href}$`));
  }
});

test("Event page: the Mehr menu opens Notizen and Verlauf, each on its own URL", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const href = (await page
    .locator("tbody tr[data-row]")
    .first()
    .getAttribute("data-href")) as string;
  await page.goto(href);
  const tabs = page.getByRole("navigation", { name: "Bereiche der Veranstaltung" });
  const more = tabs.getByRole("button", { name: "Mehr" });
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  for (const entry of ["Notizen", "Verlauf"])
    await expect(menu.getByRole("menuitem", { name: new RegExp(`^${entry}`) })).toBeVisible();
  await menu.getByRole("menuitem", { name: /^Notizen/ }).click();
  await expect(page).toHaveURL(new RegExp(`${href}/notizen$`));
  // The menu button is the active tab while a page of the menu is open.
  await expect(tabs.getByRole("button", { name: /^Mehr/ })).toHaveAttribute("aria-current", "page");
});

test('Event page: one "…" menu holds Bearbeiten, Verschieben and Status ändern (keyboard reachable)', async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const href = (await page
    .locator("tbody tr[data-row]")
    .first()
    .getAttribute("data-href")) as string;
  await page.goto(href);
  // Health is shown once (Überblick), no separate chip or the old buttons in the header.
  await expect(page.getByRole("button", { name: /^Status ändern/ })).toHaveCount(0);
  await expect(page.locator("header").getByRole("button", { name: /^Buchung/ })).toHaveCount(0);
  await expect(page.getByText("Buchung geschlossen")).toHaveCount(0);

  const trigger = page.getByRole("button", { name: "Weitere Aktionen" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Bearbeiten" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Verschieben" })).toBeVisible();
  await expect(menu.getByText("Status ändern")).toBeVisible();
  await menu.getByRole("menuitem", { name: "Bearbeiten" }).click();
  await expect(page.getByRole("dialog", { name: "Name, Art, Dauer und Ort" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Name, Art, Dauer und Ort" })).toBeHidden();
});

test("Task drawer: Erledigt and Wartet are buttons, the status badge opens every state", async ({
  page,
}) => {
  // Any open task the Übersicht lists (the seed always has some due this week); it opens the same drawer.
  await page.goto("/");
  await page
    .locator("li:has(button[aria-label$='als erledigt markieren']) a[href*='aufgabe=']")
    .first()
    .click();
  // The drawer is a non-modal dialog (not a landmark).
  const drawer = page.getByRole("dialog");
  const done = drawer.getByRole("button", { name: "Erledigt", exact: true });
  await expect(done).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Wartet", exact: true })).toBeVisible();
  // An open task is not shown as finished: its Erledigt toggle is not pressed (only a finished task's toggle
  // reads "… wieder öffnen"; a finished subtask's tick in the list may, which is fine).
  await expect(done).toHaveAttribute("aria-pressed", "false");
  // The status badge itself opens every status; the current one is marked and can't be picked again.
  // The seeded task may be Offen or already In Arbeit: switch to the other one and back.
  const statusBadge = drawer.getByRole("button", { name: /^Status ändern \(jetzt: / });
  const current = /jetzt: ([^)]+)\)/.exec(
    (await statusBadge.getAttribute("aria-label")) ?? "",
  )?.[1];
  expect(["Offen", "In Arbeit"]).toContain(current);
  const other = current === "Offen" ? "In Arbeit" : "Offen";
  await statusBadge.click();
  const menu = page.getByRole("menu");
  for (const entry of ["Offen", "In Arbeit", "Wartet", "Blockiert", "Übersprungen", "Erledigt"])
    await expect(menu.getByRole("menuitem", { name: entry, exact: true })).toBeVisible();
  // The current one is marked and can't be picked again.
  await expect(menu.getByRole("menuitem", { name: current as string, exact: true })).toBeDisabled();
  // Picking one applies it at once; the badge then names it, and the menu takes it back.
  await menu.getByRole("menuitem", { name: other, exact: true }).click();
  const badge = drawer.getByRole("button", { name: `Status ändern (jetzt: ${other})` });
  await expect(badge).toBeVisible();
  await badge.click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: current as string, exact: true })
    .click();
  await expect(
    drawer.getByRole("button", { name: `Status ändern (jetzt: ${current})` }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  // The carried-over count and the origin are not shown; the footer hint is gone.
  await expect(drawer.getByText("übertragen")).toHaveCount(0);
  await expect(drawer.getByText("Herkunft")).toHaveCount(0);
  await expect(drawer.getByText("lässt sich als Link weitergeben")).toHaveCount(0);
});

/** The Kalender layers are saved per person: put them back to the defaults ("Zurücksetzen" shows only when they differ). */
async function resetKalenderLayers(page: Page) {
  await page.goto("/kalender");
  await page.waitForLoadState("networkidle"); // hydrated, so the button reacts
  const reset = page.getByRole("button", { name: "Zurücksetzen" });
  if ((await reset.count()) > 0) {
    await reset.click();
    await expect(reset).toHaveCount(0);
  }
}

test("Kalender: Ebenen collapsed by default, two presets, tasks off, full market names", async ({
  page,
}) => {
  await resetKalenderLayers(page); // an earlier run may have left a saved selection
  await expect(page.getByRole("heading", { level: 1, name: "Kalender" })).toBeVisible();
  // No breadcrumb above a top-level page: it would only repeat the H1.
  await expect(page.getByRole("navigation", { name: "Brotkrumen" })).toHaveCount(0);

  const toggle = page.getByRole("button", { name: "Ebenen" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const panel = page.getByRole("complementary", { name: "Ebenen" });
  await expect(panel).toBeVisible();

  // Permits and obligations on, no tasks layer (user test 2026-11); no disabled "Rückgaben" and no
  // "Nur meine Zuständigkeit".
  await expect(panel.getByRole("checkbox", { name: /Genehmigungen/ })).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: /Aufgaben/ })).toHaveCount(0);
  await expect(panel.getByText(/Rückgaben/)).toHaveCount(0);
  await expect(panel.getByText(/Nur meine Zuständigkeit/)).toHaveCount(0);
  // Finance and shift layers are hidden for now.
  for (const layer of ["Raten & Zahlungen", "Schichten"])
    await expect(panel.getByRole("checkbox", { name: new RegExp(layer) })).toHaveCount(0);

  // Two presets only; "Märkte" drops all deadlines.
  await expect(panel.getByRole("button", { name: /^Märkte/ })).toHaveCount(2);
  await panel.getByRole("button", { name: "Märkte", exact: true }).click();
  await expect(page).toHaveURL(/ebenen=1/);
  await expect(panel.getByRole("checkbox", { name: /Genehmigungen/ })).not.toBeChecked();

  // The open state is remembered.
  await page.reload();
  await expect(page.getByRole("button", { name: "Ebenen" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await page.getByRole("button", { name: "Ebenen" }).click();

  // Event chips stay links to the Überblick (new tab; a plain click opens the popover, see below) and show
  // the whole market name.
  await page.goto(
    `/kalender?ebenen=1&typ=flea,antique,city_festival,food_wine&monat=${BUSY_MONTH}`,
  );
  const chip = page.locator("table a[href^='/veranstaltungen/']").first();
  await expect(chip).toBeVisible();
  await expect(chip).toHaveAttribute(
    "href",
    /^\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  // The title is "<market> · <status>"; the chip shows the whole market name.
  const name = ((await chip.getAttribute("title")) as string).split(" · ")[0] as string;
  expect((await chip.innerText()).replace(/\s+/g, " ").trim()).toContain(name);

  // The list view renders with the same selection.
  await page.goto("/kalender?ansicht=liste");
  await expect(page.getByRole("heading", { level: 1, name: "Kalender" })).toBeVisible();

  // The preset click above was saved for the person: leave the defaults behind for the next run.
  await resetKalenderLayers(page);
});

test('Kalender: "+ N weitere" opens the whole day in place; Escape closes it', async ({ page }) => {
  // Find a month with a full day (more than four entries), starting with this one.
  const start = new Date();
  let more = page.getByRole("button", { name: /weitere Einträge? am .* anzeigen$/ }).first();
  for (let i = 0; i < 12; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    await page.goto(`/kalender?ansicht=monat&monat=${month}`);
    more = page.getByRole("button", { name: /weitere Einträge? am .* anzeigen$/ }).first();
    if ((await more.count()) > 0) break;
  }
  test.skip((await more.count()) === 0, "no day with more than four entries in the next 12 months");
  const url = page.url();
  const cell = more.locator("xpath=ancestor::td[1]");
  const shown = await cell.locator("ul > li").count(); // four entries + the button's li
  await more.click();
  const popup = page.getByRole("dialog");
  await expect(popup).toBeVisible();
  expect(await popup.locator("ul > li").count()).toBeGreaterThan(shown - 1);
  await expect(popup.getByRole("link", { name: "In der Liste ab diesem Tag" })).toBeVisible();
  expect(page.url()).toBe(url); // nothing navigated
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(more).toBeFocused();
});

test("Kalender: an event opens its popover in place (Monat and Liste); linkable, Escape closes it", async ({
  page,
}) => {
  const all = `ebenen=1&typ=flea,antique,city_festival,food_wine&monat=${BUSY_MONTH}`;
  await page.goto(`/kalender?ansicht=monat&${all}`);
  await page.waitForLoadState("networkidle"); // hydrated, so a click opens the popover
  const chip = page.locator("table a[data-event-trigger]").first();
  await expect(chip).toBeVisible();
  const href = (await chip.getAttribute("href")) as string;
  expect(href).toMatch(
    /^\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const id = href.split("/").pop() as string;
  const name = ((await chip.getAttribute("title")) as string).split(" · ")[0] as string;

  // A plain click stays on the Kalender: type, status, date with KW, Zeiten, Ort, Checkliste, Öffnen.
  await chip.click();
  const popover = page.getByRole("dialog", { name });
  await expect(popover).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/kalender\\?.*vorschau=veranstaltung(%3A|:)${id}`));
  await expect(popover.getByText(/KW \d+/)).toBeVisible();
  await expect(popover.getByText(/Aufbau ab (Vortag )?\d\d:\d\d/)).toBeVisible();
  await expect(popover.getByRole("link", { name: "Öffnen" })).toHaveAttribute("href", href);
  await expect(popover.getByRole("link", { name: /^Checkliste/ })).toHaveAttribute(
    "href",
    `${href}/board`,
  );
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(chip).toBeFocused();
  await expect(page).not.toHaveURL(/vorschau=/);

  // The link opens the same popover.
  await page.goto(`/kalender?ansicht=monat&${all}&vorschau=veranstaltung:${id}`);
  await expect(page.getByRole("dialog", { name })).toBeVisible();

  // Liste: a click on the row opens it too; the row's "Öffnen" still goes straight to the event.
  await page.goto(
    `/kalender?ansicht=liste&ebenen=1&typ=flea,antique,city_festival,food_wine&ab=${BUSY_MONTH}-01`,
  );
  await page.waitForLoadState("networkidle");
  const row = page.locator("tr[data-event-row]").first();
  test.skip((await row.count()) === 0, "no event in the next six weeks");
  await expect(
    row.locator("a[href^='/veranstaltungen/']:not([data-event-trigger])"),
  ).toHaveAttribute(
    "href",
    /^\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  await row.locator("a[data-event-trigger]").click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Öffnen" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("Kalender: Jahr shows twelve months with market dots; a dot opens the popover, the legend hides a market, printing leaves the chrome out", async ({
  page,
}) => {
  const year = new Date().getFullYear() + 1;
  const all = "ebenen=1&typ=flea,antique,city_festival,food_wine&feiertage=1";
  await page.goto(`/kalender?ansicht=jahr&jahr=${year}&${all}`);
  await page.waitForLoadState("networkidle"); // hydrated, so a click opens the popover
  const grid = page.getByRole("region", { name: `Jahresübersicht ${year}` });
  await expect(grid.locator("caption")).toHaveCount(12);
  // The month title opens that month in Monat.
  await expect(
    page.getByRole("link", { name: `März ${year} in der Monatsansicht` }),
  ).toHaveAttribute("href", new RegExp(`^/kalender\\?(?=.*ansicht=monat)(?=.*monat=${year}-03)`));

  // A dot: market colour + Kürzel, spoken as "<Markt> (<Kürzel>), <Wochentag> <Tag>. <Monat>".
  // (a market's dot: an Einzeltermin has no Kürzel)
  const dot = grid.locator('a[data-event-trigger][title*="), "]').first();
  test.skip((await dot.count()) === 0, `no market date in ${year}`);
  const label = (await dot.getAttribute("title")) as string;
  const match = /^(.+) \(([A-Z0-9ÄÖÜ]{1,4})\), [A-Z][a-z] \d{1,2}\. \S+/.exec(label);
  expect(match).not.toBeNull();
  const code = (match as RegExpExecArray)[2] as string;
  await expect(dot).toHaveAttribute(
    "href",
    /^\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  await dot.click();
  const popover = page.getByRole("dialog");
  await expect(popover.getByRole("link", { name: "Öffnen" })).toBeVisible();
  await expect(page).toHaveURL(/vorschau=veranstaltung(%3A|:)/);
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(dot).toBeFocused();

  // The legend names every market with its Kürzel; switching one off hides its dots (and is in the URL).
  const legend = page.getByRole("region", { name: "Märkte" });
  const toggle = legend.getByRole("button", { name: new RegExp(`\\(${code}\\), `) });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(page).toHaveURL(/ohne=/);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(grid.locator(`a[data-event-trigger][title*="(${code}),"]`)).toHaveCount(0);
  await legend.getByRole("button", { name: "Alle zeigen" }).click();
  await expect(page).not.toHaveURL(/ohne=/);
  await expect(grid.locator(`a[data-event-trigger][title*="(${code}),"]`).first()).toBeVisible();

  // Print: no sidebar, top bar, toolbar or Ebenen; the sheet has its own title.
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Ebenen" })).toBeHidden();
  await expect(page.getByRole("banner")).toBeHidden();
  await expect(page.getByRole("heading", { name: `Jahresübersicht ${year}` })).toBeVisible();
  await page.emulateMedia({ media: "screen" });
});

/** The Genehmigung drawer: a non-modal dialog (`aria-modal="false"`, UX-035) with its own close link. */
function permitDrawer(page: Page) {
  return page
    .locator('[role="dialog"][aria-modal="false"]')
    .filter({ has: page.getByRole("link", { name: "Genehmigung schließen" }) });
}

/** "Ersetzt" comes with a renewal, not as the next step: it waits in the drawer's "Weitere Schritte" menu. */
async function markSuperseded(page: Page) {
  await permitDrawer(page).getByRole("button", { name: "Weitere Schritte" }).click();
  await page.getByRole("menuitem", { name: "Als ersetzt markieren" }).click();
}

/** Valid (not superseded): no pressed toggle, and the menu offers "Als ersetzt markieren" again. */
async function expectSupersedeOffered(page: Page) {
  const drawer = permitDrawer(page);
  await expect(drawer.getByRole("button", { name: "Als ersetzt markiert" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Weitere Schritte" }).click();
  await expect(page.getByRole("menuitem", { name: "Als ersetzt markieren" })).toBeVisible();
  // Esc closes the menu, not the drawer.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(drawer).toBeVisible();
}

test('Permit: "Als ersetzt markieren" toggles back; the top bar\'s Rückgängig works after the toast is gone', async ({
  page,
}) => {
  // A granted permit (seeded data has many); open its drawer from the Genehmigungen list.
  await page.goto("/genehmigungen?ansicht=liste&zeitraum=alle");
  const row = page.locator("[data-href*='genehmigung=']").filter({ hasText: "Erteilt" }).first();
  await page.goto((await row.getAttribute("data-href")) as string);
  const drawer = permitDrawer(page);
  const undo = page.getByRole("button", { name: /^Rückgängig: |^Nichts zum Rückgängigmachen$/ });
  await page.waitForLoadState("networkidle");

  await markSuperseded(page);
  const toggle = drawer.getByRole("button", { name: "Als ersetzt markiert" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // Clicking it again makes the permit valid again.
  await toggle.click();
  await expect(page.getByText("Wieder gültig: Erteilt")).toBeVisible();
  await expectSupersedeOffered(page);

  // Let the toasts go, then undo from the top bar: the permit is superseded again …
  const closeToast = page.getByRole("button", { name: "Hinweis schließen" });
  while ((await closeToast.count()) > 0) await closeToast.first().click();
  await expect(undo).toHaveAccessibleName("Rückgängig: Wieder gültig: Erteilt (Strg+Z)");
  await undo.click();
  await expect(drawer.getByRole("button", { name: "Als ersetzt markiert" })).toBeVisible();
  // … and once more (the first change), back to Erteilt: the history holds both.
  await undo.click();
  await expectSupersedeOffered(page);
});

test("Permit: a failed status change shows a red error toast (role=alert) that stays until closed", async ({
  page,
  context,
}) => {
  // A granted permit, open in two tabs. The second marks it as replaced, so the first one's step back
  // to "Beantragt" is no longer allowed and the server answers with an error.
  await page.goto("/genehmigungen?ansicht=liste&zeitraum=alle");
  const row = page.locator("[data-href*='genehmigung=']").filter({ hasText: "Erteilt" }).first();
  const href = (await row.getAttribute("data-href")) as string;
  await page.goto(href);
  const drawer = permitDrawer(page);
  await page.waitForLoadState("networkidle");

  const other = await context.newPage();
  await other.goto(href);
  const otherDrawer = permitDrawer(other);
  await other.waitForLoadState("networkidle");
  await markSuperseded(other);
  await expect(otherDrawer.getByRole("button", { name: "Als ersetzt markiert" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  try {
    await drawer.getByRole("button", { name: "Weitere Schritte" }).click();
    await page.getByRole("menuitem", { name: "Zurück auf „Beantragt“" }).click();

    const region = page.getByRole("region", { name: "Hinweise" });
    const toast = region
      .getByRole("alert")
      .locator("div")
      .filter({ hasText: "Dieser Statuswechsel ist nicht möglich." });
    await expect(toast).toBeVisible();
    // The error tone: red, never in the polite (success) live region.
    await expect(toast).toHaveClass(/text-status-critical/);
    await expect(
      region.getByRole("status").getByText("Dieser Statuswechsel ist nicht möglich."),
    ).toHaveCount(0);
    // It outlives the 8 s of a success toast (pointer away, so nothing pauses a clock) …
    await page.mouse.move(0, 0);
    await page.waitForTimeout(9_000);
    await expect(toast).toBeVisible();
    // … and goes when closed.
    await toast.getByRole("button", { name: "Hinweis schließen" }).click();
    await expect(toast).toHaveCount(0);
  } finally {
    // Valid again, as the seed had it.
    await otherDrawer.getByRole("button", { name: "Als ersetzt markiert" }).click();
    await expectSupersedeOffered(other);
    await other.close();
  }
});

test("Veranstaltungen: sortable columns, the Ort chip filters, the row menu edits the type too", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?status=alle");
  const names = () => page.locator("tbody tr[data-row] td:nth-child(3) a").allInnerTexts();

  // Name ascending, then descending; month headers only when sorted by date.
  await page.getByRole("columnheader", { name: "Veranstaltung" }).getByRole("link").click();
  await expect(page).toHaveURL(/sortierung=name/);
  const asc = await names();
  expect(asc).toEqual([...asc].sort((a, b) => a.localeCompare(b, "de")));
  await expect(page.getByRole("columnheader", { name: "Veranstaltung" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await page.getByRole("columnheader", { name: "Veranstaltung" }).getByRole("link").click();
  await expect(page).toHaveURL(/richtung=ab/);
  await expect(page.getByRole("columnheader", { name: "Veranstaltung" })).toHaveAttribute(
    "aria-sort",
    "descending",
  );

  // The Ort chip narrows the list to that venue and shows as a removable filter.
  const chip = page.locator('a[title^="Nur Veranstaltungen an"]').first();
  const venue = ((await chip.getAttribute("title")) as string).match(/„(.+)“/)?.[1] as string;
  await chip.click();
  await expect(page).toHaveURL(/[?&]ort=/);
  const venues = await page.locator("tbody tr[data-row] td:nth-child(5)").allInnerTexts();
  expect(venues.length).toBeGreaterThan(0);
  for (const v of venues) expect(v.trim()).toBe(venue);

  // The row's "…" menu holds Bearbeiten; the dialog has the type, with the hint when it changes.
  await page.waitForLoadState("networkidle");
  await page.locator("tbody tr[data-row]").first().hover();
  await page
    .getByRole("button", { name: /^Weitere Aktionen für / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Bearbeiten" }).click();
  const dialog = page.getByRole("dialog", { name: "Name, Art, Dauer und Ort" });
  const type = dialog.getByLabel("Art");
  await expect(type).toBeVisible();
  const other = await type.locator("option:not(:checked)").first().getAttribute("value");
  await type.selectOption(other as string);
  await expect(dialog.getByText("Aufgaben und Genehmigungen bleiben, wie sie sind.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("Markt planen: Saturday and Sunday picked become one two-day event (switchable)", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?erzeugen=1");
  await page.waitForLoadState("networkidle");
  const sheet = page.getByRole("dialog");
  await sheet
    .getByRole("radio", { name: /Flohmarkt/ })
    .first()
    .check();
  await sheet.getByRole("button", { name: "Weiter" }).click();
  await sheet.getByRole("button", { name: "Einzeln anklicken" }).click();
  // Start from nothing picked (a market with a rhythm or past dates starts with its dates picked, also in
  // months not shown), then pick one Saturday and the Sunday after it.
  const clear = sheet.getByRole("button", { name: "Alle abwählen" });
  if (await clear.isVisible()) await clear.click();
  await expect(sheet.getByText("Noch keine Termine gewählt")).toBeVisible();
  // A free Saturday whose Sunday is free too: not a day the place is taken by another market ("Ort belegt")
  // and not one this market already has ("schon geplant", skipped as "gibt es schon"; since UX-042 the
  // market's own dates no longer count as "belegt"). Neither would be merged.
  const free = ":not([disabled]):not([aria-label*='belegt']):not([aria-label*='schon geplant'])";
  const saturdays = sheet.locator(`button[data-day][aria-label^='Sa ']${free}`);
  let sunday = "";
  for (let i = 5; i < (await saturdays.count()) && sunday === ""; i++) {
    const day = (await saturdays.nth(i).getAttribute("data-day")) as string;
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const candidate = next.toISOString().slice(0, 10);
    if ((await sheet.locator(`button[data-day='${candidate}']${free}`).count()) === 0) continue;
    await saturdays.nth(i).click();
    sunday = candidate;
  }
  expect(sunday).not.toBe("");
  await sheet.locator(`button[data-day='${sunday}']`).click();

  const merge = sheet.getByRole("checkbox", { name: /Aufeinanderfolgende Tage/ });
  await expect(merge).toBeChecked();
  await expect(sheet.getByText("wird 1 Veranstaltung")).toBeVisible();
  await sheet.getByRole("button", { name: "Weiter" }).click();
  await expect(sheet.getByRole("button", { name: "1 Veranstaltung anlegen" })).toBeVisible();
  // Switched off, the two days are two events again.
  await sheet.getByRole("button", { name: "Zurück" }).click();
  await merge.uncheck();
  await sheet.getByRole("button", { name: "Weiter" }).click();
  await expect(sheet.getByRole("button", { name: "2 Veranstaltungen anlegen" })).toBeVisible();
});

test("Markt planen: a market with a rhythm starts with its own dates picked, in its months only; a reload stays on step 2", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?erzeugen=1");
  await page.waitForLoadState("networkidle");
  const sheet = page.getByRole("dialog");
  // Kerpen Bauernmarkt: 1st Sunday of May and of October (not May to October).
  await sheet
    .getByRole("radio", { name: /Kerpen Bauernmarkt/ })
    .first()
    .check();
  await sheet.getByRole("button", { name: "Weiter" }).click();
  await expect(sheet.getByText("Vorschlag aus dem Rhythmus des Markts")).toBeVisible();
  await expect(sheet.getByText(/Sonntag im Monat, Mai und Oktober \d{4}/)).toBeVisible();
  await expect(sheet.getByText("2 Termine gewählt")).toBeVisible();
  const months = sheet.getByRole("group", { name: "Monate" });
  await expect(months.getByRole("button", { name: "Mai" })).toHaveAttribute("aria-pressed", "true");
  await expect(months.getByRole("button", { name: "Juni" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // The URL carries the market: a reload lands on step 2 again, with the same dates.
  await expect(page).toHaveURL(/[?&]vorlage=/);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(sheet.getByRole("group", { name: "Auswahl" })).toBeVisible();
  await expect(sheet.getByText("2 Termine gewählt")).toBeVisible();

  // "Alle abwählen" clears every picked date, in every month.
  await sheet.getByRole("button", { name: "Alle abwählen" }).click();
  await expect(sheet.getByText("Noch keine Termine gewählt")).toBeVisible();
});

test("Saison planen: nothing pre-ticked, one market's date is created and shows in the Kalender (UX-D16)", async ({
  page,
}) => {
  // The seed holds this year's and next year's seasons, so the year after next is still empty: its proposal comes
  // from next year's dates.
  const season = new Date().getFullYear() + 2;
  await page.goto("/veranstaltungen");
  await page.getByRole("link", { name: "Saison planen" }).click();
  await expect(page).toHaveURL(/\/veranstaltungen\/saison-planen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Saison planen" })).toBeVisible();
  await page.getByLabel("Saison", { exact: true }).selectOption(String(season));
  await expect(page).toHaveURL(new RegExp(`ziel=${season}`));
  await page.waitForLoadState("networkidle");

  // Nothing is pre-ticked; "Erzeugen" waits for a tick.
  const section = page
    .locator("section[aria-labelledby^='season-market-']")
    .filter({ has: page.locator("tr[data-season-date]") })
    .first();
  await expect(section).toBeVisible();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  const create = page.getByRole("button", { name: "Erzeugen" });
  await expect(create).toBeDisabled();

  // "Alle auswählen" ticks one market's dates, "Alle abwählen" clears them again.
  const name = (await section.getByRole("heading", { level: 2 }).textContent()) as string;
  const rows = section.locator("tr[data-season-date]");
  await section.getByRole("button", { name: `Alle Termine von ${name} auswählen` }).click();
  await expect(section.getByRole("checkbox", { checked: true })).toHaveCount(await rows.count());
  await section.getByRole("button", { name: `Alle Termine von ${name} abwählen` }).click();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);

  // Tick one date and create it.
  const row = rows.first();
  const date = (await row.getAttribute("data-season-date")) as string;
  expect(date.startsWith(`${season}-`)).toBe(true);
  await row.getByRole("checkbox").check();
  await expect(page.getByText("1 Termin für 1 Markt", { exact: true })).toBeVisible();
  await create.click();
  await expect(
    page.getByRole("region", { name: "Hinweise" }).getByText("1 Termin für 1 Markt angelegt"),
  ).toBeVisible();
  // Its week is planned now, so the date left the proposal (a new run would skip it).
  const market = page
    .locator("section[aria-labelledby^='season-market-']")
    .filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) });
  await expect(market.locator(`tr[data-season-date='${date}']`)).toHaveCount(0);

  // The Kalender shows it.
  await page.goto(
    `/kalender?ansicht=liste&ebenen=1&typ=flea,antique,city_festival,food_wine&ab=${date}`,
  );
  await expect(page.locator("tr[data-event-row]").filter({ hasText: name }).first()).toBeVisible();
});

test("Archiv: past events only, newest first; Als Vorlage speichern opens the prefilled market form", async ({
  page,
}) => {
  await page.goto("/archiv");
  await expect(page).toHaveURL(/\/archiv\/veranstaltungen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Archiv" })).toBeVisible();
  const sections = page.getByRole("group", { name: "Archivbereich" });
  for (const name of ["Vergangene Veranstaltungen", "Dokumente", "Aktivität", "Alte Genehmigungen"])
    await expect(sections.getByRole("link", { name })).toBeVisible();

  // Only events that are over (the query is covered by an integration test); there are some in the seed.
  await expect(page.getByText(/^\d+ vergangene Veranstaltungen?$/)).toBeVisible();
  await expect(page.locator("tbody tr[data-row]").first()).toBeVisible();

  await page.waitForLoadState("networkidle");
  const save = page.getByRole("link", { name: /als Vorlage speichern$/ }).first();
  const name = ((await save.getAttribute("aria-label")) as string).match(/„(.+)“/)?.[1] as string;
  await save.click();
  const dialog = page.getByRole("dialog", { name: "Als Vorlage speichern" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(name);
  await dialog.getByRole("button", { name: "Abbrechen" }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/vorlage=/);
});

test("Archiv: 50 rows per page with a pager; Aktivität, Alte Genehmigungen and Dokumente render", async ({
  page,
}) => {
  await page.goto("/archiv/veranstaltungen");
  const pager = page.getByRole("navigation", { name: "Seiten" });
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(50);
  await expect(pager.getByText(/^1–50 von \d+$/)).toBeVisible();
  await pager.getByRole("link", { name: "Nächste Seite" }).click();
  await expect(page).toHaveURL(/seite=2/);
  await expect(pager.getByRole("link", { name: "Seite 2" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.goto("/archiv/aktivitaet");
  await expect(page.getByRole("columnheader", { name: "Änderung" })).toBeVisible();
  await page.waitForLoadState("networkidle"); // the select submits on change once hydrated
  await page.getByLabel("Bereich", { exact: true }).selectOption("permit");
  await expect(page).toHaveURL(/bereich=permit/);

  await page.goto("/archiv/genehmigungen");
  const row = page.locator("tbody tr[data-row]").first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/genehmigung=/);

  await page.goto("/archiv/dokumente");
  // The search covers file, owner (event, Markt, Ort …) and description; Art, Markt and Jahr narrow it.
  await expect(page.getByLabel("Suche", { exact: true })).toHaveAttribute(
    "placeholder",
    "Datei, Markt, Ort …",
  );
  await expect(page.getByLabel("Art", { exact: true })).toBeVisible();
});

test("Ort page: address first, then events and markets above the zones; Alle Veranstaltungen opens the filtered list", async ({
  page,
}) => {
  await page.goto("/orte");
  await page.locator("tbody tr[data-href]").first().click();
  await expect(page).toHaveURL(
    /\/orte\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const address = page.getByRole("heading", { name: "Adresse & Zufahrt" });
  const owner = page.getByRole("heading", { name: "Eigentümer & Ansprechpartner" });
  const events = page.getByRole("heading", { name: /^Veranstaltungen an diesem Ort/ });
  const markets = page.getByRole("heading", { name: /^Märkte an diesem Ort/ });
  const zones = page.getByRole("heading", { name: "Zonen & Reihen" });
  await expect(address).toBeVisible();
  await expect(owner).toBeVisible();
  await expect(events).toBeVisible();
  await expect(markets).toBeVisible();
  await expect(zones).toBeVisible();
  const y = async (l: typeof address) => (await l.boundingBox())?.y ?? Number.NaN;
  // Address and Eigentümer come first (UX-016), then events and markets, all above the zones.
  expect(await y(address)).toBeLessThan(await y(events));
  expect(await y(owner)).toBeLessThan(await y(events));
  expect(await y(events)).toBeLessThan(await y(zones));
  expect(await y(markets)).toBeLessThan(await y(zones));
  await page.getByRole("link", { name: "Alle Veranstaltungen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\?ort=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}&status=alle/,
  );
});

test("Event Genehmigungen tab: add a permit for this event (undo removes it) and a task", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");
  // The task button starts in the category Genehmigungen and has no C hint (C stays "+ Neu").
  await expect(page.getByRole("button", { name: "Aufgabe", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Aufgabe", exact: true }).click();
  const taskDialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await expect(taskDialog.getByLabel("Kategorie")).toHaveValue("permits");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Genehmigung anlegen" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Ort")).toBeDisabled();
  const title = `E2E Lärmschutz ${Date.now()}`;
  await dialog.getByLabel("Bezeichnung").fill(title);
  await dialog.getByRole("button", { name: "Anlegen", exact: true }).click();
  // It opens in this tab's drawer and is listed for this event.
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  await expect(page.locator("tbody").getByText(title)).toBeVisible();
  await toastUndo(page).click();
  await expect(page.locator("tbody").getByText(title)).toHaveCount(0);
});

test('Permit: the picker is Fehlt · Beantragt · Erteilt; "Abgelehnt" sends it back to Fehlt with "abgelehnt am", applying again clears it', async ({
  page,
}) => {
  // A throwaway permit on an event's Genehmigungen tab; it opens in the drawer.
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Genehmigung anlegen" }).click();
  const dialog = page.getByRole("dialog");
  const title = `E2E Abgelehnt ${Date.now()}`;
  await dialog.getByLabel("Bezeichnung").fill(title);
  await dialog.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  const drawer = permitDrawer(page);
  await page.waitForLoadState("networkidle");

  const steps = drawer.getByRole("list").first();
  await expect(steps.getByRole("listitem")).toHaveText(["Fehlt", "Beantragt", "Erteilt"]);
  const hint = drawer.locator("[data-rejected-hint]");
  const apply = async () => {
    await drawer.getByRole("button", { name: "Als beantragt markieren" }).click();
    await drawer
      .getByRole("form", { name: "Beantragt" })
      .getByRole("button", { name: "Als beantragt markieren" })
      .click();
    await expect(steps.locator("[aria-current=step]")).toHaveText("Beantragt");
  };

  try {
    await apply();
    await drawer.getByRole("button", { name: "Weitere Schritte" }).click();
    await expect(page.getByRole("menuitem", { name: "In Vorbereitung setzen" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Abgelehnt", exact: true }).click();
    await expect(steps.locator("[aria-current=step]")).toHaveText("Fehlt");
    await expect(hint).toContainText("abgelehnt am");
    await expect(drawer.getByText("Fehlt").first()).toBeVisible();

    await apply();
    await expect(hint).toHaveCount(0);
  } finally {
    await drawer.getByRole("button", { name: "Aus den Genehmigungen entfernen" }).click();
    await expect(page.getByText(`„${title}“ entfernt.`)).toBeVisible();
  }
});

test("Permit: an undo the server refuses shows a red error toast, never the success toast", async ({
  page,
  context,
}) => {
  // A throwaway permit on an event's Genehmigungen tab (the Ort is fixed there, so a title is enough).
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Genehmigung anlegen" }).click();
  const dialog = page.getByRole("dialog");
  const title = `E2E Undo abgelehnt ${Date.now()}`;
  await dialog.getByLabel("Bezeichnung").fill(title);
  await dialog.getByRole("button", { name: "Anlegen", exact: true }).click();
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  const id = new URL(page.url()).searchParams.get("genehmigung");

  // A second tab removes it, so the first tab's undo of "Genehmigung angelegt" (which removes it) finds nothing.
  const other = await context.newPage();
  await other.goto(`/genehmigungen?genehmigung=${id}`);
  await other.waitForLoadState("networkidle");
  await permitDrawer(other)
    .getByRole("button", { name: "Aus den Genehmigungen entfernen" })
    .click();
  await expect(other.getByText(`„${title}“ entfernt.`)).toBeVisible();
  await other.close();

  // The top bar's Rückgängig runs the toast's own undo, without racing the toast's 8 s. Its name ends with
  // the key hint; the toast's own button is named "Rückgängig: Genehmigung angelegt." (UX-031).
  await page
    .getByRole("button", { name: "Rückgängig: Genehmigung angelegt. (Strg+Z)", exact: true })
    .click();
  const region = page.getByRole("region", { name: "Hinweise" });
  const toast = region
    .getByRole("alert")
    .locator("div")
    .filter({ hasText: "Diese Genehmigung gibt es nicht mehr." });
  await expect(toast).toBeVisible();
  await expect(toast).toHaveClass(/text-status-critical/);
  // The failed undo does not claim success.
  await expect(region.getByText("Genehmigung wieder entfernt.")).toHaveCount(0);
  await toast.getByRole("button", { name: "Hinweis schließen" }).click();
  await expect(toast).toHaveCount(0);
});

test("Sidebar: daily entries (no Board), Stammdaten with Märkte & Vorlagen collapsed and remembered, Einstellungen at the foot", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" }).first();
  for (const entry of ["Übersicht", "Veranstaltungen", "Kalender", "Genehmigungen"])
    await expect(nav.getByRole("link", { name: new RegExp(`^${entry}`) })).toBeVisible();
  // Gone: Board, Logbuch, the "Später" group, Benachrichtigungen, Firma (now "Fuhrpark & Pflichten").
  for (const entry of [
    "Board",
    "Logbuch",
    "Buchungen",
    "Postfach",
    "Inventar",
    "Benachrichtigungen",
    "Firma",
    "Pflichten",
  ])
    await expect(nav.getByRole("link", { name: entry, exact: true })).toHaveCount(0);

  const group = nav.getByRole("button", { name: "Stammdaten" });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("link", { name: "Orte", exact: true })).toBeHidden();
  await expect(nav.getByRole("link", { name: "Märkte & Vorlagen", exact: true })).toBeHidden();
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  for (const entry of [
    "Märkte & Vorlagen",
    "Orte",
    "Kontakte",
    "Aussteller",
    "Archiv",
    "Fuhrpark & Pflichten",
  ])
    await expect(nav.getByRole("link", { name: entry, exact: true })).toBeVisible();
  // Wissen is still a placeholder: hidden from the sidebar (lib/modules.ts `knowledgeBase`).
  await expect(nav.getByRole("link", { name: "Wissen", exact: true })).toHaveCount(0);

  // Remembered across a reload.
  await page.reload();
  await expect(nav.getByRole("button", { name: "Stammdaten" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  // The /firma area is "Fuhrpark & Pflichten" (UX-D12): nav label, page title and breadcrumb; the URL stays.
  await nav.getByRole("link", { name: "Fuhrpark & Pflichten", exact: true }).click();
  await expect(page).toHaveURL(/\/firma\/pflichten$/);
  await expect(page.getByRole("heading", { level: 1, name: "Fuhrpark & Pflichten" })).toBeVisible();
  await expect(page).toHaveTitle(/^Pflichten · Fuhrpark & Pflichten/);

  // Märkte & Vorlagen opens the Bibliothek and is the current entry there (not Einstellungen).
  const markets = nav.getByRole("link", { name: "Märkte & Vorlagen", exact: true });
  await markets.click();
  await expect(page).toHaveURL(/\/einstellungen\/bibliothek$/);
  await expect(markets).toHaveAttribute("aria-current", "page");
  const settings = nav.getByRole("link", { name: "Einstellungen", exact: true });
  await expect(settings).not.toHaveAttribute("aria-current", "page");

  // Einstellungen: at the foot of the sidebar, and still in the profile menu (bottom left).
  await settings.click();
  await expect(page).toHaveURL(/\/einstellungen\/firma$/);
  await expect(settings).toHaveAttribute("aria-current", "page");
  await expect(markets).not.toHaveAttribute("aria-current", "page");
  await hideDevOverlay(page);
  await page.getByRole("button", { name: /Geschäftsführung/ }).click();
  await expect(page.getByRole("menuitem", { name: "Einstellungen" })).toBeVisible();
});

test("Logbuch became Genehmigungen: /logbuch redirects with the drawer link intact", async ({
  page,
}) => {
  const response = await page.goto("/logbuch");
  await expect(page).toHaveURL(/\/genehmigungen$/);
  expect(response?.status()).toBeLessThan(400);
  await expect(page.getByRole("heading", { level: 1, name: "Genehmigungen" })).toBeVisible();

  // One status row; the focus chip's number is the sidebar badge.
  const filters = page.getByRole("group", { name: "Status" });
  await expect(filters).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Fokus" })).toHaveCount(0);
  const focus = filters.getByRole("link", { name: /Jetzt zu tun/ });
  const chipCount = (await focus.innerText()).match(/(\d+)\s*$/)?.[1];
  const badge = page
    .getByRole("navigation", { name: "Hauptnavigation" })
    .first()
    .getByRole("link", { name: /^Genehmigungen/ });
  if (chipCount && chipCount !== "0") await expect(badge).toContainText(chipCount);

  // Sub-paths and the drawer query keep working.
  await page.goto("/logbuch?ansicht=liste&genehmigung=00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/\/genehmigungen\?ansicht=liste&genehmigung=/);
});

test("Benachrichtigungen: no bell, the page stays; filters, Erledigt and Zurückstellen with undo, J/K", async ({
  page,
}) => {
  // Needs the seeded database after one deadline sweep (docs/development/testing.md).
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // No sidebar entry and no bell (user test 2026-11); the page is still reachable by URL and Strg+K.
  await expect(
    page.getByRole("navigation").getByRole("link", { name: /^Benachrichtigungen/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Benachrichtigungen/ })).toHaveCount(0);

  await page.goto("/benachrichtigungen");
  await expect(page.getByRole("heading", { level: 1, name: "Benachrichtigungen" })).toBeVisible();

  const status = page.getByRole("group", { name: "Status" });
  const open = async () => Number(/Offen (\d+)/.exec(await status.innerText())?.[1]);
  const before = await open();
  expect(before).toBeGreaterThan(0);

  // Filters live in the URL: Art, Sortierung.
  const art = page.getByRole("group", { name: "Art" });
  await art.getByRole("link", { name: /^Aufgaben/ }).click();
  await expect(page).toHaveURL(/art=tasks/);
  await art.getByRole("link", { name: /^Alle/ }).click();
  await expect(page).not.toHaveURL(/art=/);
  await page
    .getByRole("group", { name: "Sortierung" })
    .getByRole("link", { name: "Neueste" })
    .click();
  await expect(page).toHaveURL(/sortierung=newest/);
  await page
    .getByRole("group", { name: "Sortierung" })
    .getByRole("link", { name: "Dringlichkeit" })
    .click();
  await expect(page).not.toHaveURL(/sortierung=/);

  // J/K and Enter on rows.
  const rows = page.locator("li[data-row]");
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(rows.first()).toBeFocused();

  const confirm = page.getByRole("dialog", { name: "Aufgabe erledigt?" });
  const refused = page.getByRole("alert").filter({ hasText: "kann noch nicht erledigt werden" });

  // A task with open subtasks can't be done yet (ADR 0021): Erledigt asks nothing it would then refuse, it
  // opens the task's drawer in place with a hint that says how many are open (R29); nothing changes.
  const first = page.locator("li[data-row][data-task]").first();
  const openSubtasks = Number((await first.getAttribute("data-open-subtasks")) ?? 0);
  if (openSubtasks > 0) {
    const id = await first.getAttribute("data-task");
    const title = (await first.getAttribute("aria-label")) ?? "";
    await first.getByRole("button", { name: "Erledigt", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/benachrichtigungen\\?(.*&)?aufgabe=${id}`));
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Hinweise" })
        .getByText(
          `„${title}“ kann noch nicht erledigt werden: ${openSubtasks} offene Unteraufgabe`,
        ),
    ).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(refused).toHaveCount(0);
    expect(await open()).toBe(before);
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/aufgabe=/);
  }

  // Erledigt on any other task asks nothing (UX-D1): the task is done at once (own undo toast), and the row
  // stays, crossed out, with an inline "Rückgängig" in the button's place. Only other missing evidence
  // (photo, attachment) can still refuse it: a red toast says so and nothing changes. The seed may hold no
  // such task notification; then this part has nothing to check.
  const task = page.locator("li[data-row][data-task]:not([data-open-subtasks])").first();
  if ((await task.count()) > 0) {
    const title = (await task.getAttribute("aria-label")) ?? "";
    const id = (await task.getAttribute("data-task")) ?? "";
    const row = page.locator(`li[data-row][data-task="${id}"]`);
    const inlineUndo = row.getByRole("button", {
      name: `Erledigen von „${title}“ rückgängig machen`,
    });
    await row.getByRole("button", { name: "Erledigt", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(inlineUndo.or(refused).first()).toBeVisible();
    if (await refused.first().isVisible()) {
      await expect(refused.first()).not.toContainText("Unteraufgabe");
      expect(await open()).toBe(before);
      await refused.first().getByRole("button", { name: "Hinweis schließen" }).click();
    } else {
      await expect(toastUndo(page)).toBeVisible();
      await expect(row.getByRole("link", { name: title })).toHaveCSS(
        "text-decoration-line",
        "line-through",
      );
      // The inline Rückgängig takes it back: the row is open again, the count never moved.
      await inlineUndo.click();
      await expect(row.getByRole("button", { name: "Erledigt", exact: true })).toBeVisible();
      await expect(inlineUndo).toHaveCount(0);
      expect(await open()).toBe(before);
      // Ticked again and left alone, the row goes once the undo window has passed; Strg+Z still undoes it.
      await row.getByRole("button", { name: "Erledigt", exact: true }).click();
      await expect(inlineUndo).toBeVisible();
      await page.mouse.move(0, 0);
      await page.locator("main h1").first().click();
      await expect.poll(open, { timeout: 30_000 }).toBe(before - 1);
      await expect(row).toHaveCount(0);
      await page.keyboard.press("Control+z");
      await expect.poll(open).toBe(before);
    }
  }

  // Zurückstellen (in the "…" menu) with a preset moves it to "Zurückgestellt"; undo brings it back.
  await rows
    .first()
    .getByRole("button", { name: /^Weitere Aktionen/ })
    .click();
  await page.getByRole("menuitem", { name: /^Morgen/ }).click();
  await expect(page.getByText(/zurückgestellt bis/).first()).toBeVisible();
  await expect.poll(open).toBe(before - 1);
  await expect(status).toContainText(/Zurückgestellt 1/);
  await toastUndo(page).click();
  await expect.poll(open).toBe(before);

  // The tab "Zurückgestellt" shows the empty state when nothing is snoozed.
  await status.getByRole("link", { name: /^Zurückgestellt/ }).click();
  await expect(page.getByText("Nichts zurückgestellt.")).toBeVisible();
});

test("+ Neu offers task, permit and defect to the owner (no payment or shift while hidden)", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle"); // hydrated, so the button reacts
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  const menu = page.getByRole("menu");
  // The entry that fits the page comes first: on the Übersicht that is the event (Markt planen).
  for (const entry of ["Aufgabe", "Genehmigung", "Mangel melden"])
    await expect(menu.getByRole("menuitem", { name: entry })).toBeVisible();
  for (const entry of ["Zahlung", "Schicht"])
    await expect(menu.getByRole("menuitem", { name: entry })).toHaveCount(0);
  await expect(menu.getByRole("menuitem").first()).toHaveText("Markt planen");

  // "Aufgabe" opens the quick-create dialog on the Übersicht (the global Board is hidden), with the event to
  // pick; Esc closes it and cleans the URL.
  await menu.getByRole("menuitem", { name: "Aufgabe" }).click();
  await expect(page).toHaveURL(/\/\?neu=1$/);
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Veranstaltung")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/$/);

  // Strg+K "Aufgabe anlegen" leads to the same dialog.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Aufgabe anlegen");
  await page
    .getByRole("option", { name: /Aufgabe anlegen/ })
    .first()
    .click();
  await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
});

test("Veranstaltungen: Space previews a row, Enter opens it, back returns to the list", async ({
  page,
}) => {
  // All seasons with the default "Aktuell & kommend": the seed always holds next year's dates, whatever today is.
  await page.goto("/veranstaltungen?saison=alle");
  await expect(page.getByRole("heading", { level: 1, name: "Veranstaltungen" })).toBeVisible();

  const rows = page.locator("tbody tr[data-row]");
  await expect(rows.first()).toBeVisible();
  const first = rows.first();
  const href = await first.getAttribute("data-href");
  expect(href).toMatch(
    /^\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const name = (await first.getByRole("link").first().innerText()).trim();

  // Space: the Vorschau card opens, URL-driven.
  await first.focus();
  await page.keyboard.press("Space");
  const vorschau = page.getByRole("dialog", { name });
  await expect(vorschau).toBeVisible();
  await expect(page).toHaveURL(/[?&]vorschau=/);
  await expect(vorschau.getByRole("link", { name: "Öffnen" })).toBeVisible();

  // Esc closes it again.
  await page.keyboard.press("Escape");
  await expect(vorschau).toBeHidden();
  await expect(page).not.toHaveURL(/vorschau=/);

  // The “Öffnen” button of the Vorschau goes to the event page.
  await first.focus();
  await page.keyboard.press("Space");
  await vorschau.getByRole("link", { name: "Öffnen" }).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Veranstaltungen" })).toBeVisible();

  // Enter on a focused row opens the event page directly.
  await rows.first().focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.goBack();
  await expect(rows.first()).toBeVisible();
});

test("command palette: Ctrl+K finds Köln by typing “koln”", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The Übersicht is a long page: wait until it is hydrated, or the shortcut has no listener yet.
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox");
  await expect(input).toBeVisible();
  await input.fill("koln");
  const listbox = page.getByRole("listbox");
  await expect(listbox.getByRole("option").first()).toBeVisible();
  await expect(listbox.getByRole("option", { name: /Köln/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
});

test("Board: a card moves to the next column with the keyboard (grip, Space, →, Space) and back with Rückgängig", async ({
  page,
}) => {
  await page.goto("/board?ansicht=spalten&tab=alle&zeitraum=alle");
  await expect(page.getByRole("heading", { level: 1, name: "Board" })).toBeVisible();

  const from = page.getByRole("region", { name: "Später" });
  const to = page.getByRole("region", { name: "Diese Woche" });
  const card = from.locator("[data-card]").first();
  await expect(card).toBeVisible();
  const id = await card.getAttribute("data-card");
  expect(id).toBeTruthy();

  const grip = page.locator(`[data-grip="${id}"]`);
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status").filter({ hasText: "aufgenommen" }).first()).toBeVisible();
  // Columns run most urgent first, so "Diese Woche" is the column to the left of "Später".
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Space");

  // Optimistic: the card shows up in the neighbouring column at once; the undo toast offers to revert.
  // Long columns show 30 cards before "weitere anzeigen" and the card is sorted in by date, so open the
  // rest of the column until it is there (the seed grows with the date, so "Diese Woche" can hold more).
  const moved = to.locator(`[data-card="${id}"]`);
  const more = to.getByRole("button", { name: /weitere anzeigen/ });
  await expect(moved.or(more).first()).toBeVisible();
  while ((await moved.count()) === 0 && (await more.count()) > 0) await more.first().click();
  await expect(moved).toBeVisible();
  await expect(from.locator(`[data-card="${id}"]`)).toHaveCount(0);
  await toastUndo(page).click();
  await expect(from.locator(`[data-card="${id}"]`)).toBeVisible();
});

test("Board: two views, the category filter sits behind Filter, no Team/Finanzen chips", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle&ansicht=gruppiert");
  const views = page.getByRole("group", { name: "Ansicht" });
  // "Gruppiert" is gone; an old link falls back to Bereitschaft.
  // No Matrix while Kernaufgaben are hidden (user test 2026-11).
  await expect(views.getByRole("link")).toHaveText(["Bereitschaft", "Spalten"]);
  await expect(views.getByRole("link", { name: "Bereitschaft" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByText("Aufgaben über alle Veranstaltungen")).toHaveCount(0);

  const filter = page.getByText("Filter", { exact: true });
  const chips = page.getByRole("group", { name: "Kategorie" });
  await expect(chips).toBeHidden();
  await filter.click();
  await expect(chips).toBeVisible();
  await expect(chips.getByRole("link", { name: /^Team/ })).toHaveCount(0);
  await expect(chips.getByRole("link", { name: /^Finanzen/ })).toHaveCount(0);
  await chips.getByRole("link", { name: /^Genehmigungen/ }).click();
  await expect(page).toHaveURL(/kategorie=genehmigungen/);
  await expect(page.getByText(/Filter: Genehmigungen/)).toBeVisible();
});

test("Board: Bereitschaft is the default view, one row per market linking to its Überblick", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
  await expect(page.getByRole("heading", { level: 1, name: "Board" })).toBeVisible();
  const views = page.getByRole("group", { name: "Ansicht" });
  await expect(views.getByRole("link", { name: "Bereitschaft" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  const table = page.getByRole("table", { name: "Bereitschaft der kommenden Veranstaltungen" });
  await expect(table.getByRole("columnheader", { name: "Nächste Frist" })).toBeVisible();
  const market = table.locator("tbody tr").first().getByRole("link").first();
  await expect(market).toBeVisible();
  await expect(market).toHaveAttribute("href", /\/veranstaltungen\/[^/]+$/);
});

test("Board: an old Matrix link falls back to Bereitschaft while Kernaufgaben are hidden", async ({
  page,
}) => {
  await page.goto("/board?ansicht=matrix&zeitraum=alle");
  await expect(
    page.getByRole("table", { name: "Bereitschaft der kommenden Veranstaltungen" }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Kernaufgaben der kommenden Veranstaltungen" }),
  ).toHaveCount(0);
});

test("command palette finds tasks, permits and vehicles by their titles", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The Übersicht is a long page: wait until it is hydrated, or the shortcut has no listener yet.
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox");
  await input.fill("genehmigung");
  const listbox = page.getByRole("listbox");
  // Hits are grouped by kind; at least one group other than actions answers.
  await expect(listbox.getByRole("group").first()).toBeVisible();
  await page.keyboard.press("Escape");
});

test("Markt planen: the market list offers 'Neuen Markt anlegen'; no Vorlagen entry in the sidebar", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" }).first();
  await expect(nav.getByRole("link", { name: "Vorlagen", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Einzeltermin" })).toHaveCount(0);

  await page.getByRole("link", { name: "Markt planen" }).click();
  const sheet = page.getByRole("dialog", { name: "Markt planen" });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveURL(/erzeugen=1/);
  await expect(sheet.getByRole("button", { name: /Neuen Markt anlegen/ })).toBeVisible();
  await expect(sheet.getByRole("searchbox")).toBeVisible();
});

test("Veranstaltungen: opens at the current week (past ones one select away), no Liste/Kalender toggle", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  await expect(page.getByRole("heading", { level: 1, name: "Veranstaltungen" })).toBeVisible();
  await expect(page.getByLabel("Status")).toHaveValue("aktuell");
  await expect(page.getByRole("group", { name: "Ansicht" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Zustand" })).toHaveCount(0);
  // "abgerechnet" is not a separate state while finance is hidden.
  await expect(page.getByLabel("Status").locator("option", { hasText: "abgerechnet" })).toHaveCount(
    0,
  );
});

test("Veranstaltung Zusammenfassung: shows Was fehlt, no Kernaufgaben and no Zustand panel", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const href = await page.locator("tbody tr[data-row]").first().getAttribute("data-href");
  expect(href).toMatch(
    /^\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  await page.goto(href as string);
  await expect(page.getByRole("heading", { level: 2, name: "Was fehlt" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Kernaufgaben" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Zustand" })).toHaveCount(0);
});

test("Whole rows open their target: a click beside the market name opens the event Überblick", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
  const row = page
    .getByRole("table", { name: "Bereitschaft der kommenden Veranstaltungen" })
    .locator("tbody tr[data-href]")
    .first();
  const href = await row.getAttribute("data-href");
  // The progress cell has no link of its own.
  await row.locator("td").nth(1).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
});

test("Kontakte: a click anywhere in a row opens its Vorschau; only the phone and mail icons call or write", async ({
  page,
}) => {
  await page.goto("/kontakte");
  const row = page
    .locator("tbody tr[data-row]")
    .filter({ has: page.locator('a[href^="tel:"]') })
    .first();
  await expect(row).toBeVisible();
  const name = (await row.getByRole("link").first().innerText()).trim();

  // Calling is the icon button; the number beside it is plain text, so a click on it opens the contact (UT-18).
  await expect(row.getByRole("link", { name: `Anrufen: ${name}` })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  await expect(row.locator('td a[href^="tel:"]')).toHaveCount(1);
  await row.locator("td").nth(3).locator(".tabular").click();
  const vorschau = page.getByRole("dialog", { name });
  await expect(vorschau).toBeVisible();
  await expect(page).toHaveURL(/[?&]vorschau=/);
  await page.keyboard.press("Escape");
  await expect(vorschau).toBeHidden();

  // A cell without any link (Ort) opens it, too, and so does Enter on the focused row.
  await row.locator("td").nth(5).click();
  await expect(vorschau).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(vorschau).toBeHidden();
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(vorschau).toBeVisible();
});

test("Back arrow: returns to the page you came from with its filters, else to the parent page", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
  const back = page.getByRole("button", { name: "Zurück", exact: true });
  await expect(back).toHaveCount(0);
  await page
    .getByRole("table", { name: "Bereitschaft der kommenden Veranstaltungen" })
    .locator("tbody tr")
    .first()
    .getByRole("link")
    .first()
    .click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const event = page.url();
  await back.click();
  await expect(page).toHaveURL(/\/board\?zeitraum=alle$/);

  // Opened directly (new tab): back goes to the parent crumb.
  const direct = await page.context().newPage();
  await direct.goto(event);
  await direct.getByRole("button", { name: "Zurück", exact: true }).click();
  await expect(direct).toHaveURL(/\/veranstaltungen$/);
});

test("Übersicht: a tick applies at once; the row stays crossed out with an inline Rückgängig that reopens it", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const refused = page.getByRole("alert").filter({ hasText: "kann noch nicht erledigt werden" });
  // Tasks without open subtasks (those open their drawer instead, R29). One that needs a photo or an
  // attachment is refused (red toast, nothing changes): then the next one.
  const candidates = page
    .locator("li[data-row]:not([data-open-subtasks])")
    .filter({ has: page.getByRole("button", { name: /als erledigt markieren$/ }) });
  let row = candidates.first();
  let title = "";
  for (let attempt = 0; ; attempt++) {
    expect(attempt).toBeLessThan(5);
    const href = await candidates.nth(attempt).getAttribute("data-href");
    row = page.locator(`li[data-row][data-href="${href}"]`).first();
    const label = (await row.locator("button[aria-pressed]").getAttribute("aria-label")) ?? "";
    title = label.replace(/^„(.*)“ als erledigt markieren$/, "$1");
    await row.locator("button[aria-pressed]").click();
    // No question first (UX-D1).
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toastUndo(page).or(refused).first()).toBeVisible();
    if (!(await refused.first().isVisible())) break;
    await refused.first().getByRole("button", { name: "Hinweis schließen" }).click();
  }

  // Done at once: the row stays, its tick filled, its title crossed out, "Rückgängig" in the row and the toast.
  const tick = row.locator("button[aria-pressed]");
  await expect(tick).toHaveAttribute("aria-pressed", "true");
  await expect(tick).toHaveAttribute("aria-label", `„${title}“ wieder öffnen`);
  await expect(row.getByRole("link", { name: title }).first()).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  const inlineUndo = row.getByRole("button", {
    name: `Erledigen von „${title}“ rückgängig machen`,
  });
  await expect(inlineUndo).toBeVisible();
  await expect(toastUndo(page)).toBeVisible();

  // Keyboard: the inline Rückgängig is a plain button; Enter takes the tick back, the focus lands on the tick.
  await inlineUndo.focus();
  await page.keyboard.press("Enter");
  await expect(inlineUndo).toHaveCount(0);
  await expect(tick).toHaveAttribute("aria-pressed", "false");
  await expect(tick).toHaveAttribute("aria-label", `„${title}“ als erledigt markieren`);
  await expect(tick).toBeFocused();
  await expect(row.getByRole("link", { name: title }).first()).not.toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  // Open again for real: after a reload it is still there and still open.
  await page.reload();
  await expect(
    page
      .locator(`li[data-row]`)
      .getByRole("button", { name: `„${title}“ als erledigt markieren` })
      .first(),
  ).toBeVisible();
});

test("Event Checkliste: every task by phase, one line each; ticked rows stay crossed out and untick", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  // An old Spalten link lands on the Checkliste; there is no view switch left.
  await page.goto(`${href}/board?ansicht=spalten`);
  await expect(page.getByRole("group", { name: "Ansicht" })).toHaveCount(0);
  const rows = page.locator("li[data-row]");
  await expect(rows.first()).toBeVisible();
  // Phase headers carry a count; finished tasks stay in their phase, no collapsed "Erledigt" group.
  await expect(page.locator("main h2").first()).toContainText(/Aufgaben?$|erledigt$/);
  await expect(
    page.locator("main details").filter({ has: page.locator("summary", { hasText: /^Erledigt/ }) }),
  ).toHaveCount(0);
  // Single-line rows on desktop: much shorter than the 130 px cards.
  const box = await rows.first().boundingBox();
  expect(box?.height ?? 0).toBeLessThan(56);

  // Tick an open row: it stays where it is, crossed out, and the same button unticks it.
  const row = rows.filter({ has: page.locator('button[aria-pressed="false"]') }).first();
  const title = (await row.locator("a").first().textContent()) ?? "";
  await page.waitForLoadState("networkidle");
  await row.locator("button[aria-pressed]").click();
  const same = rows.filter({ has: page.getByRole("link", { name: title, exact: true }) }).first();
  await expect(same.locator("button[aria-pressed]")).toHaveAttribute("aria-pressed", "true");
  await expect(same.locator("a").first()).toHaveCSS("text-decoration-line", "line-through");
  await same.locator("button[aria-pressed]").click();
  await expect(same.locator("button[aria-pressed]")).toHaveAttribute("aria-pressed", "false");

  await rows.first().locator("span").nth(2).click();
  await expect(page).toHaveURL(/aufgabe=/);
});

test("Task drawer: Erledigt is a toggle, pressed while done; a second click reopens", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  const rows = page.locator("li[data-row]");
  const row = rows.filter({ has: page.locator('button[aria-pressed="false"]') }).first();
  const title = (await row.locator("a").first().textContent()) ?? "";
  await page.waitForLoadState("networkidle");
  // Tick it in the list (same tick everywhere), then open it.
  await row.locator("button[aria-pressed]").click();
  const same = rows.filter({ has: page.getByRole("link", { name: title, exact: true }) }).first();
  await expect(same.locator("button[aria-pressed]")).toHaveAttribute("aria-pressed", "true");
  await same.locator("a").first().click();
  const drawer = page.getByRole("dialog");
  const toggle = drawer.getByRole("button", { name: `„${title}“ wieder öffnen` });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toContainText("Erledigt");
  await toggle.click();
  const reopened = drawer.getByRole("button", { name: "Erledigt", exact: true });
  await expect(reopened).toHaveAttribute("aria-pressed", "false");
  await expect(drawer.getByRole("button", { name: "Wartet", exact: true })).toBeVisible();
});

test("Verlauf: Wiederherstellen reopens a task ticked off on the Checkliste", async ({ page }) => {
  await page.goto("/board?zeitraum=alle");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  await page.waitForLoadState("networkidle");
  const row = page
    .locator("li[data-row]")
    .filter({ has: page.locator('button[aria-pressed="false"]') })
    .first();
  const title = ((await row.locator("a").first().textContent()) ?? "").trim();
  await row.locator("button[aria-pressed]").click();
  await expect(toastUndo(page)).toBeVisible();

  await page.goto(`${href}/verlauf`);
  await page.waitForLoadState("networkidle");
  const restore = page.getByRole("button", { name: `„${title}“ wiederherstellen (wieder offen)` });
  await expect(restore.first()).toBeVisible();
  await restore.first().click();
  await expect(page.getByText(`„${title}“ wieder geöffnet`)).toBeVisible();
  await expect(restore).toHaveCount(0);
});

test("Checkliste: Unteraufgabe von … nests a task under another, Aus Hauptaufgabe lösen lifts it out, Rückgängig nests it again", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  await page.waitForLoadState("networkidle");

  // An open top-level task without subtasks of its own.
  const childId = await page.locator("li[data-row][data-task]").evaluateAll((rows) => {
    const parents = new Set(rows.map((r) => r.getAttribute("data-subtask-of")).filter(Boolean));
    const row = rows.find(
      (r) =>
        !r.hasAttribute("data-subtask-of") &&
        !parents.has(r.getAttribute("data-task")) &&
        r.querySelector('button[aria-pressed="false"]') !== null,
    );
    return row?.getAttribute("data-task") ?? null;
  });
  expect(childId).not.toBeNull();
  const child = page.locator(`li[data-task="${childId}"]`);
  const title = ((await child.locator("a").first().textContent()) ?? "").trim();

  // Menu › Unteraufgabe von … › the first task offered. No "Verschieben nach …": the Checkliste has no
  // columns to move to (UX-024).
  await child.getByRole("button", { name: `Aktionen für „${title}“` }).click();
  await expect(page.getByRole("menuitem", { name: /^Verschieben nach/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Unteraufgabe von …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unteraufgabe von …" });
  const option = dialog
    .getByRole("list", { name: "Aufgaben dieser Veranstaltung" })
    .getByRole("button")
    .first();
  const parentId = await option.getAttribute("data-task");
  const parentTitle = ((await option.locator("span").first().textContent()) ?? "").trim();
  await option.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText(`„${title}“ ist jetzt Unteraufgabe von „${parentTitle}“`),
  ).toBeVisible();

  // Right under its parent, indented; the parent counts it ("n/m").
  await expect(child).toHaveAttribute("data-subtask-of", parentId ?? "");
  const parentRow = page.locator(`li[data-task="${parentId}"]`);
  await expect(parentRow).toContainText(/\d+\/\d+/);
  const followsParent = await parentRow.evaluate((row, id) => {
    let next = row.nextElementSibling;
    while (next && next.getAttribute("data-subtask-of") === row.getAttribute("data-task")) {
      if (next.getAttribute("data-task") === id) return true;
      next = next.nextElementSibling;
    }
    return false;
  }, childId);
  expect(followsParent).toBe(true);

  // Menu › Aus Hauptaufgabe lösen: top-level again.
  await child.getByRole("button", { name: `Aktionen für „${title}“` }).click();
  await page.getByRole("menuitem", { name: "Aus Hauptaufgabe lösen" }).click();
  await expect(page.getByText(`„${title}“ aus „${parentTitle}“ gelöst`)).toBeVisible();
  await expect(child).not.toHaveAttribute("data-subtask-of", /.+/);

  // Rückgängig (the newest toast) nests it again.
  await toastUndo(page).last().click();
  await expect(page.getByText("Rückgängig gemacht")).toBeVisible();
  await expect(child).toHaveAttribute("data-subtask-of", parentId ?? "");

  // Clean up: lift it out again, so other tests find the list as it was.
  await child.getByRole("button", { name: `Aktionen für „${title}“` }).click();
  await page.getByRole("menuitem", { name: "Aus Hauptaufgabe lösen" }).click();
  await expect(child).not.toHaveAttribute("data-subtask-of", /.+/);
});

test("Sidebar: the button at its top right hides it (remembered), the top bar brings it back", async ({
  page,
}) => {
  await page.goto("/board");
  await page.waitForLoadState("networkidle"); // hydrated, so the buttons react
  // The sidebar container is a labelled complementary landmark (a dialog on phones).
  const nav = page.getByRole("complementary", { name: "Hauptnavigation" });
  await expect(nav).toBeVisible();
  await page.getByRole("button", { name: "Seitenleiste ausblenden" }).click();
  await expect(nav).toBeHidden();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(nav).toBeHidden();
  await page.getByRole("button", { name: "Seitenleiste einblenden" }).click();
  await expect(nav).toBeVisible();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(nav).toBeVisible();
});

test('"+ Neu" › Besprechung: name and today, saved with a toast; the dialog closes and the URL is clean', async ({
  page,
}) => {
  await page.goto("/kalender");
  await page.waitForLoadState("networkidle"); // hydrated, so the key and the menu react
  await page.keyboard.press("c");
  await page.getByRole("menuitem", { name: "Besprechung", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Besprechung" });
  await expect(dialog).toBeVisible();
  const name = `E2E-Besprechung ${Date.now()}`;
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await expect(dialog.getByLabel("Datum")).not.toHaveValue("");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  // The toast names the Besprechung (UX-031), so two in a row stay apart.
  await expect(page.getByText(`Besprechung „${name}“ angelegt`)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/neu=besprechung/);
  await toastUndo(page).click(); // leaves no appointment behind
  await expect(page.getByText(`Besprechung „${name}“ entfernt`)).toBeVisible();
});

test("Kalender: a day's + opens the Besprechung dialog with that date", async ({ page }) => {
  await page.goto("/kalender?monat=2027-03");
  await page.waitForLoadState("networkidle");
  const add = page.getByRole("link", { name: /^Besprechung am .*15\.03\.2027 anlegen$/ });
  await add.focus(); // visible on focus, not only on hover
  await add.click();
  await expect(page).toHaveURL(/neu=besprechung&datum=2027-03-15/);
  await expect(
    page.getByRole("dialog", { name: "Neue Besprechung" }).getByLabel("Datum"),
  ).toHaveValue("2027-03-15");
});

test("Besprechung: appears in the Kalender (Monat and Liste) and under Besprechungen heute; its Vorschau shows the contact; archiving has an undo", async ({
  page,
}) => {
  const name = `E2E-Besprechung ${Date.now()}`;
  await page.goto("/?neu=besprechung");
  const dialog = page.getByRole("dialog", { name: "Neue Besprechung" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).first().fill(name);
  await dialog.getByRole("button", { name: "Neuer Kontakt …" }).click();
  await dialog.getByLabel("Name", { exact: true }).nth(1).fill("Frau E2E-Kontakt");
  await dialog.getByLabel("Telefon").fill("+49 221 1234567");
  await dialog.getByLabel("E-Mail").fill("e2e.kontakt@example.com");
  await dialog.getByLabel("Als Kontakt speichern").uncheck(); // stays on the Besprechung, no Kontakte entry left over
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByText(`Besprechung „${name}“ angelegt`)).toBeVisible();
  await expect(dialog).toBeHidden();

  // Übersicht: first group of "Heute & nächste Tage", all-day Besprechungen first.
  const group = page.getByRole("region", { name: "Besprechungen heute" });
  await expect(group).toBeVisible();
  await expect(group.getByRole("link", { name })).toBeVisible();

  // Kalender: the Liste shows it today; its Vorschau has the contact as tel: and mailto: links.
  await page.goto("/kalender?ansicht=liste");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name }).click();
  const vorschau = page.getByRole("dialog", { name });
  await expect(vorschau).toBeVisible();
  await expect(vorschau.getByText("Frau E2E-Kontakt")).toBeVisible();
  await expect(vorschau.getByRole("link", { name: "+49 221 1234567" })).toHaveAttribute(
    "href",
    "tel:+492211234567",
  );
  await expect(vorschau.getByRole("link", { name: "e2e.kontakt@example.com" })).toHaveAttribute(
    "href",
    "mailto:e2e.kontakt@example.com",
  );

  // Monat: the chip is in today's cell (the Vorschau URL keeps the view).
  await page.goto("/kalender");
  await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();

  // Archive from the Vorschau: gone from the Übersicht, back with the undo.
  await page.goto("/?vorschau=besprechung:" + (await appointmentId(page, name)));
  await page.getByRole("dialog", { name }).getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByText(`Besprechung „${name}“ archiviert`)).toBeVisible();
  await expect(group.getByRole("link", { name })).toHaveCount(0);
  await toastUndo(page).click();
  // The undo's confirmation names the change it took back and replaces its toast (UX-031).
  await expect(
    page.getByText(`Rückgängig gemacht: Besprechung „${name}“ archiviert`),
  ).toBeVisible();
  await expect(group.getByRole("link", { name })).toBeVisible();

  // Leave nothing behind (the undo's "Rückgängig gemacht: …" toast may still be showing).
  await page.getByRole("dialog", { name }).getByRole("button", { name: "Archivieren" }).click();
  await expect(page.getByText(`Besprechung „${name}“ archiviert`, { exact: true })).toBeVisible();
});

/** The id of a Besprechung, read from its link in the Übersicht's "Besprechungen heute" group. */
async function appointmentId(page: Page, name: string): Promise<string> {
  await page.goto("/");
  const href = await page
    .getByRole("region", { name: "Besprechungen heute" })
    .getByRole("link", { name })
    .getAttribute("href");
  return (href ?? "").split("besprechung:")[1] ?? "";
}

test("Veranstaltung löschen: the button stays disabled until the exact name is typed; a throwaway event is gone afterwards, with the season permits it made (SAI7)", async ({
  page,
}) => {
  const name = `E2E-Löschen ${Date.now()}`;
  await page.goto("/veranstaltungen/neu");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Name", { exact: true }).fill(name);
  // The Ort is a searchable picker (UT2-07): open it and take the first Ort.
  await page.getByRole("combobox", { name: "Ort", exact: true }).click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Erster Tag").fill("2031-05-17");
  await page.getByRole("button", { name: "Veranstaltung anlegen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
  );
  const eventUrl = page.url();

  await page.getByRole("button", { name: `Weitere Aktionen für ${name}` }).click();
  await page.getByRole("menuitem", { name: "Veranstaltung löschen" }).click();
  // The title names the event and its date (UX-061): the name alone is shared by all dates of a market.
  const dialog = page.getByRole("alertdialog", {
    name: `„${name}“ am Sa 17.05.2031 endgültig löschen?`,
  });
  await expect(dialog).toBeVisible();
  const remove = dialog.getByRole("button", { name: "Endgültig löschen" });
  const input = dialog.getByLabel(/Zum Bestätigen den Namen/);
  await expect(input).toBeEnabled(); // the blockers are loaded
  await expect(remove).toBeDisabled();
  // The only date of 2031 at its Ort made that season's permits: nobody touched them, so they go with it (SAI7).
  await expect(dialog).toContainText(
    /\d+ unbearbeitete Genehmigungen?, die kein anderer Termin braucht/,
  );
  await input.fill(name.toLowerCase());
  await expect(remove).toBeDisabled();
  await input.fill(`${name} `); // surrounding spaces do not matter
  await expect(remove).toBeEnabled();
  await input.fill(name);
  await remove.click();

  await expect(page).toHaveURL(/\/veranstaltungen$/);
  await expect(page.getByText(`„${name}“ (Sa 17.05.2031) gelöscht.`)).toBeVisible();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await page.goto(eventUrl); // the page is gone (streamed 404: the status is 200, the event is not shown)
  await expect(page.getByRole("heading", { level: 1, name })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Weitere Aktionen für/ })).toHaveCount(0);
  // No application for 2031 is left behind on the Übersicht.
  await page.goto("/");
  await expect(
    page.locator("details[data-season-line]").filter({ hasText: "Saison 2031" }),
  ).toHaveCount(0);
});

test("Verschieben: a week later, the preview names the new „Antrag bis“; the permit and its task follow; Rückgängig restores both (UX-D3)", async ({
  page,
}) => {
  // A throwaway date at an Ort with a per-date permit (Halteverbot, 21 days ahead, its own "… beantragen" task).
  const name = `E2E-Antrag ${Date.now()}`;
  await page.goto("/veranstaltungen/neu");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("combobox", { name: "Ort", exact: true }).click();
  await page
    .getByRole("option", { name: /Chlodwigplatz/ })
    .first()
    .click();
  await page.getByLabel("Erster Tag").fill("2030-05-18");
  await page.getByRole("button", { name: "Veranstaltung anlegen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
  );
  const eventUrl = page.url();

  /** The Halteverbot permit's drawer: "Antrag bis" and the due day of its own task. */
  const expectApplyBy = async (day: string) => {
    await page.goto(`${eventUrl}/genehmigungen`);
    const row = page
      .locator("[data-href*='genehmigung=']")
      .filter({ hasText: "Halteverbot" })
      .first();
    await page.goto((await row.getAttribute("data-href")) as string);
    const drawer = permitDrawer(page);
    await expect(drawer.locator("dd").filter({ hasText: day }).first()).toBeVisible();
    await expect(drawer.locator("li").filter({ hasText: "beantragen" }).first()).toContainText(day);
  };

  try {
    await expectApplyBy("27.04.2030");
    await page.goto(eventUrl);
    await page.getByRole("button", { name: `Weitere Aktionen für ${name}` }).click();
    await page.getByRole("menuitem", { name: "Verschieben" }).click();
    const dialog = page.getByRole("dialog", { name: "Veranstaltung verschieben" });
    await dialog.getByLabel("Neuer erster Tag").fill("2030-05-25");
    const moving = dialog.locator("[data-permits-moving]");
    await expect(moving).toContainText("„Antrag bis“ verschiebt sich mit:");
    await expect(moving).toContainText(/Halteverbot.*27\.04\.2030 → .*04\.05\.2030/);
    await dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
    await expect(page.getByText(/1 „Antrag bis“ verschoben/)).toBeVisible();
    await toastUndo(page).click();
    await expect(page.getByRole("region", { name: "Hinweise" })).toContainText(
      "Rückgängig gemacht",
    );
    await expectApplyBy("27.04.2030");

    // Moved again, without undo: the permit and its task now follow.
    await page.goto(eventUrl);
    await page.getByRole("button", { name: `Weitere Aktionen für ${name}` }).click();
    await page.getByRole("menuitem", { name: "Verschieben" }).click();
    await page
      .getByRole("dialog", { name: "Veranstaltung verschieben" })
      .getByLabel("Neuer erster Tag")
      .fill("2030-05-25");
    await expect(page.locator("[data-permits-moving]")).toBeVisible();
    await page
      .getByRole("dialog", { name: "Veranstaltung verschieben" })
      .getByRole("button", { name: "Verschieben", exact: true })
      .click();
    await expect(page.getByText(/1 „Antrag bis“ verschoben/)).toBeVisible();
    await expectApplyBy("04.05.2030");
  } finally {
    // Gone again, with the permits only it needed (SAI7).
    await page.goto(eventUrl);
    await page.getByRole("button", { name: `Weitere Aktionen für ${name}` }).click();
    await page.getByRole("menuitem", { name: "Veranstaltung löschen" }).click();
    const remove = page.getByRole("alertdialog");
    await remove.getByLabel(/Zum Bestätigen den Namen/).fill(name);
    await remove.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(page).toHaveURL(/\/veranstaltungen$/);
  }
});

test('Task drawer: subtasks are added with Enter, ticked off, and "Hauptaufgabe auch erledigen?" completes the parent', async ({
  page,
}) => {
  // A fresh task (no subtasks yet), created from an event's Genehmigungen tab; it opens in the event's drawer.
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle"); // hydrated, so the button reacts
  await page.getByRole("button", { name: "Aufgabe", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  const title = `E2E Plakate ${Date.now()}`;
  await dialog.getByLabel("Titel").fill(title);
  await dialog.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(page).toHaveURL(/[?&]aufgabe=/);
  await page.waitForLoadState("networkidle");
  const drawer = page.getByRole("dialog", { name: title });
  await expect(drawer).toBeVisible();
  const toasts = page.getByRole("region", { name: "Hinweise" });

  // Two subtasks, each added with Enter; the field empties for the next one.
  const add = drawer.getByRole("textbox", { name: "Unteraufgabe hinzufügen" });
  for (const sub of ["Plakate drucken", "Plakate aufhängen"]) {
    await add.fill(sub);
    await add.press("Enter");
    await expect(drawer.getByRole("link", { name: sub, exact: true })).toBeVisible();
    await expect(add).toHaveValue("");
  }
  await expect(drawer.getByText("0/2 erledigt", { exact: true })).toBeVisible();

  // The parent can't be done while they are open; the toast says how many.
  await drawer.getByRole("button", { name: "Erledigt", exact: true }).click();
  await expect(
    toasts.getByText(`„${title}“ kann noch nicht erledigt werden: 2 offene Unteraufgaben.`),
  ).toBeVisible();

  // Ticking both: the last one offers to complete the parent too.
  await drawer.getByRole("button", { name: "„Plakate drucken“ als erledigt markieren" }).click();
  await expect(drawer.getByText("1/2 erledigt", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "„Plakate aufhängen“ als erledigt markieren" }).click();
  await expect(drawer.getByText("2/2 erledigt", { exact: true })).toBeVisible();
  await expect(
    toasts.getByText(
      `Alle Unteraufgaben von „${title}“ sind erledigt. Hauptaufgabe auch erledigen?`,
    ),
  ).toBeVisible();
  await toasts.getByRole("button", { name: "Hauptaufgabe erledigen" }).click();

  // The parent is done, with the usual undo toast.
  await expect(toasts.getByText(`„${title}“ erledigt`, { exact: true })).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Status ändern (jetzt: Erledigt)" }),
  ).toBeVisible();

  // Clean up: delete the throwaway task.
  await drawer.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(drawer).toBeHidden();
});

test("Task drawer: a contact is picked, called from the drawer, removed and put back with Rückgängig", async ({
  page,
}) => {
  // A fresh task of an event's Genehmigungen tab (a permit task, so the Ort's Behörde may be suggested).
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Aufgabe", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  const title = `E2E Amt anrufen ${Date.now()}`;
  await dialog.getByLabel("Titel").fill(title);
  await dialog.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(page).toHaveURL(/[?&]aufgabe=/);
  await page.waitForLoadState("networkidle");
  const drawer = page.getByRole("dialog", { name: title });
  const section = drawer.getByRole("region", { name: "Kontakt" });
  await expect(section).toBeVisible();
  const toasts = page.getByRole("region", { name: "Hinweise" });

  // No contact yet: either a "Vorschlag: …" with "Anderen wählen", or "Kein Kontakt" with "Kontakt wählen".
  await section.getByRole("button", { name: /^(Kontakt wählen|Anderen wählen)$/ }).click();
  const picker = section.getByLabel("Kontakt suchen");
  await expect(picker).toBeFocused();
  await picker.press("ArrowDown");
  const first = page.getByRole("option").first();
  const name = ((await first.locator("span").first().textContent()) ?? "").trim();
  await first.click();
  await expect(toasts.getByText(`bei „${title}“ eingetragen`, { exact: false })).toBeVisible();
  const open = section.getByRole("link", { name: "In Kontakte öffnen" });
  await expect(open).toHaveAttribute("href", /\/kontakte\?vorschau=/);
  await expect(section.getByText(name, { exact: true }).first()).toBeVisible();

  // Remove it; Rückgängig brings it back.
  await section.getByRole("button", { name: /^Kontakt „.*“ entfernen$/ }).click();
  await expect(toasts.getByText(`Kontakt bei „${title}“ entfernt`)).toBeVisible();
  await expect(open).toBeHidden();
  await toasts
    .locator("div.pointer-events-auto", { hasText: `Kontakt bei „${title}“ entfernt` })
    .getByRole("button", { name: "Rückgängig" })
    .click();
  await expect(open).toBeVisible();

  // Clean up: delete the throwaway task.
  await drawer.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(drawer).toBeHidden();
});

test('Market page: no Saison panel (ADR 0024), "Fürs nächste Mal" comes first', async ({
  page,
}) => {
  await page.goto("/einstellungen/bibliothek");
  const href = await page
    .locator('a[href^="/vorlagen/"]:not([href*="/ablauf/"])')
    .first()
    .getAttribute("href");
  expect(href).toMatch(
    /^\/vorlagen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  await page.goto(href as string);

  await expect(page.getByRole("heading", { level: 2, name: "Fürs nächste Mal" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Saison \d{4}$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Saison anlegen" })).toHaveCount(0);
});

test("Typvorlage: create the Flohmarkt Typvorlage, change it, hand it down to one market; the other stays (ADR 0025)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const marketA = `E2E-Typ A ${stamp}`;
  const marketB = `E2E-Typ B ${stamp}`;
  const newTask = `E2E-Schild ${stamp}`;

  // 1. Bibliothek → Typvorlagen: create the Flohmarkt one (or open it on a second run).
  await page.goto("/einstellungen/bibliothek");
  await page.waitForLoadState("networkidle");
  const types = page.getByRole("region", { name: "Typvorlagen" });
  await expect(types).toBeVisible();
  const open = types.getByRole("link", { name: "Typvorlage Flohmarkt öffnen" });
  if ((await open.count()) === 0)
    await types.getByRole("button", { name: "Typvorlage für Flohmarkt anlegen" }).click();
  else await open.click();
  await expect(page).toHaveURL(
    /\/vorlagen\/ablauf\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/,
  );
  const editorUrl = page.url().split("?")[0] as string;
  await expect(page.getByText("Typvorlage", { exact: true }).first()).toBeVisible();

  // 2. Two new Flohmärkte start from it ("Aufgaben aus: Typvorlage Flohmarkt").
  for (const name of [marketA, marketB]) {
    await page.goto("/veranstaltungen?erzeugen=1&neu=1");
    await page.waitForLoadState("networkidle");
    const plan = page.getByRole("dialog", { name: "Markt planen" });
    await plan.getByLabel("Name", { exact: true }).fill(name);
    await plan.getByLabel("Art", { exact: true }).selectOption({ label: "Flohmarkt" });
    await expect(plan.getByText("Aufgaben aus: Typvorlage Flohmarkt")).toBeVisible();
    await plan.getByRole("combobox", { name: "Ort", exact: true }).click();
    await page.getByRole("option").first().click();
    await plan.getByRole("button", { name: "Markt anlegen" }).click();
    await expect(page.getByText(new RegExp(`${name} angelegt`))).toBeVisible();
  }

  // 3. Change the Typvorlage: a new draft with one more task, published.
  await page.goto(editorUrl);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Neuer Entwurf aus v\d+$/ }).click();
  await expect(page).toHaveURL(/\?v=\d+/);
  await page.getByRole("link", { name: "Aufgabe in „Vorbereitung“ hinzufügen" }).click();
  const drawer = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await drawer.getByLabel("Aufgabe", { exact: true }).fill(newTask);
  await drawer.getByRole("button", { name: "Aufgabe hinzufügen" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText(newTask).first()).toBeVisible();
  await page.getByRole("button", { name: "Veröffentlichen" }).click();
  const publish = page.getByRole("dialog", { name: /^Version \d+ veröffentlichen$/ });
  await publish.getByRole("button", { name: "Veröffentlichen" }).click();
  await expect(publish).toBeHidden();

  // 4. "An Märkte weitergeben …": nothing pre-selected; pick market A only.
  await page.getByRole("link", { name: "An Märkte weitergeben …" }).click();
  const sheet = page.getByRole("dialog", { name: "An Märkte weitergeben" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: /weitergeben$/ })).toBeDisabled();
  await expect(sheet.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await sheet.getByRole("checkbox", { name: new RegExp(marketA) }).check();
  await expect(sheet.getByRole("list", { name: `Vorschau für ${marketA}` })).toContainText(newTask);
  await expect(
    sheet.getByRole("checkbox", { name: /auch auf kommende Termine anwenden/ }),
  ).not.toBeChecked();
  await sheet.getByRole("button", { name: "An 1 Vorlage weitergeben" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(`Weitergegeben an ${marketA}`)).toBeVisible();

  // 5. Market A's template has the new task, market B's does not.
  for (const [name, has] of [
    [marketA, true],
    [marketB, false],
  ] as const) {
    await page.goto(`/einstellungen/bibliothek?q=${encodeURIComponent(name)}`);
    await page.getByRole("link", { name: "Eigene Vorlage" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: `${name} – Aufgaben` })).toBeVisible();
    if (has) await expect(page.getByText(newTask).first()).toBeVisible();
    else await expect(page.getByText(newTask)).toHaveCount(0);
  }
});

/** A market with many upcoming dates in the seed (Fahrplan TV10-TV12 flows work on it and clean up after). */
const CARRY_MARKET = "Südbrücke";

/** The market's first two upcoming dates (the events list opens at the current week, in date order). */
async function firstTwoDates(page: Page): Promise<[string, string]> {
  await page.goto(`/veranstaltungen?q=${encodeURIComponent(CARRY_MARKET)}`);
  const rows = page.locator("tbody tr[data-href]");
  await expect(rows.nth(1)).toBeVisible();
  const first = (await rows.nth(0).getAttribute("data-href")) as string;
  const second = (await rows.nth(1).getAttribute("data-href")) as string;
  return [first, second];
}

/**
 * "Veranstaltung löschen" for a date a test created, so the next run on the same database starts from the same
 * state (TV15). The name is read from the page's "…" menu (a market's date carries the market's name).
 */
async function deleteEvent(page: Page, eventPath: string) {
  await page.goto(eventPath);
  const menu = page.getByRole("button", { name: /^Weitere Aktionen für / }).first();
  const name = ((await menu.getAttribute("aria-label")) as string).replace(
    /^Weitere Aktionen für /,
    "",
  );
  await menu.click();
  await page.getByRole("menuitem", { name: "Veranstaltung löschen" }).click();
  const remove = page.getByRole("alertdialog");
  await remove.getByLabel(/Zum Bestätigen den Namen/).fill(name);
  await remove.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(page).toHaveURL(/\/veranstaltungen$/);
}

/** "+ Aufgabe" on a date's Checkliste: a manual task (the carry-forward box ticked or not); its drawer opens. */
async function addTaskOn(page: Page, eventHref: string, title: string) {
  await page.goto(`${eventHref}/board`);
  await page.waitForLoadState("networkidle");
  // The Checkliste's button carries its shortcut hint ("Aufgabe C").
  await page.getByRole("button", { name: /^Aufgabe( C)?$/ }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await dialog.getByLabel("Titel").fill(title);
  // Offered on a market's date, off by default.
  await expect(
    dialog.getByRole("checkbox", { name: `Auch für künftige Termine von ${CARRY_MARKET}` }),
  ).not.toBeChecked();
  await dialog.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(page).toHaveURL(/[?&]aufgabe=/);
  await page.waitForLoadState("networkidle");
}

/** Deletes a task of a date from its drawer; `carry`: also from the later dates (the toast's second action). */
async function deleteTaskOn(page: Page, eventHref: string, title: string, carry: boolean) {
  await page.goto(`${eventHref}/board`);
  await page.getByRole("link", { name: title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: title });
  await page.waitForLoadState("networkidle");
  await drawer.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(drawer).toBeHidden();
  if (!carry) return;
  const toasts = page.getByRole("region", { name: "Hinweise" });
  await toasts.getByRole("button", { name: "Auch aus künftigen Terminen entfernen" }).click();
  await expect(toasts.getByText(new RegExp(`„${title}“ aus der Vorlage und`))).toBeVisible();
}

test("Auch für künftige Termine: a task edited with the box ticked shows on the market's next date; the delete toast takes it out again (TV10/TV11)", async ({
  page,
}) => {
  const [first, second] = await firstTwoDates(page);
  const title = `E2E Übernahme ${Date.now()}`;
  await addTaskOn(page, first, title);
  const toasts = page.getByRole("region", { name: "Hinweise" });

  // Edit it with "Auch für künftige Termine von …" ticked (off by default).
  const drawer = page.getByRole("dialog", { name: title });
  await drawer.getByRole("button", { name: "Titel und Beschreibung bearbeiten" }).click();
  const edited = `${title} geändert`;
  await drawer.getByRole("textbox", { name: "Titel" }).fill(edited);
  const box = drawer.getByRole("checkbox", {
    name: `Auch für künftige Termine von ${CARRY_MARKET}`,
  });
  await expect(box).not.toBeChecked();
  await box.check();
  await drawer.getByRole("button", { name: "Speichern" }).click();
  await expect(
    toasts.getByText(new RegExp(`„${edited}“ für künftige Termine übernommen`)),
  ).toBeVisible();

  // The market's next date has it now.
  await page.goto(`${second}/board`);
  await expect(page.getByRole("link", { name: edited, exact: true })).toBeVisible();

  // Deleting it on the first date offers to take it out of the later dates too.
  await deleteTaskOn(page, first, edited, true);
  await page.goto(`${second}/board`);
  await expect(page.getByRole("link", { name: edited, exact: true })).toHaveCount(0);
});

test("Markt planen: the previous date's changes are listed unticked; a ticked one comes onto the new date, an unticked one does not (TV12)", async ({
  page,
}) => {
  const [first] = await firstTwoDates(page);
  const stamp = Date.now();
  const taken = `E2E Nachholen ${stamp}`;
  const left = `E2E Bleibt ${stamp}`;
  await addTaskOn(page, first, taken);
  await addTaskOn(page, first, left);

  // Plan a free day right after the market's first planned date: that date is then the "previous date".
  await page.goto("/veranstaltungen?erzeugen=1");
  await page.waitForLoadState("networkidle");
  const sheet = page.getByRole("dialog");
  await sheet
    .getByRole("radio", { name: new RegExp(CARRY_MARKET) })
    .first()
    .check();
  await sheet.getByRole("button", { name: "Weiter" }).click();
  await sheet.getByRole("button", { name: "Einzeln anklicken" }).click();
  const clear = sheet.getByRole("button", { name: "Alle abwählen" });
  if (await clear.isVisible()) await clear.click();
  const own = sheet.locator("button[data-day][aria-label*='schon geplant']").first();
  const previous = (await own.getAttribute("data-day")) as string;
  // The first day after it that is not planned yet (a date left by an aborted run would be "schon geplant").
  let free: string | null = null;
  for (let offset = 1; offset <= 6 && free === null; offset += 1) {
    const day = new Date(`${previous}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    const button = sheet.locator(`button[data-day='${day.toISOString().slice(0, 10)}']`);
    const label = (await button.getAttribute("aria-label")) ?? "";
    if (!label.includes("schon geplant") && (await button.isEnabled()))
      free = day.toISOString().slice(0, 10);
  }
  expect(free, `a free day in the week after ${previous}`).not.toBeNull();
  await sheet.locator(`button[data-day='${free}']`).click();
  await sheet.getByRole("button", { name: "Weiter" }).click();

  const catchUp = sheet.getByRole("region", { name: /noch nicht in der Vorlage/ });
  await expect(catchUp).toBeVisible();
  const tick = (title: string) =>
    catchUp.getByRole("checkbox", { name: `Neu: „${title}“ in die Vorlage übernehmen` });
  await expect(tick(taken)).not.toBeChecked();
  await expect(tick(left)).not.toBeChecked();
  await tick(taken).check();
  await sheet.getByRole("button", { name: "1 Veranstaltung anlegen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const created = new URL(page.url()).pathname;

  try {
    await page.goto(`${created}/board`);
    await expect(page.getByRole("link", { name: taken, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: left, exact: true })).toHaveCount(0);
  } finally {
    // Clean up, so a second run finds the same "previous date": the new date goes (TV15), the carried task leaves
    // the template and the later dates again, the other one is deleted.
    await deleteEvent(page, created);
  }
  await deleteTaskOn(page, first, taken, true);
  await deleteTaskOn(page, first, left, false);
});

/** "+ Neu › Einzeltermin" with a fresh name; `start` picks "Starten mit" (a market name, or "Leer"). */
async function createSingleEvent(page: Page, name: string, start: { market: string } | "Leer") {
  await page.goto("/veranstaltungen/neu");
  await page.waitForLoadState("networkidle");
  const startWith = page.getByRole("radiogroup", { name: "Starten mit" });
  if (start === "Leer") {
    await startWith.getByRole("radio", { name: "Leer" }).check();
  } else {
    await startWith.getByRole("radio", { name: "Markt …" }).check();
    await page.getByRole("combobox", { name: "Welcher Markt?" }).click();
    await page
      .getByRole("option", { name: new RegExp(start.market) })
      .first()
      .click();
  }
  await page.getByLabel("Name", { exact: true }).fill(name);
  if (start === "Leer") {
    await page.getByRole("combobox", { name: "Ort", exact: true }).click();
    await page.getByRole("option").first().click();
  }
  // Not 2031: "Veranstaltung löschen" needs its date to be the only one of that year at its Ort.
  await page.getByLabel("Erster Tag").fill("2030-06-15");
  await page.getByRole("button", { name: "Veranstaltung anlegen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  return new URL(page.url()).pathname;
}

test("Einzeltermin „Starten mit: Markt …“: the market's details are filled in and its tasks are copied; the date has no market (TV13)", async ({
  page,
}) => {
  await page.goto("/veranstaltungen/neu");
  await page.waitForLoadState("networkidle");
  // The default is the type's Typvorlage, else the Grundvorlage.
  await expect(
    page
      .getByRole("radiogroup", { name: "Starten mit" })
      .getByRole("radio", { name: /^(Typvorlage|Grundvorlage)/ })
      .and(page.locator(":checked")),
  ).toHaveCount(1);
  await page.getByRole("radio", { name: "Markt …" }).check();
  await page.getByRole("combobox", { name: "Welcher Markt?" }).click();
  await page
    .getByRole("option", { name: new RegExp(CARRY_MARKET) })
    .first()
    .click();
  // Ort and Zeitplan come from the market (editable).
  await expect(page.getByRole("combobox", { name: "Ort", exact: true })).not.toHaveValue("");
  await expect(page.getByText(/einmal aus „Südbrücke – Aufgaben“ kopiert/)).toBeVisible();

  const name = `E2E Einzeltermin ${Date.now()}`;
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Erster Tag").fill("2030-06-15");
  await page.getByRole("button", { name: "Veranstaltung anlegen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const eventPath = new URL(page.url()).pathname;

  try {
    await page.goto(`${eventPath}/board`);
    await expect(
      page.getByRole("link", { name: "Schichtplan erstellen", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Standplätze einzeichnen", exact: true }),
    ).toBeVisible();
    // No market: the "Auch für künftige Termine" box is not offered on its tasks.
    await page.getByRole("button", { name: /^Aufgabe( C)?$/ }).click();
    const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
    await expect(dialog.getByRole("checkbox", { name: /Auch für künftige Termine/ })).toHaveCount(
      0,
    );
  } finally {
    // Gone again, so a second run on the same database starts from the same state (TV15).
    await deleteEvent(page, eventPath);
  }
});

test("Aufgaben importieren…: three tasks from another date, „schon vorhanden“ the second time, Rückgängig removes them (TV14)", async ({
  page,
}) => {
  const eventPath = await createSingleEvent(page, `E2E Import ${Date.now()}`, "Leer");
  const toasts = page.getByRole("region", { name: "Hinweise" });

  async function openSheet() {
    await page.goto(`${eventPath}/board`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Weitere Aktionen der Checkliste" }).click();
    await page.getByRole("menuitem", { name: "Aufgaben importieren …" }).click();
    const sheet = page.getByRole("dialog", { name: "Aufgaben importieren" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("radio", { name: "Anderer Termin" }).check();
    await sheet.getByRole("combobox").click();
    await page
      .getByRole("option", { name: new RegExp(CARRY_MARKET) })
      .first()
      .click();
    await sheet.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(sheet.getByRole("listitem").first()).toBeVisible();
    return sheet;
  }

  // Three top-level tasks of the market's date (no subtasks: the plain ones).
  const titles = ["Schichtplan erstellen", "Standplätze einzeichnen", "Bringto einladen"];
  const row = (sheet: ReturnType<Page["getByRole"]>, title: string) =>
    sheet.getByRole("listitem").filter({ hasText: title }).getByRole("checkbox");

  async function importThree() {
    const sheet = await openSheet();
    for (const title of titles) await row(sheet, title).check();
    await expect(sheet.getByText("3 Aufgaben ausgewählt")).toBeVisible();
    await sheet.getByRole("button", { name: "Weiter zur Vorschau" }).click();
    await sheet.getByRole("button", { name: "3 Aufgaben importieren" }).click();
    await expect(sheet).toBeHidden();
    await expect(toasts.getByText(/3 Aufgaben aus „Südbrücke“ importiert/)).toBeVisible();
    // The sheet closed onto the Checkliste, which shows them now.
    for (const title of titles)
      await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();
  }

  try {
    await importThree();
    // Rückgängig on the toast takes them out again.
    await toasts.getByRole("button", { name: "Rückgängig" }).click();
    await expect(
      toasts.getByText(/Rückgängig gemacht: 3 Aufgaben aus „Südbrücke“ importiert/),
    ).toBeVisible();
    await page.goto(`${eventPath}/board`);
    for (const title of titles)
      await expect(page.getByRole("link", { name: title, exact: true })).toHaveCount(0);

    // Imported again: the second time they are „schon vorhanden“ and can't be ticked.
    await importThree();
    const sheet = await openSheet();
    for (const title of titles) {
      await expect(
        sheet.getByRole("listitem").filter({ hasText: title }).getByText("schon vorhanden"),
      ).toBeVisible();
      await expect(row(sheet, title)).toBeDisabled();
    }
    // "Alle auswählen" ticks only what is not there yet.
    await sheet.getByRole("button", { name: "Alle auswählen" }).click();
    for (const title of titles) await expect(row(sheet, title)).not.toBeChecked();
  } finally {
    // Gone again, so a second run on the same database starts from the same state (TV15).
    await deleteEvent(page, eventPath);
  }
});
