import { expect, type Page, test } from "@playwright/test";

/**
 * AU23: a server action that fails on the way (no connection, a 500) shows an error text in the dialog or form,
 * which stays open with what was typed, instead of an unhandled rejection that leaves it stuck.
 *
 * The browser stays "online" here on purpose: with `context.setOffline(true)` the shell's ConnectionGuard already
 * stops the submit before the action runs (UX-007). Failing only the server-action requests is the case that
 * guard can't catch: a dropped connection or a server error while the browser still thinks it is online.
 */
async function failServerActions(page: Page, how: "abort" | "500") {
  await page.route("**/*", (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !request.headers()["next-action"]) return route.fallback();
    return how === "abort"
      ? route.abort("internetdisconnected")
      : route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" });
  });
}

const NETWORK_TEXT = "Keine Verbindung zum Server. Bitte versuche es noch einmal.";

test("Eckdaten: Speichern without a connection shows the error in the dialog and keeps the input", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(href as string);
  await page.waitForLoadState("networkidle");
  // The Eckdaten panel is folded in; open it, then "Bearbeiten".
  const panel = page.getByRole("region", { name: "Eckdaten" });
  await panel.locator("summary").click();
  await panel.getByRole("button", { name: "Eckdaten bearbeiten" }).click();
  const dialog = page.getByRole("dialog", { name: "Eckdaten bearbeiten" });
  await expect(dialog).toBeVisible();
  // Standpreis/Gebühr are hidden while finance and booking are; a schedule time is always there.
  const until = dialog.getByLabel("bis, Zeile 1");
  await until.fill("17:30");

  await failServerActions(page, "abort");
  await dialog.getByRole("button", { name: "Speichern" }).click();
  // While the event is happening every change is confirmed first.
  const happening = page.getByRole("alertdialog");
  if (await happening.isVisible().catch(() => false))
    await happening.getByRole("button").last().click();

  await expect(dialog.getByRole("alert")).toHaveText(NETWORK_TEXT);
  await expect(dialog).toBeVisible();
  await expect(until).toHaveValue("17:30");
  // The pending state has ended: the person can try again.
  await expect(dialog.getByRole("button", { name: "Speichern" })).toBeEnabled();
});

test("Neue Genehmigung für einen Termin: a 500 on Anlegen shows the error and keeps the input (ADR 0026)", async ({
  page,
}) => {
  await page.goto("/veranstaltungen");
  const href = await page.locator("tbody tr[data-href]").first().getAttribute("data-href");
  await page.goto(`${href}/genehmigungen`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Für diesen Termin anlegen" }).click();
  const dialog = page.getByRole("dialog", { name: "Genehmigung für diesen Termin" });
  const title = `E2E offline ${Date.now()}`;
  await dialog.getByLabel("Bezeichnung").fill(title);

  await failServerActions(page, "500");
  await dialog.getByRole("button", { name: "Anlegen", exact: true }).click();

  await expect(dialog.getByText("Das hat nicht geklappt")).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Bezeichnung")).toHaveValue(title);
  await expect(dialog.getByRole("button", { name: "Anlegen", exact: true })).toBeEnabled();
});

test("Markt planen: Markt anlegen without a connection shows the error and keeps the name", async ({
  page,
}) => {
  const name = `E2E-Offline ${Date.now()}`;
  await page.goto("/veranstaltungen?erzeugen=1&neu=1");
  await page.waitForLoadState("networkidle");
  const plan = page.getByRole("dialog", { name: "Markt planen" });
  await plan.getByLabel("Name", { exact: true }).fill(name);
  await plan.getByLabel("Art", { exact: true }).selectOption({ label: "Flohmarkt" });
  await plan.getByRole("combobox", { name: "Ort", exact: true }).click();
  await page.getByRole("option").first().click();

  await failServerActions(page, "abort");
  await plan.getByRole("button", { name: "Markt anlegen" }).click();

  await expect(plan.getByText(NETWORK_TEXT)).toBeVisible();
  await expect(plan).toBeVisible();
  await expect(plan.getByLabel("Name", { exact: true })).toHaveValue(name);
  await expect(plan.getByRole("button", { name: "Markt anlegen" })).toBeEnabled();
  await expect(page.getByText(new RegExp(`${name} angelegt`))).toHaveCount(0);
});
