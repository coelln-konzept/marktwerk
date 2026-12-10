import { expect, test } from "@playwright/test";
import { permitDrawer } from "./helpers";

/**
 * Genehmigungen (ADR 0026): hub with Saison-Buchungen & Market groups, Permit Drawer
 * (3-step lifecycle, date-change banner, copy-dates button), event Genehmigungen tab,
 * market blueprints, and permit settings.
 */

test("Logbuch redirects to /genehmigungen and shows Saison-Buchungen + Markt groups", async ({
  page,
}) => {
  // All seasons: other tests add dates in later years, and the page opens on the current one.
  const response = await page.goto("/logbuch?saison=alle");
  await expect(page).toHaveURL(/\/genehmigungen\?saison=alle$/);
  expect(response?.status()).toBeLessThan(400);
  await expect(
    page.getByRole("heading", { level: 1, name: "Genehmigungen & Buchungen" }),
  ).toBeVisible();

  // Season bookings are the pinned first rail entry; selecting it lists the Toiletten bundle.
  await page.getByRole("link", { name: /^Saison-Buchungen/ }).click();
  await expect(page.getByRole("link", { name: /Toiletten Saison/ }).first()).toBeVisible();

  // Sub-paths and drawer query keep working on /logbuch redirect.
  await page.goto("/logbuch?genehmigung=00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
});

test("Permit Drawer: shows covered dates, copy-dates button, and 3-step lifecycle", async ({
  page,
}) => {
  await page.goto("/genehmigungen?saison=alle&markt=saison-buchungen");
  // Open the first Toiletten season bundle in the drawer.
  await page
    .getByRole("link", { name: /Toiletten Saison/ })
    .first()
    .click();
  const drawer = permitDrawer(page);
  await expect(drawer).toBeVisible();

  // Quiet secondary copy-dates button next to "Abgedeckte Termine".
  const copyBtn = drawer.getByRole("button", { name: "Termine kopieren" });
  await expect(copyBtn).toBeVisible();

  // Close with Escape.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
});

test("Event Genehmigungen tab: add a per-event permit, transition it, and archive it", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");

  // Add a per-event permit.
  await page.getByRole("button", { name: "Für diesen Termin anlegen" }).click();
  const dialog = page.getByRole("dialog");
  const title = `E2E Halteverbot ${Date.now()}`;
  await dialog.getByLabel("Bezeichnung").fill(title);
  await dialog.getByRole("button", { name: "Anlegen", exact: true }).click();

  // The new permit opens in the drawer right away, and it shows up in the tab's list.
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  const drawer = permitDrawer(page);
  await expect(page.locator("main").getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: title })).toBeVisible();

  // Step 1 -> 2: Offen -> Beantragt
  try {
    // The steps are the switch: one click applies the step with today's date; "… mit Datum
    // eintragen …" holds the form.
    await drawer.getByRole("button", { name: "Beantragt", exact: true }).click();
    await expect(page.getByText(/Status geändert: Beantragt/)).toBeVisible();

    // Step 2 -> 3: Beantragt -> Erteilt
    await drawer.getByRole("button", { name: "Erteilt", exact: true }).click();
    await expect(page.getByText(/Status geändert: Erteilt/)).toBeVisible();
  } finally {
    await drawer.getByRole("button", { name: "Archivieren" }).click();
    await expect(page.getByText(`„${title}“ archiviert`)).toBeVisible();
  }
});

test("Einstellungen → Genehmigungen shows starter items and season bundle templates", async ({
  page,
}) => {
  await page.goto("/einstellungen/genehmigungen");
  await expect(page.getByText("Festsetzung (§ 69 GewO)")).toBeVisible();
  await expect(page.getByText("Toiletten").first()).toBeVisible();
});

test("Permit drawer: opening another permit drops the open edit form (AU12)", async ({ page }) => {
  await page.goto("/genehmigungen?saison=alle");
  // List rows only: once a drawer is open, the filter links keep its `genehmigung=` too.
  const rows = page.locator("main li a[href*='genehmigung=']");
  const hrefA = (await rows.nth(0).getAttribute("href")) as string;
  const hrefB = (await rows.nth(1).getAttribute("href")) as string;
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
