import { expect, test } from "@playwright/test";

/**
 * Stammdaten: the Ort page and Kontakte.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

test("Ort page: address first, then events and markets above the zones; Alle Veranstaltungen opens the filtered list", async ({
  page,
}) => {
  await page.goto("/orte");
  await page.locator("tbody tr[data-href]").first().click();
  await expect(page).toHaveURL(
    /\/orte\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );
  const address = page.getByRole("heading", { name: "Adresse & Zufahrt" });
  const owner = page.getByRole("heading", { name: "Eigentümer & Ansprechpartner" });
  const events = page.getByRole("heading", { name: /^Veranstaltungen an diesem Ort/ });
  const markets = page.getByRole("heading", { name: /^Märkte an diesem Ort/ });
  const zones = page.getByRole("heading", { name: "Zonen & Reihen" });
  await expect(address).toBeVisible();
  await expect(owner).toBeVisible();
  await expect(events).toBeVisible();
  await expect(markets).toBeVisible();
  await expect(zones).toBeVisible();
  const y = async (l: typeof address) => (await l.boundingBox())?.y ?? Number.NaN;
  // Address and Eigentümer come first (UX-016), then events and markets, all above the zones.
  expect(await y(address)).toBeLessThan(await y(events));
  expect(await y(owner)).toBeLessThan(await y(events));
  expect(await y(events)).toBeLessThan(await y(zones));
  expect(await y(markets)).toBeLessThan(await y(zones));
  await page.getByRole("link", { name: "Alle Veranstaltungen" }).click();
  await expect(page).toHaveURL(
    /\/veranstaltungen\?ort=[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}&status=alle/,
  );
});

test("Kontakte: a click anywhere in a row opens its Vorschau; only the phone and mail icons call or write", async ({
  page,
}) => {
  await page.goto("/kontakte");
  const row = page
    .locator("tbody tr[data-row]")
    .filter({ has: page.locator('a[href^="tel:"]') })
    .first();
  await expect(row).toBeVisible();
  const name = (await row.getByRole("link").first().innerText()).trim();

  // Calling is the icon button; the number beside it is plain text, so a click on it opens the contact (UT-18).
  await expect(row.getByRole("link", { name: `Anrufen: ${name}` })).toHaveAttribute(
    "href",
    /^tel:/,
  );
  await expect(row.locator('td a[href^="tel:"]')).toHaveCount(1);
  await row.locator("td").nth(3).locator(".tabular").click();
  const vorschau = page.getByRole("dialog", { name });
  await expect(vorschau).toBeVisible();
  await expect(page).toHaveURL(/[?&]vorschau=/);
  await page.keyboard.press("Escape");
  await expect(vorschau).toBeHidden();

  // A cell without any link (Ort) opens it, too, and so does Enter on the focused row.
  await row.locator("td").nth(5).click();
  await expect(vorschau).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(vorschau).toBeHidden();
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(vorschau).toBeVisible();
});
