import { expect, test } from "@playwright/test";
import { toastUndo } from "./helpers";

/**
 * Benachrichtigungen: filters, Erledigt and Zurückstellen with undo, J/K.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

test("Benachrichtigungen: no bell, the page stays; filters, Erledigt and Zurückstellen with undo, J/K", async ({
  page,
}) => {
  // Needs the seeded database after one deadline sweep (docs/development/testing.md).
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // No sidebar entry and no bell (user test 2026-11); the page is still reachable by URL and Strg+K.
  await expect(
    page.getByRole("navigation").getByRole("link", { name: /^Benachrichtigungen/ }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Benachrichtigungen/ })).toHaveCount(0);

  await page.goto("/benachrichtigungen");
  await expect(page.getByRole("heading", { level: 1, name: "Benachrichtigungen" })).toBeVisible();

  const status = page.getByRole("group", { name: "Status" });
  const open = async () => Number(/Offen (\d+)/.exec(await status.innerText())?.[1]);
  const before = await open();
  expect(before).toBeGreaterThan(0);

  // Filters live in the URL: Art, Sortierung.
  const art = page.getByRole("group", { name: "Art" });
  await art.getByRole("link", { name: /^Aufgaben/ }).click();
  await expect(page).toHaveURL(/art=tasks/);
  await art.getByRole("link", { name: /^Alle/ }).click();
  await expect(page).not.toHaveURL(/art=/);
  await page
    .getByRole("group", { name: "Sortierung" })
    .getByRole("link", { name: "Neueste" })
    .click();
  await expect(page).toHaveURL(/sortierung=newest/);
  await page
    .getByRole("group", { name: "Sortierung" })
    .getByRole("link", { name: "Dringlichkeit" })
    .click();
  await expect(page).not.toHaveURL(/sortierung=/);

  // J/K and Enter on rows.
  const rows = page.locator("li[data-row]");
  await rows.first().focus();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(rows.first()).toBeFocused();

  const confirm = page.getByRole("dialog", { name: "Aufgabe erledigt?" });
  const refused = page.getByRole("alert").filter({ hasText: "kann noch nicht erledigt werden" });

  // A task with open subtasks can't be done yet (ADR 0021): Erledigt asks nothing it would then refuse, it
  // opens the task's drawer in place with a hint that says how many are open (R29); nothing changes.
  const first = page.locator("li[data-row][data-task]").first();
  const openSubtasks = Number((await first.getAttribute("data-open-subtasks")) ?? 0);
  if (openSubtasks > 0) {
    const id = await first.getAttribute("data-task");
    const title = (await first.getAttribute("aria-label")) ?? "";
    await first.getByRole("button", { name: "Erledigt", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/benachrichtigungen\\?(.*&)?aufgabe=${id}`));
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Hinweise" })
        .getByText(
          `„${title}“ kann noch nicht erledigt werden: ${openSubtasks} offene Unteraufgabe`,
        ),
    ).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(refused).toHaveCount(0);
    expect(await open()).toBe(before);
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/aufgabe=/);
  }

  // Erledigt on any other task asks nothing (UX-D1): the task is done at once (own undo toast), and the row
  // stays, crossed out, with an inline "Rückgängig" in the button's place. Only other missing evidence
  // (photo, attachment) can still refuse it: a red toast says so and nothing changes. The seed may hold no
  // such task notification; then this part has nothing to check.
  const task = page.locator("li[data-row][data-task]:not([data-open-subtasks])").first();
  if ((await task.count()) > 0) {
    const title = (await task.getAttribute("aria-label")) ?? "";
    const id = (await task.getAttribute("data-task")) ?? "";
    const row = page.locator(`li[data-row][data-task="${id}"]`);
    const inlineUndo = row.getByRole("button", {
      name: `Erledigen von „${title}“ rückgängig machen`,
    });
    await row.getByRole("button", { name: "Erledigt", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(inlineUndo.or(refused).first()).toBeVisible();
    if (await refused.first().isVisible()) {
      await expect(refused.first()).not.toContainText("Unteraufgabe");
      expect(await open()).toBe(before);
      await refused.first().getByRole("button", { name: "Hinweis schließen" }).click();
    } else {
      await expect(toastUndo(page)).toBeVisible();
      await expect(row.getByRole("link", { name: title })).toHaveCSS(
        "text-decoration-line",
        "line-through",
      );
      // The inline Rückgängig takes it back: the row is open again, the count never moved.
      await inlineUndo.click();
      await expect(row.getByRole("button", { name: "Erledigt", exact: true })).toBeVisible();
      await expect(inlineUndo).toHaveCount(0);
      expect(await open()).toBe(before);
      // Ticked again and left alone, the row goes once the undo window has passed; Strg+Z still undoes it.
      await row.getByRole("button", { name: "Erledigt", exact: true }).click();
      await expect(inlineUndo).toBeVisible();
      await page.mouse.move(0, 0);
      await page.locator("main h1").first().click();
      await expect.poll(open, { timeout: 30_000 }).toBe(before - 1);
      await expect(row).toHaveCount(0);
      await page.keyboard.press("Control+z");
      await expect.poll(open).toBe(before);
    }
  }

  // Zurückstellen (in the "…" menu) with a preset moves it to "Zurückgestellt"; undo brings it back.
  await rows
    .first()
    .getByRole("button", { name: /^Weitere Aktionen/ })
    .click();
  await page.getByRole("menuitem", { name: /^Morgen/ }).click();
  await expect(page.getByText(/zurückgestellt bis/).first()).toBeVisible();
  await expect.poll(open).toBe(before - 1);
  await expect(status).toContainText(/Zurückgestellt 1/);
  await toastUndo(page).click();
  await expect.poll(open).toBe(before);

  // The tab "Zurückgestellt" shows the empty state when nothing is snoozed.
  await status.getByRole("link", { name: /^Zurückgestellt/ }).click();
  await expect(page.getByText("Nichts zurückgestellt.")).toBeVisible();
});
