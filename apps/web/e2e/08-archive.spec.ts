import { expect, test } from "@playwright/test";

/**
 * Archiv: past events, the pager, Aktivität, Alte Genehmigungen and Dokumente.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

test("Archiv: past events only, newest first; Als Vorlage speichern opens the prefilled market form", async ({
  page,
}) => {
  // /archiv opens on Dokumente (simplification blueprint); Vergangene Veranstaltungen is one click away.
  await page.goto("/archiv");
  await expect(page).toHaveURL(/\/archiv\/dokumente$/);
  await page.goto("/archiv/veranstaltungen");
  await expect(page.getByRole("heading", { level: 1, name: "Archiv" })).toBeVisible();
  const sections = page.getByRole("group", { name: "Archivbereich" });
  for (const name of ["Dokumente", "Vergangene Veranstaltungen", "Alte Genehmigungen"])
    await expect(sections.getByRole("link", { name })).toBeVisible();
  // Aktivität is no Archiv section; it lives under Einstellungen (2026-12-09).
  await expect(sections.getByRole("link", { name: "Aktivität" })).toHaveCount(0);

  // Only events that are over (the query is covered by an integration test); there are some in the seed.
  await expect(page.getByText(/^\d+ vergangene Veranstaltungen?$/)).toBeVisible();
  await expect(page.locator("tbody tr[data-row]").first()).toBeVisible();

  await page.waitForLoadState("networkidle");
  const save = page.getByRole("link", { name: /als Vorlage speichern$/ }).first();
  const name = ((await save.getAttribute("aria-label")) as string).match(/„(.+)“/)?.[1] as string;
  await save.click();
  const dialog = page.getByRole("dialog", { name: "Als Vorlage speichern" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(name);
  await dialog.getByRole("button", { name: "Abbrechen" }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/vorlage=/);
});

test("Archiv: 50 rows per page with a pager; Aktivität, Alte Genehmigungen and Dokumente render", async ({
  page,
}) => {
  await page.goto("/archiv/veranstaltungen");
  const pager = page.getByRole("navigation", { name: "Seiten" });
  await expect(page.locator("tbody tr[data-row]")).toHaveCount(50);
  await expect(pager.getByText(/^1–50 von \d+$/)).toBeVisible();
  await pager.getByRole("link", { name: "Nächste Seite" }).click();
  await expect(page).toHaveURL(/seite=2/);
  await expect(pager.getByRole("link", { name: "Seite 2" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Old links land on Einstellungen › Aktivität, its tab marked.
  await page.goto("/archiv/aktivitaet");
  await expect(page).toHaveURL(/\/einstellungen\/aktivitaet$/);
  await expect(
    page
      .getByRole("navigation", { name: "Bereiche der Einstellungen" })
      .getByRole("link", { name: "Aktivität" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("columnheader", { name: "Änderung" })).toBeVisible();
  await page.waitForLoadState("networkidle"); // the select submits on change once hydrated
  await page.getByLabel("Bereich", { exact: true }).selectOption("permit");
  await expect(page).toHaveURL(/bereich=permit/);

  await page.goto("/archiv/genehmigungen");
  const row = page.locator("tbody tr[data-row]").first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/genehmigung=/);

  await page.goto("/archiv/dokumente");
  // The search covers file, owner (event, Markt, Ort …) and description; Art, Markt and Jahr narrow it.
  await expect(page.getByLabel("Suche", { exact: true })).toHaveAttribute(
    "placeholder",
    "Datei, Markt, Ort …",
  );
  await expect(page.getByLabel("Art", { exact: true })).toBeVisible();
});
