# Marktwerk Fahrplan

The single source of truth for **what is next** on `main`. Every development tool (Claude, Gemini, Codex, people) reads
and updates this file. Long-term phases and milestones live in [roadmap.md](product/roadmap.md); decisions live in
[open-questions.md](open-questions.md) and the ADRs. Finished, dropped and consolidated steps move to
[fahrplan-done.md](fahrplan-done.md).

Moved from the claude.ai artifact on 2026-12-10, then stripped down to the simplified Phase 1 pilot scope
([ADR 0026](architecture/adr/0026-market-owned-permits-and-season-bundles.md), #155, #156, #161, and the 2026-12-10
scope decisions).

## How to use it

- **Start of a session:** read *Focus* and *Last sessions*, tell the product owner (Arda) the next step and where the
  last session stopped.
- **One step = one PR** (or one action). Tick the step **in the same PR** that does the work: set `status: done`,
  add `done:` (date) and `note:` (PR number, what was left open), then move it to `fahrplan-done.md` once merged.
- **Stalled step:** split it into `23a`, `23b` … each with its own check.
- **Every step starts with an *In short* line**: what it does in plain words, for anyone reading along.
- **New bug or finding:** add a step in the right section (next free id of its prefix; `SIM` for follow-ups of the
  simplification, `AU` for audit findings, `TST` tests, `OPS` operations).
- **Before ending a session:** add one line at the top of *Last sessions* (keep the newest 5; older lines go to
  `fahrplan-done.md`).
- **Ask before deciding:** a step with `who: arda` or `kind: decide` needs the product owner. Log the answer in
  `open-questions.md`.
- Never merge to main without Arda's explicit OK per PR. The experimental track (`exp/stand-allocation` and its
  branches, worktree `Marktwerk-standplan`) is Arda's playground: never touched or planned here.

**Fields:** `status` todo · doing · blocked (waits for an answer) · parked (waits for something bigger) ·
`who` agent · arda · both · `kind` fix · build · ui · test · docs · ops · deploy · decide · client.

## Focus

Finish the remaining simplification cleanups and due-time support (section 1), set up a lean production environment for
the Phase 1 pilot (section 2), load real templates, markets and permits with Jerome (section 3), and run the 3-week
pilot to decide Phase 2 (section 4). Team, Finanzen, Booking, estimates, calendar tasks, key tasks, notifications and
the knowledge base stay hidden (`HIDDEN_MODULES` in `apps/web/src/lib/modules.ts`). Outbound SMTP/digest and NAS
backups wait post-pilot (section 5); hidden-module pre-unhide fixes wait in section 6.

**Open for Arda:** go-live infrastructure decisions (step `44`: host, S3 bucket,
repo visibility); timeline workshop & real data collection with Jerome (`75`, `81`).

## Last sessions

- 2026-12-10: SIM1 done (Aussteller out of Strg+K, search and fallbacks while booking is hidden; `/aussteller`
  locked like the other hidden areas). #169 Checkliste toolbar (one line, no filters, no bulk selection) opened.
- 2026-12-10 (Fahrplan alignment): simplified `docs/fahrplan.md` down from 58 to 25 steps aligned with the simplified
  app and lean Phase 1 pilot scope; dropped pre-simplification R26 features (`R26b–j`, Bringto deferred to M12),
  premature perf/load work (`AU41`, `AU42`, `TST2`), and future-phase steps (`101`, `103–106`, `73a/b`, `87`); deferred
  SMTP/digest/NAS copy to post-pilot; fixed contradictions in `docs/product/roadmap.md`.
- 2026-12-10: every open step checked against main 55d24f2 (simplification); tracker moved from the artifact to this
  file. #165 merged (inline permit rows, collapsible template sections); #167 (restore deleted markets and templates
  from the Archiv) merged.
- 2026-12-09 (audit pass): #161 merged (squash 8a876c7) after green CI with Arda's OK. Sticky headers, permits search
  removed, Aktivität moved to Einstellungen. Lesson: update e2e specs with UI changes in the same commit.
- 2026-12-09 (exp track): main up to 0035 merged into `exp/stand-allocation` via #157; Neon exp seed rebuilt.
- 2026-12-09: the simplified :3007 version became main (#155 permit redesign ADR 0026, Board and notifications
  retired; #156 simplified UX). #162 website market data.

---

## 1. Now: finish the simplified app

### SIM3 · Pause hidden-module jobs and stop writing unread notifications
- **In short:** Some background jobs still run for parts of the app that are switched off (payments, staff hours) and keep writing reminder messages that nobody ever sees. This step makes those jobs pause while their part is off and stops the invisible messages, so the database stays clean.
- status: done · who: agent · kind: fix
- check: `installment-reminders` and `payroll-reminders` no-op while Finanzen/Team are hidden; `obligation-reminders` and `task-rollover` stop writing unread `notification` rows (and use `escalationRecipients` where needed); `daily-digest.ts` doc comments match ADR 0026 (all office logins receive open/applied/"Termine geändert" permits); `cron-route.test.ts` matches `JOBS` and `cron.yml`
- detail: consolidates old `SIM2`, `SIM3`, and `AU37`. With the bell and notification center retired, writing `notification` rows nobody reads adds dead DB noise. Keep `daily-digest` simple for when SMTP is enabled post-pilot (`62`).
- note: PR #174 · `HIDDEN_MODULES` now lives in `@marktwerk/core` (web re-exports it); installment/payroll reminders no-op while hidden; rollover/obligation jobs write only `escalation_log` (to `escalationRecipients`), no notifications.

### SIM4 · Docs, comments and env lists match the simplified app
- **In short:** Tidying up the written explanations. Some documents and code notes still describe features we removed (the task board, the notification bell), and the list of settings the app needs to run is incomplete. This step makes the text match what the app really does.
- status: done · who: agent · kind: docs
- check: no active doc or code comment claims a retired feature; every `process.env` name read in code is in `.env.example` and turbo `build.env` matches `server/env.ts`; orphan message keys removed or used
- detail: consolidates old `SIM4` and `AU40`. Fix `docs/architecture/overview.md:102` (CSP/GDPR deletion claims), notification-center comments (`server/queries/overview.ts:100`, `shell/topbar.tsx:219`, `shell/app-sidebar.tsx:32`, not-unlocked page comment), `hints.emailEnabled` ("In-App-Hinweise laufen weiter"), `seed-dev.yml` host comment, and `.env.example` / `turbo.json` drift.
- note: PR #173. Removed the unused `notifications` message area and retired `board` groups; S3_* commented in `.env.example` until step 58, dropped from turbo. Left: `seed-dev.yml` (Supabase dev is correct), roadmap (already fixed), `docs/ux-audit/frameworks/*` mentions, other heuristically unused keys (not verified, mostly dynamic).

### UX-D10 · Events, permits and Orte accept office formats
- **In short:** Today you can only attach PDFs and photos. After this step you can also attach Word, Excel, text and e-mail files and ZIP folders to a market date, a permit or a venue. Receipts for the tax advisor stay PDF and photo only.
- status: done · who: agent · kind: build
- check: upload a `.docx` to a permit and an Ort and download it; finance receipts still refuse it; tests
- detail: decided 2026-12-01. Widen `sniffDocumentType` / `DOCUMENT_ACCEPT` (`packages/core/src/finance/files.ts`, `server/services/documents.ts`, `api/documents/route.ts`) by link kind (event, permit, venue, location agreement, task) to allow Word/Excel/ODT (via ZIP structure), CSV/TXT/EML, and ZIP, always served as attachment (`api/documents/[id]/route.ts`). Finance links stay strict.
- note: PR #172: office set (docx, xlsx, odt, ods, legacy doc/xls only with a Word/Excel stream, csv, txt, eml, zip) on event, permit, venue, location agreement and task links; finance and all other links strict; checked by content, always downloaded.

### R26a · Due time visible and editable on tasks
- **In short:** Tasks only have a due day today. Some tasks need a time too, e.g. "set up the no-parking signs by 08:00". This step lets you set and see that time ("bis 08:00") on a task, and the time stays when the market date moves.
- status: done · who: agent · kind: build
- check: core tests (`hasOwnDueTime`, DST); `"bis 08:00"` appears on seeded timed tasks (`packages/synthetic/src/dictionaries/checklist-items.ts:142–301`) in Übersicht, event Überblick ("Was fehlt", `components/event-detail/overview-panels.tsx`) and Checkliste; drawer time field saves with undo; moving the date keeps the time
- detail: sole kept gap from R26 (`ui/due-badge.tsx` and `task/due-input.tsx` currently have no time).
- note: PR #176. No migration (`task.due_at` holds the time; "no time" = company default 09:00, core `hasOwnDueTime`). Optional and hidden behind "+ Uhrzeit" (decision 2026-12-10); lists show "bis 08:00" only for timed tasks; a time does not pin the date.

### UX2 · Lightweight pre-pilot manual UX smoke pass
- **In short:** Before real users start, we click through every main screen once on a computer and on a phone, as an office person would, and fix anything that blocks normal work.
- status: done · who: both · kind: test
- check: core flows walked through on desktop and 390 px phone (Übersicht, Kalender, Markt planen, Saison planen, event Überblick & Checkliste, Genehmigungen & Saison-Buchungen, Orte, Kontakte, Fuhrpark & Pflichten, Archiv); any blockers logged as fixes and resolved
- detail: replaces the formal F1–F3 audit framework rewrite. Real feedback from Jerome during the pilot handles deeper UX polish.
- note: 2026-12-11 agent pass on main a75c320 (local dev data): all main screens and event tabs at 1366 px and 390 px checked for overflow, cut-off and untranslated text; Checkliste, task drawer (incl. "bis 08:00" / time field), Genehmigungen, Kalender, Märkte & Vorlagen, Fuhrpark & Pflichten looked at on the phone. Fixed in PR #182: every event page was 33 px wider than a phone screen (a hidden screen-reader label in the tab bar), which cut off the task drawer (Löschen, category, sub-task +); the drawer date field cut the year. No other blockers. Desktop is the priority (decided 2026-12-11); the phone only has to not break. Arda can still click through with the v2 checklists (`docs/ux-audit/`).

### SIM5 · Sub-task without dragging & leftover wording
- **In short:** In an event's Checkliste a task can only be put under another task by dragging it with the mouse. We checked whether that needs a second way, and the product owner decided it stays drag-only on purpose, because it is rarely needed. Alongside, the "…" menu of each row now offers the same status choices as the task window (Erledigt, Wartet), and a few old texts that still said "Board" or described removed features were corrected.
- status: done · who: agent · kind: fix
- check: nesting stays drag-only, logged as Decided 2026-12-11 in `open-questions.md` and noted in `ux-concept.md` (principle 8, §6) and the `ablauf-list.tsx` comment; the unused parent picker (`ParentDialog`, `askParent`, `parentCandidates`) and its message keys are removed; lifting out by drag toasts "„…“ aus „…“ gelöst"; row menu has Wartet … / Erledigt, no status submenu (e2e in `04-tasks-board.spec.ts`); shortcuts dialog group "In der Checkliste" lists E and A; `ux-concept.md` §4–§6, drawer/topbar comments and the `deadline-sweep.ts` permit-recipient comment match the code; `pnpm check` green
- note: PR #178 · the menu items added in the first commit were taken out again by the product owner's decision of 2026-12-11; the e2e spec was not run locally

---

## 2. Lean go-live prep (production + pilot safety)

Pilot bar: 1–3 office users with admin-created logins (no SMTP/invites/digest needed yet), S3 file storage, host backups
with a tested restore, and baseline security/GDPR.

### 44 · Go-live infrastructure decisions
- **In short:** Three choices only Arda can make before going live: where the live app runs (and what it costs), which European provider stores uploaded files, and whether the code stays publicly visible once real data goes in.
- status: doing · who: both · kind: decide
- check: ADR 0006 and `open-questions.md` record: (1) production host (Scalingo vs Vercel + Supabase/Neon paid, plus whether Vercel Ignored Build Step / presigned uploads apply), (2) EU S3 bucket provider, (3) repo visibility (`coelln-konzept/marktwerk`) before real data goes in
- detail: consolidates old `44`, `57`, `VIS1`, and `OPS1`.
- note: 2026-12-11 host, database and bucket decided (ADR 0027: Vercel Pro + Neon + Scaleway; one live environment from `main`), comparison in research 15 (PR #180). Still open: repo visibility (research 15 recommends private before real data) and the account-owner, budget and domain questions in research 15.

### AU33 · `db:wipe` and `db:seed` refuse production and unknown hosts
- **In short:** A safety lock. The commands that wipe the database or fill it with test data must refuse to run against the real live database, so nobody can delete real data by accident.
- status: done · who: agent · kind: fix
- check: with a non-local `DATABASE_(MIGRATION_)URL` not on an allowlist, or `APP_ENV=production`, `pnpm db:wipe -- --yes` and `pnpm db:seed` exit non-zero before connecting; test
- detail: one shared guard across `scripts/wipe.ts`, `scripts/seed.ts`, and `seed-today.ts`. Do before creating the production database.
- note: PR #177. Guard `checkDbScriptTarget` (`packages/core/src/ops/db-script-guard.ts`) is called through `apps/web/scripts/db-script-guard.ts`. Remote hosts are allowed only through `DB_SCRIPT_ALLOWED_HOSTS` (`host` or `user@host`, see `docs/development/setup.md`). The seed-dev workflow reads it from the repo **variable** `DB_SCRIPT_ALLOWED_HOSTS`, which Arda must set once (`user@host` of the dev DB) before the next run.

### OPS2 · First start of production without test data
- **In short:** The live app starts empty. Today the only way to create the first owner login, the company record and the basic lists (legal numbers, permit starter list, Grundvorlage) is the test-data seed, which is now blocked on the live database. This step adds a safe one-time "set up production" command that creates only those basics.
- status: todo · who: agent · kind: build
- check: on an empty database with `APP_ENV=production`, one documented command creates the owner login (password typed in, never stored in the repo), the company record, `legal_parameter` rows and the reference data the app needs; running it twice changes nothing; no synthetic data; test
- detail: found by research 15 (step 44). AU33 blocks `db:seed` on production by design. Do before step 51 goes live.

### 58 · S3 file storage driver (+ switch deployed dev app)
- **In short:** Uploaded files are currently kept in a place that disappears whenever the app restarts on its host. This step stores them in proper cloud storage (in the EU) so they are kept for good.
- status: todo · who: agent · kind: build
- check: `STORAGE_DRIVER=s3` uploads/reads against local MinIO in an integration test and fails fast on missing config; `api/documents/[id]` no longer caches downloads for an hour after removal; deployed dev app runs on S3
- detail: consolidates old `58` and `60`. `server/storage.ts` `createS3Storage` is currently a stub. If step `44` stays on Vercel and large phone photos (>4.5 MB) are needed during the pilot, add presigned uploads here too (old step `59`).

### 64 · Admin user creation & password reset in Einstellungen → Benutzer
- **In short:** Lets the owner create logins for the office team and reset a forgotten password, right in the settings, without needing e-mail to be set up first.
- status: done · who: agent · kind: build
- check: owner (`user:manage`) can create a login (name, email, role, initial password) and set a new password for an existing user in `einstellungen/benutzer`, audited; new user signs in and lands on Übersicht; orphan `settings.users.inviteTitle` / `inviteHow` keys cleaned up; integration test
- detail: lean pilot flow without SMTP dependency. Self-service e-mail invitations and "Passwort vergessen" wait for post-pilot SMTP (`62`).
- note: PR #181: "Benutzer anlegen" (`einstellungen/benutzer/neu`) and "Passwort setzen" per row (`…/[id]/passwort`, ends that login's sessions); `services/users.ts` `createLogin` / `setLoginPassword` hash with Better Auth's hasher in one transaction with the audit entry (never the password); `user-logins.test.ts`. A new login also gets its staff member (linked by email if one exists, else created; decision 2026-12-11), so it can be assigned tasks at once. Open for Arda: no forced change of the initial password.

### 66 · Security pass: headers, login rate limit, session length
- **In short:** A security check-up: the browser gets the standard protective settings, repeated wrong passwords get slowed down, and we confirm how long someone stays signed in.
- status: doing · who: agent · kind: fix
- note: PR #179 adds the headers (next.config.ts `headers()`), the login throttle in Postgres (`app.rate_limit`, migration 0036, 10 sign-ins per IP then a minute's wait) and tests; session length stays 30 days sliding (decided 2026-12-11). Left: `curl -I` on the deployed production app (step 51).
- check: `curl -I` on the deployed app shows `frame-ancestors`/`X-Frame-Options`, `nosniff`, `Referrer-Policy`, and HSTS; 20 wrong passwords in a row from one IP are throttled (holds on serverless); session length confirmed; e2e green
- detail: `next.config.ts` currently has no `headers()`; `server/auth.ts` has no `rateLimit` block (default is per-instance in-memory); session `expiresIn` is 30 days, `updateAge` 1 day.

### 51 · Provision production app, domain, cron & monitoring
- **In short:** Setting up the real, live version of the app: its own web address (e.g. app.coelln-konzept.de), the secret settings, the scheduled background jobs, an alarm if the site goes down, and error reports.
- status: todo · who: arda · kind: deploy
- check: production URL on custom TLS domain (e.g. `app.coelln-konzept.de`, DNS with Jerome) serves login and `/api/health` (`ok: true, db: true`); env vars, secrets and active cron jobs configured (no secrets in repo); uptime check pings `/api/health` every 5 min; EU error tracking (e.g. Sentry EU) receives a test error
- detail: consolidates old `45` (spike only if Scalingo is picked in `44`), `51`, `52`, `53`, `55`, and `56`.

### 67 · Backups, restore test & pilot GDPR basics
- **In short:** Making sure no data gets lost and the legal basics are covered: daily backups, one test that a backup can really be restored, signed data-processing contracts with the providers, and a short privacy note for the staff.
- status: todo · who: both · kind: ops
- check: daily host DB backups active (retention noted) and one restore test verified on a Neon branch (steps in `deployment.md`); signed DPAs with host and S3 provider filed; short Art. 30 record (`docs/legal/records-of-processing.md`) and one-page staff privacy notice approved by Jerome
- detail: consolidates old `67`, `70`, `71`, `72`, and `74`. Nightly encrypted copy to the company NAS moves to post-pilot (`69`).

---

## 3. Real data and workshop

### 75 · Timeline workshop with Jerome → update templates
- **In short:** A two-hour session with Jerome to go through the standard to-do lists for each kind of market (flea market, antique market, town festival, food & wine) and correct them, so new market dates get the right tasks.
- status: todo · who: both · kind: client
- check: 2-hour workshop run covering Flohmarkt, Antikmarkt, Stadtfest, and Food & Wine; Grundvorlage (keeping ADR 0026 `"Genehmigungen & Buchungen prüfen"` at −21 d) and the three Typvorlagen updated so planning each type creates the workshop's tasks
- detail: consolidates old `75–80`. Export or print a simple sheet from the current templates for the session—no need to build a dedicated template print UI just for a one-off workshop.

### 81 · Collect and load real venues, contacts, markets & permits
- **In short:** Entering the real company data: venues, contacts, every market with its details and the permits each market needs. Until now the app runs on made-up test data.
- status: todo · who: both · kind: ops
- check: Orte and Kontakte hold Jerome's real lists; every real market exists once (starting from the 24 website series in research 14) with Ort, type, colour, Kürzel, Zeitplan, Marktregeln, and permit blueprints; permit starter list (`permit_starter_item`, empty in prod by default) and season bundles (e.g. Toiletten) configured
- detail: consolidates old `81–85`.

### 86 · Plan next season in production & spot-check 3 markets
- **In short:** Using "Saison planen" to put the real 2027 market dates into the live app, then checking three markets together with Jerome to confirm dates, tasks and permits are right.
- status: todo · who: both · kind: test
- check: `/veranstaltungen/saison-planen` populates the 2027 season in production; Jerome confirms 3 markets (one single-day, one multi-day Altstadt, one outside Köln): dates, Checkliste tasks, market-season and per-date permits in `/genehmigungen`, season bundle coverage, and `"Termine geändert"` after a move
- detail: consolidates old `86` and `88`. The "Saison planen" feature (`server/services/season-plan.ts`) is already built; this step runs it on real data.

---

## 4. Pilot and Phase 2 go/no-go

Pilot scope: the simplified task-and-permit app on production (no staging, ADR 0023), with Team, Finanzen and Booking
hidden.

### 89 · Quick guide & 45-min onboarding with Jerome and the office
- **In short:** A one-page guide in German and a 45-minute introduction for the office, where everyone signs in and completes one task themselves.
- status: todo · who: both · kind: client
- check: one-page German quick guide (PDF/print) shared with the office; 45-min session run where everyone signs in and completes one task themselves
- detail: consolidates old `89` and `90`.

### 92 · Pilot weeks 1–3: weekly feedback & P1 fixes
- **In short:** Three weeks of real use. A short call every week to hear what works and what doesn't; anything that blocks work gets fixed right away.
- status: todo · who: both · kind: client
- check: weekly 15-min feedback calls logged in a new pilot research doc (`PL-xx`); all P1 issues fixed on production (split per issue as needed)
- detail: consolidates old `92` and `93`.

### 98 · Measure pilot metrics & Phase 2 go/no-go
- **In short:** After the pilot: check whether the app delivered (fewer late permits, tasks really tracked, quick answers for the owner) and decide together with Jerome whether to continue with the next phase.
- status: todo · who: both · kind: decide
- check: active-scope metrics from `docs/product/vision.md` evaluated (tasks tracked, late permits, owner answer time < 1 min); Phase 2 go/no-go decision logged with Jerome; `roadmap.md` and this Fahrplan updated for the next milestone
- detail: consolidates old `98`, `99`, and `100`.

---

## 5. Post-pilot hardening (deferred from lean pilot)

### 62 · Outbound mail: SMTP, password reset, invites & daily digest
- **In short:** Later, not for the pilot: let the app send e-mails, i.e. password-reset links, invitations and a daily summary, with the safety checks that stop it from sending wrong or old mails.
- status: parked · who: both · kind: build
- check: EU SMTP provider + DKIM/SPF configured; `AU36` safety fixes in place (never mark sent without SMTP, no backlog flood on enable, multi-address fence blocked); `"Passwort vergessen"` sends direct reset link via SMTP; daily digest verified on preview with `MAIL_CATCH_ALL` before enabling production `email_enabled` (if wanted)
- detail: consolidates old `61`, `62`, `63`, `65`, `91`, and `AU36`.

### 69 · Nightly encrypted backup copy to the company server
- **In short:** Later, not for the pilot: an extra nightly, encrypted copy of all data on the company's own server, in addition to the host's backups.
- status: parked · who: both · kind: build
- check: target server/NAS and access confirmed by Jerome; nightly encrypted `pg_dump` + files copy lands on the server and decrypts cleanly
- detail: consolidates old `68` and `69`. Host daily backups + tested restore (`67`) cover the pilot first.

---

## 6. Before unhiding a module

Hidden through `HIDDEN_MODULES` (`apps/web/src/lib/modules.ts`); routes rewrite to `/nicht-freigeschaltet/<area>`.
Future-phase feature work (M7 shifts/WhatsApp, M9 bookings/vendor import, M12 Bringto/inventory, retention jobs) lives
in [roadmap.md](product/roadmap.md) and enters this Fahrplan only when its milestone starts. Before flipping any hidden
module back on, address its known debt below:

### 102 · Safe module switch for testing a returning module
- **In short:** Before a switched-off part of the app (e.g. staff planning) comes back, there must be a safe way to try it out first without showing it to everyone.
- status: parked · who: both · kind: decide
- check: returning module tested on a Neon branch environment or behind an env-driven flag before flipping `HIDDEN_MODULES` on production
- detail: `HIDDEN_MODULES` is currently a compile-time constant; test each module in isolation and review what needs simplifying before unhiding.

### AU45 · Team: hours & Minijob maths fixes
- **In short:** Known calculation errors in the staff-hours part (switched off for now) that must be fixed before it comes back: fixed pay counted twice in some months, shifts during the clock change, break warnings, a salary limit.
- status: parked · who: both · kind: fix
- check: two fixed-pay contracts in one month pay once (rule decided); live warning matches; skipped DST hour in `shiftLength`/`checkWorkingTime` uses real length; split-day break warning fires (`06:00–11:30` + `11:35–15:30`); salary cap no longer reuses event-price `MAX_PRICE_CENTS`; tests
- detail: `core/staff/hours.ts:215`, `components/team/live-warnings.ts:54-60`, `core/staff/worktime.ts:26-39,77-88,215-245`, `team/contract-button.tsx:115-117`, `core/tasks/workload.ts:15`.

### AU46 · Team: German URL params, staff search permission, single-query hours
- **In short:** Small fixes for the staff part (switched off for now): German words in its web addresses, searching for staff only for people allowed to see them, faster loading of monthly hours, undo when assigning a task.
- status: parked · who: agent · kind: fix
- check: Team pages use German URL params; staff search requires `team:read`; monthly hours load in one query; task assignment offers undo
- detail: `?month/?day/?person` in `team/schichten/page.tsx:36-42`, `team/page.tsx:45`, `team/stunden/abschluss/page.tsx:51`, `person-month-vorschau.tsx:251`; `server/search-core.ts:515`; `server/queries/hours.ts:620`; `use-task-actions.tsx:328`.

### AU47 · Finanzen: part payments as rows & finance polish
- **In short:** Fixes for the money part (switched off for now): when a bill is paid in two instalments in different months, each month's bundle for the tax advisor must show its own part. Plus a few smaller display and calculation errors.
- status: parked · who: both · kind: fix
- check: partial payments across months appear in each month's tax-advisor bundle (needs payment rows migration, decide first); `undoInstallmentPayment` reopens notifications; audit actions/times formatted in `finanzen/posten/[id]`; CSV negative amounts stay numeric; 31st-of-month series doesn't drift to 28th; permit-fee linking for multi-date permits decided
- detail: `server/services/payables.ts:594-606,655-669,712-760`, `receipt-bundle.ts:49-74`, `finanzen/posten/[id]/page.tsx:237-245`, `core/finance/csv.ts:7`, `payable-form.tsx:231-235`.
