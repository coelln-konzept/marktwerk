import { expect, test } from "@playwright/test";
import { isModuleHidden } from "../src/lib/modules";
import { toastUndo } from "./helpers";

/** The global Board shows "noch nicht freigeschaltet" while it is hidden (UX-D7); its view tests wait for it. */
const GLOBAL_BOARD_HIDDEN = "the global Board is hidden (HIDDEN_MODULES.globalBoard, UX-D7)";

/**
 * Tasks: the task drawer, the Board and an event's Checkliste and Verlauf.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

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

test("Board: a card moves to the next column with the keyboard (grip, Space, →, Space) and back with Rückgängig", async ({
  page,
}) => {
  test.skip(isModuleHidden("globalBoard"), GLOBAL_BOARD_HIDDEN);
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
  test.skip(isModuleHidden("globalBoard"), GLOBAL_BOARD_HIDDEN);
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
  test.skip(isModuleHidden("globalBoard"), GLOBAL_BOARD_HIDDEN);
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
  test.skip(isModuleHidden("globalBoard"), GLOBAL_BOARD_HIDDEN);
  await page.goto("/board?ansicht=matrix&zeitraum=alle");
  await expect(
    page.getByRole("table", { name: "Bereitschaft der kommenden Veranstaltungen" }),
  ).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Kernaufgaben der kommenden Veranstaltungen" }),
  ).toHaveCount(0);
});

test("Whole rows open their target: a click beside the market name opens the event Überblick", async ({
  page,
}) => {
  test.skip(isModuleHidden("globalBoard"), GLOBAL_BOARD_HIDDEN);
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

test("Checkliste: Unteraufgabe von … nests a task under another, Aus Hauptaufgabe lösen lifts it out, Rückgängig nests it again", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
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

test("Task drawer: opening another task drops the open editor, so its values never reach that task (AU12)", async ({
  page,
}) => {
  await page.goto("/board?zeitraum=alle");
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
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Aufgabe", exact: true }).click();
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
  await drawer.getByRole("link", { name: `„${title}“`, exact: true }).click();
  await expect(heading).toHaveText(title);
  for (const sub of ["AU12 eins", "AU12 zwei"])
    await expect(drawer.getByRole("link", { name: sub, exact: true })).toBeVisible();
  await expect(drawer.getByText("0/2 erledigt", { exact: true })).toBeVisible();

  // Clean up: delete the throwaway task.
  await drawer.getByRole("button", { name: `„${title}“ löschen` }).click();
  await expect(drawer).toBeHidden();
});
