# Marktwerk Fahrplan: done and dropped

Finished and dropped steps of the [Fahrplan](fahrplan.md), one line each, newest group first. Moved here from the
claude.ai artifact on 2026-12-10. The full check and detail texts of these steps are in the PRs named and in git
history.

## Done 2026-12-11

- **SIM3** hidden-module jobs (installment, payroll reminders) pause while Finanzen/Team are hidden; obligation reminders and task rollover write no unread notifications, escalations go to managers, else owners: #174
- **SIM4** docs, comments, `.env.example` and turbo `build.env` match the simplified app; unused notification/board message keys removed: #173
- **UX-D10** events, permits, Orte, agreements and tasks accept Word, Excel, ODF, CSV, TXT, EML and ZIP (checked by content, always downloaded); finance stays PDF/images: #172
- **R26a** optional due time behind "+ Uhrzeit", shown as "bis 08:00" only on timed tasks; survives event moves: #176
- **UX2** smoke pass at 1366/390 px; event pages no longer wider than a phone (tab bar), drawer date field fits; desktop first: #182
- **SIM5** nesting stays drag-only by decision (ADR 0021 amended); row menu Erledigt/Wartet like the drawer; shortcuts dialog and ux-concept wording: #178
- **AU33** `db:wipe`, `db:seed`, `seed-today` refuse production and hosts not on `DB_SCRIPT_ALLOWED_HOSTS` (repo variable needed for the seed workflow): #177
- **64** owner creates logins and sets passwords in Einstellungen → Benutzer; every login gets (or links) a staff entry so it can be assigned tasks: #181

## Done 2026-12-10

- **SIM1** Strg+K, search and its fallback lists leave out Aussteller while booking is hidden; `/aussteller` shows
  the "noch nicht freigeschaltet" page; palette placeholder no longer names Aussteller or Zahlung: #170

## Dropped & consolidated in the Fahrplan alignment (2026-12-10)

- **R26b** reminder "N Tage vorher" per template row: dropped (notification center retired, reminders hidden; due-date offsets + Übersicht cover it).
- **R26c–d** bidirectional task ↔ event status step: dropped (re-introduces coupled automation removed by ADR 0026; confirming a Termin stays manual).
- **R26e–g** dedicated Bringto packing-list subsystem: deferred to M12 (inventory & packing lists); subtasks on a `"Bringto einladen"` task cover Phase 1.
- **R26h–j** repeat per market day / night recurrence engine: dropped (overengineered for a handful of multi-day markets; per-market templates and subtasks cover it).
- **AU41, AU42** SQL paging and per-request query micro-optimizations: dropped (premature for 1 small office and ~69 events/season; revisit only if slow).
- **TST2** 3× parallel load-stress e2e target: dropped (artificial local load target).
- **AU34** transactional synthetic `seed-dev` wipe: dropped (dev-only workflow, re-runnable on failure).
- **76** dedicated template print view for the workshop: dropped (export/print a simple sheet directly for the one-off session).
- **101, 103–106, 73a, 73b, 87** future-phase module steps (M7 WhatsApp/magic links/shift planning, M9 vendor import, Team/Finanzen retention dry runs): removed from the Fahrplan; `roadmap.md` owns future phases and they re-enter the Fahrplan when their milestone starts (compact pre-unhide gate `102`, `AU45–47` kept).
- **Consolidated into leaner pilot steps:** `SIM2`+`AU37` → `SIM3`; `AU40` → `SIM4`; `57`+`VIS1`+`OPS1` → `44`; `59`+`60` → `58`; `45`+`52`+`53`+`55`+`56` → `51`; `70`+`71`+`72`+`74` → `67`; `77–80` → `75`; `82–85` → `81`; `88` → `86`; `90` → `89`; `93` → `92`; `99`+`100` → `98`; `61`+`63`+`65`+`91`+`AU36` → parked `62`; `68` → parked `69`.

## Dropped in the cleanup of 2026-12-10

- **107–112** plan M8 website bridge, M9 booking + allocation, M10 confirmations/receipts/payments, M11 Microsoft 365
  inbox, M12 inventory, Phase 3: duplicated the roadmap; step 100 re-plans when a phase starts.
- **54** cron jobs on production: code done (`cron.yml` → `api/cron/[job]`); the variables moved into step 53.
- **73** retention jobs: split into 73a (Team) and 73b (Finanzen), parked with their modules.

## Audit pass, simplification, Wave 2 (2026-12-01 … 12-09)

- **AP1** Audit pass on the simplified version (finish Gemini's WIP): #161, 2026-12-09
- **AU11** Undo takes the previous state from the audit entry: #138, 2026-12-08
- **AU12** Task and permit drawers reset when another record opens: #150, 2026-12-08
- **AU13** Permit health only for roles with permit:read: #152, 2026-12-08
- **AU17** Reminders say "überfällig" by Berlin day, never for waiting tasks: #136, 2026-12-08
- **AU18** Marking a done task done again changes nothing: #147, 2026-12-08
- **AU21** Undo of "Markt planen" removes the permits and apply tasks it created: #137, 2026-12-08
- **AU22** "Markt planen" checks plausible dates, no duplicates when run twice: #145, 2026-12-08
- **AU24** Veranstaltungen search folds like the palette (one foldSql): #153, 2026-12-08
- **AU25** Small UI bugs (shift-click, phone nav, J/K with a Vorschau): #149, 2026-12-08
- **AU27** Side effects on tasks get audit entries; restore checks "archived": #143, 2026-12-08
- **AU31** `pnpm check` runs the web unit tests; weak tests tightened: #146, #151, 2026-12-08
- **AU44** Deleting an event closes its personal notifications: #148, 2026-12-08 (orphan cleanup SQL not run)
- **SAI9** Daily digest includes Pflichten: #141, 2026-12-08
- **UX-D7** One "noch nicht freigeschaltet" page for hidden routes: #140, 2026-12-08
- **UX-D11** Benachrichtigungen folded into the Übersicht: #142, 2026-12-08
- **UX-D17** Overdue new template tasks created due today: #139, 2026-12-08
- **UXF1** "+ N weitere" button spacing: #144, 2026-12-08
- **UXF2** "Kompakt" density removed; Einstellungen out of the profile menu: #135 (migration 0033), 2026-12-02
- **RF1** Refactoring and cleanup window (CL1–CL4): #108, #110, #111, #115, #128–#134, 2026-12-02
- **AU23** Server actions in dialogs survive offline and 500 (callAction): #131, 2026-12-02
- **AU26** One strict isUuid everywhere: #128, 2026-12-02
- **AU28** Dead code and unused message keys deleted: #129, 2026-12-02
- **AU29** One helper each for money parsing, select class, live search, Berlin day: #130, 2026-12-02
- **TST1** E2E smoke tests independent of today's date: #111, 2026-12-01
- **OPS2** Next.js 16.4.2 → 16.4.6 (advisories): #110, 2026-12-01
- **AU43** Unused tables/columns dropped, three indexes: #115 (migration 0028), 2026-12-01
- **AU14** Granted permit ending before the event: decided, #126, 2026-12-01
- **AU15** Season permit apply-by with a window containing 1 March: #126, 2026-12-01
- **AU16** Nightly rollover notices (snooze, waiting, past market, cap): #114, 2026-12-01
- **AU19** Permit conditions and apply-by keep their tasks right: #121, 2026-12-01
- **AU20** Auto-confirm and task links on "nicht nötig", unlink, archive: #120, 2026-12-01
- **UX1-D** 10 UX decisions from audit round 1: #113, #124, 2026-12-01
- **UX-D1** Tick confirm dropped (struck-through row + inline Rückgängig): #117, 2026-12-01
- **UX-D3** Moving a Termin recomputes permit apply-by: #121 (migration 0031), 2026-12-01
- **UX-D12** Sidebar entries Märkte & Vorlagen, Einstellungen; "Fuhrpark & Pflichten": #117, #127, 2026-12-01
- **TV1–TV15** Template chain (Typvorlagen, carry-forward, Einzeltermin, import, permit statuses): spec + ADR 0025,
  #112, #118–#123 (migrations 0029, 0030, 0032), 2026-12-01
- **SHA1, SHA2** Shift allocator research, spec and build: experimental track, #105, #109, #154 into
  `exp/stand-allocation` (not on main)

## Audit 2, Saison rethink, user-test fixes (2026-11-13 … 11-27)

- **AU10** Audit 2: model-audit branch (16 fixes): #107, 2026-11-27
- **AU30** Docs match the code: #108, 2026-11-27
- **AU32** Merged worktrees and branches cleaned up (74 GB): 2026-11-27
- **SAI7** Deleting a date archives the untouched season permits it created: #106, 2026-11-27
- **SAI8** Season permit applications visible on the Übersicht: #104, 2026-11-26
- **R24** Contact on a task: #95 (migration 0026), 2026-11-26
- **UX1** UX polish loop round 1 (72 findings, 19 fix groups): #74–#92, #96, 2026-11-27
- **UX1-S** Off-season seed without overdue tasks broke e2e: #88, 2026-11-14
- **SAI1–SAI6** Saison rethought: no Saison record, three levels (ADR 0024): #99–#103, 2026-11-25
- **R26** Plan the remaining gaps: PR #93 (held), 2026-11-14
- **R1–R25, R27–R30** Real checklists, Saison and new synthetic data (Saison 1–9, synthetic 1–4, Kürzel, Jahresübersicht,
  stille Feiertage, "Fürs nächste Mal", permit per market at shared places, Ort permit dialog): #53, #58, #60–#73,
  2026-11-13 (the Saison parts were later removed by ADR 0024)
- **AU1–AU9** Audit 1 (error toasts, focus ring, contrast, cron jobs, preview migrations, mail queue claim, document
  scope, undo results, repo visibility): #49–#52, #54, #56, #67, 2026-11-13
- **UT-31** Übersicht redesign + section headers outside their cards: #59, 2026-11-13
- **A1–A6, B1–B2, C1–C6, D1–D2, E1–E4, F1–F8** Fixes from user test 2 (Markt planen hints, form sections, Festsetzung,
  task delete, Marktregeln per market, Kalender popover, Ort Städtisch/Privat, RecordPicker + quick-create, Zeitplan,
  subtasks): #36–#42, 2026-11-13
- **13.1** Logbuch: not-due permits neutral, not "Fehlt": #34, 2026-11-13
- **14** Kalender fixes merged: #31–#34, 2026-11-13
- **17–24** Contacts row click, one apply task per season permit, "Antwort überfällig", Pflichten on the Übersicht,
  typo-tolerant search, microcopy, bug sweep at 390 px: #43, #45–#48, #54, #55, 2026-11-13
- **25, 28–31** Deployed dev reseeded; user test 2 run and written up (research 12), decisions logged: 2026-11-13
- **32, 34** Neon for branch environments; spec replaced by ADR 0023: #35, 2026-11-13
- **40, 43** Mail fence (APP_ENV, allowlist, catch-all); release routine: #43, #44, 2026-11-13
- **11, 11.1, 11.2, 12, 13** Kalender polish list and fixes; realistic synthetic data relative to the seed day: #31,
  #32, 2026-11-10 … 11-13
- **1–5** Tracker published, merged branches deleted, LanguageTool excluded, weekly rhythm with Jerome, UT-10a:
  2026-11-10 … 11-13
- **15** Test markets removed from the deployed dev DB (by the R20 reseed): 2026-11-13

## Dropped before 2026-12-10

- **6–10** UT-10 "Bezahlt" toggle on permits: a granted permit is enough (2026-11-10)
- **16** Fewer synthetic vendors: today's volume kept (2026-11-13)
- **26, 27** User-test-2 script, both logins: test already ran; one shared dev login (2026-11-13)
- **33, 35–39, 42** Spec decisions, simulated clock, staging: ADR 0023 (2026-11-13)
- **41** .test addresses: superseded by example.* domains (2026-11-13)
- **46–50** Host spike sub-steps: merged into 45 (2026-11-27)
- **94–97** Pilot weeks 2–3: merged into 92, 93 (2026-11-27)
- **AU35, AU38, AU39** merged into 58 and 66 (2026-11-27)

## Older session log

- 2026-12-09 (exp track): main up to 0035 merged into `exp/stand-allocation` via #157; Neon exp seed rebuilt.
- 2026-12-09: the simplified :3007 version became main (#155 permit redesign ADR 0026, Board and notifications
  retired; #156 simplified UX). #162 website market data.

- 2026-12-09 (exp track): #154 shift allocator merged into `exp/stand-allocation`.
- 2026-12-09: the :3007 version is main; #155 and #156 merged.
- 2026-12-08: Wave 2 fully merged (19 PRs, audit fixes AU11–AU31, UX-D7/D11/D17, SAI9).
- 2026-12-02: Wave 2 built; RF1 done.
- 2026-12-01: #110–#127 merged.
- 2026-11-27: AU10 #107; exp track #109.
- 2026-11-26: audit 2; SAI8, R24.
- 2026-11-25: ADR 0024, #99 + #103.
