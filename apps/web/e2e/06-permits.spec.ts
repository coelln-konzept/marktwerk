import { expect, type Page, test } from "@playwright/test";
import { permitDrawer, toastUndo } from "./helpers";

/**
 * Genehmigungen: the permit drawer, its steps and undo, the event's Genehmigungen tab and the old Logbuch URL.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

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

test("Permit drawer: opening another permit drops the open edit form (AU12)", async ({ page }) => {
  await page.goto("/genehmigungen?ansicht=liste&zeitraum=alle");
  const rows = page.locator("[data-href*='genehmigung=']");
  const hrefA = (await rows.nth(0).getAttribute("data-href")) as string;
  const hrefB = (await rows.nth(1).getAttribute("data-href")) as string;
  expect(hrefA).not.toBe(hrefB);
  await page.goto(hrefA);
  await page.waitForLoadState("networkidle");
  const drawer = permitDrawer(page);
  const edit = drawer.getByRole("button", { name: "Bearbeiten", exact: true });
  await edit.click();
  const field = drawer.getByLabel("Bezeichnung");
  await field.fill("AU12 Entwurf");

  // B opens in the same drawer (the list stays usable beside it): A's form is gone, B's starts closed.
  await rows.nth(1).click({ position: { x: 12, y: 12 } });
  const idB = new URL(hrefB, "http://localhost").searchParams.get("genehmigung") as string;
  await expect(page).toHaveURL(new RegExp(`genehmigung=${idB}`));
  await expect(field).toHaveCount(0);
  // Opened again, the form holds B's values, not A's draft.
  await edit.click();
  await expect(field).not.toHaveValue("AU12 Entwurf");
  await expect(field).not.toHaveValue("");
});
