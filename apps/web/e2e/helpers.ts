import type { Page } from "@playwright/test";

/** Helpers used by more than one e2e spec file. */

/** The "Rückgängig" button of a toast (the top bar has its own "Rückgängig: …" button). */
export const toastUndo = (page: Page) =>
  page.getByRole("region", { name: "Hinweise" }).getByRole("button", { name: "Rückgängig" });

/** The Genehmigung drawer: a non-modal dialog (`aria-modal="false"`, UX-035) with its own close link. */
export function permitDrawer(page: Page) {
  return page
    .locator('[role="dialog"][aria-modal="false"]')
    .filter({ has: page.getByRole("link", { name: "Genehmigung schließen" }) });
}
