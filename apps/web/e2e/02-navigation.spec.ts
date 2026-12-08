import { expect, type Page, test } from "@playwright/test";

/**
 * The shell: module pages, hidden modules, the sidebar, + Neu, the command palette and the back arrow.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

/**
 * Local runs against `next dev` only: even with `devIndicators: false` the Next.js DevTools still put an insight toast
 * (e.g. the framework's upgrade reminder) bottom left, over the profile button. Production builds (CI) have no
 * `nextjs-portal`, so this does nothing there.
 */
const hideDevOverlay = (page: Page) =>
  page.locator("nextjs-portal").evaluateAll((portals) => {
    for (const portal of portals) portal.remove();
  });

/** The module pages; each has to render with its own heading (owner login, seeded data). */
const MODULE_PAGES = [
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

/**
 * Hidden modules (src/lib/modules.ts): no navigation entries, and every route of one, sub-routes included, shows the
 * one "noch nicht freigeschaltet" page with its own title, not an error (UX-D7). Their data and services stay.
 */
test("Hidden modules: no navigation entries, every route shows the 'noch nicht freigeschaltet' page", async ({
  page,
}) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" }).first();
  for (const entry of ["Team", "Finanzen", "Board", "Wissen"])
    await expect(nav.getByRole("link", { name: entry, exact: true })).toHaveCount(0);

  for (const [path, area] of [
    ["/finanzen", "Finanzen"],
    ["/finanzen/neu", "Finanzen"],
    ["/team", "Team"],
    ["/team/schichten", "Team"],
    ["/wissen", "Wissen"],
    ["/einstellungen/rechtliches", "Rechtliche Werte"],
  ] as const) {
    await page.goto(path);
    // The address stays as typed; the page is a real one with the area as its heading and title.
    expect(new URL(page.url()).pathname).toBe(path.split("?")[0]);
    await expect(page).toHaveTitle(`${area} – noch nicht freigeschaltet · marktwerk`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(area);
    await expect(page.getByText("Noch nicht freigeschaltet", { exact: true })).toBeVisible();
    await expect(page.getByText("Nicht gefunden")).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Zur Übersicht" }).click();
  await expect(page).toHaveURL(/\/$/);

  // The global Board is retired (2026-12-08): /board goes to the Übersicht.
  await page.goto("/board?zeitraum=alle");
  await expect(page).toHaveURL(/\/$/);
  await expect(page).toHaveTitle(/^Übersicht/);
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
    // Orte: reached from each Markt's page and Strg+K (2026-12-08).
    "Orte",
  ])
    await expect(nav.getByRole("link", { name: entry, exact: true })).toHaveCount(0);

  const group = nav.getByRole("button", { name: "Stammdaten" });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("link", { name: "Märkte & Vorlagen", exact: true })).toBeHidden();
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  for (const entry of [
    "Märkte & Vorlagen",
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

  // Einstellungen: at the foot of the sidebar only; the profile menu (bottom left) no longer has it (UXF2).
  await settings.click();
  await expect(page).toHaveURL(/\/einstellungen\/firma$/);
  await expect(settings).toHaveAttribute("aria-current", "page");
  await expect(markets).not.toHaveAttribute("aria-current", "page");
  await hideDevOverlay(page);
  await page.getByRole("button", { name: /Geschäftsführung/ }).click();
  // The profile menu: Design and Sprache, but neither Einstellungen nor Dichte (UXF2).
  await expect(page.getByRole("menuitemradio", { name: "Dunkel" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Einstellungen" })).toHaveCount(0);
  await expect(page.getByText("Dichte", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("menuitemradio", { name: "Kompakt" })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-density", /.*/);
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

test("Back arrow: returns to the page you came from with its filters, else to the parent page", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?status=alle");
  const back = page.getByRole("button", { name: "Zurück", exact: true });
  await expect(back).toHaveCount(0);
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.locator(`tbody a[href="${href}"]`).first().click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const event = page.url();
  await back.click();
  await expect(page).toHaveURL(/\/veranstaltungen\?status=alle$/);

  // Opened directly (new tab): back goes to the parent crumb.
  const direct = await page.context().newPage();
  await direct.goto(event);
  await direct.getByRole("button", { name: "Zurück", exact: true }).click();
  await expect(direct).toHaveURL(/\/veranstaltungen$/);
});

test("Sidebar: the button at its top right hides it (remembered), the top bar brings it back", async ({
  page,
}) => {
  await page.goto("/genehmigungen");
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

test("Phone: tapping the entry of the page already shown closes the navigation panel (AU25)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/veranstaltungen");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Navigation öffnen" }).click();
  const panel = page.getByRole("dialog", { name: "Hauptnavigation" });
  await expect(panel).toBeVisible();
  await panel.getByRole("link", { name: "Veranstaltungen" }).click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\/veranstaltungen$/);
});

test("Pending bar: a click the unsaved-changes guard holds does not leave the bar running (AU25)", async ({
  page,
}) => {
  await page.goto("/einstellungen/firma");
  await page.waitForLoadState("networkidle");
  const field = page.locator("main input[type=text]").first();
  const before = await field.inputValue();
  await field.fill(`${before} AU25`);
  await page
    .getByRole("navigation", { name: "Hauptnavigation" })
    .first()
    .getByRole("link", { name: "Übersicht" })
    .click();
  // The guard holds the click: the page stays, its bar asks; the loading bar must not start or keep running.
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator("[data-pending-bar]")).toHaveCount(0);
  await expect(page).toHaveURL(/\/einstellungen\/firma$/);
  // Back to the saved value: nothing left to guard.
  await page.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await field.fill(before);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});
