import { expect, type Page } from "@playwright/test";

/** Helpers used by more than one e2e spec file. */

/** The "Rückgängig" button of a toast (the top bar has its own "Rückgängig: …" button). */
export const toastUndo = (page: Page) =>
  page.getByRole("region", { name: "Hinweise" }).getByRole("button", { name: "Rückgängig" });

/**
 * "Veranstaltung löschen" for a date a test created, so the next run on the same database starts from the same
 * state (TV15). The name is read from the page's "…" menu (a market's date carries the market's name).
 */
export async function deleteEvent(page: Page, eventPath: string) {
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

/** The Genehmigung drawer: a non-modal dialog (`aria-modal="false"`, UX-035) with its own close link. */
export function permitDrawer(page: Page) {
  return page
    .locator('[role="dialog"][aria-modal="false"]')
    .filter({ has: page.getByRole("link", { name: "Genehmigung schließen" }) });
}
