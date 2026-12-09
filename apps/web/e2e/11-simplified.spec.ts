import { expect, test } from "@playwright/test";

/**
 * What the simplification blueprint (the version adopted 2026-12-09) adds: the Märkte & Vorlagen split view,
 * Notizen edited on the event's Überblick, and the single date without a market from Markt planen.
 */

test("Märkte & Vorlagen: the list picks a market, its three tabs show its details, checklist and permits", async ({
  page,
}) => {
  await page.goto("/einstellungen/bibliothek");
  const list = page.locator('main a[href*="markt="]');
  await expect(list.nth(1)).toBeVisible();

  // The second market of the list opens on the right, linkable by its URL.
  const second = list.nth(1);
  const name = ((await second.locator("span.block").first().textContent()) ?? "").trim();
  await second.click();
  await expect(page).toHaveURL(/[?&]markt=[0-9a-f-]{36}/);
  await expect(second).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();

  const tabs = page.getByRole("navigation", { name });
  for (const tab of ["Stammdaten & Ort", "Checkliste (Vorlage)", "Genehmigungen"])
    await expect(tabs.getByRole("link", { name: tab })).toBeVisible();

  // Checkliste: the market's own template opens in the editor.
  await tabs.getByRole("link", { name: "Checkliste (Vorlage)" }).click();
  await expect(page).toHaveURL(/[?&]tab=checkliste/);
  await expect(tabs.getByRole("link", { name: "Checkliste (Vorlage)" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const edit = page.getByRole("link", { name: "Vorlage bearbeiten" }).first();
  await expect(edit).toHaveAttribute("href", /^\/vorlagen\/ablauf\/[0-9a-f-]{36}(\?v=\d+)?$/);

  // Genehmigungen: the tab keeps the market selected.
  await tabs.getByRole("link", { name: "Genehmigungen" }).click();
  await expect(page).toHaveURL(/[?&]tab=genehmigungen/);
  await expect(page).toHaveURL(/[?&]markt=[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
});

test("Event Überblick: Notizen are edited in place and kept after a reload", async ({ page }) => {
  await page.goto("/veranstaltungen?saison=alle");
  const href = (await page
    .locator("tbody tr[data-row]")
    .first()
    .getAttribute("data-href")) as string;
  await page.goto(href);
  await page.waitForLoadState("networkidle");

  const field = page.getByLabel("Notizen zur Veranstaltung");
  await expect(field).toBeVisible();
  const before = await field.inputValue();
  const note = `E2E-Notiz ${Date.now()}`;
  const form = page.locator("form").filter({ has: field });
  try {
    await field.fill(note);
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Notizen gespeichert").first()).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Notizen zur Veranstaltung")).toHaveValue(note);
  } finally {
    // Leave the seed as it was.
    await page.getByLabel("Notizen zur Veranstaltung").fill(before);
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Notizen gespeichert").first()).toBeVisible();
  }
});

test("Markt planen: a single date without a market starts from the market list", async ({
  page,
}) => {
  await page.goto("/veranstaltungen?erzeugen=1");
  await page.waitForLoadState("networkidle");
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("link", { name: "Einzeltermin ohne Markt anlegen" }).click();
  await expect(page).toHaveURL(/\/veranstaltungen\/neu$/);
});
