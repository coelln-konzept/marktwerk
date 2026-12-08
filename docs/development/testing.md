# Testing

| Layer | Where | Command | Needs |
|---|---|---|---|
| Domain rules (pure) | `packages/core/src/**/*.test.ts` | `pnpm --filter @marktwerk/core test` | nothing |
| Message parity (de/en) | `apps/web/scripts/check-messages.ts` | part of `pnpm test` | nothing |
| Web unit (pure web code) | `apps/web/test/unit/*.test.ts` | part of `pnpm test` | nothing |
| Service integration | `apps/web/test/integration/*.test.ts` | `pnpm test:integration` | Postgres |
| Browser smoke | `apps/web/e2e/*.spec.ts` | `pnpm test:e2e` | running, seeded app |

`pnpm test` (and `pnpm check`) never touch a database. Integration and e2e tests are separate commands.

## Web unit tests
Vitest project `unit` in `apps/web/vitest.config.ts`: web code that needs no database (formatters, URL and search
parsing, permission views, Kalender grouping, the mail transport against a fake SMTP server, the proxy's login
redirect). No global setup, no `DATABASE_URL`; `pnpm test` runs them (`vitest run --project unit`). A test that
needs Postgres belongs in `test/integration/`.

## Service integration tests
Vitest project `integration`, node environment, config in `apps/web/vitest.config.ts`.

- Runs against its **own database `marktwerk_test`** on the local Postgres
  (`postgres://marktwerk:marktwerk@localhost:5432/marktwerk_test`; override with `TEST_DATABASE_URL`, in the
  environment or in the root `.env`; nothing else is read from that file).
  The name must end in `_test`: the helpers refuse to truncate anything else.
- `test/global-setup.ts` creates the database if it is missing and applies `packages/db/drizzle` (same journal as
  `drizzle-kit migrate`). So the first run is just `pnpm db:up && pnpm test:integration`. To migrate by hand:
  `DATABASE_MIGRATION_URL=postgres://marktwerk:marktwerk@localhost:5432/marktwerk_test pnpm db:migrate`.
- Every test starts from an empty `app` schema (`resetDatabase()`) and seeds the minimum it needs with
  `test/helpers/fixtures.ts` (`seedCatalogue()`, `createActor(role)`). Files run one after another because they share
  the database.
- Services are imported as in the app (`@/server/...`). `server-only` is aliased to an empty module, and
  `__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS` is set so that `forbidden()` throws its 403 error (as with
  `experimental.authInterrupts` in `next.config.ts`). Only import modules that do not call `next/headers`
  (services take an `Actor`; build one by hand, never via `getActor()`).
- One file per service area or rule (events, tasks, templates, permits, appointments, the cron route …); the file
  list in `apps/web/test/integration/` shows what is covered.
- Test files and `vitest.config.ts` are type-checked by `pnpm typecheck` via `apps/web/test/tsconfig.json`.

## Browser smoke test (Playwright)
`@playwright/test` is pinned to the same version as the Chromium in the sandbox image. Tests log in as the seeded
owner (`e2e/auth.setup.ts`), then the spec files walk the main pages and flows: Übersicht, Veranstaltungen,
the event page and its Checkliste, task drawer, Kalender, Genehmigungen, Archiv, Markt planen, Besprechungen,
Kontakte, Benachrichtigungen, the hidden modules and the command palette. The app is **not** started by Playwright.

One spec file per area, numbered so the run order is explicit (`workers: 1`, files in name order, tests in file order):

| File | Area |
|---|---|
| `00-offline-actions.spec.ts` | failed server actions keep the dialog and its input (AU23) |
| `01-overview.spec.ts` | Übersicht |
| `02-navigation.spec.ts` | module pages, hidden modules, sidebar, + Neu, command palette, back arrow |
| `03-events.spec.ts` | Veranstaltungen, event page, Markt planen, Saison planen, Löschen, Verschieben |
| `04-tasks-board.spec.ts` | task drawer, Board, Checkliste, Verlauf |
| `05-kalender.spec.ts` | Kalender views and popover, Besprechungen |
| `06-permits.spec.ts` | Genehmigungen, permit drawer, the event's Genehmigungen tab, `/logbuch` |
| `07-notifications.spec.ts` | Benachrichtigungen folded into the Übersicht: redirect, no links, no Strg+K entry (UX-D11) |
| `08-archive.spec.ts` | Archiv |
| `09-orte-kontakte.spec.ts` | Ort page, Kontakte |
| `10-templates.spec.ts` | Märkte & Vorlagen, Typvorlage, carry-forward flows (TV10–TV14) |

Helpers used by more than one file live in `e2e/helpers.ts`. All files share one seeded database, and some tests
change data that others read, so keep these rules when adding tests:
- Every test leaves the data as it found it (undo, delete the throwaway record, or put a setting back), so a second
  run on the same database passes too (TV15).
- Tests that depend on each other stay in one file, in order: the Checkliste ticks in `04-tasks-board` (Event
  Checkliste → Erledigt toggle → Verlauf → Unteraufgabe), the Kalender layers saved per person in `05-kalender`.
- `10-templates` runs after `03-events`: the Typvorlage test creates two Flohmärkte for good, which the Markt planen
  tests (they pick the first Flohmarkt) would then also see. A template draft left open by a failed run blocks "Neuer Entwurf aus vN" in the
  Typvorlage test, so no test may leave a draft of the Flohmarkt Typvorlage behind (`00-offline-actions` creates
  none on purpose).

```bash
pnpm db:up && pnpm db:migrate && pnpm db:seed   # once (the seed also runs one deadline sweep: the notification center needs its notifications)
pnpm dev                                        # or: pnpm build && pnpm --filter @marktwerk/web start
pnpm test:e2e                                   # other terminal
pnpm --filter @marktwerk/web exec playwright install chromium   # first time on a new machine
```

| Variable | Default | |
|---|---|---|
| `E2E_BASE_URL` | `http://localhost:3000` | app under test (can be a deployed dev instance) |
| `E2E_EMAIL` / `E2E_PASSWORD` | seeded owner | login |
| `E2E_CHROMIUM_PATH` | unset | use an installed Chromium instead of Playwright's own |

Reports and traces go to `apps/web/playwright-report/` and `apps/web/test-results/` (gitignored).

## CI (`.github/workflows/ci.yml`)
- Job `check`: lint, typecheck, `pnpm test`, migrate, build, then creates `marktwerk_test`, migrates it and runs
  `pnpm test:integration` against the Postgres service container.
- Job `e2e`: migrate, seed, `pnpm build`, install Chromium, `next start`, wait for `/api/health`, `pnpm test:e2e`.
  On failure the Playwright report and the server log are uploaded as the artifact `playwright-report`.
