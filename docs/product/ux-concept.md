# UX concept

**Version 2 (2026-10-21, design direction A: classic screens).** Version 1 described a customisable workspace with
docking panes; the product owner chose classic screens instead ([ADR 0019](../architecture/adr/0019-classic-screens.md),
superseding ADR 0018). Based on [research 09](../archive/research/09-ui-ux-workspace.md) (standards, references), the client
meeting ([research 05](../research/05-client-meeting-2026-10.md)) and the product owner's decisions of 2026-10-21
(decisions log in [open-questions.md](../open-questions.md)). Historical references: the Claude Design prototype in
[`docs/archive/claude-design/a-classic/`](../archive/claude-design/a-classic/INDEX.md) (53 screens, 2026-10-21) and the
archived [wireframes](../archive/wireframes.md). Where they and this document differ, **this document and the code
win**; the prototype is historical reference only.

## 1. Design principles

1. **Familiar first, powerful second.** Every screen must work for someone who never changes a setting.
   Shortcuts, Strg+K and saved filters are layers for the people who want them, never a prerequisite.
2. **Nothing hidden.** Every module is reachable from the labelled sidebar, always in the same place (the less
   frequent ones one click away in the collapsible group "Stammdaten"). Strg+K and keyboard shortcuts are
   accelerators, not the only path (client: "don't hide existing functions").
   *Hidden modules are not a contradiction:* Team, Finanzen, Buchung, Kernaufgaben and a few
   other parts are switched off as a whole (`HIDDEN_MODULES` in `apps/web/src/lib/modules.ts`, client feedback
   2026-10-22 and user test 2026-11-03), so they leave no dead entries behind. What is switched on is reachable from
   the sidebar. A hidden module's route (Finanzen, Team, Wissen, Einstellungen → Rechtliche Werte), sub-routes
   included, shows **one "noch nicht freigeschaltet" page** (UX-D7, 2026-12-01): a real page with the area's name as
   heading and tab title ("Finanzen – noch nicht freigeschaltet"), a lock, one line ("… ist in marktwerk noch nicht
   freigeschaltet. Sobald der Bereich dazukommt, findest du ihn hier.") and "Zur Übersicht"; the address stays as
   typed (`/nicht-freigeschaltet/<bereich>` via a rewrite in `next.config.ts`, driven by `LOCKED_AREAS` in
   `lib/modules.ts`), never an error page.
3. **Their words, their mental models.** Vorlage → Termine (like the old PHP admin), calendar weeks (KW),
   Platzkarte, Genehmigungen, Raten. Excel-like grids where they use Excel today. Printable views where they print today.
4. **One view, one place.** Every view (event, Checkliste, Genehmigungen…) is a page with its own URL. Vorschau and detail
   drawers keep the list in sight while looking at or working on a record, and they are linkable too.
5. **Undo over "Sind Sie sicher?".** Optimistic actions with an undo toast. Confirm only what can't be undone, and name
   the consequence in the button ("Monat März abschließen").
6. **Status is colour + icon + text.** Never colour alone. One vocabulary across all modules.
7. **Warn while typing, not after saving.** Minijob limits, §17 deadlines, double-booked locations show inline.
8. **Every drag has a click path.** Should a drag come back (the Kanban and its drag-and-drop were retired on
   2026-12-08), it always also works via menu and keyboard (WCAG 2.2 · 2.5.7). One deliberate exception: nesting a
   task in the Checkliste is drag-only (decided 2026-12-11, see §6).
9. **German-first layout.** Labels are ~30% longer (short labels up to 2×). No fixed-width buttons or tabs;
   hyphenation on; test every screen in German first.

## 2. Information architecture

```
marktwerk
├── Übersicht                 ← start screen for everyone (Heute & nächste Tage, Dieses Wochenende, Genehmigungen; no KPI or season strip)
├── Veranstaltungen           ← list · calendar · "Markt planen" · "Saison planen"
│   └── Veranstaltung         ← tabs: Zusammenfassung · Checkliste · Genehmigungen · Dokumente · Notizen · Verlauf (Team, Geld hidden)
├── Kalender                  ← company-wide calendar, layers behind the "Ebenen" button
├── Genehmigungen             ← "Genehmigungen & Buchungen": Saison-Buchungen, then one group per Markt; was "Logbuch" (`/genehmigungen`)
├── Stammdaten (collapsible, collapsed by default)
│   ├── Märkte & Vorlagen     ← Einstellungen → Bibliothek (`/einstellungen/bibliothek`; also current on `/vorlagen/…`), UX-D12; in Stammdaten since 2026-12-01
│   ├── Kontakte              ← authorities, landowners, suppliers, services
│   ├── Aussteller            ← vendor list (read-only import)
│   ├── Wissen                ← knowledge base (hidden 2026-11, the route shows "noch nicht freigeschaltet", UX-D7)
│   ├── Archiv                ← past events, documents, activity, old permits (2026-11-03)
│   └── Fuhrpark & Pflichten  ← recurring obligations · vehicles · defects (`/firma`, page title "Fuhrpark & Pflichten")
├── (not in the sidebar) Orte  ← venues with zones/rows and location agreements (`/orte`), linked from each Markt page and Strg+K (2026-12-08)
├── (hidden for now, `lib/modules.ts`: Team · Finanzen · Buchungen · Kernaufgaben, their routes show "noch nicht freigeschaltet")
├── (retired 2026-12-08) Board (`/board` → `/`) and Benachrichtigungen (`/benachrichtigungen` → `/`, no bell, no notification center)
├── (bottom) Einstellungen     ← Firma (company data) · Benutzer & Rollen · Genehmigungen (Starter-Liste, Saison-Buchung Vorlagen) · [Rechtliche Werte with Team] · Bibliothek (= Märkte & Vorlagen)
└── (bottom) Profil: Design (System/Hell/Dunkel) · Sprache · Tastenkürzel · Abmelden
```
Naming (UX-D12, 2026-12-01): **Fuhrpark & Pflichten** is the sidebar entry, page title (H1, browser tab "Pflichten ·
Fuhrpark & Pflichten") and breadcrumb for what the route `/firma` holds (the route stays); its tab "Pflichten" keeps that
name. **Firma** only names the company data in Einstellungen → Firma. **Märkte & Vorlagen** is the sidebar name of
Einstellungen → Bibliothek (the tab inside Einstellungen keeps "Bibliothek"). The old route `/logbuch` redirects permanently to `/genehmigungen` (query strings such as
`?genehmigung=<id>` stay intact).

## 3. App shell

```
┌ Sidebar 232 px ─┬ Top bar: Veranstaltungen › Food & Wine Neuss   [🔍 Suchen oder Befehl … Strg+K]  [+ Neu]      ┐
│ marktwerk       │─────────────────────────────────────────────────────────────────────────────────────────┤
│ Übersicht       │                                                                                         │
│ Veranstaltungen │  Page (own URL)                                         ┌ Vorschau ───────┐             │
│ Kalender        │                                                         │ card, top right │             │
│ Genehmigungen 7 │                                                         └─────────────────┘             │
│ ▸ Stammdaten    │                                                                  ┌ Drawer (right) ─────┐│
│ Einstellungen   │                                                                  │ real work           ││
│ Profil ▾        │                                                                  │                     ││
│                 │                                                                  └─────────────────────┘│
└─────────────────┴─────────────────────────────────────────────────────────────────────────────────────────┘
```
- **Sidebar** (232 px): logo "marktwerk", then **four daily entries**: Übersicht · Veranstaltungen · Kalender ·
  Genehmigungen (UX pass, product owner 2026-10-22). **Märkte & Vorlagen** (added 2026-12-01, UX-D12, moved into the
  Stammdaten group the same day by the product owner; the decision of 2026-12-08 promotes it into the daily entries,
  the code still has it first in Stammdaten):
  it opens Einstellungen → Bibliothek and is the current entry there and on a market's pages under `/vorlagen`, for
  roles with `template:read`. The global **Board** is retired (2026-12-08): `/board` redirects to the Übersicht, and
  "+ Neu → Aufgabe" outside an event page and Strg+K "Aufgabe anlegen" open the new-task dialog on the Übersicht
  (`/?neu=1`, event to pick; the task then opens on its event's page). Team and Finanzen join them when their modules return. The red
  badge on Genehmigungen is the number of permits needing action (core `isPermitActionable`, the same rule as the
  focus chip "Handlungsbedarf" on the Genehmigungen page): "Termine geändert", open ones without apply-by or with it
  passed or within `permit_horizon_days`, applied ones whose expected decision has passed, granted ones expired or
  expiring within 60 days. Below, the
  collapsible group **Stammdaten** (Märkte & Vorlagen · Kontakte · Aussteller · Wissen · Archiv · Fuhrpark & Pflichten; **Orte** left the sidebar on 2026-12-08, reachable from each Markt page and Strg+K), collapsed by default; the
  state is remembered per browser (cookie `mw_nav_stammdaten`) and the group opens by itself when the current page is
  inside it. Entries a role may not read are hidden (`can()`), as are the entries of hidden modules. The former
  group "SPÄTER" (Buchungen · Postfach · Inventar) and the Benachrichtigungen entry are gone. At the foot of the
  navigation **Einstellungen** (UX-D12, for roles with `settings:read`; current on every Einstellungen tab except
  Bibliothek, which is "Märkte & Vorlagen"), then the **profile** (name, role); its menu holds Design (System / Hell / Dunkel), Sprache, Tastenkürzel and
  Abmelden. Einstellungen is not in the profile menu (UXF2, 2026-12-02); it is at the foot and in Strg+K.
  A button at the sidebar's top right **hides the sidebar** on wide screens (remembered per browser, cookie
  `mw_nav_hidden`); the top bar then shows a button at its left to bring it back. On phones the same button closes the
  slide-in navigation.
- **Top bar:** breadcrumb only below a top-level page (e.g. "Veranstaltungen › Food & Wine Neuss"; on a top-level
  page it would repeat the H1, so it is left out), with a small **"←"** before it: back to the page you came from in
  this tab, with its filters (drawers, Vorschau and filter changes don't count as pages, so it never reopens a closed
  drawer), or to the parent crumb when the page was opened directly. Then the visible search field "Suchen oder Befehl …" with Strg+K hint
  (opens the command palette), **"+ Neu"** (shortcut `C`; context-aware: new task on an event's Checkliste, new event in
  Veranstaltungen…). "+ Neu" also offers **Besprechung** (CF9-1, right after "Einzeltermin", for everyone with `appointment` write, i.e. the office incl. `staff`; also
  Strg+K "Besprechung anlegen"): a modal dialog mounted in the app layout, so it opens on every page via `?neu=besprechung`
  (`&datum=YYYY-MM-DD` pre-fills the day, `&bearbeiten=<id>` edits an existing Besprechung; closing removes the parameters).
  Fields: Name, Datum, **Ganztägig** (switch, on; off shows Von/Bis), Wo (venue list or "Adresse eingeben …", one of the two),
  Ansprechpartner (search in the contacts, or "Neuer Kontakt …" with Name/Telefon/E-Mail and "Als Kontakt speichern", checked
  by default), Notizen. Errors show in German at the bottom and the focus goes to the wrong field; success toasts "Besprechung
  angelegt" with Rückgängig (archives it) / "Besprechung gespeichert". There is no notification **bell** (removed 2026-12-08).
- **Content:** one page. Vorschau and drawers open over it (§4). **A row or box opens its record when clicked
  anywhere**, not only on its title (event rows → the event's Zusammenfassung, task rows → the task drawer); links and buttons
  inside it keep their own action, Cmd/Ctrl-click opens a new tab. Checklist icons (Übersicht task icons, the event's "Was fehlt"; the
  Kernaufgaben panel while it is shown) mark a task done with undo; a done Kernaufgabe's ✓ reopens it.
- **Below 1024 px** the sidebar collapses to icons, then to a hamburger menu; pages go single-column. Staff/shift
  screens have a **390 px mobile variant** (Team · Schichten; hidden with the Team module for now); field crew get magic-link pages in Phase 2.

## 4. Pages, preview and drawers

| Surface | Use for | Behaviour |
|---|---|---|
| **Page** | Modules and records that are work surfaces: event (with tabs), template editor, month close, Genehmigungen | Own URL, breadcrumb, browser back/forward |
| **Vorschau** (quick preview) | Looking at a record from any list without leaving it: key facts, health, next deadlines | Small card/sheet top right; 👁 icon on the row or **Space**; **Enter** opens the page, **Esc** closes; read-only apart from one primary action |
| **Detail drawer** | Real work on one record while the list stays visible: task, permit, payable/instalment, shift | Slides in from the right; full editing and activity (no comments, decision 2026-10-22); Esc closes |
| **Modal** | ≤ 8 fields, quick creation (new task, new contact) or confirming something irreversible | Centered; never for a form someone might abandon halfway |
| **Side sheet (stepper)** | Multi-step flows that need the page behind them: "Markt planen" (3 steps), "Auf Veranstaltungen anwenden…", "An Märkte weitergeben…" | Wide sheet from the right with steps |

**Event page header and tabs** (UX pass 2026-10-22: health once, less chrome). Header: title with colour marker, type
tag and the **status chip** (geplant, bestätigt, …), one **"…" menu** at the right (Bearbeiten, Verschieben, Status ändern, and for owner/manager a last, separated, red **Veranstaltung löschen**:
every action stays reachable by keyboard; "abgerechnet" is not offered while finance is hidden; löschen is permanent and the one deliberate exception to "undo toasts over confirmation dialogs": an `alertdialog` asks to type the event's exact name, and shows instead of the input what blocks it, i.e. payments, expenses, shifts or documents, counted incl. archived ones and documents on its tasks, with a hint to cancel instead; the list of what goes with it counts the date's own permits (scope `event`, deleted with it; the dialog text still reads "… werden archiviert, im Logbuch wiederherstellbar", a leftover of SAI7), while the Markt's season permits stay and get "Termine geändert"; afterwards the page returns to the list with a plain toast, no undo; 2026-11-04), then one meta line
(date, times, KW · venue link). There is no separate health indicator in the header (the Zusammenfassung status line and "Was
fehlt" carry it), no Buchung menu or chip while booking is hidden, no setup time (it is in Nächste Termine) and no
"Vorlage" (it moved into Eckdaten). Tabs, flat with no "Mehr" menu (decided 2026-12-09): **Zusammenfassung · Checkliste ·
Genehmigungen · Dokumente · Verlauf** (renamed 2026-11 from Überblick · Board; URLs unchanged); Dokumente carries its count
(UX-039), Verlauf shows only for roles that may read the audit log. **Notizen** are not a tab: the Zusammenfassung has a
Notizen panel (editable for event writers, an excerpt for the others) whose link "Alle Notizen & Fürs nächste Mal →"
opens `/notizen`, which keeps its own URL. Team and Geld return with
their modules. Counts: Checkliste shows the open tasks as text ("29 offen"), with "· ⏱ N überfällig" in red after it when tasks are overdue (no ▲/■; CF9-5), Genehmigungen shows a number only when permits
are missing (a complete "5/5" says nothing). The **Genehmigungen** tab lists the permits in two groups, "Gilt für die
ganze Saison" (the Markt's season permits and Saison-Buchungen) and "Nur für diesen Termin" (its own permits); the
whole row opens the permit. On phones (390 px) nothing overflows: the "…" menu is the only action, tabs scroll inside their
bar, and "Was fehlt" rows put the title on its own line with the due badge and actions below.

**Event Zusammenfassung** (tab renamed from Überblick 2026-11-03; decision 2026-10-22: an event is a bundle of to-dos;
the page answers "is this market on track, and what's missing?"). Top to bottom: (1) **status line** with days until the market ("in 12 Tagen", "läuft heute",
"vorbei"), tasks done x/y with a slim bar and permits granted a/b, each piece linking to what it summarises; (2) **Was
fehlt**: open tasks that are overdue, blocked/waiting or due within 7 days (snoozed ones stay out) plus required permits
not yet granted, by due date (Kernaufgaben first while they are shown), each task row led by the "Erledigt" tick and ending with the snooze menu
(undo toasts), permit rows opening the Genehmigungen drawer, "Alles im Plan" when empty; (3) **Kernaufgaben** checklist with
state per row (erledigt · offen · bald fällig · überfällig · zurückgestellt), the star only in the heading (**hidden**
with the Kernaufgaben, `HIDDEN_MODULES.keyTasks`);
(4) **Nächste Termine**, upcoming dates first, past ones collapsed; (5) **Eckdaten** and **Regeln der Art**, collapsed with a
one-line summary and editable as before. The tab bar already shows the counts, so there is no separate "Zustand" panel.
Rules live in `packages/core/src/events/overview.ts`; task rows open the task drawer on the same page (`?aufgabe=<id>`).

### Opening things
| Action | Mouse | Keyboard |
|---|---|---|
| Open (page) | click on the row | Enter |
| **Vorschau** | 👁 icon on the row | Space |
| Open in a new browser tab | Ctrl/⌘+click (browser-native, never overridden) | — |
| Open the drawer for a row | row action or the item's primary link (e.g. a task title) | Enter on a row |
| Close Vorschau / drawer | × or click outside (Vorschau only) | Esc (focus returns to the row) |

### Linkable overlays (implementation detail, ADR 0019)
Vorschau and drawers are addressed by search params on the current page. As built in M1: **`?vorschau=<id>`** (the
list page knows which record kind it shows; a Besprechung on the Kalender and the Übersicht is **`?vorschau=besprechung:<id>`**, the Kalender's event popover **`?vorschau=veranstaltung:<id>`**; Team uses **`?person=<id>`**) and, for the generation sheet,
**`?erzeugen=1[&vorlage=<presetId>|&neu=1]`** on `/veranstaltungen` (`neu=1` opens the new-market form). Drawers (from M2) follow the same idea, e.g.
`?detail=task:<id>`. A copied link reopens the same page with the same overlay; closing a Vorschau replaces the URL
(it does not pile up history entries). Pages read the param on the server and render the overlay with the page, so a
hard refresh keeps it.

## 5. View catalogue (Phase 1)

Every view is a route-level page; drawers are listed where a record usually opens as a drawer instead of a page.

| View | Route | Purpose |
|---|---|---|
| Übersicht | `/` | Start screen for everyone: Heute & nächste Tage (main panel), Dieses Wochenende (info box), Genehmigungen (bottom: the permits needing action, then Demnächst; no KPI or season strip) |
| Kalender | `/kalender` | Company-wide calendar with layers (below) |
| Board | `/board` → `/` | **Retired** (2026-12-08): the route redirects to the Übersicht; its Bereitschaft, Matrix, Spalten and people-rail views and `@dnd-kit` are gone. An event's tasks live in its Checkliste |
| Aufgabe | drawer `?aufgabe=<id>` on the event's Checkliste (`/veranstaltungen/[id]/board`), its Zusammenfassung and the Übersicht (`?detail=task:<id>` also opens it) | Description, check items, evidence, optional completion note, snooze ("Zurückstellen"), activity (a closed disclosure), status: **Erledigt** as a toggle (primary while open; pressed and green with the filled tick while done or skipped, a second click reopens), **Wartet** toggle while open (asks for the reason first, HN-04; pressed while waiting, a second click makes it open again). **No status menu** (decided 2026-12-09): Erledigt and Wartet are the only statuses set by hand; In Arbeit, Blockiert and Übersprungen still show where the data has them. Readers without write see "Status: <badge>" (colour + icon + text) instead of the buttons. The carried-over count and the origin of the task are not shown; the "Kernaufgabe" toggle explains itself in one line and the star carries the tooltip "Kernaufgabe – eine Aufgabe, die jeder Markt braucht" (no comments, client decision 2026-10-22). **Benachrichtigung** (CF9-3): one line "Mail · 1 Tag vorher an dich" (Team visible: "… an Anna") with "Ändern" opening the same fields as "Neue Aufgabe" inline (saved through `updateTask`, undo toast): checkboxes Mail / WhatsApp, select "Wann" (Sofort beim Anlegen · Am Fälligkeitstag · 1 Tag vorher · 3 Tage vorher · 1 Woche vorher · Eigenes Datum/Uhrzeit, the relative ones disabled without a due date; custom shows a date-time field read as Berlin time), recipient line "An: dich (<E-Mail>)" while Team is hidden (the signed-in user who sets it, stored as `notify_user_id`; WhatsApp hint "Du hast keine Telefonnummer hinterlegt."), "An: <Zuständig>" once Team is visible (hints for a missing assignee / email / phone from has-flags only, no staff contact data in the browser), and the always-visible note "Versand folgt, sobald Mail und WhatsApp angebunden sind." (nothing is sent yet). "Neue Aufgabe" shows the same fields below the category row. **Kontakt** (Fahrplan R24, gap G7; below the fields, above Beschreibung; only with `contact` read, so field users see nothing): the contact the task is about in a card: name, the kind as a badge ("Behörde", "Eigentümer" …) and "Ansprechpartner: …", **Anrufen** (`tel:`, primary) and **E-Mail** (`mailto:`) as 44 px buttons on phones (`ContactReach`), "Keine Telefonnummer und keine E-Mail hinterlegt." when it has neither, **"In Kontakte öffnen"** (`/kontakte?vorschau=<id>`), and for writers **Ändern** and **Entfernen**. Without a contact a dashed card says **"Vorschlag: <Name> (Behörde | Eigentümer des Orts)"** with **Übernehmen** (one click sets it) and **Anderen wählen**; the suggestion is never saved by itself (rules: core `suggestTaskContact`, see the data model) and only writers see it. With no suggestion: "Kein Kontakt" and **"Kontakt wählen"**. Choosing opens the shared contact picker inline ("Kontakt suchen", the contacts load when it opens; "+ Neu …" creates one in place for `contact` writers) with Abbrechen; every set, change and removal toasts ("Kontakt „Ordnungsamt“ bei „…“ eingetragen" / "Kontakt bei „…“ entfernt") with Rückgängig. Aktivität says "… hat den Kontakt „…“ eingetragen / entfernt". A task of a market's date has **"Fürs nächste Mal notieren"** above Aktivität (R25, see "Fürs nächste Mal"). Permits create no tasks (ADR 0026) |
| Archiv | `/archiv` → `/archiv/veranstaltungen` · `/archiv/dokumente` · `/archiv/genehmigungen` | Everything past in one place (decision 2026-11-03), one section per URL behind segmented links. **Vergangene Veranstaltungen**: events whose last day is over, newest first, year select, type chips, search; rows open the event, the eye its Vorschau, and **"Als Vorlage speichern"** (`?vorlage=<eventId>`, template:write) opens the new-market form prefilled from the event (name, type, venue, length, times, prices); the new market's tasks are copied from the event's market (else the master); nothing is saved until confirmed, the event stays as it is. **Dokumente**: every live document the person may read (finance and team ones stay out while those modules are hidden), newest first, search over file name and description, a select for the kind; the file opens via `/api/documents/<id>`, "Gehört zu" opens its event, task, permit, venue or vehicle. **Aktivität** moved to Einstellungen (2026-12-09; `/archiv/aktivitaet` redirects). **Alte Genehmigungen**: not required and run-out permits, searchable; a row opens the permit drawer in place. **Every section shows 50 rows per page** with a pager ("1–50 von 148", ← 1 … 4 5 6 … →, `?seite=`; filters start again at page 1) |
| Veranstaltungen | `/veranstaltungen` | Opens at the **current week**: default filter "Aktuell & kommend" (running and upcoming, all seasons; past ones via the status or season select, `?status=alle`), no Liste/Kalender toggle (the Kalender page covers it; `?ansicht=kalender` redirects there), no health column, "abgerechnet" reads as "vorbei" while finance is hidden. KW column, type filter chips, Vorschau `?vorschau=<id>`, a **round colour dot** (12px) in the market colour before the market name, the name itself in the normal text colour and **no row background** (CF9-4, option C, decision 2026-11-04; the 2026-10-22 "never a background" rule holds); rows without a colour show the type square, cancelled rows keep the dot and are muted; hover, selected and focus are the same as on the other lists, **sortable columns** Datum (default, the only one with month headers) · Veranstaltung · Art · Ort · Status (`?sortierung=name|art|ort|status`, `&richtung=ab`; `aria-sort` on the header), the **Ort as a chip** that filters the list to that venue (`?ort=<id>`, shown as a removable filter), and per row the eye plus the **same "…" menu as the event page** (Bearbeiten incl. **Art** · Verschieben · Status · Veranstaltung löschen for owner/manager; HN-07–09, UT-14), one primary button **"Markt planen"** (beside it **"Saison planen"** for all markets at once, own page, see below) (3-step side sheet: pick a market, dates, preview) via `?erzeugen=1[&vorlage=<presetId>]`; picked days that follow each other become **one multi-day event** (Sa + So → one two-day event, never shorter than the market's length; a switch "Aufeinanderfolgende Tage zu einer Veranstaltung zusammenfassen", on by default, shows when it changes something; the preview lists one row per event and its × removes all of its days; HN-12, UT-16); in the date calendar (step 2)
public holidays are red with a dot, a **stiller Feiertag** (Karfreitag, Allerheiligen, Volkstrauertag, Totensonntag,
Heiligabend; FeiertG NW §6, §7 Abs. 2) gets an **amber warning badge** with the tooltip "Stiller Feiertag – Märkte meist
nicht erlaubt (5–13 Uhr)", and the **Easter and Whitsun weekends** (Sa–Mo) a quiet blue bar under the day number
(tooltip "Osterwochenende" / "Pfingstwochenende"); the legend lists all three. Nothing blocks the selection: the
preview (step 3) repeats the stiller Feiertag as a warning with its hours and the holiday weekend as a muted line that
does not count as a hint (R23); step 3 also lists the market's open **"Fürs nächste Mal"** notes above the dates, with the tick (R25); a single date without a market is "+ Neu → Einzeltermin" (`/veranstaltungen/neu`); **"Neuen Markt anlegen"** in step 1 has an optional **colour picker** (CF9-4, same as the Marktvorlage form), pre-selected with the colour the market would get anyway (the least used one), "Keine Farbe" selectable; every swatch's tooltip and a legend under the row name the active markets already using that colour ("Türkis – genutzt von: Flohmarkt Bilk"), unused colours read "noch frei"; under the fields a line says where the market's tasks come from for the chosen Art: **"Aufgaben aus: Typvorlage Flohmarkt"** or **"Aufgaben aus: Grundvorlage"** (ADR 0025) |
| Saison planen | `/veranstaltungen/saison-planen` | UX-D16 (decided 2026-12-01). Next season's dates for **all markets at once**, a classic page (ADR 0019) reached from the Veranstaltungen header (beside "Markt planen"), the Kalender header, Einstellungen → Bibliothek (Märkte) and the command palette; needs `event:write` like "Markt planen". Two selects on top: **Saison** (`?ziel=`, this year and the next two, default next year) and **Termine übernehmen aus** (`?quelle=`, the seasons before it with market dates, default the latest). One combined preview **grouped by market** (active, not archived markets with dates in the source season, by name): every date of the source season moved to the **same weekday in the same KW** (KW 53 → KW 52 in a year without one; at the turn of the year the nearest same weekday inside the season; core `moveToSeason`), keeping its length. A date whose KW already holds one of the market's dates (any status, cancelled too) is left out and named under the table ("1 Termin übersprungen: in der KW gibt es schon …"), so the page can be used again later in the year. **Nothing is pre-ticked**; per market "Alle auswählen" / "Alle abwählen". Each row: tick box, the date field (edit the date; the length stays), KW, the source date ("Vorlage 2027"), the hints of "Markt planen" (holidays incl. stille Feiertage, Ort already taken by another market, a date of this market in the same KW, in the past; hints never block) and × to remove it; "Vorschlag wiederherstellen" brings the market's proposal back. Markets without dates in the source season are listed below as links to "Markt planen". A sticky bar says "7 Termine für 1 Markt" with the primary button **"Erzeugen"**: one run, one transaction for all markets through the one instantiation path (tasks from each market's template, the Markt's permits and Saison-Buchungen (ADR 0026), `event.create` audit with source `season`); weeks taken by now are skipped again. Toast "N Termine für M Märkte angelegt · K übersprungen (schon geplant)" with **Rückgängig** (archives the untouched new dates); the page reloads the proposal with nothing ticked. "Kalender 2027" opens the Jahr view of the season |
| Veranstaltung | `/veranstaltungen/[id]` | Event, tab Zusammenfassung; the other tabs are sub-paths: `/board`, `/genehmigungen`, `/team`, `/geld`, `/dokumente`, `/notizen`, `/verlauf` (e.g. `/veranstaltungen/[id]/board`); the tab bar is flat, Dokumente and Verlauf are tabs and there is no "Mehr" menu (§4); `/notizen` is reached from the Zusammenfassung's Notizen panel, not a tab. The Notizen page starts with **"Fürs nächste Mal"** (the market's notes, see "Fürs nächste Mal" below), then the free text of the date; the Zusammenfassung of the market's next date shows the open notes under the status line. In the Verlauf a task's newest "Aufgabe erledigt" / "übersprungen" entry has **Wiederherstellen** while the task is still finished (reopens it, undo toast; user test 2026-11, UT-06). Every link to a market opens its Zusammenfassung |
| Orte | `/orte` (no sidebar entry since 2026-12-08: linked from each Markt page, the event header and Strg+K) | Venues: Name, Stadt, kommende Termine (zones, rows, capacity, landowner in the Vorschau `?vorschau=<id>`) |
| Ort | `/orte/[id]` | One venue. First two boxes (HN-15): **Veranstaltungen an diesem Ort** (Kommende · Zuletzt, whole rows open the event; "Alle Veranstaltungen →" opens the list filtered to the venue, "Ältere im Archiv →" the Archiv searched by its name) and **Märkte an diesem Ort** (rows open the market's Vorschau in the Bibliothek); then address, zones and rows, location agreements. No permits: they belong to the Markt (ADR 0026) |
| Event › Genehmigungen | `/veranstaltungen/[id]/genehmigungen` | The event's permits in two groups: **Gilt für die ganze Saison** (the Markt's `market_season` permits and the Saison-Buchungen covering it) and **Nur für diesen Termin** (scope `event`, e.g. Halteverbot); rows open the drawer in place. **"+ Genehmigung anlegen"** adds a permit for this date (scope `event`, opens in the tab's drawer, undo archives it) and **"+ Aufgabe"** a task of this event in the category Genehmigungen (no C hint: C stays "+ Neu"; the task opens on the Zusammenfassung). Both also in the empty state (HN-16) |
| Genehmigungen & Buchungen | `/genehmigungen` (was `/logbuch`, permanent redirect) | [ADR 0026](../architecture/adr/0026-market-owned-permits-and-season-bundles.md). **Saison-Buchungen (marktübergreifend)** on top (e.g. Toiletten: "N Märkte · N Termine"), then **one group per Markt**: its season permits, then "Pro Termin" (the per-date permits, summarised as "N offen" / "alle erteilt"), then "Weitere Einzeltermine". Filters: Saison (`?saison=`, `alle`), Status focus (`?fokus=actionable` "Handlungsbedarf", `?fokus=dates_changed` "Termine geändert"), Kategorie (`?kategorie=city|external`), Markt (`?markt=`). "Vorlagen & Standards" links to Einstellungen → Genehmigungen; "Vorlagen bearbeiten" on a Markt group to its blueprints. Rows open the permit drawer `?genehmigung=<id>` |
| Genehmigung | drawer `?genehmigung=<id>` | Status flow Offen → Beantragt → Erteilt (Extern: Bestellt → Bestätigt; the primary button is the next step, "Nicht nötig" in the menu), the "Termine geändert seit Antrag — nachmelden?" alert with **"Als nachgemeldet markieren"**, details, the covered Termine with a quiet **"Termine kopieren"** (plain text for an e-mail), documents and fees |
| Einstellungen → Genehmigungen | `/einstellungen/genehmigungen` | **Standard-Genehmigungen (Starter-Liste)** (`permit_starter_item`: title, Stadt/Extern, per Saison/per Termin, for Städtisch/Privat/alle, lead time, fixed deadline) and **Saison-Buchung Vorlagen (marktübergreifend)** (`season_bundle_template` with its Märkte) |
| Team · Stunden | `/team` | Staff list (M1), Vorschau `?person=<id>`; month grid hours, remaining allowance, month-close stepper and Schichten je Veranstaltung from M4 |
| Person | `?person=<id>` on `/team`; page `/team/[id]` planned (M4) | Contract, hours history, shifts |
| Finanzen · Zahlungen | `/finanzen` | Payables with inline instalments, receipts; drawer `?detail=payable:<id>` (M5) |
| Fuhrpark & Pflichten | `/firma` (sidebar, page title and breadcrumb: Fuhrpark & Pflichten, UX-D12) | Obligations, vehicles, defects (tabs); one filter row, no column prints over another |
| Aussteller | `/aussteller` | Vendor list (read-only): Name, Sortiment, Stadt, Stammaussteller; the rest in the Vorschau. **A–Z selector** (CF9-7, shared with Kontakte): a row "Alle · A B C … Z · #" above the list filters by the first letter of the display name the list sorts by (`?buchstabe=A–Z|#`; Ä→A, Ö→O, Ü→U, É→E, "#" = digits and anything else; leading quotes/brackets are skipped); combines with search and the other filters, drops the page, letters with no entries under the other filters are disabled (not links), the active one has `aria-current` |
| Kontakte | `/kontakte` | Authorities, landowners, suppliers, services (Vorschau `?vorschau=<id>`). The same **A–Z selector** as on Aussteller (`?buchstabe=`; the kind chips' counts follow the letter) |
| Einstellungen → Bibliothek | `/einstellungen/bibliothek` | Grundvorlage (master task template), **Typvorlagen** (ADR 0025: one row per active Art with its Typvorlage, "Bearbeiten" opens it in the editor, or "Typvorlage anlegen", a copy of the published Grundvorlage named "<Art> – Aufgaben"), Märkte (presets with venue, rhythm, own task template, the **Kürzel** small and muted after the name; Vorschau `?vorschau=<id>`), "Weitere Ablaufvorlagen" (collapsed, the old per-type templates; one whose Art has no Typvorlage offers **"Als Typvorlage verwenden"**, toast, no dialog). The sidebar entry **Märkte & Vorlagen** leads here (UX-D12); `/vorlagen` redirects here |
| Markt bearbeiten | `/vorlagen/[id]` | The market page: first **"Fürs nächste Mal"** (the market's notes with the field, R25), then the edit form of the market (preset); the colour picker lists the *other* active markets per colour (legend + tooltips). **Kürzel** (optional, Fahrplan R15) next to Dauer: 1–4 letters or digits, typed letters turn into capitals; empty, the placeholder and the hint show the code derived from the name ("Leer lassen, dann gilt „NW“ aus dem Namen."); a code another active market already has is refused at the field ("Dieses Kürzel hat schon ein anderer aktiver Markt. Bitte ein anderes wählen."). Derived codes: one word → first three letters ("ALT"), several → initials ("KS"), words like "Flohmarkt" and articles skipped, kept apart from every other market's code (core `marketShortCodes`). "Neuen Markt anlegen" sets no Kürzel (the derived one applies). Below the form the Markt's **Genehmigungen** (its blueprints, `market_permit_blueprint`: add, edit, archive; ADR 0026) and a link to its Ort. (The Saison panels of Fahrplan R12 are gone, [ADR 0024](../architecture/adr/0024-recurring-work-three-levels.md): season work shows as permits in Genehmigungen & Buchungen and as Pflichten.) |
| Vorlage (Ablauf) | `/vorlagen/ablauf/[id]` | Timeline template editor (Excel-like grid + timeline ruler); used for the Grundvorlage, a market's own template and the other templates, its back link goes to the Bibliothek. Items have no permit link any more (ADR 0026); the Grundvorlage has a plain item "Genehmigungen & Buchungen prüfen". **"Kontakt der Aufgabe"** (Fahrplan R24): Keiner · Behörde · Eigentümer des Orts; new tasks get that contact from the Markt's blueprints or the event's Ort, existing tasks stay as they are (the hint says so) |
| Auf Veranstaltungen anwenden … | `/vorlagen/ablauf/[id]?v=<n>&anwenden=1` | Side sheet with two steps (Wählen → Vorschau), from the published version's bar or the "Version veröffentlicht" toast. Lists upcoming events that have an older checklist of the template or are linked to it through their market. **Nothing is pre-selected**; "Alle N mit Änderungen wählen" is the one bulk choice, "Nur mit Änderungen" (on) hides targets without changes, search covers names and dates. Step 2 lists per target the new, changed, removed and cancelled rows and what stays (done, edited by hand); the button reads "Auf 3 Veranstaltungen anwenden". Applying goes through the one propagation path (`applyTemplateVersion`); done, skipped, cancelled and hand-edited tasks are never touched; hand-set due dates and assignees stay |
| An Märkte weitergeben … | `/vorlagen/ablauf/[id]?v=<n>&weitergeben=1` | [ADR 0025](../architecture/adr/0025-template-chain-and-carry-forward.md). Only on the **Grundvorlage** and a **Typvorlage** (badge "Typvorlage" and a note in the editor), from the published version's bar or the "Version veröffentlicht" toast (which offers this instead of "Auf Veranstaltungen anwenden …" there). Side sheet, one level down: from the Grundvorlage the Typvorlagen and the markets copied straight from it, from a Typvorlage the markets copied from it (two groups, Typvorlagen first). **Nothing is pre-selected**. Each row: market or Art, "Markt-Vorlage" / "Typvorlage", "Kopiert aus Version n · eigene Version m", the counts (neue · geändert · zum Entfernen angeboten · bleiben, wie sie sind). Rows that cannot be picked say why: "Hat diese Version schon", "Hat einen offenen Entwurf: erst veröffentlichen oder verwerfen", or nothing to take over. A ticked row opens its preview: new and changed items (which fields), kept items ("Im Markt geändert, bleibt"), and each offered removal as its **own unticked box** ("„Plakate“ entfernen", "mit Unteraufgaben" for a parent). Footer: **"auch auf kommende Termine anwenden"** (off; the picked markets' upcoming dates take over the new version with the "Auf Veranstaltungen anwenden …" merge rules) and "An 2 Vorlagen weitergeben". Toast "Weitergegeben an Nippes, Ehrenfeld". No cascade: the markets of a Typvorlage get the change only through a second push from it |
| Wissen | `/wissen` | Knowledge base. Hidden for now (2026-11): no sidebar entry, the route shows "noch nicht freigeschaltet" (UX-D7) |
| Benachrichtigungen | `/benachrichtigungen` → `/` | **Retired** (UX-D11 2026-12-01, removed 2026-12-08): the route redirects to the Übersicht, the single list of what is due; no bell, no notification center. Personal notifications are still recorded for the daily digest and e-mail later |
| Einstellungen | `/einstellungen` | Users & roles, legal parameters, company settings; **Aktivität** (`/einstellungen/aktivitaet`, owner and management, `audit:read`): the audit log in plain words (Zeitpunkt · Wer · Änderung · Betrifft, linked), sortable by time and person, filters Bereich, Wer, search and a day range |

Modules whose data arrives in a later milestone exist from M1 as routes with a "coming soon" page, so the sidebar never
leads nowhere.

### Fürs nächste Mal (Fahrplan R25, research 13 G9)
Every client checklist sheet ends with a box for what should go differently next time. In marktwerk these are short
notes **against the market** (preset), written at a date (or on the market page) and shown when the **next date** of
that market is prepared. They extend the event's Notizen (the free text of one date stays as it is) instead of
replacing them. Everybody who works at a date may write and tick notes (permission `nextTimeNote`; field users only at
their dates); an Einzeltermin without a market has none ("Dieser Termin gehört zu keinem Markt. …").
- **Writing**: a text field "Neue Notiz fürs nächste Mal" (placeholder "z. B. Strom am Stand 12 fehlt", at most 500
  characters, the counter shows from 400) and **"Notieren"** (Strg/⌘+Enter too). Toast "Notiert fürs nächste Mal" ·
  Rückgängig (the author takes the note back). Errors stay at the field ("Bitte einen Text eingeben.").
  Places: the event's **Notizen** tab (first section "Fürs nächste Mal", the free-text "Notizen" below it), the
  **task drawer** of any task of a market's date (a quiet button "Fürs nächste Mal notieren" above
  Aktivität opens the field in place with the line "Kommt zum Markt „…“ und steht beim nächsten Termin oben."; Esc
  closes only the field; the task is kept as the note's origin), and the **market page**.
- **A note row**: the shared tick (empty ring, §6 "One tick for every task row"), the text, and one muted line
  "<Autor> · notiert am 19.10.2026 · Termin So 18.10.2026 (link) · Aufgabe „…“" ("auf der Marktseite" without a date).
  The tick marks it **Erledigt** at once (optimistic), toast "Erledigt: „…“" · Rückgängig. Done notes fold into
  "› Erledigt (n)" (the last 20, "Die letzten 20 von 34." below), where the filled tick reopens one. Nothing is
  deleted; a note stays open ("behalten") until someone ticks it.
- **Where open notes show**: (1) the **Zusammenfassung of the market's next date** (the first not cancelled date that
  starts after today, core `nextDateToPrepare`) right under the status line: Panel "Fürs nächste Mal" with "n offen",
  the line "Notiert bei früheren Terminen von „…“. Abhaken, was erledigt ist." and "Alle Notizen →" (Notizen tab,
  `#fuers-naechste-mal`); only notes written before that date count (`isNoteForDate`), nothing shows on other dates
  or when none is open. A ticked note leaves the panel (the toast brings it back). (2) The **Notizen tab** of every
  date of the market: all notes, with "Der nächste Termin ist So 29.11.2026. … Zum nächsten Termin" (or "Dieser
  Termin ist der nächste …"). (3) The **market page** (`/vorlagen/<id>`), at the top, with the field
  (notes written there have no date). (4) **"Markt planen", step 3** (Vorschau), above the dates: "Fürs nächste Mal ·
  n offen" with the open notes and the tick; nothing when there are none.
- Rules `nextTimeNoteProblem`, `nextDateToPrepare`, `isNoteForDate` in `packages/core/src/events/next-time-notes.ts`;
  table `next_time_note` (data model).

### Auch für künftige Termine (ADR 0025, Fahrplan TV11/TV12)
Changes on a market's date reach the market's template and its later dates only by an explicit tick; only people
with `template:write` (owner, manager) see any of it, field users and staff never do. Nothing is ever pre-ticked.
- **Task drawer** of a top-level task on a market's date (manual or from the template): under the editor of title,
  description and evidence a checkbox **"Auch für künftige Termine von <Markt>"** (off every time the editor opens)
  with the hint "Schreibt die Aufgabe in die Vorlage des Markts und in seine späteren offenen Termine." Saving with
  it ticked saves the edit (its own undo toast) and then carries the task as it is now (due date and subtasks
  included): toast "„…“ für künftige Termine übernommen: Vorlage und 3 Termine" · Rückgängig.
- **"+ Aufgabe"** on a market date's Checkliste offers the same checkbox below Beschreibung.
- **Löschen** has no dialog; for a task that is in the template its toast carries a second action next to
  "Rückgängig": **"Auch aus künftigen Terminen entfernen"** (toast "„…“ aus der Vorlage und 2 künftigen Terminen
  entfernt" · Rückgängig). Toasts can carry such a second, forward-only action (`Toast.secondary`; Strg+Z never
  runs it).
- **"Markt planen", step 3**, below "Fürs nächste Mal": **"3 Änderungen vom So 14.03. sind noch nicht in der
  Vorlage"** with the line "Angehakte Änderungen kommen mit „Erzeugen“ in die Vorlage von <Markt> und damit in die
  neuen Termine. Nicht angehakte bleiben nur beim <Datum>." One row per change with a tick box (unticked): **Neu** ·
  title (· "mit <Unteraufgaben>"), **Geändert** · title · "geändert: Titel, Fälligkeit", **Entfernt** · title ·
  "beim <Datum> gelöscht". "Erzeugen" carries the ticked ones first, then creates the dates. Nothing when there is
  no previous date or no change. The task's Aktivität says "… hat die Aufgabe für künftige Termine übernommen /
  aus künftigen Terminen entfernt".

### Einzeltermin "Starten mit" and "Aufgaben importieren…" (ADR 0025, Fahrplan TV13/TV14)
- **"+ Neu → Einzeltermin"** (`/veranstaltungen/neu`, "Neuer Einzeltermin") starts with a card **"Starten mit"**:
  radio buttons **Markt …** (a searchable picker "Welcher Markt?"), **Typvorlage <Art>** (greyed "keine Typvorlage"
  when the chosen Art has none), **Grundvorlage**, **Leer**. Default: the Art's Typvorlage, else the Grundvorlage; it
  follows the Art until someone picks. Picking a market fills in Art, Ort, Anzahl Tage, Zeitplan and prices (all
  still editable). A line under the choice says what happens ("Die Aufgaben werden einmal aus „Südbrücke – Aufgaben“
  kopiert; der Termin gehört nicht zum Markt." / "Der Termin startet ohne Aufgaben. Du kannst später welche
  importieren."). The date never joins the market (no Kürzel, no "Auch für künftige Termine").
- **"Aufgaben importieren …"**: the Checkliste of every date has a **"…"** button next to "+ Aufgabe" (office:
  `task:write` + `template:read`) whose menu opens a side sheet (`?importieren=1`, linkable) in three steps:
  **1 Quelle** (Grundvorlage · Typvorlage · Vorlage eines Markts · Anderer Termin, each picker searchable),
  **2 Aufgaben** (one row per top-level task with "fällig <Datum>" and "n Unteraufgaben", tick boxes, nothing
  ticked; **"Alle auswählen"** is a button; a task this date has already shows **"schon vorhanden"** and can't be
  ticked), **3 Vorschau** (the chosen tasks with their due dates on this date, "sofort fällig" badges and "n
  Aufgaben sind sofort fällig" for dates already past, and what is not copied). "n Aufgaben importieren" closes the
  sheet; toast "3 Aufgaben aus „Südbrücke“ importiert" · Rückgängig (cancels the imported tasks nobody touched).

### Checkliste (an event's tasks)
> The global Board (`/board`) with its Bereitschaft, Matrix, Spalten and people-rail views was **retired** on
> 2026-12-08: the route redirects to the Übersicht and `@dnd-kit` is gone. The event's **Checkliste** stays, with
> keyboard navigation, the row's "⋯" menu, and subtasks nested by drag (see below).

**Checkliste** (the event's Checkliste tab, component `AblaufList`; decisions 2026-10-26, 2026-11-03 and
2026-12-08): every task of the event in one list, one line per task with aligned columns (tick · title with status
when not "offen" · category · due-ness only for overdue/today/waiting, "Erledigt <Datum>" when done · date · "…"),
grouped by phase relative to the market day: Überfällig & heute, Mehr als 4 / 3–4 / 2 Wochen vorher, Woche vor dem
Markt, Veranstaltungstag(e), Nach dem Markt, Ohne Datum. **Finished tasks stay in place**: in the phase of their due
date (one ticked off today stays in "Überfällig & heute" until tomorrow, so the row never jumps), and every finished
task of the event is listed, not only the last 14 days. Done and open must differ at a glance: done = filled green tick
(skipped: grey dash), tinted row, struck-through dimmed title; open = empty ring, full-contrast title. The same tick
unticks (undo toast either way, no confirmation, UX-D1). Sticky phase headers with date
range and "x von y erledigt"; hairline separators instead of cards. Click/Enter opens the drawer, J/K move, E ticks
off or unticks, A opens the row's "⋯" menu. On phones category and date move under the title, titles wrap to two lines.

**Row "⋯" menu** (`CardMenu`, the same choices as the drawer where they overlap): Öffnen · Zuweisen an … (with Team) ·
**Wartet …** (asks for the reason; "Wartet nicht mehr" while waiting; no other status, as in the drawer) ·
Zurückstellen › · Erledigt / Wieder öffnen · Löschen; no nesting items (decided 2026-12-09). **Subtasks by drag**
(ADR 0021): drop a row on another row to nest it, drag a subtask onto the "Aus „…“ lösen" bar or a phase header to
lift it out, with the undo toast ("„…“ ist jetzt Unteraufgabe von „…“" / "„…“ aus „…“ gelöst" · Rückgängig). New
subtasks are added in the task drawer.

**Toolbar (2026-12-10, kept simple on purpose):** one line with the search ("Aufgaben durchsuchen …"), the sort toggle
**Ablauf-Phase | Fälligkeit**, "+ Aufgabe" and "…" (Aufgaben importieren). **No status and no category filters**: a
checklist is short and its phase groups already show what is overdue and next; the tab label carries "N offen · N
überfällig". **No row checkboxes and no bulk actions**: the round tick completes a task, everything else is per row
("…" menu or drawer). Filters come back only if daily use shows they are needed. The scope "Alle | Meine | Offen"
returns with Team.

### Übersicht (start screen, one for everyone)
Decisions 2026-10-29 ("Zwei Fragen", per-market grouping), reworked by the product owner on **2026-11-13** (less
clutter, sections clearly told apart): **one main panel** for what to do, a separate **info box** for the weekend, the
permits at the bottom. No KPI strip, no season strip. Section titles sit outside their cards (see "Section headings" in §6).
1. **Date + KW line** and greeting.
2. **Heute & nächste Tage**, the main panel (named "Heute & überfällig" until 2026-11-13; left and widest from 1024 px, first on phones): the one place that says
   what to do today and what the next days need. Its groups, each opened by a coloured band (colour + icon + text +
   count): **Überfällig** · **Heute** · **Nächste Tage** (what the former "Diese Woche" section held: everything due in
   the next 7 days, with the date next to the words, "Sa 31.10. · In 2 Tagen") and, only when there are any, **Wartet
   auf Rückmeldung**. Every group is **bundled per market** in ranking order (`rankDue`: Kernaufgaben first while they are shown (hidden now, so no head start), then the
   soonest market), with one-click Erledigt and Zurückstellen with undo and the due words from `DueBadge`. No subtitle.
   **Pflichten** (research 10) show as soon as their reminder runs, like the reminder job: overdue in Überfällig; due
   today, inside the "Erinnerung ab" window or near the km target in Heute, with the due date next to the words ("Di
   10.11. · In 3 Wochen") and "Pflicht" in the second line, followed by its vehicle or Ort, or "Ganze Firma" for a
   company-wide one; the row opens the Pflicht. Only roles with
   `company:read`; a Pflicht whose lead is shorter than a week shows in Nächste Tage before its reminder starts.
   **Above the bands a group "Besprechungen heute"** (CF9-1) lists today's Besprechungen, all-day ones first, then by
   time ("09:30  Ortstermin · Heumarkt"); a row opens the Besprechung's Vorschau (`/?vorschau=besprechung:<id>`), J/K
   and Enter work as on every row; with no Besprechung today the group is not shown. No link to Benachrichtigungen
   (retired). Empty (nothing in any group) → "Nichts fällig."
3. **Dieses Wochenende**, an **info box** top right (below the main panel on phones). It tells, it does not list tasks:
   a tinted card (`accent-soft`, no border, no row lines, compact) with one entry per event of the weekend: colour
   marker and name (opens the event), the eye for its Vorschau, date · Ort, and the **status of its Checkliste**: a
   small meter plus "12 von 20 erledigt" (top-level tasks the person may see, done and skipped count as finished,
   cancelled ones not at all, like the Zusammenfassung), in red with the "!" and "· 3 überfällig" when tasks are
   overdue, green with the tick when all are done, neutral otherwise ("Noch keine Aufgaben" without tasks). Below it the **permit line** (UX-064, core `eventPermitLine`; nothing without `permit:read` or for finished events), colour + shield icon + text, worst first: "1 Genehmigung fehlt" / "2 Genehmigungen fehlen" in red (the rule of "Was fehlt", core `missingPermits`; a granted permit that ends before the first day counts, AU14) · "Noch nicht alle Genehmigungen erteilt" (neutral: none needs the office yet, but one is filed and waiting for the authority or not due yet; never "vollständig") · "Genehmigung läuft vor der Veranstaltung ab" (amber: all held, one ends before the last day) · "Genehmigungen vollständig" (green: every needed permit covers the whole event) · "Genehmigungen noch nicht geklärt" (no permit covers the date yet, never "keine nötig"). The link
   **"Alle Veranstaltungen"** sits next to the heading. No date-range line. When nothing is planned this weekend the
   same card shows **the next events** (the first one after the weekend and the others up to the end of its weekend,
   at most 4) under the line "An diesem Wochenende ist nichts geplant. Als Nächstes:". The former verdict (Im Plan ·
   Achtung · Nicht startklar), the "Top-5-Aufgaben" toggle and the "Nächstes Wochenende" row are gone: the tasks
   themselves live in the main panel. Entries are J/K rows (Enter opens the event, Space its Vorschau).
4. **Genehmigungen**, the **last section**, full width under both: the shield in the info colour next to the
   heading, "Zu den Genehmigungen" on the right. Two groups, each opened by a band like the main panel's (icon + text
   + count), a group without entries left out; both empty → "Keine Genehmigungen in Sicht."
   - **Handlungsbedarf** (only with `permit:read`, ADR 0026): permits and Saison-Buchungen that need action, at most
     8, in this order: "Termine geändert" (applied or granted, a covered Termin changed since: tell the authority),
     overdue and due-soon applications (within the permit horizon), overdue answers, expiring ones. Each row: title,
     Markt or "Saison-Buchung", the "Termine geändert" badge, the state badge and for open ones the due badge; a row
     opens the permit drawer on Genehmigungen.
   - **Demnächst** (CF9-6): other dated items further out than 7 days but inside the horizon, the same rows, snooze
     and J/K as elsewhere.
5. One calm line for tasks of past markets → Aufräumen (the cleanup drawer lists the titles it will skip).
**Phone (390 px):** everything stacks: main panel, weekend box, permits; a market running today moves the weekend box
to the top (below 1024 px). Inside the main panel (below 768 px) **Heute comes first** and **Überfällig shrinks to one
line** with its count and "Anzeigen" / "Ausblenden" (UX-006). The moves are CSS `order` only: DOM, Tab and J/K order
stay Überfällig → Heute → … and main panel → weekend box, so once Überfällig is opened on a phone, J/K and Tab reach
its rows before Heute (accepted, UX audit round 1). Nothing scrolls sideways.
Last in the main panel, **Weitere Aufgaben** (UX-013): open tasks without a market that no group shows
(undated, or due after Nächste Tage; a task with an overdue subtask stays in Überfällig), dated ones soonest first,
then the undated ones newest first, at most 50, with the same Erledigt (opening the drawer while subtasks are open,
R29) and Zurückstellen.
In every list a market shows its first 3 items and a group its first 10 markets; **"+ N weitere bei …" / "+ N weitere
Märkte" (or "+ N weitere Einträge" when rows without a market are among them) open the rest in place** (native disclosure, no navigation), drawn as a small bordered button with a chevron
so it reads as clickable. Past 10 hidden rows of one market it **links to the market's Zusammenfassung** instead
("Alle N weiteren ansehen →"), so a card never unfolds a hundred rows (HN-05). Every market heading (weekend box, the
per-market bundles) carries a **visible eye** that opens its Vorschau in place (`/?vorschau=<id>`, HN-06);
Space on the row still does the same. Rows open the task drawer on the Übersicht itself
(`/?aufgabe=<id>`); J/K move (main panel, then weekend box, then permits; also through opened disclosures), Enter opens.

### Benachrichtigungen (retired)
The company-wide notification center (decision 2026-10-22) and the bell are gone: `/benachrichtigungen` redirects to the
Übersicht (UX-D11, 2026-12-01; removed 2026-12-08), which is the single list of what is due. The deadline sweep no
longer creates company-wide notifications; personal notification rows and the `dailyDigest` job stay for e-mail later.

### Kalender (module)
- **Views:** Monat (with KW column), **"Liste · 6 Wochen"** and **Jahr** (below); phones open the Liste (decision 2026-10-28, cookie `mw_kal_phone`), an explicit `?ansicht=` wins. Same-day deadlines of one kind collapse into one entry ("65 Genehmigungen: Entscheidung erwartet"), "+ N weitere" opens **all entries of that day in a popover** in place (same chips, Escape closes; HN-10), with "In der Liste ab diesem Tag →" at its bottom, ←/→ change the month, the month title opens a month/year jump. Veranstaltungen keeps its own Liste/Kalender toggle;
  the Kalender module is the company-wide view across modules.
- **Jahr ("Jahresübersicht", Fahrplan R22, research 13 G2):** replaces the office's paper wall calendar.
  `?ansicht=jahr&jahr=2027` (no `jahr` = this year; ‹ › and ←/→ change the year, "Heute" goes back to this year).
  Twelve compact month grids (Mo–So with a KW column, Sa/So lightly shaded), each market date a **dot in
  the market colour with the market's Kürzel** ("● ALT"; Kürzel from `getMarketShortCodes`, R15); an event without
  a market (Einzeltermin) shows its type square without a code; a multi-day event has a dot on each day. Cancelled
  dates are faded with the Kürzel struck through. NRW holidays are tinted with a red day number, stille Feiertage
  get the amber warning icon (same rules as Monat, `holidays.ts`, R23); the name is in the tooltip and spoken.
  Every dot is a link to the event (new tab) whose plain click opens the **event popover** (the same one as Monat
  and Liste, also linkable with `?vorschau=veranstaltung:<id>`); its spoken name and tooltip read "Altstadt (ALT),
  Sa 6. März" plus "Tag 2/3", "abgesagt" and the holiday where they apply. The month title opens that month in
  Monat. Switching views keeps the browsed year (Jahr → Monat opens January of that year, this month in the
  current year). **Legend "Märkte"** below the grids, like the one on the wall: every active market of the shown
  types (at the chosen Ort) with colour, Kürzel, name and its number of Termine in the year (cancelled ones not
  counted), also markets without a date yet; inactive or archived markets only when they have dates; "Einzeltermine"
  last when there are any. Each line is a toggle button (pressed = shown) that hides or shows the market's dots;
  the hidden markets are in the URL (`?ohne=<id>,…,einzel`), kept across years, not saved per person; "Alle
  zeigen" clears it. While "Nur Achtung und Kritisch" or "Nur meine Zuständigkeit" narrows, markets without a date
  are left out. The **Ebenen** panel offers only the event types, Feiertage NRW and the narrowing there (no
  presets, no Fristen: the Jahr view shows no deadlines and no Besprechungen). **Printing** ("Drucken" or Strg+P):
  one A4 landscape page, three months across and four down, the title "Jahresübersicht 2027 · Stand <date>", the
  legend of the shown markets and the symbol line; sidebar, top bar, toolbar and Ebenen are left out (the sidebar
  and top bar never print, on any page). Code: `components/kalender/year-grid.tsx`, `year-legend.tsx`, query
  `getCalendarYear` (`server/queries/kalender-year.ts`), rules `events/year-overview.ts` and `monthWeeks` in core.
- **Layer panel ("Ebenen"):** collapsed behind an "Ebenen" button (state remembered, cookie `mw_kal_ebenen`).
  *Veranstaltungen* by type (Flohmarkt, Antikmarkt, Stadtfest, Food & Wine); *Fristen*: Genehmigungen, Raten &
  Zahlungen, Aufgaben, **Besprechungen** (CF9-1), Fahrzeuge & Pflichten; *Team*: Schichten; *Hintergrund*: Feiertage NRW. Hidden modules' layers
  are not offered. Default: events + Besprechungen + permits + obligations on (older saved selections show Besprechungen as on, see
  "Besprechungen" below). **No Aufgaben layer** since the user test 2026-11 (`HIDDEN_MODULES.calendarTasks`; tasks live on the Übersicht and each event's Checkliste).
- **Presets:** two, "Märkte" and "Märkte + Fristen" (= the default). **Narrowing:** "Nur Achtung und Kritisch", Ort
  ("Nur meine Zuständigkeit" returns with Team).
- **Besprechungen** (CF9-1): a neutral chip with a calendar-clock icon, "09:30" or "ganztägig" and the title, before the
  deadline chips of its day (all-day first, then by time); list rows likewise (time, title, place). A chip or row opens
  the **Besprechung-Vorschau** (`?vorschau=besprechung:<id>`, other params kept): title, date with weekday and KW, time, Wo (a
  venue links to its page, a typed address is text), notes, Ansprechpartner (name, phone as `tel:`, e-mail as
  `mailto:`), "In Kontakte öffnen" when it is a saved contact, **Bearbeiten** (`?neu=besprechung&bearbeiten=<id>`, the
  Vorschau closes) and **Archivieren** (undo toast; undo reopens the Vorschau). The same Vorschau opens on the
  Übersicht. "Nur Achtung und Kritisch" hides Besprechungen (they carry no urgency), "Nur meine Zuständigkeit" does not touch
  them, the Ort narrowing keeps those at that venue. "+ N weitere" counts them. The legend lists "Besprechungen" only while
  they are shown (not under "Nur Achtung und Kritisch"). **Besprechung per day:** for everyone who may write events, every day
  cell of the month grid and every date cell of the list has a small "+" ("Besprechung am Mo 07.12.2026 anlegen") that opens
  the dialog with that date (`?neu=besprechung&datum=…`, Vorschau parameters dropped); it shows on hover and keyboard focus
  and always on touch screens. "+ Neu › Besprechung" pre-fills today. **Privacy:** the Vorschau shows the Ansprechpartner
  block only with `contact` read and links the Ort only with `venue` read (plain text otherwise). **Office only:** Besprechungen
  use the own `appointment` grant (owner, manager, `staff`), so field users get no layer, no "Besprechungen heute" group and no Vorschau. Text lengths are capped (Name 200, Adresse 300, Notizen 2000, Kontakt 200 / E-Mail 254 / Telefon 40).
- **Entries:** month chips show the market colour bar with the market's **Kürzel** right after it ("▌ALT", Fahrplan
  R15; small bold capitals), the status icon and the full market name (up to two lines). In a narrow day column
  (chip under 7rem, usually weekdays) the name is hidden visually and the Kürzel stands in for it ("▌ALT ⌛"); the
  name stays in the tooltip and for screen readers. Events without a market (Einzeltermin) have no Kürzel and always
  show their name. The Liste keeps full names. A click on an
  event chip or list row opens the **event popover** in place, anchored to the chip/row (UT2-08, decision D2-8): type, status,
  date with weekday and KW, the times ("08–16 Uhr · Aufbau ab 06:00", the Zeitplan summary once it exists), Ort; a
  **"Status ändern"** menu (Entwurf / geplant / bestätigt, only the allowed transitions, only with `event` write; same
  service and undo toast as the event page; no Verschieben, no Absagen); **"Checkliste"** with the open and overdue
  task counts (with `task` read) → `/veranstaltungen/<id>/board`; primary **"Öffnen"** → the Zusammenfassung. Linkable as
  **`?vorschau=veranstaltung:<id>`** (written with `replaceState`, no history entry; other Kalender links never carry
  it); a link whose event has no chip on screen (other month, hidden layer, inside "+ N weitere") shows the event's
  Vorschau card instead. Esc closes, focus returns to the chip/row; in the Liste Enter or Space on a row opens it, the
  row's "Öffnen" still goes straight to the event. Chips and row names stay real links to the event, so Ctrl/⌘-click,
  middle-click and "In neuem Tab öffnen" open the event page. A chip inside "+ N weitere" opens it on top of that
  popover. The data comes with the Kalender's own query (task counts in one grouped query, no query per event).
- The layer selection is **saved per person** (`user_preference.saved_views`).
- Weekend marker **⚑** when a weekend has 4 or more events (the weekend cap).
- **Feiertage NRW** (Fahrplan R23, rules in `packages/core/src/dates/holidays.ts`): the day cell (Monat) and the date
  cell (Liste) show the holiday's name; public holidays are tinted red as before. **Stille Feiertage** (FeiertG NW §6,
  §7 Abs. 2) carry an amber warning icon and a tooltip "Stiller Feiertag – Märkte meist nicht erlaubt (5–13 Uhr)":
  Karfreitag (ganztägig), Allerheiligen and Totensonntag (5–18 Uhr), Volkstrauertag (5–13 Uhr), Heiligabend (ab 16 Uhr).
  Volkstrauertag, Totensonntag and Heiligabend are no holidays (no red tint, name in amber); they never count as days
  off for due dates or hours. The legend adds "Stiller Feiertag" when one is on screen.
- **Rollout:** M1 ships the Veranstaltungen and Feiertage NRW layers; the other layers appear as their modules land
  (Aufgaben M2, hidden since 2026-11; Genehmigungen M3, Arbeitszeiten & Abschluss and Schichten M4, Raten & Zahlungen M5, Fahrzeuge &
  Pflichten M6).

## 6. Interaction patterns

**Overlays:** when to use Vorschau, drawer, page or modal is in §4.

**Section headings** (product owner 2026-11-13, "option C"): a titled section shows its title **outside its card as a
real heading**: h2, 18 px, semibold (between the 22 px page title and the 15 px headings inside cards), a small gap
(8 px) above the card. Counts and short hints sit muted right after the title; the section's actions ("Alle
Veranstaltungen", "Zu den Notizen", "+ Pflicht", …) sit on the same line, aligned right. Inside the card the
coloured **group bands** (Überfällig, Heute, Nächste Tage …) are the second level, then the rows. Code: `Panel` with
`title` (+ `meta`, `actions`, `cardClassName`; `className` places the whole section) in `components/ui/panel.tsx`;
`PanelHeading` alone for a section whose body is several cards (Zonen on the Ort page). `PanelHeader` inside a card
stays for cards that are items of a list (a zone, an agreement) and for collapsible cards whose title is the toggle
(Eckdaten, Marktregeln, Steuer & Bank). Migrated so far: Übersicht, the event's Zusammenfassung (Was fehlt, Nächste
Termine, Notiz, Kernaufgaben/Team while visible), Genehmigungen, Dokumente, Notizen and Verlauf tabs, Ort page,
Pflicht and Fahrzeug pages, Kontakt form, Einstellungen → Firma and Bibliothek, Markt
(Vorlage) form, Ablauf-Vorlage editor. The hidden modules (Team, Finanzen, Geld tab) still use the
header inside the card until they return.

**Tables and lists:** resource name + count in the heading; row actions on hover/selection; bulk actions bar;
sticky header; column chooser; saved filters ("Ansichten") per list and per person (`user_preference.saved_views`);
Excel paste into grids (templates, hours).

**States:** skeletons shaped like the content; empty states that teach ("Noch keine Genehmigungen für diesen
Markt – aus Vorlage anlegen"); filtered-empty ("Keine Treffer – Filter zurücksetzen"); errors with retry and no data loss.

**Feedback:** optimistic + undo toast (5–8 s) for assign, move, tick off, mark paid. Money stays visibly
"wird gespeichert…" until the server confirms.
**Undo history** (handwritten notes 2026-11): every change whose toast offers "Rückgängig" also goes into a short
history (the last 10, at most 15 minutes old, in memory, so a reload clears it). A **"Rückgängig" button in the top
bar** (left of the search, so a drawer never covers it) and Strg+Z take back the newest one, also after its toast
has gone; pressing again goes one further back. Greyed out when there is nothing; the tooltip names the change
("Rückgängig: Status: Erteilt (Strg+Z)"). Code: `useShell().lastUndo` / `undoLast()`.
**Ticking a task done never asks** (UX-D1, decided 2026-12-01; replaces the "Aufgabe erledigt?" dialog of decision
D1, user test 2026-11): every way a task gets done (tick, "Erledigt" button, menu, `E`, a move into the Erledigt column,
subtasks, the drawer) applies at once with the undo toast. **The row stays where it is**, ticked, its title crossed out
and dimmed, with an inline **"Rückgängig"** (accessible name "Erledigen von „<Titel>“ rückgängig machen") for as long as
the toast (8 s; longer while the pointer or the focus is on the row). The inline button runs the same undo as the toast
and Strg+Z (one undo, the toast and the history entry go with it); after it the focus lands on the row's tick. A second
click on the ticked tick reopens the task. Lists the task leaves once done (Übersicht, Was fehlt) keep the page as it is while rows are crossed out (`refresh: false` on the
status change and its undo); when the last such row's window has passed, the page refreshes once and the rows go
(counts follow then). Lists that keep done tasks (Checkliste, Kernaufgaben, subtasks) show the same inline
"Rückgängig" next to the ticked row. In the Übersicht's rows and Was fehlt the inline button takes the
snooze menu's place. Missing evidence (photo, attachment) still refuses
"Erledigt" (red toast, the task stays open), open subtasks still open the drawer (below). Code: `useTaskActions`
(`doneLeavesList` for lists the task leaves), `JustDoneProvider` / `JustDoneUndo` (`components/task/just-done.tsx`).
**A task with open subtasks** (ADR 0021 done gate, Fahrplan R29, 2026-11-13): every "Erledigt" outside the task drawer
(Übersicht, Was fehlt, Kernaufgaben, Checkliste, tick, menu and `E`) asks nothing it would
then refuse: it opens the task's drawer in place, where the subtasks are, with a plain hint in the refusal's words
("„<Titel>“ kann noch nicht erledigt werden: 2 offene Unteraufgaben."). The lists know the count from their query
(`openSubtasks`). The drawer's own Erledigt still gets the red refusal. There is no
"Alle erledigen" (finishing the subtasks with the parent): the tasks service has no such path.
**One tick for every task row** (handwritten notes 2026-11, HN-02/HN-03): Übersicht, Was fehlt and the Checkliste use
the same control, always the row's leading element: empty ring (open, previews the tick on hover), filled green tick
(done), filled grey dash (skipped). A click on a finished tick reopens; rows that leave their list on done show the
filled tick while they are crossed out (UX-D1). The drawer's Erledigt button carries the same mark. Code: `TaskTick` / `TickMark`
(`components/task/task-tick.tsx`).

**Keyboard map (core):** Strg+K search/commands · `/` filter in list · J/K up/down · Space Vorschau · Enter open ·
Esc close Vorschau/drawer · `C` create ("+ Neu"; in a Checkliste: new task) · `E` done / reopen and `A` the row's
"⋯" menu on task rows · Ctrl+Z undo last action · `?` shortcut overview (groups Überall · In Listen · In der
Checkliste · Im Kalender). Ctrl/⌘+click (new browser tab) is never overridden.

**Drag and drop only to nest** since the Kanban was retired (2026-12-08): the one drag left is nesting a task in
the Checkliste; the row's "⋯" menu (Wartet, Zurückstellen, Erledigt, …) and keyboard shortcuts cover everything
else without a pointer. **Nesting is drag-only by decision** (product owner 2026-12-11): a deliberate exception to
principle 8 ("every drag has a menu/keyboard alternative"), because nesting is rare.

## 7. Status vocabulary (fixed, everywhere)

| Domain | States (DE) | Colour + icon |
|---|---|---|
| Tasks | Offen · In Arbeit · Wartet (Amt/Extern) · Blockiert · Erledigt · Übersprungen | grey ○ · blue ◐ · violet ⏸ · amber ⛔ · green ✓ · grey ⤼ |
| Due-ness (all, `DueBadge`) | Heute · Morgen · In 3 Tagen (later: the date) · 3 Tage überfällig / Gestern fällig (weeks after 14 days, months after 59) · Wartet seit 5 Tagen | amber clock · neutral · neutral calendar · red circle-! · neutral hourglass (decision 2026-10-29; "3 T" only in matrix cells) |
| Permits | Offen · Beantragt · Erteilt · Nicht nötig (ADR 0026; category Extern: Offen · Bestellt · Bestätigt), plus the flag **Termine geändert** (a covered Termin changed after applying; "Als nachgemeldet markieren" clears it). The drawer's "…" menu holds the way back and **"Nicht nötig" / "Doch nötig"** | red ! · violet ⏳ · green ✓ · grey – (Termine geändert: amber ⚠) |
| Money | Geplant · Fällig · Teilweise bezahlt · Bezahlt · Überfällig | grey · amber · amber ◐ · green ✓ · red ! |
| Hours | OK · Grenze nah · Über Grenze (zulässig?) · Unzulässig | green · amber · amber ⚠ · red ⛔ |
| Health | Im Plan · Achtung · Kritisch | green ● · amber ▲ · red ■ (shape differs, too) |
| Events (lifecycle) | Entwurf (manual only) · geplant (start state of every new event) · bestätigt (set by hand; no automatic confirmation from permits since ADR 0026) · läuft · abgeschlossen · abgesagt (cancelling also cancels the event's open tasks so they vanish from every list; undo or leaving "abgesagt" reopens exactly those); from M10 also abgerechnet (`closed`, after financial close-out) | label badge; health shown separately (● ▲ ■) |

## 8. Content & language

- **Form of address:** neutral wording wherever possible ("Aufgabe zuweisen", "Keine Aufgaben fällig"); where an
  address is needed, **"du"**. Vendor-facing documents and emails: **"Sie"**.
- **Formats** (`Intl`, `de-DE`): `16.05.2026`, short `Sa 16.05.`, `14:30 Uhr`, `1.234,56 €`, lengths `4,50 m`,
  **calendar weeks** ("KW 20"), weeks start Monday, NRW public holidays marked in calendars, stille Feiertage with an amber warning (see Kalender).
- **Terms** from the [glossary](./glossary.md); never "Kunde".
- **Long compounds** ("Halteverbotsgenehmigung") wrap with `hyphens: auto` / `&shy;`; truncated text always has a tooltip.

## 9. Visual system

Source of truth: [`apps/web/src/app/globals.css`](../../apps/web/src/app/globals.css) (tokens extracted from the Claude
Design prototype; change colours there only). The first component-by-component mapping to code and Base UI primitives is archived:
[`archive/component-inventory.md`](../archive/component-inventory.md) (historical).

- **Themes:** `<html data-theme="light|dark|system">`, stored in `user_preference` and mirrored in the `mw_theme` cookie so the server renders the right
  attribute (profile menu → Design: System / Hell / Dunkel; default light). Every colour token is a `light-dark()` pair, so the
  three modes share one definition and `color-scheme` picks the side; Tailwind's `dark:` variant follows `data-theme`
  (and `prefers-color-scheme` when `system`). A high-contrast light theme for outdoor field use comes in Phase 3.
- **Density:** one density for everyone (the per-person *Kompakt* switch was removed on 2026-12-02, UXF2):
  `--row-h` 40 px table rows, `--cell-y` 8 px, `--control-h` 36 px, body 14 px (`--fs-body`), small 13 px, tiny 12 px,
  labels above fields. 4 px spacing grid. Running text max ~70 characters per line.
- **Tokens** (CSS variables in `:root`, exposed to Tailwind through `@theme inline` under the same names):
  - surfaces: `--background` (`#F7F6F3` light / `#141412` dark, warm neutral), `--card` (white), `--surface-2`,
    `--sunken`, `--popover`, `--sidebar`; text: `--foreground`, `--foreground-2`, `--muted-foreground`,
    `--faint-foreground`; lines: `--border`, `--border-subtle`, `--input`; states: `--hover`, `--selected`, `--ring`;
    overlays: `--scrim`, `--toast`;
  - **one accent:** teal `--primary` `#0E5A62` (light) / `#5DB7BE` (dark), with `--primary-hover`,
    `--primary-foreground` and the soft pair `--accent-soft` / `--accent-soft-foreground`;
  - **status:** `--status-ok`, `-warn`, `-critical`, `-neutral`, `-info`, `-waiting` (violet: Wartet, Beantragt,
    geplant). Each has three values: text (`--status-ok`), badge surface (`--status-ok-bg`), dot/bar/icon
    (`--status-ok-dot`). `--destructive` is the critical dot colour. Prototype names: ok/warn/crit/neut/info/vio;
  - **event types** (muted identity colours, never status): `--type-flea`, `--type-antique`, `--type-city-festival`,
    `--type-food-wine`, each with a `-bg` surface and a `-strong` text stop for tags (≥ 4.5:1, prototype:
    floh/antik/stadt/food);
  - **market colours** (Marktfarbe, identity only, never status): `--market-<key>` for plum, rose, brown, sand
    (Bernstein), olive, petrol (Türkis), cyan, slate (Blau), indigo (Violett), graphite; a thin bar next to the
    market name everywhere, a round dot on the events list, never a background (CF9-4);
  - **radii** 4 / 6 / 8 / 12 / 14 px (`rounded-sm` … `rounded-2xl`: square markers and kbd · small buttons and tags ·
    buttons and inputs · panels, Vorschau, toast · command palette); **shadows** `--shadow-card`, `--shadow-pop`,
    `--shadow-overlay`.
- **Typography:** **Inter** (variable), self-hosted via the `@fontsource-variable/inter` npm package (no request to
  Google at runtime); `.tabular` (`font-variant-numeric: tabular-nums`) for money, hours, dates and counts; hyphenation
  on. Monospace: the system `ui-monospace` stack, only for keyboard hints (kbd). Sizes through `text-body`,
  `text-small`, `text-tiny` (the `--fs-*` tokens); page title 22 px, panel title 15 px.
- **Motion:** `prefers-reduced-motion` shortens all transitions and animations to ~0.
- **Components** (hand-written in the shadcn/ui shape, behaviour from Base UI where a primitive exists: `Dialog`
  for the command palette and side sheet, `Menu` for the profile menu): sidebar, top bar with search field + "+ Neu",
  breadcrumb, Vorschau card, drawer, tabs with counts/health, data table, status badge, health indicator, filter chips with counts, modal, side sheet with stepper, toast
  with undo, command palette, calendar (month/list) with layer panel, calendar multi-select, timeline ruler, matrix
  cell, month-close stepper, banner, empty state, skeleton. Inventory with the prototype anchor, implementation file,
  backing primitive and milestone of each (historical, October 2026):
  [`archive/component-inventory.md`](../archive/component-inventory.md).

## 10. Accessibility & quality bar
WCAG 2.2 AA from the start (internal tools are likely outside the EAA/BFSG, but the Phase 4 vendor booking form isn't,
and components are shared). Focus visible everywhere, logical tab order per page; focus moves into an opened
Vorschau/drawer and returns to the originating row on close; every icon button labelled, contrast checked in both
themes, reduced-motion respected. A focused list row shows the selected tint **plus** a 2 px inset ring in the accent
(one shared `rowFocus` class in `components/ui/table.tsx`; the tint alone is too faint); the row whose Vorschau or
drawer is open carries `aria-current` (`aria-selected` is only for grid/listbox roles). Status dots and meter fills
are ≥ 3:1 on the card and the sunken meter track, white text on the "ok" dot ≥ 4.5:1.

## 11. Rollout (change management)
1. Sandbox with synthetic data; the office manager tries Übersicht + the event Checkliste first; the owner starts on Übersicht.
2. Excel-like grids and printable views (day sheet, hours list) keep paper habits working.
3. One short first-run hint per concept (Vorschau with Space, Strg+K), shown once, dismissible.
