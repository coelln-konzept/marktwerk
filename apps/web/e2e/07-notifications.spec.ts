import { expect, test } from "@playwright/test";

/**
 * Benachrichtigungen is folded into the Übersicht (UX-D11, 2026-12-01): the route leads there, nothing links to it,
 * Strg+K has no entry for it. Notifications themselves are still recorded for the daily digest and e-mail (covered
 * by the integration tests of the deadline sweep and the digest).
 * Tests share one seeded database and run in file order (see docs/development/testing.md).
 */

test("Benachrichtigungen: the route and its sub-routes lead to the Übersicht, ?aufgabe= opens the task there", async ({
  page,
}) => {
  await page.goto("/benachrichtigungen");
  await expect(page).toHaveURL(/\/$/);
  // The Übersicht greets by name; its Fällig panel is the one place for what needs attention.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Benachrichtigungen" })).toHaveCount(0);

  await page.goto("/benachrichtigungen/irgendwas?status=zurueckgestellt");
  expect(new URL(page.url()).pathname).toBe("/");

  // An old link to a task in the center opens the same task's drawer on the Übersicht.
  await page.goto("/");
  const href = await page
    .locator("li:has(button[aria-label$='als erledigt markieren']) a[href*='aufgabe=']")
    .first()
    .getAttribute("href");
  const id = new URL(href as string, page.url()).searchParams.get("aufgabe");
  expect(id).toBeTruthy();
  await page.goto(`/benachrichtigungen?aufgabe=${id}`);
  await expect(page).toHaveURL(new RegExp(`^[^?]*/\\?aufgabe=${id}$`));
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Benachrichtigungen: no sidebar entry, no bell, no Übersicht link and no Strg+K entry", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("navigation").getByRole("link", { name: /^Benachrichtigungen/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Benachrichtigungen/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Benachrichtigungen öffnen" })).toHaveCount(0);
  await expect(page.locator('a[href^="/benachrichtigungen"]')).toHaveCount(0);

  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("öffnen");
  const listbox = page.getByRole("listbox");
  // The other "… öffnen" commands are there, so the list has answered.
  await expect(listbox.getByRole("option", { name: /Genehmigungen öffnen/ }).first()).toBeVisible();
  await expect(listbox.getByRole("option", { name: /Benachrichtigungen/ })).toHaveCount(0);
});
