import { expect, type Page, test } from "@playwright/test";
import { toastUndo } from "./helpers";

/**
 * Kalender: Ebenen, Monat, Liste and Jahr, the event popover and Besprechungen.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

/**
 * A month that always has markets in the seed: it holds this year's and next year's seasons (January–November), so
 * May of next year has dates whatever today is (in December the current month has none).
 */
const BUSY_MONTH = `${new Date().getFullYear() + 1}-05`;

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

  // Ebenen always opens collapsed (simplification blueprint): the open state is not remembered.
  await page.reload();
  await expect(page.getByRole("button", { name: "Ebenen" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );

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
  // "1 weiterer Eintrag am …" or "3 weitere Einträge am …"
  const more = page
    .getByRole("button", { name: /(weiterer Eintrag|weitere Einträge) am .* anzeigen$/ })
    .first();
  let found = false;
  for (let i = 0; i < 12 && !found; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    await page.goto(`/kalender?ansicht=monat&monat=${month}`);
    await expect(page.getByRole("heading", { level: 1, name: "Kalender" })).toBeVisible();
    found = (await more.count()) > 0;
    // No button this month: then no day may show more than four entries, else the button is missing (the bug this
    // test is for), not the data.
    if (!found) {
      const perDay = await page
        .locator("table td")
        .evaluateAll((cells) =>
          cells.map((c) => c.querySelectorAll(":scope ul > li:not(:has(button))").length),
        );
      expect(
        Math.max(0, ...perDay),
        `a day in ${month} shows more than four entries`,
      ).toBeLessThanOrEqual(4);
    }
  }
  // Data-dependent: the seed may have no day with more than four entries (the Aufgaben layer is hidden). Said in the
  // run's output, not only in the report's annotations.
  const reason =
    "no day with more than four entries in the next 12 months (seed data), every day checked";
  if (!found) console.log(`skipped: ${reason}`);
  test.skip(!found, reason);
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
  // The Monat above had a market in BUSY_MONTH, so its Liste (from the first of that month) has one too.
  const row = page.locator("tr[data-event-row]").first();
  await expect(row).toBeVisible();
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
  // The seed always holds next year's season (see BUSY_MONTH).
  await expect(dot).toBeVisible();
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
  // "Alle Märkte": partly shown → shows all; all shown → hides all.
  const allMarkets = legend.getByRole("button", { name: "Alle Märkte" });
  await expect(allMarkets).toHaveAttribute("aria-pressed", "mixed");
  await allMarkets.click();
  await expect(page).not.toHaveURL(/ohne=/);
  await expect(allMarkets).toHaveAttribute("aria-pressed", "true");
  await expect(grid.locator(`a[data-event-trigger][title*="(${code}),"]`).first()).toBeVisible();
  await allMarkets.click();
  await expect(allMarkets).toHaveAttribute("aria-pressed", "false");
  await expect(grid.locator(`a[data-event-trigger][title*="(${code}),"]`)).toHaveCount(0);
  await allMarkets.click();
  await expect(page).not.toHaveURL(/ohne=/);

  // Print: no sidebar, top bar, toolbar or Ebenen; the sheet has its own title.
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Ebenen" })).toBeHidden();
  await expect(page.getByRole("banner")).toBeHidden();
  await expect(page.getByRole("heading", { name: `Jahresübersicht ${year}` })).toBeVisible();
  await page.emulateMedia({ media: "screen" });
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
  // No start time: say it is all day (an empty "Von" is no longer saved as all-day silently).
  await dialog.getByLabel("Ganztägig").check();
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
  // The contact list opens once the search has focus (simplification blueprint).
  await dialog.getByPlaceholder("Kontakt suchen").click();
  await dialog.getByRole("button", { name: "Neuer Kontakt …" }).click();
  await dialog.getByLabel("Name", { exact: true }).nth(1).fill("Frau E2E-Kontakt");
  await dialog.getByLabel("Telefon").fill("+49 221 1234567");
  await dialog.getByLabel("E-Mail").fill("e2e.kontakt@example.com");
  await dialog.getByLabel("Als Kontakt speichern").uncheck(); // stays on the Besprechung, no Kontakte entry left over
  await dialog.getByLabel("Ganztägig").check();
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
  await page.goto(`/?vorschau=besprechung:${await appointmentId(page, name)}`);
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
