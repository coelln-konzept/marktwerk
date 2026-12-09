# Data model

Status: **v0.7, current through migration `0034_permit_redesign`** (2026-12-08: 0034 replaces the venue-based permit
logbook with market-owned permits and season bundles, [ADR 0026](adr/0026-market-owned-permits-and-season-bundles.md);
0033 dropped `user_preference.density`. 2026-12-01: 0029 Typvorlagen, 0030–0032 permit changes superseded by 0034;
0028 = AU43: unused schema dropped, missing indexes added, one live checklist per event and template). Migration `0013_drop_unused_watcher_sidebar` (the 2026-11-10 cleanup) dropped the
table `task_watcher` and the column `user_preference.sidebar_collapsed` (both unused). Migration
`0028_drop_unused_schema` (AU43) dropped what nothing read or wrote: the table `task_comment` (read-only since
2026-11-10), `task.approval_status` with its enum, `settings.reminder_policy`, `event.health_override` +
`health_override_reason`, `event.target_revenue_cents` and `custom_fields` on `event` and `venue`. Change in v0.5: the Phase 1 schema for M2–M6 exists (migration
`0002_phase1_modules`); where it deliberately differs from this text the line is marked "(implemented 0002: …)".
Table list by file in `packages/db/src/schema/`: `auth.ts`, `people.ts`, `catalogue.ts`, `events.ts`,
`templates.ts`, `tasks.ts`, `permits.ts`, `appointments.ts`, `notes.ts`, `notifications.ts`,
`staff.ts`, `money.ts`, `company.ts`, `documents.ts`, `vendors.ts`, `legal.ts`, `settings.ts`, `preferences.ts`,
`audit.ts`. Change in v0.4: `workspace` removed; `user_preference` keeps theme,
sidebar and `saved_views` (ADR 0019, classic screens). v0.3 was revised after the client meeting (research 05) and
follow-up research 06–08. Changes from v0.2: **`event` replaces `market`** (ADR 0010), **event presets** (the old website's
"presets") replace market series, **staff members** separate from login users (ADR 0012), time estimates,
permit categories and logbook, staff hours/Minijob, payables & instalments, obligations/vehicles,
inventory & rentals. Once the Drizzle schema exists in `packages/db/src/schema/`, it is the source of
truth and this document is kept in sync with it.

## Principles
1. **Blueprint → instance.** Event types, presets, locations and templates are blueprints. Events, checklists,
   tasks, permits, shifts and requirements are instances that record their blueprint and version.
2. **Relative dates are stored as rules and as results** (anchor + signed offset + computed `due_at`). Open,
   non-overridden tasks follow anchor changes; done tasks never move.
3. **Several named anchors per event** (event day, setup day, booking cut-off, permit decision, custom).
4. **Templates reference duty roles, not people.** Events map duty roles → staff members (defaults per preset).
5. **Template changes reach existing events only through a deliberate, previewed action** with nothing pre-selected.
6. **Separate status layers** instead of one overloaded status (events: lifecycle vs. booking flags; bookings:
   booking / date / placement / payment / attendance).
7. **Health is computed**; overrides need a reason.
8. **Single entry for money:** a permit fee *is* a payable; marking an instalment paid *is* the expense;
   receipts are evidence attached to it, never summed separately.
9. Single company, no tenant column. **Money in integer cents, lengths in integer centimetres.** Instants are
   `timestamptz`; business dates (event days, due dates of instalments, shift days) are `date` in `Europe/Berlin`.
10. UUID v7 IDs (Better Auth tables keep text IDs). Soft delete via `archived_at`. Issued invoices, time
    records and receipts are never edited silently (versioned or immutable).
11. **Audit log** for every business mutation, in the same transaction.
12. **Legal numbers are data**, never constants (minimum wage, Minijob limit, HU intervals…), with valid-from dates.

## Who's who
| Concept | Table | Notes |
|---|---|---|
| Person working for the company | `staff_member` | Assignable to tasks/shifts; hours tracked; may have **no login**; WhatsApp number + opt-in; magic-link token |
| Login | `user` (Better Auth) | Optional 1:1 link `staff_member.user_id`; has the permission role |
| Responsibility at an event | `duty_role` | Template placeholder (Marktleitung, Aufbau, Büro, Genehmigungen, Kommunikation, Kasse, Wasser/Strom) |
| Outside organisation/person | `contact` | `kind`: authority, landowner, supplier, service, other |
| Vendor (Phase 2) | `vendor` | Never called "customer" |

## Phase 1 ERD (simplified)

```mermaid
erDiagram
    EVENT_TYPE ||--o{ EVENT_PRESET : ""
    VENUE ||--o{ EVENT_PRESET : ""
    VENUE ||--o{ ZONE : has
    VENUE ||--o{ LOCATION_AGREEMENT : "multi-year"
    EVENT_PRESET ||--o{ EVENT : generates
    LOCATION_AGREEMENT ||--o{ EVENT : "fixed dates"
    EVENT ||--o{ EVENT_ANCHOR : "named dates"
    EVENT_PRESET ||--o{ NEXT_TIME_NOTE : "Fürs nächste Mal"
    EVENT |o--o{ NEXT_TIME_NOTE : "written at"
    EVENT ||--o{ EVENT_DUTY : "who does what"
    STAFF_MEMBER ||--o{ EVENT_DUTY : ""
    DUTY_ROLE ||--o{ EVENT_DUTY : ""
    USER |o--o| STAFF_MEMBER : "login"
    CHECKLIST_TEMPLATE ||--o{ TEMPLATE_VERSION : versions
    TEMPLATE_VERSION ||--o{ TEMPLATE_ITEM : items
    EVENT_PRESET }o--o{ CHECKLIST_TEMPLATE : "applies"
    EVENT ||--o{ CHECKLIST : has
    CHECKLIST ||--o{ TASK : contains
    TEMPLATE_ITEM ||--o{ TASK : origin
    STAFF_MEMBER ||--o{ TASK : assignee
    EVENT_PRESET ||--o{ MARKET_PERMIT_BLUEPRINT : "Genehmigungen"
    MARKET_PERMIT_BLUEPRINT ||--o{ PERMIT : instantiates
    EVENT_PRESET ||--o{ PERMIT : "per season"
    EVENT ||--o{ PERMIT : "per Termin"
    EVENT_PRESET }o--o{ PERMIT : "season bundle (permit_market)"
    SEASON_BUNDLE_TEMPLATE ||--o{ PERMIT : instantiates
    PERMIT ||--o{ PAYABLE : "fee"
    EVENT ||--o{ PAYABLE : "event costs"
    PAYABLE ||--o{ INSTALLMENT : "rates"
    PAYABLE ||--o{ DOCUMENT : receipts
    EVENT ||--o{ SHIFT : staffing
    STAFF_MEMBER ||--o{ SHIFT : works
    STAFF_MEMBER ||--o{ EMPLOYMENT_CONTRACT : "dated terms"
    VEHICLE ||--o{ OBLIGATION : "HU, UVV, service"
    STAFF_MEMBER ||--o{ NOTIFICATION : receives
```

## Phase 1 tables

### Access & people
- **user / session / account / verification**: Better Auth *(exists)*. `user.role` = permission role.
- **settings** *(exists)*: company data, IBAN, time zone, Bundesland (`NW`), default due time, `email_enabled` (master switch for outgoing email, default `false`: while off the jobs queue no email and `send-emails` delivers none, in-app notifications are unaffected) and `daily_digest_enabled` (the 07:00 digest additionally needs this on) and `permit_horizon_days` (integer 7–180, default 30, check constraint: how many days before the apply-by date, or the expected decision once filed, permits appear in the Übersicht; beyond 7 days they form the group "Demnächst" of the section "Genehmigungen"; tasks and other due items keep 7 days).
  Also **`default_monthly_hour_budget`** (numeric(5,2), not null, default 40, check 0–200, migration 0036): the monthly planning budget in hours of everyone whose contract sets no `monthly_hour_budget` of its own.
- **staff_member**: `display_name`, `first_name`, `last_name`, `phone_e164`, `email?`, `user_id?` (unique),
  `preferred_duty_role_ids`, `active`, notes. (The synthetic dataset marks future login users with
  `permissionRole`; the seed creates their Better Auth users.) Phase 2 (M7) adds `whatsapp_opt_in_at`, `whatsapp_opt_in_method`,
  `magic_link_version` (bump to revoke all links).
- **duty_role**: `key`, `name_de`, `name_en`, `default_staff_member_id?`, `sort`.

### Event catalogue
- **event_type**: `key`: seeded **`flea`, `antique`, `city_festival`, `food_wine`** (current business); future
  types (design, workshop, tournament) are added as data later. Names, colour, rules jsonb: `new_goods_max_share` (e.g. 0.3), `banned_goods`
  (e.g. batteries, phone cases), `online_booking_allowed` (false for food), `default_price_per_m_cents`
  (1500), `default_booking_fee_cents` (250).
- **venue** (location): name (optional in the form; empty → "Stadt – Straße"), address, lat/lng, city,
  `kind` (`municipal` | `private`, "Städtisch" / "Privat", UT2-03), `bundesland`, capacity, access info,
  `landowner_contact_id?`, archived_at. *(`custom_fields` dropped in 0028, AU43: never used.)*
- **zone / row**: zones with rows (`length_cm`, `depth_cm`, `car_allowed`, `car_slots`, `power`, `water`).
  Phase 1 needs zones + capacity; rows matter from M8.
- **event_preset** ("Vorlage", the old website's preset): `event_type_id`, `venue_id`, `name`,
  `public_title`, `public_text` (rich text, for the website later), `price_per_m_cents`, `booking_fee_cents`,
  **`schedule`** (Zeitplan, ADR 0022: jsonb list of windows `{audience: team|vendors|visitors, kind: setup|open|teardown,
  day: before|first|each|last, from, to}` ("HH:mm", Berlin), not null, checked with core `validateSchedule` for
  the preset's length; new markets start with core `DEFAULT_SCHEDULE`, migration 0017 converted the old
  `default_times` with the rules of core `scheduleFromTimes`, 0018 dropped `default_times`), `rrule?`, `default_duties` (duty_role → staff_member),
  `checklist_template_ids`, permit blueprints (`market_permit_blueprint`, ADR 0026), `equipment_requirements` (M12), active,
  **`color`** (Marktfarbe: a key of the palette in `packages/core/src/events/market-colors.ts`, shown as a thin
  bar next to the market's name; assigned as the least used one when a market is created, editable in the
  market editor; null = fall back to the event type's colour), **`short_code`** (Kürzel, Fahrplan R15, migration
  0023: 1–4 of `A–Z Ä Ö Ü 0–9`, check `event_preset_short_code`; unique among active, non-archived markets via the
  partial unique index `event_preset_active_short_code`, checked first by the service as `short_code_taken`; null =
  derived from the name, core `marketShortCodes` resolves own and derived codes over all non-archived markets so
  derived ones never clash), **`rules`** (Marktregeln, jsonb with the same
  shape as `event_type.rules`, not null; decision D2-3 / UT2-12): a new market copies its event type's rules
  (`insertPreset`), migration 0015 filled the existing presets the same way, and from then on they are the
  market's own: edited on the event page ("Marktregeln bearbeiten", `updateMarketRules`, template:write,
  audited as `preset.rules` with `{from, to}`), applying to every event of that market. Changing the type's
  rules later doesn't touch them. The event page shows the preset's rules; events without a preset show
  their type's rules read-only. A preset is a real market ("Flohmarkt Nippes") with its venue built in
  (decision 2026-10-22).
- **event_preset.`staffing`** (Personalbedarf, shift allocator, migration 0036): jsonb list of rows
  `{dutyRoleKey, count, scheduleKind: setup|open|teardown}`, not null, default `[]` (shape `StaffingRow` in
  `@marktwerk/core`). "How many people of which role this market needs per Zeitplan part"; edited on the Vorlage
  under "Personalbedarf". It is a blueprint: events get their needs from it (see `shift_need`).
- **location_agreement**: `venue_id`, counterparty contact, `valid_from`, `valid_until`, `fixed_dates` (date[]),
  terms, documents. Generates events. Doesn't replace permits.

### Events
- **event**: `preset_id?`, `event_type_id`, `venue_id`, `name`, `starts_on` (date), `ends_on` (date),
  **`schedule`** (Zeitplan, same shape as `event_preset.schedule`: copied from the preset at instantiation, the
  default rows for events without a preset, edited per event in "Eckdaten bearbeiten" (`updateEventFacts`,
  audited as `event.update` with `changes.schedule`); `times` was converted by 0017 and dropped in 0018),
  **`status`** (`draft | planned | confirmed | live | completed | closed | cancelled`)
  where *planned* = announced/public but permit not confirmed (not bookable). **New events start as `planned`**
  (they go online before permits are in); `draft` is only reached by a manual change. `planned` → `confirmed` is
  **always a manual change** (ADR 0026: no auto-confirmation from permits). **Cancelling an event cancels its open tasks** (`todo | in_progress | waiting_external |
  blocked` → `cancelled`, same transaction, `changeEventStatus` is the only path; done/skipped stay): audit
  `event.status` carries `cancelledTasks: [{id, from}]`. Leaving `cancelled` (undo toast, or → draft) reopens exactly
  the tasks of the latest audit entry with `cancelledTasks` (each to its `from`, only if still `cancelled`; diff
  `reopenedTaskIds`). Migration 0012 backfilled existing cancelled events (entry `backfill: true`, no actor).
  **Deleting an event** (`deleteEvent`, owner/manager, name typed): `payable`, `expense`, `shift` and `document` reference it
  with `on delete restrict` (documents also through `document.task_id` on the event's tasks), so any of them, archived
  ones included, blocks the deletion (`blocked` with counts). Everything else cascades: tasks (with their
  subtasks), checklists, duties, anchors, budget lines, income and the date's own permits (scope `event`); the
  Markt's season permits and season bundles stay and get the "Termine geändert" flag (`flagPermitsOnDateChange`,
  ADR 0026). Audit `event.delete` (written first; `entity_id` is no foreign key) keeps a snapshot incl. the
  cascaded counts.
  **booking flags**: `booking_open` (bool), `fully_booked` (bool), `car_spaces_full` (bool);
  `price_per_m_cents` (copied from preset, overridable), `booking_fee_cents`, notes, `cancelled_reason?`. Indexed on
  `season` (0028). *(0028, AU43, dropped the unused `target_revenue_cents`, `health_override` + reason and
  `custom_fields`: the event health is always derived.)*
- **event_anchor**: `(event_id, key)` → `date`. Keys: `event_day` (= starts_on), `setup_day`, `teardown_day`,
  `booking_cutoff` (default: **Monday before** the event), `permit_decision`, custom. Missing anchor → task has no due date yet.
- *(Removed, [ADR 0024](adr/0024-recurring-work-three-levels.md), migration `0025_remove_saison`: the Saison record
  `event_season` / `event_season_anchor` of research 13 §6 (migration 0022). Recurring work lives on three levels:
  per date (the event and its template), per Ort and season (the Genehmigungen logbook; since ADR 0026 per Markt
  and season), company per year
  (Pflichten, `obligation`). The migration deleted season tasks, season checklists and season-scoped template items,
  moved files attached to a season task to its permit (else the market's Ort), gave every open permit covering
  several dates its own "… beantragen" task and dropped the tables, `task/checklist/permit.season_id`,
  `template_item.scope` and their enums.)*
- **next_time_note** ("Fürs nächste Mal", Fahrplan R25, research 13 G9, migration `0024_next_time_note`): a short note
  against a **market**, written during or after one of its dates and shown when the next date is prepared. `preset_id`
  → `event_preset` (`on delete cascade`), `event_id?` → `event` (`on delete set null`: the date it was written at; null
  = written on the market page), `task_id?` → `task` (`on delete set null`: written from the task drawer), `body` (check: 1–500 characters, trimmed, core `nextTimeNoteProblem`),
  `created_by_id?` / `done_by_id?` → `user` (`on delete set null`), `done_at?` (null = open), timestamps; index
  `(preset_id, done_at)`. `event.notes` stays the free text of one date; this is the market's list that carries over.
  **Next date** (core `nextDateToPrepare`): the market's first not cancelled, not archived date that starts after
  today (a date running today is not it); its Zusammenfassung shows the open notes written **before** it
  (`isNoteForDate`: market page or an earlier date). Services in `apps/web/src/server/services/next-time-notes.ts`:
  `addNextTimeNote` (target = date, task or market; audit `next_time_note.create`), `setNextTimeNoteDone` (done and
  back, the undo; `next_time_note.done` / `.reopen`, nothing on a no-op), `deleteNextTimeNote` (author or
  `nextTimeNote:delete`, the undo of "Notieren"; `next_time_note.delete` keeps the text). Permission resource
  `nextTimeNote` (read/write for every role, delete for owner/manager); field users see and write notes only of
  markets where a date is visible to them (`visibleNextTimeNotes`) and never on the market page. Queries:
  `listNextTimeNotes`, `listOpenNextTimeNotes`, `getEventNextTimeNotes`.
- **event_duty**: `(event_id, duty_role_id)` → `staff_member_id`. Reassigning reassigns open, not individually
  reassigned tasks of that duty role.
- **appointment** (Besprechung in the UI, CF9-1; "Termin" stays an event date): a dated appointment of the business that is not a task and not an event.
  `title`, `on_date` (date), `starts_at?`/`ends_at?` (`time`; all-day when empty; no overnight, the end is after the
  start), `venue_id?` **or** `location_text?` (never both), `notes?`, who to reach out to: `contact_id?` (a saved
  contact) **or** inline `contact_name?`/`contact_phone_e164?`/`contact_email?` (a typed contact can be saved as a
  `contact` of kind `other` on creation, then only `contact_id` is set), `archived_at?`. Rules in `checkAppointment`
  (`packages/core/src/appointments`), CHECK constraints mirror them. Service audit: `appointment.create|update|archive|restore`. Gated by the own `appointment` permission resource (read/write/delete; field has none).

- **event.`staffing`** (Personalbedarf of this event, migration 0036): jsonb, same shape as `event_preset.staffing`,
  not null, default `[]`. Copied from the preset when the event is created and editable per event; "Personalbedarf
  aus Vorlage übernehmen" rebuilds the event's `shift_need` rows from it. A length change rebuilds the needs for
  the new length: needs that still fit keep their people, the rest become "Weitere Schichten" (shifts without a
  need).

### Templates, tasks
- **checklist_template**, **template_version** (`draft | published | retired`, immutable when published),
  **template_item** (`stable_key`, title, description, `phase`, `category` (`general | permits | logistics |
  communication | finance | staff`), `anchor_key`, `offset_days`, `day_mode` (`calendar | business`), `due_time?`,
  `duty_role_id?`, `priority`, **`estimate_minutes`**, evidence (`requires_photo`, `requires_note`,
  `requires_attachment`), `is_key` (Kernaufgabe, manual flag, copied to the task by
  instantiation and propagation), `requires_approval_by?`, `condition` (on event
  type/venue attributes), sort), `contact_role?`
  (0026, enum `task_contact_role`: `authority | landowner`, "Behörde" / "Eigentümer des Orts", Fahrplan R24:
  the one instantiation path resolves it per event with core `contactForRole` and sets `task.contact_id`
  on **new** tasks: Eigentümer = the Ort's owner; Behörde = the one Behörde the Markt's permit blueprints name, else
  the Ort's owner if that is a Behörde; never a guess between two. No match = no contact (the drawer then suggests
  one from the same role once it exists). Propagation adds it to tasks it creates but leaves existing tasks' contacts
  alone; an update without the field keeps it). *(`template_item.permit_type` (0008) was dropped in 0034, ADR 0026:
  template tasks no longer link to permits; the Grundvorlage carries a plain item "Genehmigungen & Buchungen
  prüfen" instead.)*
  *(implemented 0002: `task_category` also has `office` (the synthetic Büro tasks); `phase` is `pre | live | post`;
  `priority` is `low | normal | high`; `checklist_template.kind` (`event | permit`; nothing creates `permit`
  templates since ADR 0026) and `event_type_id?`; `template_version` has `published_at`, `published_by_id`, `change_note`, a
  partial unique index allows **one draft** per template; `requires_approval_by` is `approver_duty_role_id` (a
  role, not a person, principle 4); the preset → templates link is the table **`event_preset_template`**
  `(preset_id, template_id, sort)` that stands for "`checklist_template_ids`".)*
  *(0007: **`checklist_template.is_master`**, a partial unique index allows exactly one: the Grundvorlage, the basic
  tasks every market starts with, edited in Einstellungen → Bibliothek and linked to no preset; it cannot be
  archived. **`checklist_template.owner_preset_id`** marks a market's own template: `createMarket` copies the
  master's published version (items with their stable keys) into a new template named "<Markt> – Aufgaben",
  publishes it as v1 and links it through `event_preset_template`; from then on it is independent of the master
  (no propagation). Existing presets keep their links to the per-type templates. Library lists of "other"
  templates exclude the master and owned copies.)*
  *(0019, [ADR 0021](adr/0021-subtasks.md): **child items** replace `check_items` ("Teilschritte") and
  `depends_on_keys` (both dropped). `parent_key?` is the `stable_key` of another item of the same version (composite
  foreign key `(version_id, parent_key) → (version_id, stable_key)`, `on delete cascade`: deleting a parent deletes its
  children; check `template_item_not_own_parent`); one level only (`checkItemTree` in `packages/core`, checked by the
  template service on add/update/publish). A child's task becomes a subtask of the parent item's task. **`own_due`**
  (default false): false = the child takes the parent's `anchor_key`, `offset_days`, `day_mode` and `due_time`; a
  child without `duty_role_id` takes the parent's role (`inheritedItem`). A child applies only together with its parent
  (`parentsFirst`). Migration: each `check_items` entry became a child item `<parent key>__teil_<n>` with the parent's
  phase, category, priority and schedule, placed right below the parent.)*
  *(0022 added `scope` (`event | season`) for Saison items; removed again by 0025, ADR 0024.)*
  *(0029, [ADR 0025](adr/0025-template-chain-and-carry-forward.md): **copy chain** Grundvorlage → Typvorlage →
  Markt-Vorlage. **`checklist_template.type_template_for_id?`** → `event_type` (`on delete restrict`) marks a
  type's **Typvorlage**; partial unique index `checklist_template_one_type_template` allows one non-archived
  Typvorlage per type; check `checklist_template_one_level`: a template is at most one of master (`is_master`),
  Typvorlage, market-owned (`owner_preset_id`). **`checklist_template.synced_from_version_id?`** →
  `template_version` (`on delete set null`, indexed): the source version a Typvorlage or Markt-Vorlage was copied
  from or last synced to, the base of the three-way push (null = unknown origin). `createTypeTemplate` copies the
  Grundvorlage's published version into "<Typ> – Aufgaben" (v1 published, base = that master version);
  `promoteTypeTemplate` ("Als Typvorlage verwenden") sets `type_template_for_id` on an older per-type template (base
  stays null). `createMarket` → `copyTemplateForMarket` copies the type's published Typvorlage, else the
  Grundvorlage, and records the copied version as base. The migration backfilled the base of existing market copies
  with the master version published (`published_at`) at or before the copy's `created_at`, unless its
  `template.create` audit entry names another source (Archiv copies); the seed sets it for the synthetic copies of
  the Grundvorlage. Library lists of "other" templates also exclude Typvorlagen.)*
- **checklist**: `event_id?`, `template_version_id?`, name. *(implemented 0002: + `template_id?`, `sort`,
  `archived_at`. `permit_id` and the check `checklist_one_owner` were dropped in 0034, ADR 0026: permits no longer
  own checklists.)*
  *(0028, audit AU22/AU43: partial unique index **`checklist_event_template`** on `(event_id, template_id)` where
  `archived_at` is null: one live checklist per event and template (archived and hand-made ones, `template_id` null,
  aside). `ensureChecklist` inserts with `on conflict do nothing` and selects again, so parallel instantiation and
  propagation runs share one checklist. The migration first merged existing duplicates: the oldest stays, the others'
  tasks move to it (a twin task keeps everything but its `template_stable_key`), the emptied duplicates are deleted.
  Also indexed on `template_id`.)*
- **task**: origin (`event_id?`, `checklist_id?`, `template_item_id?`, `template_stable_key?`,
  `payable_id?`, `parent_task_id?`, `source` (`template | manual | obligation | rental | email | system`; the permit
  sources `permit` / `permit_condition` were dropped in 0035 after 0034 deleted those tasks)), title, description, `phase?`, `category`, `priority`, labels;
  assignment (`duty_role_id?`, `assignee_id → staff_member`, `assignee_overridden`); timing (`anchor_key?`,
  `offset_days?`, `day_mode`, `due_at?`, `due_overridden`); `is_key` (Kernaufgabe: editable on the task, ranks first in the Übersicht due list; hidden for now (`HIDDEN_MODULES.keyTasks`), so the ranking is neutral and the data stays); **effort** (`estimate_minutes`, `effort_feedback`
  `as_planned | longer | shorter`); state (`status` `todo | in_progress | waiting_external | blocked | done |
  skipped | cancelled`, `waiting_reason?`, `completed_at?`, `completed_by?`);
  **order** (`board_sort`: the manual order within an event's list, used for subtasks and imported tasks; the
  Kanban override `board_column` was dropped in 0035 with the retired Board); **carry-over** (`rollover_count`, `last_rolled_at`);
  template tracking (`customized`, `removed_from_template`).
  *(0019, [ADR 0021](adr/0021-subtasks.md): **subtasks** use `parent_task_id` (`on delete set null`). One level: the
  trigger `task_one_level_subtasks` refuses a parent that is itself a subtask and a task with subtasks becoming one
  (check `task_not_own_parent` refuses itself); the services check first (`nestingProblem`: same event, parent not
  deleted, an open task not under a finished parent). One path nests and lifts out: `setTaskParent(actor, taskId,
  parentId | null)` (audit `task.parent` with `before/after.parentTaskId`, undoable); `createTask({ parentId })` adds
  one (takes the parent's event, checklist, phase, category). **Done gate**: a task with open subtasks can't be done
  (`missingEvidence` → `subtasks`); `setTaskStatus`/`moveTask` return `parentReady` when the last open subtask was
  finished (the UI offers to complete the parent). A finished subtask can't be reopened under a finished parent.
  **Delete**: `deleteTask` cancels the parent's open subtasks too (`task.delete` diff `subtasks: [{id, from}]`);
  undo and `restoreTask` reopen them (the `task.restore` diff records them, its undo cancels them again).
  **Lists** (shared SQL in `packages/db/src/task-tree.ts`): every list and count works on top-level tasks
  (`isTopLevel`) and carries `subtasksTotal` (not cancelled), `subtasksDone` (done/skipped), `subtasksOverdue` (open,
  due before today, not waiting, not snoozed); an overdue subtask makes its parent overdue (`isOverdueWithSubtasks`,
  counted once). A person's own list (their Übersicht/Kalender, "Nur meine", digest, workload) holds
  **work items** (`isOwnWorkItem`): top-level tasks plus subtasks assigned to somebody other than the parent's assignee.
  **Jobs**: the deadline sweep and digest use the parent with `flaggedDueAt` (the earliest
  overdue open subtask flags it); a subtask of somebody else's task reminds its own assignee; escalations only through
  the top-level task; the carry-over rolls subtasks of open parents but only own work items notify. Assignment
  notifications go to the subtask's assignee. Template instantiation and propagation create subtasks from child items
  (matched by `stable_key`; a removed child item cancels its subtask, a moved one follows its new parent).
  Migration: every `task_check_item` became a subtask (title; ticked → `done` with `completed_at` / `completed_by` from
  `done_at` / `done_by`; unticked → `todo`, or `skipped` under a finished parent; the parent's event, checklist, phase,
  category, priority, duty role, schedule and due date; no assignee; linked to the child item from the template when
  position and title match). `task_dependency` was dropped.)*
  *(implemented 0004: **`snoozed_until date?`**, a Berlin calendar date. A task is snoozed while it is after today and is
  back on the date itself (no job); the due date is untouched. Snoozed tasks are left out of the Übersicht due list and
  KPIs, the weekend blockers, the Kalender "Aufgaben" layer, the deadline sweep (reminders, escalation) and the daily
  digest; they stay in the event's Checkliste with a "Zurückgestellt bis …" badge. Set and cleared through `snoozeTask` /
  `unsnoozeTask` (audit `task.snooze` / `task.unsnooze`, undoable).)*
  *(implemented 0026 (Fahrplan R24, gap G7): **`contact_id?`** → `contact` (`on delete set null`, indexed): the
  contact the task is about ("Ordnungsamt anrufen", "Eigentümer fragen"), one at most. Set, changed and removed through
  `updateTask(actor, id, { contactId })` (needs `contact` read on top of `task` write, so field users can't; a new
  contact must be live, else `invalid_contact`; audit `task.update` with `before/after.contactId` and `contactName`;
  undo = the previous id). A contact-only change does not mark the task `customized`, and propagation never touches
  the contact. The drawer's **suggestion** for a task without one is computed on read, never saved
  (`queries/task-contact.ts` → core `suggestTaskContact`): the template item's default role, else for a task of
  category Genehmigungen the Behörde (as for the role), else the Ort's owner; for a Logistik task the Ort's owner;
  otherwise none. Archived contacts are never suggested. The contacts come from `loadContactContexts` (jobs): the
  Ort's owner (`venue.landowner_contact_id`, live) and the live Behörden named by the Markt's permit blueprints.)*
  *(implemented 0009 (CF9-3): **notify setting** "Benachrichtigung senden an": `notify_channels text[]` (subset of
  `email | whatsapp`, default empty), `notify_timing?` (enum `task_notify_timing`: `on_create | due_day | before_1d |
  before_3d | before_7d | custom`) and `notify_at?` (instant, only for `custom`). Checks: channels are a subset of the
  two values; `notify_timing = 'custom'` iff `notify_at` is set; no timing without a channel. The send instant will be
  08:00 Berlin on the due day, or 1/3/7 days earlier (the unused core rule `notifyMoment` was removed 2026-12-02, AU28;
  sending brings its own). Saved only; nothing is sent until mail/WhatsApp are connected.)*
  *(implemented 0011 (CF9-3b): `notify_user_id?` (text → `user`, `on delete set null`): who set the notification and,
  while the Team module is hidden, its recipient. Set by the service from the actor whenever channels are saved; check
  `task_notify_user_empty`: no user without a channel.)*
  *(implemented 0002: task also has `obligation_id?` (source `obligation`), `skipped_reason`, the copied evidence
  flags `requires_photo/note/attachment`, `approver_staff_member_id?`, `completed_by_staff_member_id`; `board_sort` is a double (fractional ordering);
  `labels` is `text[]`. Constraints: `status = done` needs `completed_at`; a partial unique index
  `(checklist_id, template_stable_key)` makes instantiation idempotent. `event_id` is nullable (company tasks).)*
  *(0028: indexed on `duty_role_id`; `approval_status` and its enum dropped, never used.)*
  *(0032 added `task.permit_type` and `task.permit_id` linked tasks to permits; both were dropped in 0034, ADR 0026.)*
- *(**task_comment** was dropped in 0028, AU43. `task_check_item` and `task_dependency` were replaced by
  subtasks and dropped in 0020, ADR 0021.)*
  *(`task_watcher` was dropped in the 2026-11-10 cleanup: it was never used.)*
  *(implemented 0002: a comment has `author_staff_member_id?` and `author_user_id?` (an office login may have no staff
  record), `mentioned_staff_member_ids`, `edited_at`, `archived_at`. **No UI offers comments any more** (client decision
  2026-10-22, single user): nothing in the drawer showed or created comments, the task-comment
  service was removed on 2026-11-10 and the table with its old rows dropped in 0028 (product owner, 2026-12-01), and
  comment/mention notifications are no longer produced from the UI. `requires_note` no longer blocks completion; when
  marking a task done an optional note is kept in the `task.status` / `task.move` audit entry (`diff.note`) and shown
  in the drawer ("Notiz") and the activity.)*

### Permits & season bookings ([ADR 0026](adr/0026-market-owned-permits-and-season-bundles.md), migration 0034)
Permits belong to a **Markt** (`event_preset`), not to an Ort. Enums: `permit_category` (`city | external`),
`permit_blueprint_scope` (`per_season | per_event`), `permit_scope` (`market_season | event | season_bundle`),
`permit_status` (`open | applied | granted | not_required`), `permit_starter_default` (`all | municipal | private |
none`). Month-days (`apply_by_md`) are text `MM-DD` with a check; lead times and fees are checked `>= 0`.
- **permit_starter_item** (Einstellungen → Genehmigungen, "Standard-Genehmigungen"): title, `category`, `scope`,
  `default_for_venue_kind` (which new Markt gets it pre-selected by the Ort's `kind`, core `starterItemPreselected`),
  `lead_time_days` (default 180), `apply_by_md?`, `sort`, `archived_at`. Creating a Markt (`createMarket`) copies
  the live items pre-selected for its Ort's kind into its blueprints (`seedMarketBlueprintsTx`); there is no picking
  step yet. Nothing seeds the list (migration and synthetic data leave it empty).
- **market_permit_blueprint**: `preset_id` (`on delete cascade`), free-text `title`, `category`, `scope`,
  `authority_contact_id?`, `lead_time_days` (default 180), `apply_by_md?` (fixed calendar deadline, e.g. `11-30`),
  `typical_fee_cents?`, notes, `sort`, `archived_at`. Edited on the Markt (`permit-blueprints.ts`).
- **season_bundle_template** (+ **season_bundle_template_market** `(template_id, preset_id)`): a reusable
  cross-market seasonal booking (e.g. Toiletten): title, `category` (default `external`), `authority_contact_id?`,
  `lead_time_days` (default 60), `apply_by_md?`, `typical_fee_cents?`, notes, `sort`, `archived_at`, and its default
  Märkte.
- **permit** (instance): `scope` with its owner (check `permit_scope_owner`): `market_season` = `preset_id` +
  `season` (covers every non-cancelled Termin of that Markt in that season, no join table), `event` = `event_id`
  (one Termin, `on delete cascade`), `season_bundle` = `season`, no preset or event, its Märkte in
  **permit_market** `(permit_id, preset_id)`. Further: `blueprint_id?` / `bundle_template_id?` (`on delete set null`),
  title, `category`, `authority_contact_id?`, `status` (default `open`), `apply_by?`, `applied_at?`,
  `expected_decision_on?`, `granted_at?`, `valid_from?`, `valid_until?` (check: not before `valid_from`),
  `reference_no?`, **`dates_changed_at?`**, notes, `archived_at`. Fees → `payable.permit_id`, files →
  `document.permit_id` (unchanged). UI wording: Offen · Beantragt · Erteilt (category `external`: Bestellt ·
  Bestätigt) + Nicht nötig; transitions in core `PERMIT_TRANSITIONS`.
- **"Termine geändert"**: adding, moving, cancelling or deleting a Termin sets `dates_changed_at` on every
  `applied` / `granted` `market_season` permit and `season_bundle` covering that Markt and season
  (`flagPermitsOnDateChange`, `ensurePermitsForNewEvents`). "Als nachgemeldet markieren" clears it
  (`markPermitDatesNotified`, audit `permit.dates_notified`). Apply-by dates are not recomputed for those.
- No permit tasks and no auto-confirm: permits create no `task` rows, and Termine are confirmed by hand.
  Archiving a permit: `archivePermit` (audit `permit.archive`); `restorePermit` (`permit.restore`) is the undo of
  the archive toast. The Archiv's "Alte Genehmigungen" lists live permits that are `not_required` or granted and
  run out, not archived ones.
- *(Dropped by 0034: `permit_requirement`, `event_permit`, the enums `permit_type` and `permit_cadence`, the
  permit columns `requirement_id`, `venue_id`, `permit_type`, `apply_by_overridden`, `rejected_on`, `conditions`,
  `deliverables_received`, `responsible_staff_member_id`, `supersedes_id`, and the old statuses. The migration
  deleted the existing (synthetic) permits, their documents and permit tasks.)*

### Staff hours & Minijob (M4; times entered by the office in Phase 1, by staff via magic link from M7)
- **legal_parameter**: `key` (`minimum_wage_cents_per_hour`, `minijob_limit_cents_per_month`,
  `minijob_overrun_ceiling_factor` (2), `minijob_max_overrun_months_12` (2), …), `value`, `valid_from`.
  Seed: 2026-01-01 → 1390 / 60300; 2027-01-01 → 1460 / 63300.
- **employment_contract**: `staff_member_id`, `type` (`minijob | midijob | student | part_time | full_time |
  freelance`), `hourly_rate_cents`, **`contracted_hours_per_week`** (avoid the §12 TzBfG 20-hour fiction),
  `fixed_monthly_pay_cents?` + `working_time_account` (bool), `other_minijob_declared` (bool), `valid_from`, `valid_until?`.
- **shift**: `event_id?`, `staff_member_id`, `duty_role_id?`, `work_date` (date), `planned_start/end`,
  `actual_start/end?`, `break_minutes`, `status` (`requested | confirmed | declined | worked | no_show |
  cancelled`), `recorded_by`, `recorded_at`, `approved_by?`, `approved_at?`, `version` (changes versioned with
  reason in `shift_revision`). Non-event work (office hours) = shift without event.
- **employment_contract.`monthly_hour_budget`** (shift allocator, migration 0036): numeric(5,2), nullable,
  check ≥ 0. The person's planning budget in hours per month; null = `settings.default_monthly_hour_budget`.
  Hours planned (requested, confirmed) and worked count against it; going over warns and asks, never blocks.
- **shift_need** (Bedarf, shift allocator, migration 0036): what one event day needs for one role and Zeitplan
  part. `event_id` (cascade), `work_date`, `duty_role_id` (restrict), **`schedule_kind`** (enum `schedule_kind`:
  `setup | open | teardown`, so the same role can be needed for Aufbau and for Abbau), `headcount` (check 0–30;
  0 = not needed that day), `planned_start/end` (`time`, nullable, both or neither, check `shift_need_times`).
  **Unique `(event_id, work_date, duty_role_id, schedule_kind)`**, index on `work_date`. Times come from the
  team row of that kind that day, or else from any row of that kind that day (default Zeitplans have no team
  rows). Gaps are computed (headcount minus requested/confirmed shifts), never stored.
- **shift.`need_id`** (migration 0036): nullable uuid → `shift_need`, `on delete set null`. The need a shift
  fills; null = entered without one (office hours, an extra helper, "Weitere Schichten"). Time recording
  (`actual_*`, `EventShifts`, §17 MiLoG, payroll) is unchanged.
- **staff_unavailability** (Nicht verfügbar, shift allocator, migration 0036): `staff_member_id` (cascade),
  `date`, `note?`, `created_by_staff_member_id?`, timestamps. Unique `(staff_member_id, date)`, index on `date`;
  a from–to entry writes one row per day. Entered by the office (from WhatsApp); the planner warns and asks
  "Trotzdem einplanen?", it never blocks.
- **payroll_period**: `month`, `status` (`open | locked | approved | exported`), `locked_at`, `exported_at`,
  export files. Computed per person: hours, gross, remaining allowance, YTD, overrun months.
- **overrun_justification**: staff member, month, reason (needed for the "unforeseeable" exception).
  *(implemented 0002: all "who did it" columns are `staff_member` ids (`recorded_by_staff_member_id`,
  `approved_by_staff_member_id`, `locked_by_…`), `shift.event_id` and `shift.staff_member_id` are `restrict`
  (time records outlive people and events); `shift_revision` = `(shift_id, version, reason, before jsonb snapshot,
  changed_by_staff_member_id, changed_at)`; `shift` times are `time` columns, `planned_*`/`actual_*` nullable;
  `payroll_period.month` is the first day of the month (unique, checked) and has no `export_files` column: the export
  files are `document`s with `payroll_period_id`; `employment_contract` is unique on `(staff_member_id, valid_from)`,
  overlapping periods are checked in the service, `contracted_hours_per_week` is `numeric(5,2)`; `overrun_justification`
  is unique per `(staff_member_id, month)`.)*

### Payables, receipts, event P&L (M5)
- **payable**: `counterparty_contact_id?`, title, `scope` (`event | company | vehicle | venue_season`), `event_id?`,
  `venue_id?` + `season?` (e.g. a location fee for one venue and season, covering several events),
  `vehicle_id?`, `permit_id?`, `rental_id?`, `category` (`location | permit | water_power | equipment_rental |
  staff_external | security | cleaning_waste | toilets | marketing | gema | transport_fuel | vehicle | insurance |
  tax_fees | other`), `total_gross_cents`, `vat_rate_bp?`, `critical` (bool: landlord/permit/penalty), status
  (derived from instalments), notes.
- **installment**: `payable_id`, `due_on` (date), `amount_cents`, `status` (`open | partially_paid | paid |
  cancelled`), `paid_on?`, `paid_amount_cents?`, `paid_by?`, `method?`, `reference?`.
- **expense**: ad-hoc purchase already paid (fuel, cable ties): date, amount, category, event/vehicle, paid_by.
- **document**: file + `sha256`, `kind` (`receipt | invoice | e_invoice_xml | contract | permit | photo | other`),
  links (payable/installment/expense/permit/event/vehicle), uploaded_by. Immutable; soft delete with audit;
  e-invoice XML stored byte-identical.
- **event budget** = view: per category **plan** (`event_budget_line`), **committed** (payables), **actual**
  (paid instalments + expenses); revenue lines from bookings (M9) and other income (`event_income`).
  *(implemented 0002: `payable.status` is **not stored** (derived from the instalments); `payable.obligation_id?`
  added, `rental_id` waits for M12 (no rental table yet); `scope = venue_season` needs `venue_id` + `season`, `event`
  needs `event_id`, `vehicle` needs `vehicle_id` (check); `installment` is unique on `(payable_id, sort)`, a paid or
  partially paid row needs `paid_on` and `paid_amount_cents` (check), `method` is the enum `payment_method`
  (`bank_transfer | sepa_direct_debit | cash | card | other`), `paid_by_staff_member_id`; `expense` has `merchant`,
  `method`; `event_budget_line` is unique per `(event_id, category)`; `event_income` = `label`, `amount_cents`,
  `received_on?`. **`document`** lives in `documents.ts` and carries its links as **direct nullable columns** (payable,
  installment, expense, permit, event, venue, location agreement, vehicle, vehicle issue, obligation completion,
  task, employment contract, payroll period; a check requires at least one) instead of a link table: nothing
  references `document`, so no import cycle; links are `restrict` (evidence outlives the record). Extra kind
  `export`; `storage_key` unique; `sha256` checked as 64 hex; soft delete = `archived_at` + `archived_by` + reason.)*
  *(implemented M5, service rules: a payable's non-cancelled instalments add up to its total (checked in
  `services/payables.ts`); paying adds up part payments (`paid_amount_cents` is cumulative, never above the rate);
  cancelling a rate does not change the total. **Event budget:** committed = non-cancelled instalments of the event's
  payables + its expenses, actual = paid amounts + expenses, variance = plan − committed; `venue_season` payables are
  not in the category totals but listed with this event's share (total ÷ non-cancelled events at the venue that season).
  **"Beleg fehlt":** a paid or part-paid rate or an expense with no live document of kind receipt/invoice/e_invoice_xml
  on it (for a rate: on the rate or on its payable). Files live in the storage driver under
  `<sha-prefix>/<sha256>-<document id>.<ext>`; uploads are checked by magic numbers (PDF/JPEG/PNG/HEIC, XML only as
  e-invoice), max 15 MB. Reminders: `installment_due` at 14 d / 3 d / due day / overdue to everyone with `finance:read`
  and a login (dedupe `installment:<id>:<stage>:<due>`), critical overdue also `escalated` to the manager.)*

### Company tab: obligations & vehicles (M6)
- **vehicle**: plate, model, VIN, first registration, `gross_weight_kg` (→ HU interval), odometer, insurer,
  policy, notes.
- **obligation**: title, `scope` (`company | vehicle | venue`), `vehicle_id?`, `interval_months?`, `interval_km?`,
  `next_due_on?`, `next_due_km?`, `lead_days`, `responsible_staff_member_id`, `creates_payable` (bool),
  `last_done_on?`. Completing records date/cost/document and rolls forward. Seeds: HU, UVV (DGUV 70) yearly,
  service, tyres, insurances, vehicle tax, licence check (6-monthly practice; store date + checker only), KSK
  report 31 March. **Pflicht (Ganze Firma)** (`scope = company`, ADR 0024 level 3, Fahrplan SAI5): the company's
  work per year, seeded as "Termine für die neue Saison planen" (1 August, before the season's applications),
  "Versicherung für alle Märkte erneuern" (1 January, creates a payable), "Toiletten für die Saison buchen",
  "Stromvertrag prüfen und verlängern" and "Marketing: Saisonwerbung" (every 4 months).
- **vehicle_issue**: vehicle, reported_by, photo, severity, status.
  *(implemented 0002: `vehicle` has `name`, `make`, `model`, `odometer_recorded_on`, unique `plate` and `vin`;
  `obligation` has `kind` (`hu | uvv | service | tyres | insurance | vehicle_tax | licence_check | report | other`),
  `notes`, `archived_at`, and checks that `scope = vehicle` has a vehicle and `scope = venue` a venue; the history is
  the new table **`obligation_completion`** `(obligation_id, done_on, done_km, cost_cents, done_by_id, checker_name,
  notes, next_due_on_after, next_due_km_after)`; the payable a completion creates points back through
  `payable.obligation_id`; `vehicle_issue` has `title`, `description`, `severity` (`minor | major | critical`),
  `status` (`open | in_progress | resolved`), `reported_*`, `resolved_*`; photos are `document`s with `vehicle_issue_id`.)*
  *(implemented M6: legal intervals come from `legal_parameter` keys `hu_interval_months_up_to_3500kg`,
  `hu_interval_months_over_3500kg` and `uvv_interval_months` (HU by gross weight, ≤ 3.5 t inclusive; unknown weight takes
  the shorter one). Status = `ok | soon | due | overdue` by date (`lead_days` before, the day itself, after) and/or km
  (within 1 000 km, reached, beyond), the worse one counts. Completing (`obligation_completion`) rolls forward: km from
  the reading at completion; date from `done_on + interval`, except inside the reminder window (done at most `lead_days`
  before the due date or later) where the old due date stays the anchor, falling back to `done_on` if that is not after
  it; month ends are clamped (31.01. + 1 month = 28.02.). A completion dated before `last_done_on` is history only.
  A km reading above the vehicle's odometer raises it. The reminders job `obligation-reminders` notifies the responsible
  person (`obligation_due`) from `lead_days` before and once overdue, and the manager (`escalated`, plus
  `escalation_log`) from the second overdue day; dedupe key `obligation:<id>:<soon|overdue|escalated>:<due date>|<due km>`.)*

### Notifications & messaging
- **notification**: `recipient_staff_member_id` (not null since 0035), reason (`assigned | mentioned | due_soon | overdue |
  rolled_over | dates_shifted | permit_apply_by | permit_decision_due | installment_due | rental_return_due |
  obligation_due | shift_request | hours_missing | payroll_close | escalated`), subject, title, body, link,
  severity, `dedupe_key`, state (`unread | read | done | saved`), `snoozed_until?`.
- **outbound_message**: channel (`in_app | email` in Phase 1; `whatsapp_link | whatsapp_api` from M7), recipient, template key,
  rendered text, `status` (`queued | ready | sent | delivered | read | failed`), `send_after` (debounce/quiet hours),
  external id. For `whatsapp_link`, "sent" is set when the office clicks the wa.me button.
- **escalation_log**; **notification_preference**.
  *(implemented 0002: `notification`: "subject" = `subject_type` + `subject_id` (no FK, spans tables), `severity`
  `info | warning | critical`, unique `(recipient_staff_member_id, dedupe_key)`; `outbound_message`: `notification_id?`,
  `recipient_address` (snapshot), `subject`, `attempts`, `error`, unique `dedupe_key`, index on `(status, send_after)`;
  `escalation_log` = `(subject_type, subject_id, level, escalated_to_staff_member_id, reason, dedupe_key unique,
  escalated_at)`; `notification_preference` = one row per `(staff_member_id, reason, channel)` with `enabled`, no row =
  default on.)*
- **Company-wide notifications** *(0008, decision 2026-10-22; retired 2026-12-08, dropped in 0035)*: they were rows
  with a null `recipient_staff_member_id`, deduped by the partial unique index `notification_company_dedupe`. The bell
  and the notification center are gone, `/benachrichtigungen` redirects to `/` (the Übersicht is the single list).
  Migration 0035 deleted the remaining company-wide rows, dropped that index and made the recipient `not null`; the
  `notification` permission resource went with them. Personal notifications and the `dailyDigest` job stay for e-mail
  later.

### UI preferences (ADR 0019)
- **user_preference**: `user_id`, `theme` (`system | light | dark`),
  `saved_views` (jsonb: per-user saved list filters and calendar layer selections, keyed by
  view). `sidebar_collapsed` was dropped on 2026-11-10 (never used; hiding the sidebar is the per-browser cookie
  `mw_nav_hidden`); `density` and its enum `density_preference` were dropped on 2026-12-02 (UXF2, everyone on Standard). Writes are preferences (server action with `requireUser()`, no `audit_log`). There is no `workspace` table
  (classic screens, ADR 0019).

### Files, KB, audit
Files are **`document`** rows (see *Payables, receipts, event P&L*), **audit_log** *(exists)*. The knowledge base
(Wissen) has no table yet: its page is a placeholder and hidden from the sidebar (`HIDDEN_MODULES.knowledgeBase`).

## Key algorithms (Phase 1)

### Generating events from a preset or agreement (one service path)
```
createEvent(preset | agreement, date [, durationDays]):
  ("Markt planen" may merge consecutive dates first: core groupConsecutiveDates → one event per run,
   length = max(run, preset length), at most 14 days; the run's length overrides the preset's)
  ("Saison planen", UX-D16: planSeason calls this per market inside ONE transaction for all markets; the dates come
   from core proposeSeasonDates: source season → same weekday and KW of the target season, each keeping its own
   length; a date whose ISO week already holds a date of the market is skipped, also at creation; audit source
   "season")
  tx: insert event (copy price/Zeitplan/type), anchors (event_day, booking_cutoff = previous Monday, …)
      duties ← preset.default_duties
      for template in preset.templates (current published version): checklist + tasks
          (due_at from anchor/offset/day_mode; assignee from duty; estimate from item)
      status = planned (confirmed only by hand, ADR 0026)
      ensurePermitsForNewEvents (ADR 0026), see "Permits from planned dates" below
      (undo "Rückgängig" after a run: audit-based, an event qualifies while its audit trail holds only
       event.create; status is not looked at; archiveUntouchedRunPermits archives the permits the run made
       that nobody touched and no other date needs)
      (M12) equipment requirements ← preset
      audit; grouped "assigned" notifications (debounced)
```

### Permits from planned dates (ADR 0026, `permit-sync.ts`)
```
ensurePermitsForNewEvents(eventIds), same transaction as the dates (Märkte locked first, AU22):
  per (Markt, season) touched, for each per_season blueprint of the Markt:
      a market_season permit of that blueprint covers the season (marketSeasonPermitCovers: same season, or
          granted with valid_until reaching the season's last date) → nothing
      else → permit (open, scope market_season, title/category/Behörde from the blueprint,
                     apply_by = core computeApplyBy(earliest date, lead_time_days, apply_by_md))
  per new date, for each per_event blueprint of its Markt → permit (open, scope event, apply_by likewise)
  per season_bundle_template linked to a touched Markt, per season → one season_bundle permit with
      permit_market = the template's Märkte, unless that template already has one for the season
  applied/granted market_season permits and season bundles of the touched Märkte and seasons → dates_changed_at
moveEvent: open per-date permits from a blueprint get a new apply_by (updateEventPermitsOnMove);
  season permits and bundles of old and new season are flagged (flagPermitsOnDateChange)
cancel / delete a date: flagPermitsOnDateChange
no nightly job: a Markt without dates in a season gets no permit for it
```

### Kanban columns (retired)
*(The global Board, its derived columns (`boardColumnFor`), the manual move (`moveTask`, audit `task.move`) and the
override `task.board_column` were removed on 2026-12-08 (migration 0035). The event's Checkliste orders by `board_sort`,
then due date. Old `task.move` entries still render in a task's Verlauf with the column names (`board.columns.*`) but
can no longer be undone.)*

### Carry-over (nightly, 00:05)
Open tasks with `due_at < today` → `rollover_count += 1`; included in tomorrow's digest; at 3 → notify manager.
*(implemented M2b, `packages/jobs/src/task-rollover.ts`, cron `5 0 * * *` Europe/Berlin: carried over are todo, in progress and
blocked tasks (`ROLLOVER_STATUSES`; a task waiting for somebody else, `waiting_external`, is not counted); counted at most once
per Berlin day (idempotent); sets `last_rolled_at`;
tasks of cancelled/archived events are skipped.)*
*Notices (decision 2026-12-01, Fahrplan AU16): no nightly repeats. The assignee is told **once**, on the first carry-over
(`rolled_over` when the count becomes 1, dedupe `task:<id>:rolled-over:1`); the managers (login role `manager`) are told
**once**, exactly when the count reaches 3 (`escalated`, dedupe `task:<id>:escalated:3`, plus an `escalation_log` row). Both use
the deadline sweep's filters (core `isRolloverNoticeSuppressed`): no notice while the task is snoozed, for leftovers of a market
that is over (`isPastMarketLeftover`), or once the task is more than 30 days overdue (`BACKLOG_AFTER_DAYS`). Such a task is still
counted; a notice it missed is not sent later. The daily overdue reminders come from the deadline sweep.*

### Deadline sweep & escalation (every 15 min, idempotent)
Reminders by `dedupe_key` (incl. due date). Overdue → assignee; +1 day → **manager** (decision 2026-10-21;
duty-role-specific escalation later). Permit reminders (apply-by of `open`, expected decision of `applied`, expiry
of `granted` permits) go to the managers (owners when there is no manager), as permits have no responsible person
since ADR 0026. Only personal notifications are created. Covers tasks, permit apply-by/decision dates, instalments, rentals,
obligations, missing time records (day 5 → staff + manager, day 7 = legal deadline). "Overdue" goes by the Berlin
calendar day like the lists (AU17): from the day after the due day on, never for a task that waits for somebody
else (`waiting_external`; it neither reminds as overdue nor escalates, the digest leaves it out of "Überfällig").
The 07:00 daily digest also lists Pflichten (SAI9) by the Übersicht's rule (from "Erinnerung ab" on, overdue ones too,
with vehicle/Ort or "Ganze Firma") to the responsible person, or to the managers (owners without a manager) when the
responsible person gets no digest.

### Minijob allowance (pure function in `@marktwerk/core`)
```
limit = legal_parameter(minijob_limit, month)
earned_month = Σ (worked + planned hours × rate)            → amber if > limit
red if earned_month > limit × 2, or overrun months in rolling 12 ≥ 2 already, or YTD forecast > 12 × limit
remaining_hours = max(0, limit − earned_month) / rate
```

### Template propagation (deliberate)
Publishing creates version n+1 and changes nothing else. "Apply to events…" opens a picker with **no events
pre-selected**, a per-event preview and the merge rules (add / update non-customized open tasks / cancel
untouched removed tasks; done tasks and evidence never touched).

**One level down: "An Märkte weitergeben…"** ([ADR 0025](adr/0025-template-chain-and-carry-forward.md)): the
Grundvorlage or a Typvorlage hands its published version to the templates copied from it (those whose
`synced_from_version_id` is one of its versions: from the Grundvorlage the Typvorlagen and the markets copied
directly, from a Typvorlage its markets). Nothing pre-selected. Per target a three-way merge by `stable_key`
(core `diffTemplateItems`: base = `synced_from_version_id`, source = the new published version, target = the
target's published version): new in the source → add; changed in the source only → update; changed in both, or
removed in the target → kept ("Im Markt geändert, bleibt"); removed from the source and untouched in the target →
offered for removal (unticked); a null base counts every differing item as changed by the target. Applying
(`pushTemplate`, one transaction) publishes a new version of each picked target (change note "Aus Typvorlage
Flohmarkt v4 übernommen", `applyItemDiff`), moves its `synced_from_version_id` to the source version and audits
`template.push` + `template.publish`. A target with an open draft is refused (publish or discard it first). With
"auch auf kommende Termine anwenden" (off) each picked market's upcoming dates take over its new version through
the same date propagation (`applyTemplateToUpcomingEvents` → `applyTemplateVersionTx`). No cascade: a Typvorlage's
markets need a second push.

### Carry-forward from a date (ADR 0025, Fahrplan TV10–TV12)
"Auch für künftige Termine von <Markt>" writes one change made on a market's date upwards, through the one service
path `carryTaskChangeForward(actor, taskId, "upsert" | "remove")` (`template-carry-forward.ts`, `template:write`), in
one transaction. No schema change: it uses `template_version`, `template_item`, `task.template_item_id` /
`template_stable_key` and the audit log.
- **Template:** the market's template (the template of the task's checklist when it is linked to the market, else the
  market's own copy `owner_preset_id`, else its first linked event template) gets a new **published version** made
  from the published one with the item written in (`upsert`), or removed with its child items (`remove`, only for a
  deleted task whose key is in the template). Change note "Vom Termin 14.03. übernommen: <Titel>" (a removal adds
  "(entfernt)"). The new version takes the number after the newest non-draft version; an open **draft** moves one
  number up, stays the newest, and gets the same item change. Nothing changes in the template when the item is
  already like that.
- **Task → item** (core `taskToTemplateItem`, `subtaskToChildItem`): title, description, category, phase (a manual
  task's phase from its date: before the event day `pre`, up to the teardown day `live`, after it `post`), duty
  role, priority, estimate, evidence flags, Kernaufgabe; contact role, approver, condition and time
  from the item the task came from. **Due:** the task's own anchor + offset while they decide its date; a hand-set
  date (`due_overridden`, or a manual task's date) becomes `event_day` + the offset in **calendar days** between the
  two Berlin dates (DST-proof), unless it is exactly the date its own anchor rule gives (business days and holidays
  included); no date at all keeps the item's schedule, else `event_day` + 0. Subtasks (not cancelled) become child
  items (ADR 0021): own schedule only when it differs from the parent's (`own_due`), no own role when it is the
  parent's; a child item whose subtask was deleted on the date is removed. Never carried: assignee, status,
  comments, files, the specific contact, snooze.
- **The task itself:** a manual task gets a new `stable_key` (from its title, unique against the template's
  versions and the date's tasks); the task and its subtasks are linked (`template_item_id`, `template_stable_key`),
  moved into the date's checklist of that template and marked not customised, so later edits and the catch-up list
  match them.
- **Later dates:** the market's dates that start after this one and are not completed, closed, cancelled or
  archived get that one item (with its child items) through the propagation merge rules (`planPropagation`, the
  update columns shared with `applyTemplateVersion` via `taskUpdateFor`): a missing task is added, an open
  untouched task takes over the fields (hand-set due dates and assignees stay), a removed item **cancels** its open
  untouched tasks and their open subtasks. Done, skipped, cancelled and customised tasks are never touched. Their
  checklists keep their version (only this item was applied).
- **Audit** `template.carry_forward` (entity: the task) with kind, key, the changed fields, version from/to, the
  draft's affected rows before, the source task's link fields before and per later date the ids of created,
  updated (with their previous values) and cancelled tasks. **Undo** (`undoCarryForward`, the toast's
  "Rückgängig", audit `template.carry_forward_undo`): only while that version is still the published one and not
  undone yet; publishes a copy of the previous version as a new version (change note "Rückgängig: …"), puts the
  draft's rows back, unlinks the source task, deletes created tasks still untouched (`todo`, not customised, not
  assigned by hand), restores updated tasks that are still open and not customised, reopens cancelled ones.
- **Catch-up** (core `dateDivergences`, service `previousDateChanges`): for "Markt planen" step 3 the
  **previous date** is the market's latest date before the first planned one that is not cancelled (completed
  dates count). Its changes not in the template, by `stable_key`: **added** = top-level manual tasks (open or done,
  not deleted) whose key is no item, with their subtasks; **edited** = customised top-level tasks whose converted
  fields differ from the item, or that got subtasks by hand; **removed** = items whose task on that date was
  deleted (a `task.delete` entry, not cancelled with the event or a deleted parent). Ticked rows are carried
  (`carryInTx`, one by one) in the same transaction as `createEventsFromPreset`, before the dates are created. No
  stored state: an unticked change shows again while that date stays the previous one.

### Einzeltermin "Starten mit" and "Aufgaben importieren…" (ADR 0025, Fahrplan TV13–TV14)
Both reuse the instantiation helpers (`task-instantiation.ts`). *(`task.permit_type` (0032, TV15), which made copies
and imports apply for a permit once, was dropped in 0034 with permit tasks, ADR 0026.)*
- **Einzeltermin "Starten mit"** (`createManualEvent(…, startWith)`, `task-sources.ts`): `market` (its Markt-Vorlage,
  else its first linked template with a published version), `type` (the chosen type's Typvorlage), `master` or
  `empty` (the default when the field is left out). The event keeps `preset_id = null` (no Kürzel, not in the market's
  season, no carry-forward or catch-up). Its tasks come from the one instantiation path: `instantiateEvents` passes
  `startFromTemplateId` on to `instantiateTemplatesForEvents(…, { sourceTemplateId })`, which makes a one-off
  **unlinked** copy of that template's published version: one checklist named like the template with
  `template_id` / `template_version_id` null, tasks with `template_item_id` null but their `template_stable_key`
  (so "Aufgaben importieren…" recognises them). "Auf Veranstaltungen anwenden…" never lists such a date (it finds
  dates by `checklist.template_id` or the market's link). Audit: `event.create` gets
  `startedFrom: {templateId, versionId}`, the checklist's `checklist.create` gets `unlinked: true`.
- **"Aufgaben importieren…"** (`task-import.ts`, `task:write` + `template:read`): sources are the Grundvorlage, a
  Typvorlage, a market's template (published version) or another date (visible, not archived, with tasks).
  `previewTaskImport` lists the source's top-level rows with their subtasks, each with its due date worked out from
  **this** date's anchors (`desiredTask`), and marks a row **present** when this date has a non-cancelled task with
  the same `template_stable_key`. `importTasks(actor, eventId, source, keys)` (one transaction, event row locked)
  refuses present rows (`already_present`); subtasks come along with their parent.
  - From a **template**: tasks linked to the item (`template_item_id`, `stable_key`, `source = template`) in this
    date's checklist of that template (`ensureChecklist`, made when missing), via `insertTemplateTaskRows`; a task of
    the item that was deleted in that checklist is brought back (status `todo`, item values) instead of a second one
    (the unique index allows one per item and checklist).
  - From **another date**: `source = manual`, no checklist, no `template_item_id`, keeping the source task's
    `template_stable_key` (if any). Fields and due date through core `taskToTemplateItem` / `subtaskToChildItem` (as
    in carry-forward: own anchor + offset, a hand-set date becomes `event_day` + calendar days); a task without any
    date stays undated. Only `template` and `manual` tasks of that date are offered (not the ones its permits,
    payables or obligations made), never cancelled ones. Not copied: assignee (the duty role's holder on this date
    is assigned, as for template tasks), status, comments, files, the specific contact, snooze.
  - Audit `task.import` (entity: the event) with the source (template + version, or the date), the keys, titles and
    the task ids. **Undo** (`undoTaskImport(auditId)`, the toast's "Rückgängig", audit `task.import_undo`): cancels
    the imported tasks that are still `todo` and have no task audit entry after the import.

## Phase 2 sketch: bookings (M8–M10)
- **vendor**: kind (private/commercial), name, contact, categories (antique, design, handmade, food…), default
  length, car + car length, documents, `is_regular`, notes incl. vendor talks, `legacy_id`, newsletter consent
  (`consent_basis`: `soft_opt_in | double_opt_in`, `unsubscribed_at`).
- **booking_request** (one per event, after splitting multi-date requests): `source` (`legacy_web | email |
  phone | walk_in`), `legacy_ref` / `message_id` (idempotency), raw payload, `status` (`new | in_review |
  accepted | waitlisted | declined | withdrawn`).
- **booking_date** (vendor × event): `length_cm`, **`car_requested`, `car_granted`**, `car_length_cm?`,
  `price_snapshot`, discounts (e.g. first event free), placement (`row_id`, `start_cm`, `end_cm`, status
  `unplaced | proposed | assigned`), payment (`not_due | open | partially_paid | paid | overdue`), attendance.
- **stall_ticket** (Platzkarte PDF), **invoice / invoice_line / invoice_recipient / number_sequence**,
  **payment_check_session** + `bank_line` (imported CSV/CAMT) + `payment_match`.
- **reminder** (manual, logged: who/when/template).
- **mailbox / email_thread / email_message / thread_link / reply_template** (M11).

## Phase 2–3 sketch: inventory (M12), field, maps, communication
- **item_type** (bulk; `tracking` column reserved), **preset_requirement / event_requirement** (qty),
  availability = owned − out_of_service − overlapping requirements (setup→teardown window) + active rentals;
  **rental** (supplier, item, qty, events, pickup, `due_return_on`, returned_at, deposit, late fee terms,
  meter readings, responsible).
- **day_sheet**, **check_in**, **incident**, **vendor_note** (talks), **venue_layout / event_layout** (maps),
  **comm_item** (per event & channel: website, newsletter, social, flyer, poster: status, dates, sticker count),
  **media_asset** (photos per event, consent flag).
