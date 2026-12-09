import { expect, test } from "@playwright/test";
import { deleteEvent, permitDrawer, toastUndo } from "./helpers";

/**
 * Veranstaltungen: the list, the event page, Markt planen, Saison planen, Löschen and Verschieben.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

test("Event page: Team tab (staffPlanning), no Geld tab, Dokumente and Verlauf are tabs, no Mehr menu", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const first = page.locator("tbody tr[data-row]").first();
  const href = (await first.getAttribute("data-href")) as string;
  await page.goto(href);
  const tabs = page.getByRole("navigation", { name: "Bereiche der Veranstaltung" });
  await expect(tabs.getByRole("link", { name: "Checkliste" })).toBeVisible();
  // Team (staffing of the event) is back with `staffPlanning` on this branch; Geld stays hidden with finance.
  await expect(tabs.getByRole("link", { name: /^Team/ })).toBeVisible();
  await expect(tabs.getByRole("link", { name: /^Geld/ })).toHaveCount(0);
  // Flat tabs (simplification blueprint): Dokumente (UX-039) and Verlauf are tabs, Notizen live on the Überblick.
  await expect(tabs.getByRole("link", { name: /^Dokumente/ })).toBeVisible();
  await expect(tabs.getByRole("link", { name: /^Verlauf/ })).toBeVisible();
  await expect(tabs.getByRole("link", { name: /^Notizen/ })).toHaveCount(0);
  await expect(tabs.getByRole("button", { name: /^Mehr/ })).toHaveCount(0);

  // A direct visit to the hidden Geld tab shows the "noch nicht freigeschaltet" page; the Team tab opens.
  await page.goto(`${href}/geld`);
  await expect(page.getByText("Noch nicht freigeschaltet", { exact: true })).toBeVisible();
  await page.goto(`${href}/team`);
  await expect(page).toHaveURL(new RegExp(`${href}/team$`));
  await expect(page.getByText("Noch nicht freigeschaltet", { exact: true })).toHaveCount(0);
});

test("Event page: Notizen are edited on the Überblick, Verlauf opens on its own URL", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?saison=alle");
  const href = (await page
    .locator("tbody tr[data-row]")
    .first()
    .getAttribute("data-href")) as string;
  await page.goto(href);
  await expect(page.getByRole("region", { name: "Notizen" })).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Bereiche der Veranstaltung" });
  await tabs.getByRole("link", { name: /^Verlauf/ }).click();
  await expect(page).toHaveURL(new RegExp(`${href}/verlauf$`));
  await expect(tabs.getByRole("link", { name: /^Verlauf/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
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
    .click();
  // Picking the market goes on to the dates by itself (simplification blueprint).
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

test("Markt planen: Shift-click from a Saturday to a later Sunday picks every weekend in between (AU25)", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?erzeugen=1");
  await page.waitForLoadState("networkidle");
  const sheet = page.getByRole("dialog");
  await sheet
    .getByRole("radio", { name: /Flohmarkt/ })
    .first()
    .click();
  // Picking the market goes on to the dates by itself (simplification blueprint).
  await sheet.getByRole("button", { name: "Einzeln anklicken" }).click();
  const clear = sheet.getByRole("button", { name: "Alle abwählen" });
  if (await clear.isVisible()) await clear.click();
  await expect(sheet.getByText("Noch keine Termine gewählt")).toBeVisible();

  // A Saturday in the shown months, then (Shift) the Sunday two weeks after it.
  const day = (iso: string) => sheet.locator(`button[data-day='${iso}']`);
  const plus = (iso: string, days: number) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const saturdays = sheet.locator("button[data-day][aria-label^='Sa ']:not([disabled])");
  const saturday = (await saturdays.nth(1).getAttribute("data-day")) as string;
  const sunday = plus(saturday, 15);
  await day(saturday).click();
  await day(sunday).click({ modifiers: ["Shift"] });
  for (const picked of [saturday, plus(saturday, 1), plus(saturday, 7), plus(saturday, 8), sunday])
    await expect(day(picked)).toHaveAttribute("aria-pressed", "true");
  // Only weekends: the Friday and Monday in between stay unpicked.
  await expect(day(plus(saturday, 6))).toHaveAttribute("aria-pressed", "false");
  await expect(day(plus(saturday, 9))).toHaveAttribute("aria-pressed", "false");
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
    .click();
  // Picking the market goes on to the dates by itself, in "Einzeln anklicken" (simplification blueprint);
  // the rhythm's proposal is under "Regel".
  await sheet
    .getByRole("group", { name: "Auswahl" })
    .getByRole("button", { name: "Regel" })
    .click();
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
  // Saison planen starts from Märkte & Vorlagen (simplification blueprint).
  await page.goto("/einstellungen/bibliothek");
  await page.getByRole("link", { name: "Saison planen" }).click();
  await expect(page).toHaveURL(/\/veranstaltungen\/saison-planen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Saison planen" })).toBeVisible();
  await page.getByLabel("Saison", { exact: true }).selectOption(String(season));
  await expect(page).toHaveURL(new RegExp(`ziel=${season}`));
  const planUrl = page.url(); // with the source season the page picked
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
  const created = page.locator("tr[data-event-row]").filter({ hasText: name }).first();
  await expect(created).toBeVisible();

  // Leave the data as found (TV15): the date goes again, so the next run proposes it again.
  const href = (await created
    .locator("a[href^='/veranstaltungen/']:not([data-event-trigger])")
    .getAttribute("href")) as string;
  await deleteEvent(page, href);
  await page.goto(planUrl);
  await expect(market.locator(`tr[data-season-date='${date}']`)).toHaveCount(1);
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

  // J with nothing focused starts at the first row also while the (non-modal) Vorschau is open (AU25).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("j");
  await expect(first).toBeFocused();
  await expect(vorschau).toBeVisible();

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

test("Veranstaltung löschen: the button stays disabled until the exact name is typed; a throwaway event is gone afterwards", async ({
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
  // A date's own permits go with it; the Markt's season permits stay (ADR 0026: they get "Termine geändert").
  await expect(dialog).toContainText("Die übrigen Genehmigungen");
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
});

test("Verschieben: a week later, the preview names the new „Antrag bis“ of the date's own permit; Rückgängig restores it (UX-D3, ADR 0026)", async ({
  page,
}) => {
  // A seeded Altstadt date: its Markt gives every date its own Halteverbot permit (21 days ahead, open).
  await page.goto("/veranstaltungen");
  const href = (await page
    .locator("tbody tr[data-href]")
    .filter({ has: page.getByText("Altstadt", { exact: true }) })
    .filter({ hasText: "Antikmarkt" })
    .first()
    .getAttribute("data-href")) as string;
  expect(href).toBeTruthy();

  /** "Antrag / Bestellung bis" of the date's Halteverbot permit, as dd.mm.yyyy. */
  const applyBy = async () => {
    await page.goto(`${href}/genehmigungen`);
    await page
      .getByRole("link", { name: /^Halteverbot/ })
      .first()
      .click();
    const drawer = permitDrawer(page);
    const dd = drawer
      .locator("dt", { hasText: "Antrag / Bestellung bis" })
      .locator("xpath=following-sibling::dd[1]");
    const text = (await dd.textContent()) ?? "";
    return text.match(/\d{2}\.\d{2}\.\d{4}/)?.[0] ?? "";
  };
  const plusWeek = (iso: string) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7);
    return d.toISOString().slice(0, 10);
  };
  const deDate = (iso: string) => iso.split("-").reverse().join(".");
  const isoOf = (de: string) => de.split(".").reverse().join("-");
  /** Opens "Verschieben" and returns the dialog with its first day as it was. */
  const openMove = async () => {
    await page.goto(href);
    await page.getByRole("button", { name: /^Weitere Aktionen für/ }).click();
    await page.getByRole("menuitem", { name: "Verschieben" }).click();
    const dialog = page.getByRole("dialog", { name: "Veranstaltung verschieben" });
    const day = dialog.getByLabel("Neuer erster Tag");
    return { dialog, day, from: await day.inputValue() };
  };

  const before = await applyBy();
  expect(before).not.toBe("");
  const after = deDate(plusWeek(isoOf(before)));

  const first = await openMove();
  try {
    await first.day.fill(plusWeek(first.from));
    const moving = first.dialog.locator("[data-permits-moving]");
    await expect(moving).toContainText(
      /„Antrag bis“ (von \d+ Genehmigungen )?verschiebt sich mit:/,
    );
    await expect(moving).toContainText("Halteverbot");
    await expect(moving).toContainText(after);
    await first.dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
    await expect(page.getByText(/\d+ „Antrag bis“ verschoben/)).toBeVisible();
    await toastUndo(page).click();
    await expect(page.getByRole("region", { name: "Hinweise" })).toContainText(
      "Rückgängig gemacht",
    );
    expect(await applyBy()).toBe(before);

    // Moved again, without undo: the permit's "Antrag bis" follows.
    const again = await openMove();
    await again.day.fill(plusWeek(first.from));
    await expect(again.dialog.locator("[data-permits-moving]")).toBeVisible();
    await again.dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
    await expect(page.getByText(/\d+ „Antrag bis“ verschoben/)).toBeVisible();
    expect(await applyBy()).toBe(after);
  } finally {
    // Back to the seeded day, so later tests see the seed.
    const back = await openMove();
    if (back.from !== first.from) {
      await back.day.fill(first.from);
      await back.dialog.getByRole("button", { name: "Verschieben", exact: true }).click();
      await expect(page.getByText(/verschoben/).first()).toBeVisible();
    } else await page.keyboard.press("Escape");
  }
});
