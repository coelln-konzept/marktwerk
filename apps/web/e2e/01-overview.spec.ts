import { expect, test } from "@playwright/test";
import { permitDrawer, toastUndo } from "./helpers";

/**
 * Übersicht: the main panel, the weekend box, Genehmigungen, past markets and the tick with its inline undo.
 * Split out of the former smoke.spec.ts; tests share one seeded database and run in file order (see
 * docs/development/testing.md).
 */

test("Übersicht loads after login", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Hauptnavigation" }).first()).toBeVisible();
});

test('Übersicht: the main panel (Überfällig, Heute, Nächste Tage) left, the weekend box right with its link, Genehmigungen last, no "Diese Woche"; "+ N weitere" opens in place; no KPI or season strip', async ({
  page,
}) => {
  await page.goto("/");
  const due = page.getByRole("heading", { level: 2, name: "Heute & nächste Tage" });
  const weekend = page.getByRole("heading", { level: 2, name: "Dieses Wochenende" });
  const permits = page.getByRole("heading", { level: 2, name: "Genehmigungen", exact: true });
  for (const heading of [due, weekend, permits]) await expect(heading).toBeVisible();
  const [dueBox, weekendBox, permitsBox] = await Promise.all(
    [due, weekend, permits].map((h) => h.boundingBox()),
  );
  // Desktop: the main panel left, the weekend box right, their headings on one line (decision 2026-11-13).
  expect(dueBox?.x ?? 0).toBeLessThan(weekendBox?.x ?? 0);
  expect(Math.abs((weekendBox?.y ?? 0) - (dueBox?.y ?? 0))).toBeLessThan(24);

  // The headings sit above their cards (option C): each section is named by its h2, the card follows it.
  const main = page.getByRole("region", { name: "Heute & nächste Tage" });
  const box = page.getByRole("region", { name: "Dieses Wochenende" });

  // The main panel holds the groups Überfällig, Heute and Nächste Tage (the former "Diese Woche"), in
  // that order; each band names its count. The seed always has overdue and today's items; Nächste Tage only
  // when something falls due in the next 7 days (not in December, between the seasons).
  const bandNamed = (name: string) =>
    main.getByRole("heading", { level: 3, name: new RegExp(`^${name}\\s*\\d+$`) });
  const bands = [bandNamed("Überfällig"), bandNamed("Heute")];
  if ((await bandNamed("Nächste Tage").count()) > 0) bands.push(bandNamed("Nächste Tage"));
  let above = 0;
  for (const band of bands) {
    await expect(band).toBeVisible();
    const y = (await band.boundingBox())?.y ?? 0;
    expect(y).toBeGreaterThan(above);
    above = y;
  }
  await expect(main.getByText("je Markt gebündelt")).toHaveCount(0);

  // "Diese Woche" is no section of its own any more.
  await expect(page.getByRole("heading", { name: "Diese Woche", exact: true })).toHaveCount(0);

  // The weekend box is an information card: events with their Checkliste status, a link to all events, no
  // date-range line and no task rows of its own.
  await expect(box.getByRole("link", { name: "Alle Veranstaltungen" })).toHaveAttribute(
    "href",
    "/veranstaltungen",
  );
  await expect(box.getByText(/^Sa \d\d\.\d\d\.–So \d\d\.\d\d\. · KW/)).toHaveCount(0);
  await expect(box.getByRole("button", { name: /als erledigt markieren$/ })).toHaveCount(0);
  const events = box.locator("li[data-row]");
  if ((await events.count()) > 0) {
    await expect(events.first().getByRole("heading", { level: 3 })).toBeVisible();
    await expect(events.first()).toContainText(/\d+ von \d+ erledigt|Noch keine Aufgaben/);
  } else {
    await expect(box).toContainText("An diesem Wochenende ist nichts geplant");
  }

  // "Genehmigungen" (season applications and the permits coming up) is the last section, below both columns.
  expect(permitsBox?.y ?? 0).toBeGreaterThan(Math.max(dueBox?.y ?? 0, weekendBox?.y ?? 0));
  await expect(page.locator("main h2").last()).toHaveText("Genehmigungen");

  // "+ N weitere" opens the rest in place instead of navigating away.
  const more = page
    .locator("main summary")
    .filter({ hasText: /weitere/ })
    .first();
  if ((await more.count()) > 0) {
    const url = page.url();
    // UXF1: as much space below the button as above it, closed and opened; its label sits in the middle.
    const spacing = () =>
      more.evaluate((summary) => {
        const box = summary.getBoundingClientRect();
        const details = summary.parentElement as HTMLDetailsElement;
        const label = (summary.querySelector("span") ?? summary).getBoundingClientRect();
        return {
          above: box.top - details.getBoundingClientRect().top,
          below: details.open
            ? (summary.nextElementSibling as HTMLElement).getBoundingClientRect().top - box.bottom
            : details.getBoundingClientRect().bottom - box.bottom,
          labelOffset: (label.top + label.bottom) / 2 - (box.top + box.bottom) / 2,
        };
      });
    const closed = await spacing();
    expect(Math.abs(closed.above - closed.below)).toBeLessThan(1);
    await more.click();
    await expect(more.locator("xpath=..")).toHaveAttribute("open", "");
    expect(page.url()).toBe(url);
    const opened = await spacing();
    expect(opened.above).toBeGreaterThan(0);
    expect(Math.abs(opened.above - opened.below)).toBeLessThan(1);
    expect(Math.abs(opened.labelOffset)).toBeLessThan(1);
  }

  // Every market heading carries a visible eye that opens its Vorschau in place (HN-06).
  const eye = page.getByRole("link", { name: /^Vorschau: / }).first();
  await expect(eye).toBeVisible();
  await eye.click();
  await expect(page).toHaveURL(/[?&]vorschau=/);
  await page.goto("/");

  // No KPI strip (the group bands carry the counts), no season strip, no filter chips, no estimate legend.
  await expect(page.locator('dl[aria-label="Kennzahlen"]')).toHaveCount(0);
  await expect(page.getByText(/^Saison 2026/)).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Filter" })).toHaveCount(0);
  await expect(page.getByText(/Aufwand =/)).toHaveCount(0);

  // Phone (390 px): main panel, weekend box, permits stack in that order, except that a market running today
  // moves the weekend box to the top (UX-006); nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const [dueY = 0, weekendY = 0, permitsY = 0] = await Promise.all(
    [due, weekend, permits].map(async (h) => (await h.boundingBox())?.y ?? 0),
  );
  const marketToday = (await page.locator("section[data-market-today]").count()) > 0;
  if (marketToday) expect(weekendY).toBeLessThan(dueY);
  else expect(dueY).toBeLessThan(weekendY);
  expect(Math.max(dueY, weekendY)).toBeLessThan(permitsY);

  // Phone: Heute comes first; Überfällig is one line with its count, its rows hidden until "Anzeigen".
  const today = main.getByRole("heading", { level: 3, name: /^Heute\s*\d+$/ });
  const overdueToggle = main.getByRole("button", { name: /^Überfällig\s*\d+/ });
  await expect(today).toBeVisible();
  await expect(overdueToggle).toBeVisible();
  await expect(overdueToggle).toHaveAttribute("aria-expanded", "false");
  await expect(overdueToggle).toContainText("Anzeigen");
  expect((await today.boundingBox())?.y ?? 0).toBeLessThan(
    (await overdueToggle.boundingBox())?.y ?? 0,
  );
  const overdueRows = page.locator(`[id="${await overdueToggle.getAttribute("aria-controls")}"]`);
  await expect(overdueRows).toBeHidden();
  // The toggle is a client component: wait for hydration before clicking it.
  await page.waitForLoadState("networkidle");
  await overdueToggle.click();
  await expect(overdueToggle).toHaveAttribute("aria-expanded", "true");
  await expect(overdueToggle).toContainText("Ausblenden");
  await expect(overdueRows.locator("li[data-row]").first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});

test("Übersicht: one Genehmigungen section; Saison-Anträge first, one line per Ort that opens in place; a row opens its permit; its task is in no task list here (SAI8)", async ({
  page,
}) => {
  await page.goto("/");
  // One permit section (2026-11-26): its first group is Saison-Anträge, "Demnächst" follows when there is any.
  const permits = page.getByRole("region", { name: "Genehmigungen", exact: true });
  await expect(permits).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Genehmigungen demnächst" }),
  ).toHaveCount(0);
  await expect(permits.getByRole("link", { name: "Zu den Genehmigungen" })).toHaveAttribute(
    "href",
    "/genehmigungen",
  );
  const panel = permits.getByRole("region", { name: /^Saison-Anträge/ });
  await expect(panel).toBeVisible();
  const bands = permits.getByRole("heading", { level: 3 });
  await expect(bands.first()).toHaveText(/^Saison-Anträge\s*\d+$/);
  if ((await bands.count()) > 1) await expect(bands.nth(1)).toHaveText(/^Demnächst\s*\d+$/);

  // One line per Ort and season, closed: "<Ort> · Saison 2027 · 3 Anträge offen".
  const line = panel.locator("details[data-season-line]").first();
  const summary = line.locator("summary");
  await expect(summary).toContainText(/ · Saison \d{4} · \d+ Antr(ag|äge) offen/);
  await expect(line).not.toHaveAttribute("open", "");
  const url = page.url();
  await summary.click();
  await expect(line).toHaveAttribute("open", "");
  expect(page.url()).toBe(url);
  await expect(line.getByRole("link", { name: /^Alle Genehmigungen in / })).toHaveAttribute(
    "href",
    /\/genehmigungen\?ort=/,
  );

  // Its "… beantragen" task is not among the Übersicht's tasks: the permit shows once.
  const link = line.getByRole("link", { name: /^Genehmigung öffnen: / }).first();
  const title = ((await link.textContent()) ?? "").trim();
  expect(title).not.toBe("");
  const main = page.getByRole("region", { name: "Heute & nächste Tage" });
  await expect(main.getByRole("link", { name: `Öffnen: ${title} beantragen` })).toHaveCount(0);

  // A row opens the permit drawer on Genehmigungen.
  await link.click();
  await expect(page).toHaveURL(/\/genehmigungen\?genehmigung=/);
  await expect(permitDrawer(page)).toContainText(title);
});

test("Übersicht: tasks of past markets are one calm line; Aufräumen skips a market and undoes", async ({
  page,
}) => {
  await page.goto("/");
  const line = page.getByText(/offene Aufgaben? aus vergangenen Märkten/);
  await expect(line).toBeVisible();
  // Below everything else: "Genehmigungen" is the last section, the line comes after it.
  const permits = page.getByRole("region", { name: "Genehmigungen", exact: true });
  const permitsBox = await permits.boundingBox();
  expect((await line.boundingBox())?.y ?? 0).toBeGreaterThan(
    (permitsBox?.y ?? 0) + (permitsBox?.height ?? 0),
  );
  await page.getByRole("link", { name: "Aufräumen", exact: true }).click();
  await expect(page).toHaveURL(/aufraeumen=1/);
  // The drawer is a non-modal dialog labelled by its title.
  const drawer = page.getByRole("dialog", {
    name: "Offene Aufgaben aus vergangenen Märkten",
  });
  await expect(drawer.getByText("Offene Aufgaben aus vergangenen Märkten")).toBeVisible();

  // One row per market (each lists its open tasks as a nested list, so count the rows with a skip button).
  const markets = drawer.getByRole("listitem").filter({
    has: page.getByRole("button", { name: /^Offene Aufgaben von .+ überspringen$/ }),
  });
  const before = await markets.count();
  expect(before).toBeGreaterThan(0);
  await markets
    .first()
    .getByRole("button", { name: /^Offene Aufgaben von .+ überspringen$/ })
    .click();
  await expect(page.getByText(/Aufgaben? von .+ übersprungen/)).toBeVisible();
  await expect(markets).toHaveCount(before - 1);

  // The toast names the market; its undo brings the market back.
  await toastUndo(page).click();
  await expect(markets).toHaveCount(before);

  // The drawer is a linkable page state: a reload keeps it, Esc closes it.
  await page.reload();
  await expect(drawer).toBeVisible();
  // The drawer is server-rendered; its Esc handler needs the page hydrated first.
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/aufraeumen=/);
});

test("Übersicht: a tick applies at once; the row stays crossed out with an inline Rückgängig that reopens it", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const refused = page.getByRole("alert").filter({ hasText: "kann noch nicht erledigt werden" });
  // Tasks without open subtasks (those open their drawer instead, R29). One that needs a photo or an
  // attachment is refused (red toast, nothing changes): then the next one.
  const candidates = page
    .locator("li[data-row]:not([data-open-subtasks])")
    .filter({ has: page.getByRole("button", { name: /als erledigt markieren$/ }) });
  let row = candidates.first();
  let title = "";
  for (let attempt = 0; ; attempt++) {
    expect(attempt).toBeLessThan(5);
    const href = await candidates.nth(attempt).getAttribute("data-href");
    row = page.locator(`li[data-row][data-href="${href}"]`).first();
    const label = (await row.locator("button[aria-pressed]").getAttribute("aria-label")) ?? "";
    title = label.replace(/^„(.*)“ als erledigt markieren$/, "$1");
    await row.locator("button[aria-pressed]").click();
    // No question first (UX-D1).
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toastUndo(page).or(refused).first()).toBeVisible();
    if (!(await refused.first().isVisible())) break;
    await refused.first().getByRole("button", { name: "Hinweis schließen" }).click();
  }

  // Done at once: the row stays, its tick filled, its title crossed out, "Rückgängig" in the row and the toast.
  const tick = row.locator("button[aria-pressed]");
  await expect(tick).toHaveAttribute("aria-pressed", "true");
  await expect(tick).toHaveAttribute("aria-label", `„${title}“ wieder öffnen`);
  await expect(row.getByRole("link", { name: title }).first()).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  const inlineUndo = row.getByRole("button", {
    name: `Erledigen von „${title}“ rückgängig machen`,
  });
  await expect(inlineUndo).toBeVisible();
  await expect(toastUndo(page)).toBeVisible();

  // Keyboard: the inline Rückgängig is a plain button; Enter takes the tick back, the focus lands on the tick.
  await inlineUndo.focus();
  await page.keyboard.press("Enter");
  await expect(inlineUndo).toHaveCount(0);
  await expect(tick).toHaveAttribute("aria-pressed", "false");
  await expect(tick).toHaveAttribute("aria-label", `„${title}“ als erledigt markieren`);
  await expect(tick).toBeFocused();
  await expect(row.getByRole("link", { name: title }).first()).not.toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  // Open again for real: after a reload it is still there and still open.
  await page.reload();
  await expect(
    page
      .locator(`li[data-row]`)
      .getByRole("button", { name: `„${title}“ als erledigt markieren` })
      .first(),
  ).toBeVisible();
});
