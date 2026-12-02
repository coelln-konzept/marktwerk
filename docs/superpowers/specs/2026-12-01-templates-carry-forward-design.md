# Typvorlagen, carry-forward, Einzeltermin from a source, task import, three permit statuses

**Status:** design approved by the product owner (2026-12-01); **built 2026-12-01** (PRs #118 Typvorlagen + push,
#119 carry-forward + catch-up, #120 three permit statuses, #122 Einzeltermin "Starten mit" + "Aufgaben importieren",
TV15 final pass; Fahrplan TV2–TV15). Where the build differs from this text, see
[Deviations in the build](#deviations-in-the-build); choices the agents made that the spec left open are listed, confirmed 2026-12-01 (item 11 changed),
in [open-questions.md](../../open-questions.md) ("Confirmed 2026-12-01 (product owner: keep as built …)"). Source:
user-test notes of late November 2026. Decisions: [ADR 0025](../../architecture/adr/0025-template-chain-and-carry-forward.md)
and the 2026-12-01 rows in [open-questions.md](../../open-questions.md). The current behaviour is described in the
data model, the UX concept, the glossary and the user flows; this spec stays as the design record.

## The user-test notes

1. Permits should only be *missing*, *applied*, *granted*.
2. Create a single one-off event from an event preset. Import task lists.
3. New dates created from a market should come with the tasks and changes made on its previous dates. A change to one
   date should be added to the later dates of the same kind.
4. Templates per event type with their own checklists, in addition to the master template.

## How it worked before (main at `87e9cd3`)

- One **Grundvorlage** (`checklist_template.is_master`). `createMarket` copies its published version into the
  market's own template ("<Markt> – Aufgaben", `owner_preset_id`); from then on the copy is independent. The old
  per-type templates (`checklist_template.event_type_id`) still exist, collapsed in the Bibliothek, linked to seeded
  markets only.
- "Markt planen" builds each new date from the **market's template** (`instantiateEvents` →
  `instantiateTemplatesForEvents`, through `event_preset_template`). Changes made on a date (added, edited, removed
  tasks) never reach later dates; only "Fürs nächste Mal" notes carry over.
- An **Einzeltermin** (`createManualEvent`, `preset_id = null`) starts with **no tasks**.
- Template changes reach dates only through "Auf Veranstaltungen anwenden…" (`template-propagation.ts`): nothing
  pre-selected, preview, merge rules (add / update non-customized open tasks / cancel untouched removed tasks; done
  tasks and evidence never touched).
- Permit status: seven values, among them `preparing` and `rejected`, all offered in the picker; transitions in
  `packages/core/src/permits/status.ts`, labels in `apps/web/src/lib/permit-status.ts`. (Since B3 the picker offers
  only Fehlt · Beantragt · Erteilt.)

## Decisions (product owner, 2026-12-01)

| # | Question | Decision |
|---|---|---|
| D1 | Where does a change on one date go? | **Same market, opt-in per change.** A checkbox "Auch für künftige Termine von <Markt>", off by default. |
| D2 | How do Typvorlagen relate to the Grundvorlage and markets? | **Copy chain** Grundvorlage → Typvorlage → Markt-Vorlage; higher levels reach lower ones only through a deliberate push with preview. |
| D3 | Where do a new date's tasks come from? | **The market's template, plus a catch-up list** in "Markt planen" step 3 of the previous date's changes that were not taken into the template; nothing pre-ticked. |
| D4 | What is an Einzeltermin made from a market? | **A standalone copy**: no market link, no carry-forward. The same source picker exists on every date as "Aufgaben importieren…". |
| D5 | How strict are the three permit statuses? | **Three statuses plus two actions**: the picker shows Fehlt · Beantragt · Erteilt; "Abgelehnt" and "Nicht nötig" are actions in the permit's "…" menu; `preparing` merges into Fehlt; `superseded` stays internal. |

The rule "template changes never propagate automatically, nothing pre-selected" (2026-10-21) **still holds**: every
carry-forward and push is an explicit tick. The 2026-10-22 decision "one master replaces the per-type templates" is
**partly reversed**: Typvorlagen come back as an optional middle level, filled from the Grundvorlage.

## Design

### A1. Three template levels (copy chain)

```
Grundvorlage ──copy──▶ Typvorlage (optional, one per type) ──copy──▶ Markt-Vorlage ──instantiate──▶ tasks of a date
             ◀────────── "An Märkte weitergeben…" (deliberate, preview) ──────┘
                                                   ◀── "Auch für künftige Termine" (opt-in per change) ──┘
```

**Data (one migration):**
- `checklist_template.type_template_for_id uuid? → event_type` (`on delete restrict`), partial unique index: one
  non-archived Typvorlage per type. Check: a template is at most one of master / Typvorlage / market-owned.
- `checklist_template.synced_from_version_id uuid? → template_version`: the source version this template was copied
  from or last synced to. Set on a Typvorlage (from the Grundvorlage) and on a Markt-Vorlage (from its Typvorlage or
  the Grundvorlage). Backfill for existing market copies: the master version that was published when the market was
  created (by `published_at`), else null (null = every differing item counts as changed by the market).
- `stable_key` is kept through every copy; it is the join key on every level.

**Bibliothek** (`/einstellungen/bibliothek`):
- New section **"Typvorlagen"** between the Grundvorlage and the markets: one row per active event type, either its
  Typvorlage (open in the template editor) or "Typvorlage anlegen" (copies the Grundvorlage's published version,
  publishes v1 named "<Typ> – Aufgaben", sets `synced_from_version_id`).
- Each old per-type template gets the action **"Als Typvorlage verwenden"** (sets `type_template_for_id` if the type
  has none; `synced_from_version_id` stays null). Otherwise they stay as they are.

**`createMarket`:** copies the type's published Typvorlage if there is one, else the Grundvorlage (today's path);
the "Neuen Markt anlegen" form says which ("Aufgaben aus: Typvorlage Flohmarkt").

**"An Märkte weitergeben…"** (template editor of the Grundvorlage or a Typvorlage, after publishing; side sheet like
"Auf Veranstaltungen anwenden…"):
- From a Typvorlage: lists the markets of that type whose template comes from it. From the Grundvorlage: lists the
  Typvorlagen and the markets copied directly from it. **Nothing pre-selected.**
- Per target a preview, three-way by `stable_key` between base (`synced_from_version_id`), source (new published
  version) and target (its current published version):
  - item new in the source → **add**
  - item changed in the source and unchanged in the target since base → **update**
  - item changed in both → **shown, not applied** ("Im Markt geändert, bleibt")
  - item removed from the source and unchanged in the target → **offered for removal** (own tick box, unticked)
- Applying publishes a new version of each picked target (change note "Aus Typvorlage Flohmarkt v4 übernommen") and
  moves its `synced_from_version_id`. A box **"auch auf kommende Termine anwenden"** (off) then runs the existing
  date propagation for each picked market (its open future dates, same merge rules).
- Pushing to a Typvorlage does not cascade to its markets; that is a second, separate push.

### A2. "Auch für künftige Termine von <Markt>"

**Where:** the task drawer of a date that belongs to a market (`event.preset_id` set), for users with
`template:write`: a checkbox under the form, **off by default**, on save of an edit and on "Aufgabe hinzufügen". A
delete has no confirmation dialog (undo toasts over dialogs), so its toast carries a second action next to
"Rückgängig": **"Auch aus künftigen Terminen entfernen"**. Field users never see either.

**One service path** `carryTaskChangeForward(actor, taskId, kind: "upsert" | "remove")`, one transaction:
1. **Template:** create version n+1 of the market's template from its published version with the item added,
   updated or removed; publish it with change note "Vom Termin <TT.MM.> übernommen: <Titel>". If a draft is open, the
   same item change is applied to the draft too.
2. **Later dates:** apply that one item to the market's dates that start **after** this date and are not cancelled
   or completed, with the propagation merge rules (add; update open, non-customized tasks of that `stable_key`;
   cancel untouched tasks on removal). Done tasks, evidence, assignees are never touched.
3. Audit `template.carry_forward` (task, date, template version, item `stable_key`, changed fields, ids of tasks
   created/updated/cancelled on later dates). Undo toast: reverts the template to the previous version as a new
   version and reverses the later-date task changes recorded in the audit entry.

**Task → item conversion** (core, pure, `taskToTemplateItem`): title, description, category, phase, duty role,
priority, evidence flags, `permit_type`, `contact_role` (if the task came from an item that had one), subtasks →
child items (same rules as ADR 0021). The due date becomes `anchor_key` + `offset_days`: the task's own anchor and
offset if it has them; a hand-set due date (`due_overridden`) becomes the offset in calendar days from the event's
`event_day` anchor. Never carried: assignee, status, files, the specific `contact_id`, snooze.

**Manual tasks:** become a new item with a new `stable_key`; the task gets `template_item_id` / `template_stable_key`
set, so later edits and the catch-up list match it.

### A3. Catch-up in "Markt planen" step 3

- **Previous date** = the market's latest date that starts before the first planned date and is not cancelled
  (completed dates count). None → no catch-up block.
- Core `dateDivergences(templateItems, previousDateTasks)` lists, by `stable_key`:
  - **added**: open or done tasks without a template item (`source = manual`, not deleted), top level, with their
    subtasks
  - **edited**: `customized` tasks whose converted fields differ from the current item (assignee/status
    ignored)
  - **removed**: items of the current version whose task on that date was deleted (not cancelled by the event)
- Block above the dates: "3 Änderungen vom 14.03. sind noch nicht in der Vorlage" with one row per change (kind,
  title, what changed), **tick boxes, nothing pre-ticked**. "Erzeugen" first carries the ticked changes forward
  (`carryTaskChangeForward` for each, step 2 only reaches dates that exist), then creates the new dates from the
  updated template.
- No stored state: a change left unticked appears again only while that date is still the "previous date".

### B1. Einzeltermin "Starten mit…"

- The "+ Neu → Einzeltermin" form gets **"Starten mit"**: Markt … (picker) / Typvorlage <Typ> / Grundvorlage / Leer.
  Default: the chosen type's Typvorlage, else the Grundvorlage.
- Picking a market prefills type, Ort, Dauer, Zeitplan and prices (all editable).
- The event keeps `preset_id = null`: no Kürzel, not in the market's season or lists, no carry-forward, no catch-up.
  Tasks are a one-off copy of the source's published version, through `instantiateEvents` with the source template
  passed in (one instantiation path). The copy is **unlinked**: its checklist has no `template_id` /
  `template_version_id` and its tasks no `template_item_id` (they keep `template_stable_key`, so "Aufgaben
  importieren…" still recognises duplicates). This matters because "Auf Veranstaltungen anwenden…" lists every date
  that has a checklist of the template (`template-propagation.ts`, candidates by `checklist.template_id` or the
  market's link). The source is recorded in the `event.create` audit diff (`startedFrom: {templateId, versionId}`).

### B2. "Aufgaben importieren…"

- On every date, in the task list's "…" menu: side sheet in three steps.
  1. **Quelle**: Grundvorlage · a Typvorlage · a market's template · another date (picker with search).
  2. **Aufgaben**: tick boxes, "Alle auswählen" as a button; items or tasks already present on this date (same
     `stable_key`) show "schon vorhanden" and can't be ticked.
  3. **Vorschau**: due dates from this date's anchors, "n sofort fällig" for dates already past (created overdue,
     as in "Markt planen").
- From a template: tasks link to the item (`template_item_id`, `stable_key`), into a checklist for that template.
  From another date: copied as manual tasks with anchor + offset (hand-set dates converted as in A2), subtasks
  included; assignee, status, files not copied.
- One service `importTasks(actor, eventId, source, keys)`, built on the instantiation helpers; audit `task.import`;
  undo toast (cancels the imported, untouched tasks).

### B3. Permits: Fehlt · Beantragt · Erteilt

- **Status picker** offers Fehlt (`not_started`), Beantragt (`applied`), Erteilt (`granted`) only.
- **Migration:** `preparing` → `not_started`. `rejected` → `not_started` with new column `permit.rejected_on date?`
  (from the latest audit entry that set `rejected`, else `updated_at` in Berlin).
- **"…" menu actions:**
  - **"Abgelehnt"** (from Beantragt): sets `rejected_on` = today, status → Fehlt; the permit shows "abgelehnt am
    TT.MM." until it is applied for again (then `rejected_on` is cleared). Audit `permit.reject`.
  - **"Nicht nötig"**: sets `not_required` as today (out of counts, counts for auto-confirm, shown greyed);
    **"Doch nötig"** returns it to Fehlt.
- `superseded` stays internal (renewals). The Postgres enum keeps its values; `preparing` and `rejected` are no
  longer written (core transitions in `status.ts` drop them; a test guards it).
- **Counts** ("Fehlt", sidebar badge, Übersicht, digest): `not_started` (now incl. former preparing and rejected)
  plus expired. Template tasks still complete when their permit is applied for or granted.
- Code that lists `preparing` today (`queries/permits.ts`, `notifications-company.ts`, `services/permits.ts`,
  `core/permits/action.ts`) moves to the core helpers instead of literal lists.

## Testing

- **Core (Vitest):** three-way item diff (add / update / conflict / removal, null base); `taskToTemplateItem`
  incl. hand-set due → offset across DST changes and business-day items; `dateDivergences` (manual, customized,
  deleted, subtasks, ignored fields); permit transitions without `preparing` / `rejected`, counts.
- **Services (integration):** `carryTaskChangeForward` (new version, draft mirror, later dates only, done tasks
  untouched, undo); push to markets (conflict kept, `synced_from_version_id` moved); `createMarket` fallback;
  `importTasks` (duplicates refused); migration of permit statuses.
- **e2e:** one flow per note: edit a task with the box ticked → plan the next date → change is there; catch-up row
  ticked and unticked; Einzeltermin "Starten mit: Markt …"; import from another date; reject a permit and apply
  again.

**As built** (in `apps/web/e2e/10-templates.spec.ts`, the permit flow in `06-permits.spec.ts`; until 2026-12-02 all
in `smoke.spec.ts`; each safe to run again on the same database, TV15):

| Flow | e2e test |
|---|---|
| Carry-forward with the box → the market's next date | "Auch für künftige Termine: a task edited with the box ticked shows on the market's next date; the delete toast takes it out again (TV10/TV11)" |
| Catch-up ticked and unticked | "Markt planen: the previous date's changes are listed unticked; a ticked one comes onto the new date, an unticked one does not (TV12)" |
| Einzeltermin "Starten mit: Markt …" | "Einzeltermin „Starten mit: Markt …“: the market's details are filled in and its tasks are copied; the date has no market (TV13)" |
| Import from another date | "Aufgaben importieren…: three tasks from another date, „schon vorhanden“ the second time, Rückgängig removes them (TV14)" |
| Reject a permit and apply again | "Permit: the picker is Fehlt · Beantragt · Erteilt; "Abgelehnt" sends it back to Fehlt with "abgelehnt am", applying again clears it" |
| Typvorlage + push (A1) | "Typvorlage: create the Flohmarkt Typvorlage, change it, hand it down to one market; the other stays (ADR 0025)" |

## Deviations in the build

What the build does differently from the text above (the PR bodies of #118–#122 and TV15):

- **A1 push:** a target with an **open draft** cannot take a push ("erst veröffentlichen oder verwerfen"). With a
  null base, items only in the source are added, differing items are kept, and nothing is offered for removal. A
  removal left unticked is not offered again (the base moves on). A Typvorlage's Art can't be changed. The backfill
  leaves Archiv copies (which name another source in their audit) at `synced_from_version_id = null`.
- **A2 carry-forward:** the later-dates step is its own one-item path that reuses the propagation merge helpers
  (`planPropagation`, `existingTasks`, `desiredTasks`, `taskUpdateFor`), not `applyTemplateVersionTx`: the whole-version
  apply would bring other pending template changes along, reach dates before the source date and move the
  checklists' version. A removed item **cancels** its untouched tasks on later dates (the whole-version apply marks
  them `removed_from_template` instead). A manual task without a date becomes an item due on `event_day` + 0; only
  top-level tasks carry (subtasks go with their parent). Undo is refused once the template has a newer version or was
  undone already.
- **A3 catch-up:** the generation's undo does not take back carried template changes (each carry-forward has its own
  audit entry and undo).
- **B1 Einzeltermin:** "Starten mit: Markt" copies the market's own Markt-Vorlage, else its first linked template
  with a published version (seeded markets). **TV15:** an unlinked copy keeps its item's permit type in the new
  column `task.permit_type` (migration 0032), so a copied "… beantragen" task applies for the date's permit and the
  logbook fill adds no second apply task (#122 first left both).
- **B2 import:** from a template, a task of the item that was deleted on the date is brought back instead of a second
  one. From another date only `template` and `manual` tasks are offered; undated tasks stay undated; imported tasks
  keep the source's stable key and permit type. **TV15:** a row that applies for a permit of the date whose apply
  task exists already is "schon vorhanden" too; an imported row for a permit without one is linked to it.
- **B3 permits:** "Abgelehnt" also clears `applied_at` and the expected decision (kept in the audit diff and the
  undo) and leaves the permit's tasks alone. The `granted` label is "Erteilt".
- Task comments no longer exist (table dropped in migration 0028, AU43), so nothing here touches them.

## Out of scope

- Live (non-copy) layering of templates; cascading a push through two levels in one action.
- Carry-forward across markets of the same type (only via the Typvorlage push).
- Changing the Postgres enum itself (values stay, unused).

## Build order (Fahrplan steps, ≤30 min each)

1. Permits: core transitions + labels + "…" actions + migration + counts (independent).
2. Typvorlage schema + migration + Bibliothek section + "Als Typvorlage verwenden".
3. `createMarket` fallback (Typvorlage → Grundvorlage) + form hint.
4. Core three-way diff + "An Märkte weitergeben…" sheet.
5. Core `taskToTemplateItem` + `carryTaskChangeForward` service.
6. Drawer checkbox (edit, add, delete) + undo.
7. Core `dateDivergences` + catch-up block in "Markt planen" step 3.
8. Einzeltermin "Starten mit…".
9. "Aufgaben importieren…".
10. e2e flows; docs (`data-model.md`, glossary, `ux-concept.md`, user-flows).
