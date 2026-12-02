import { expect, type Page, test } from "@playwright/test";

/**
 * Märkte & Vorlagen: the market page, the Typvorlage and the carry-forward flows (TV10-TV14).
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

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
