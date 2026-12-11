import { expect, test } from "@playwright/test";
import { toastUndo } from "./helpers";

/**
 * Tasks: the task drawer, the Board and an event's Checkliste and Verlauf.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

test("Task drawer: Erledigt and Wartet are buttons, no status menu", async ({ page }) => {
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
  // No status menu in the drawer (simplification blueprint): Erledigt and Wartet are the ways to change it.
  await expect(drawer.getByRole("button", { name: /^Status ändern/ })).toHaveCount(0);
  // The carried-over count and the origin are not shown; the footer hint is gone.
  await expect(drawer.getByText("übertragen")).toHaveCount(0);
  await expect(drawer.getByText("Herkunft")).toHaveCount(0);
  await expect(drawer.getByText("lässt sich als Link weitergeben")).toHaveCount(0);
});

test("Retired global /board redirects to Übersicht", async ({ page }) => {
  await page.goto("/board");
  await expect(page).toHaveURL(/\/$/);
});

test("Event Checkliste: every task by phase, one line each; ticked rows stay crossed out and untick", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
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

test('Checkliste row menu: "Unteraufgabe von …" nests without dragging, "Aus Hauptaufgabe lösen" lifts out, both undoable (SIM5)', async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  // Two throwaway tasks of the same event (no date, so they sit together under "Ohne Datum").
  const stamp = Date.now();
  const parent = `E2E Haupt ${stamp}`;
  const child = `E2E Unter ${stamp}`;
  for (const title of [parent, child]) {
    await page.goto(`${href}/board`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /^Aufgabe(\s*C)?$/ }).click();
    const create = page.getByRole("dialog", { name: "Neue Aufgabe" });
    await create.getByLabel("Titel").fill(title);
    await create.getByRole("button", { name: "Aufgabe anlegen" }).click();
    await expect(page).toHaveURL(/[?&]aufgabe=/);
  }
  await page.goto(`${href}/board`);
  await page.waitForLoadState("networkidle");
  const toasts = page.getByRole("region", { name: "Hinweise" });
  const row = (title: string) =>
    page
      .locator("li[data-row]")
      .filter({ has: page.getByRole("link", { name: title, exact: true }) });
  const openMenu = async (title: string) => {
    await row(title)
      .getByRole("button", { name: `Aktionen für „${title}“` })
      .click();
    return page.getByRole("menu");
  };

  // The row menu has the drawer's status choices (Wartet, Erledigt), no status submenu.
  let menu = await openMenu(child);
  await expect(menu.getByRole("menuitem", { name: "Wartet …" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Status/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Aus Hauptaufgabe lösen" })).toHaveCount(0);

  // Unteraufgabe von … → pick the parent: nested, with the undo toast.
  await menu.getByRole("menuitem", { name: "Unteraufgabe von …" }).click();
  const picker = page.getByRole("dialog", { name: "Unteraufgabe von …" });
  await picker.getByRole("button", { name: parent, exact: true }).click();
  await expect(toasts.getByText(`„${child}“ ist jetzt Unteraufgabe von „${parent}“`)).toBeVisible();
  await expect(row(child)).toHaveAttribute("data-subtask-of", /.+/);

  // Aus Hauptaufgabe lösen: on top again; Rückgängig nests it back.
  menu = await openMenu(child);
  await menu.getByRole("menuitem", { name: "Aus Hauptaufgabe lösen" }).click();
  const lifted = toasts.locator("div.pointer-events-auto", {
    hasText: `„${child}“ aus „${parent}“ gelöst`,
  });
  await expect(lifted).toBeVisible();
  await expect(row(child)).not.toHaveAttribute("data-subtask-of", /.+/);
  await lifted.getByRole("button", { name: "Rückgängig" }).click();
  await expect(row(child)).toHaveAttribute("data-subtask-of", /.+/);

  // Clean up: deleting the parent deletes its open subtask with it.
  await row(parent).getByRole("link", { name: parent, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: parent });
  await drawer.getByRole("button", { name: `„${parent}“ löschen` }).click();
  await expect(drawer).toBeHidden();
});

test("Task drawer: Erledigt is a toggle, pressed while done; a second click reopens", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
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
  await page.goto("/veranstaltungen");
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

test('Task drawer: subtasks are added with Enter, ticked off, and "Hauptaufgabe auch erledigen?" completes the parent', async ({
  page,
}) => {
  // A fresh task (no subtasks yet), created from an event's Checkliste; it opens in the event's drawer.
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  await page.waitForLoadState("networkidle"); // hydrated, so the button reacts
  await page.getByRole("button", { name: /^Aufgabe(\s*C)?$/ }).click();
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
  await expect(drawer.getByRole("button", { name: `„${title}“ wieder öffnen` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Clean up: delete the throwaway task.
  await drawer.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(drawer).toBeHidden();
});

test("Task drawer: a contact is picked, called from the drawer, removed and put back with Rückgängig", async ({
  page,
}) => {
  // A fresh task of an event's Checkliste.
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Aufgabe(\s*C)?$/ }).click();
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

test("Task drawer: opening another task drops the open editor, so its values never reach that task (AU12)", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  const rows = page.locator("li[data-row]");
  const titleA = ((await rows.nth(0).locator("a").first().textContent()) ?? "").trim();
  const titleB = ((await rows.nth(1).locator("a").first().textContent()) ?? "").trim();
  expect(titleA).not.toBe(titleB);
  await page.waitForLoadState("networkidle");

  await rows.nth(0).locator("a").first().click();
  const drawer = page.getByRole("dialog");
  const heading = drawer.getByRole("heading", { level: 2 });
  await expect(heading).toHaveText(titleA);
  const edit = drawer.getByRole("button", { name: "Titel und Beschreibung bearbeiten" });
  await edit.click();
  const titleField = heading.locator("input");
  await titleField.fill("AU12 Entwurf");

  // B opens in the same drawer: its own title, the editor closed (nothing of A's draft is left to save).
  await rows.nth(1).locator("a").first().click();
  await expect(heading).toHaveText(titleB);
  await expect(titleField).toHaveCount(0);
  await expect(edit).toBeVisible();
  // Opened for B, the editor holds B's title.
  await edit.click();
  await expect(titleField).toHaveValue(titleB);
  await page.keyboard.press("Escape");

  // Neither task took the draft.
  await expect(rows.getByText("AU12 Entwurf")).toHaveCount(0);
});

test("Task drawer: subtasks typed in quick succession are all saved while another task opens in the drawer (AU12)", async ({
  page,
}) => {
  // A throwaway task, as in the subtask test above.
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/board`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: /^Aufgabe(\s*C)?$/ }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  const title = `E2E AU12 ${Date.now()}`;
  await dialog.getByLabel("Titel").fill(title);
  await dialog.getByRole("button", { name: "Aufgabe anlegen" }).click();
  await expect(page).toHaveURL(/[?&]aufgabe=/);
  await page.waitForLoadState("networkidle");
  const drawer = page.getByRole("dialog");
  const heading = drawer.getByRole("heading", { level: 2 });
  await expect(heading).toHaveText(title);

  // Two Enters in a row, then straight into the first subtask (same drawer) and back to the parent.
  const add = drawer.getByRole("textbox", { name: "Unteraufgabe hinzufügen" });
  await add.fill("AU12 eins");
  await add.press("Enter");
  await add.fill("AU12 zwei");
  await add.press("Enter");
  await drawer.getByRole("link", { name: "AU12 eins", exact: true }).click();
  await expect(heading).toHaveText("AU12 eins");
  // The subtask's own drawer starts clean: no draft, no queued rows of its parent.
  await expect(drawer.getByText("AU12 zwei")).toHaveCount(0);
  // "← Zurück zur Hauptaufgabe: <title>" (audit pass).
  await drawer.getByRole("link", { name: title, exact: true }).click();
  await expect(heading).toHaveText(title);
  for (const sub of ["AU12 eins", "AU12 zwei"])
    await expect(drawer.getByRole("link", { name: sub, exact: true })).toBeVisible();
  await expect(drawer.getByText("0/2 erledigt", { exact: true })).toBeVisible();

  // Clean up: delete the throwaway task.
  await drawer.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(drawer).toBeHidden();
});
