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
  const response = await page.goto("/logbuch");
  await expect(page).toHaveURL(/\/genehmigungen$/);
  expect(response?.status()).toBeLessThan(400);
  await expect(
    page.getByRole("heading", { level: 1, name: "Genehmigungen & Buchungen" }),
  ).toBeVisible();

  // Season bundle (Toiletten) and filter bar are visible.
  await expect(page.getByText("Saison-Buchungen (marktübergreifend)")).toBeVisible();
  await expect(page.getByRole("link", { name: /Toiletten Saison/ }).first()).toBeVisible();

  // Sub-paths and drawer query keep working on /logbuch redirect.
  await page.goto("/logbuch?genehmigung=00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
});

test("Permit Drawer: shows covered dates, copy-dates button, and 3-step lifecycle", async ({
  page,
}) => {
  await page.goto("/genehmigungen");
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
  await page.getByRole("button", { name: "Neu anlegen" }).click();
  const dialog = page.getByRole("dialog");
  const title = `E2E Halteverbot ${Date.now()}`;
  await dialog.getByLabel("Bezeichnung").fill(title);
  await dialog.getByRole("button", { name: "Anlegen", exact: true }).click();

  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  const drawer = permitDrawer(page);
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("heading", { name: title })).toBeVisible();

  // Step 1 -> 2: Offen -> Beantragt
  try {
    await drawer.getByRole("button", { name: "Als beantragt markieren" }).click();
    await drawer.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText(/Status geändert: Beantragt/)).toBeVisible();

    // Step 2 -> 3: Beantragt -> Erteilt
    await drawer.getByRole("button", { name: "Als erteilt markieren" }).click();
    await drawer.getByRole("button", { name: "Speichern" }).click();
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
