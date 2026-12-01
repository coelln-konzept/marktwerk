# Plan: Typvorlagen, carry-forward, Einzeltermin "Starten mit", task import, three permit statuses

**Spec:** [2026-12-01-templates-carry-forward-design.md](../specs/2026-12-01-templates-carry-forward-design.md)
(approved 2026-12-01) · **ADR:** [0025](../../architecture/adr/0025-template-chain-and-carry-forward.md) ·
**Decided:** the 2026-12-01 rows in [open-questions.md](../../open-questions.md) · **Fahrplan:** TV2–TV15.

How to use this plan: every task is ≤30 minutes and names the test that proves it. Work top to bottom inside a
package; packages A1, A2/A3, B1/B2 and B3 can run on separate branches (they share no migration except where noted).
Each package ends with `pnpm check`, its integration tests, the e2e smoke run and a docs pass. Rules that apply to
every task: permission check → transaction → `audit_log`; pure rules in `packages/core` with Vitest; UI strings in
`messages/de` **and** `messages/en`; one service path each for instantiation, date propagation and carry-forward.

## Shared names (decide once, use everywhere)

| Name | Where | Owner package |
|---|---|---|
| `checklist_template.type_template_for_id`, `checklist_template.synced_from_version_id` | `packages/db/src/schema/templates.ts` | A1 |
| `diffTemplateItems(base, source, target)` → `{add, update, conflict, remove, same}` | `packages/core/src/tasks/template-diff.ts` | A1 |
| `copyTemplateForMarket(tx, actor, market, source?)` (was `copyMasterForMarket`) | `services/templates.ts` | A1 |
| `pushTemplate(actor, sourceTemplateId, targets, options)` | `services/template-push.ts` | A1 |
| `applyTemplateVersionTx(tx, actor, templateId, eventIds)` (the one date-propagation path, tx form) | `services/template-propagation.ts` | A1 (A2 reuses) |
| `taskToTemplateItem(task, ctx)` | `packages/core/src/tasks/task-to-item.ts` | A2 |
| `carryTaskChangeForward(actor, taskId, kind)` | `services/carry-forward.ts` | A2 |
| `dateDivergences(templateItems, previousDateTasks)` | `packages/core/src/tasks/divergences.ts` | A3 |
| `importTasks(actor, eventId, source, keys)` | `services/task-import.ts` | B2 |
| `permit.rejected_on` | `packages/db/src/schema/permits.ts` | B3 |

## A1. Three template levels (TV5–TV9)

### TV5 Schema + migration
1. **Schema columns.** Add `typeTemplateForId uuid → event_type (on delete restrict)` and
   `syncedFromVersionId uuid → template_version (on delete set null)` to `checklistTemplate`; partial unique index
   `checklist_template_one_type_template` on `type_template_for_id where archived_at is null and type_template_for_id
   is not null`; check `checklist_template_one_level`: at most one of `is_master`, `type_template_for_id is not null`,
   `owner_preset_id is not null`. *Test:* `pnpm --filter @marktwerk/db typecheck`.
2. **Generate + backfill.** `pnpm db:generate --name typvorlagen`; append a hand-written block that sets
   `synced_from_version_id` of every market copy (`owner_preset_id` set, still `null`) to the master version whose
   `published_at` is the latest one ≤ the template's `created_at` (else null). *Test:* integration "migration backfill"
   (insert master v1/v2 + an old market copy with `synced_from_version_id = null`, re-run the backfill SQL, expect v1
   or v2 by date); journal consistent.
3. **Constraint test.** Integration: a second non-archived Typvorlage for the same type fails (unique index); a
   template that is master and Typvorlage fails (check).

### TV8 Core three-way diff
4. **`diffTemplateItems`.** Pure, by `stable_key`: base (nullable), source, target → `add` (in source, not in target,
   not in base), `update` (source ≠ base, target = base), `conflict` (source ≠ base and target ≠ base and
   source ≠ target), `remove` (in base, gone from source, target = base), `same`. Null base: every item whose
   target differs from the source counts as changed by the target (conflict); items in target only are kept; items
   only in source are added. Compare all item fields except `sort` (child items compare `parentKey`). *Test:*
   `template-diff.test.ts`: add / update / conflict / removal / removed-but-edited (kept) / null base / identical.
5. **`applyItemDiff(target, diff, picked)`.** Pure: builds the target's next item list (updates in place, adds after
   their source neighbour, removals only for picked keys, children of a removed parent go too). *Test:* order kept,
   parent/child stays valid (`checkItemTree`).

### TV6 Bibliothek "Typvorlagen"
6. **Query `listTypeTemplates()`.** One row per active event type: its Typvorlage (id, name, published version, draft,
   item count, markets copied from it) or none. *Test:* integration on the query.
7. **Service `createTypeTemplate(actor, eventTypeId)`.** Copies the Grundvorlage's published version → new template
   "<Typ> – Aufgaben", `type_template_for_id`, v1 published, `synced_from_version_id` = master version; audit
   `template.create` + `template.publish`. Refuses `no_master`, `type_template_exists`, `invalid_type`. *Test:*
   integration create + refusal + audit.
8. **Service `promoteTypeTemplate(actor, templateId)`** ("Als Typvorlage verwenden"): old per-type template
   (`event_type_id` set, not master, not market-owned) gets `type_template_for_id`; `synced_from_version_id` stays
   null; audit `template.promote`. *Test:* integration incl. "type already has one" refusal.
9. **UI.** Section between Grundvorlage and Märkte (`components/templates/type-templates.tsx`), buttons
   "Typvorlage anlegen" / "Öffnen"; "Als Typvorlage verwenden" in the old-template table (`timeline-table.tsx`),
   only when the type has none. Editor: badge "Typvorlage <Typ>". *Test:* e2e (TV9 flow).

### TV7 `createMarket` from the Typvorlage
10. **Service.** `copyTemplateForMarket` picks the type's published Typvorlage, else the Grundvorlage; sets
    `synced_from_version_id` to the copied version; change note names the source. *Test:* integration both paths.
11. **Form hint.** `listEventTypeOptions` returns `hasTypeTemplate`; "Neuen Markt anlegen" shows "Aufgaben aus:
    Typvorlage Flohmarkt" / "Aufgaben aus: Grundvorlage" for the chosen type (not when copying from an Archiv event).
    *Test:* message check (`pnpm test`), e2e smoke.

### TV9 "An Märkte weitergeben…"
12. **Targets + preview service** `previewTemplatePush(actor, templateId)`: Typvorlage → markets of the type whose
    template was synced from it (`synced_from_version_id` in its versions); Grundvorlage → Typvorlagen and market
    copies synced from it. Per target: base items, source items, target published items → `diffTemplateItems`.
    *Test:* integration targets per level.
13. **Tx form of date propagation.** Split `applyTemplateVersion` into the public function and
    `applyTemplateVersionTx(tx, …)`; no behaviour change. *Test:* existing `template-propagation.test.ts` passes.
14. **Apply service** `pushTemplate(actor, templateId, targets[{templateId, removeKeys}], {applyToDates})`: per
    target, in one transaction, locked in id order: re-plan, new published version (retire the old, draft untouched),
    change note "Aus <Quelle> v<n> übernommen", `synced_from_version_id` → source version, audit `template.push` (one
    per target: added/updated/removed/conflicts kept); with `applyToDates` run `applyTemplateVersionTx` for each
    market target's upcoming dates. Nothing to change → no version. *Test:* integration: conflict kept, removal only
    when ticked, synced_from moved, no cascade (pushing to a Typvorlage leaves its markets alone), dates updated only
    with the box.
15. **Side sheet** `components/templates/push-sheet.tsx` (`?weitergeben=1`, published version of master/Typvorlage
    only): target list with nothing ticked, per-target preview (add / update / "Im Markt geändert, bleibt" / removal
    boxes unticked), "auch auf kommende Termine anwenden" (off), confirm, toast. Version bar button + publish toast
    action. *Test:* e2e: create the Flohmarkt Typvorlage, change it, push to one market, the other stays.

## A2. "Auch für künftige Termine von <Markt>" (TV10–TV11)

16. **Core `taskToTemplateItem`.** Task fields → item fields; hand-set due → offset from `event_day` in calendar days
    (Berlin); subtasks → child items. *Test:* DST change (last Sunday of March/October), business-day item keeps its
    own offset, manual task without anchor.
17. **Service `carryTaskChangeForward` — template part.** New published version n+1 with the item upserted/removed,
    change note "Vom Termin TT.MM. übernommen: <Titel>", mirror into an open draft; manual task gets a new
    `stable_key` and its `template_item_id`. *Test:* integration new version, draft mirror, manual task.
18. **— later dates part.** Apply that one item to the market's dates after this one (not cancelled/completed) with
    the propagation merge rules (reuse `planPropagation` restricted to one key). Audit `template.carry_forward` with
    the touched task ids. *Test:* later dates only, done tasks untouched.
19. **Undo.** Revert: new version equal to the previous one + reverse the recorded task changes. *Test:* integration.
20. **Drawer UI.** Checkbox (off, `template:write`, market dates only) on edit and add; delete toast action "Auch aus
    künftigen Terminen entfernen". *Test:* e2e: edit with box ticked → plan next date → change is there.

## A3. Catch-up in "Markt planen" step 3 (TV12)

21. **Core `dateDivergences`.** added / edited / removed by `stable_key`, ignoring assignee/status/comments. *Test:*
    manual, customized, deleted, subtasks, ignored fields.
22. **Query** previous date of the market + its divergences. *Test:* integration (cancelled dates skipped, completed
    count).
23. **UI + run.** Block above the dates, nothing ticked; "Erzeugen" carries the ticked ones first, then generates.
    *Test:* e2e catch-up row ticked and unticked.

## B1. Einzeltermin "Starten mit…" (TV13)

24. **Service.** `createManualEvent` takes `startWith: {kind: "market"|"type"|"master"|"empty", id?}`; tasks via
    `instantiateEvents` with the source template, checklist unlinked (no `template_id` / `template_version_id`, tasks
    keep `template_stable_key`), audit `startedFrom`. *Test:* integration: not listed by "Auf Veranstaltungen
    anwenden…".
25. **Form.** "Starten mit" picker, default the type's Typvorlage else the Grundvorlage; picking a market prefills.
    *Test:* e2e Einzeltermin "Starten mit: Markt …".

## B2. "Aufgaben importieren…" (TV14)

26. **Service `importTasks`.** Source template version or another date; refuse duplicates by `stable_key`; from a
    template link items, from a date copy as manual tasks with anchor+offset; audit `task.import`; undo cancels
    untouched imported tasks. *Test:* integration duplicates refused, subtasks, undo.
27. **Sheet.** Three steps (Quelle, Aufgaben, Vorschau), "Alle auswählen" button, "schon vorhanden" rows disabled,
    "n sofort fällig". *Test:* e2e import from another date.

## B3. Permits: Fehlt · Beantragt · Erteilt (TV3–TV4)

28. **Core.** `status.ts` transitions without `preparing`/`rejected`; helpers `isMissing`, `PICKER_STATUSES`; guard
    test that nothing writes them. *Test:* `status.test.ts`.
29. **Migration.** `permit.rejected_on date`; `preparing` → `not_started`; `rejected` → `not_started` with
    `rejected_on` from the latest audit entry (else `updated_at` in Berlin). *Test:* integration migration.
30. **Actions.** "Abgelehnt" (`permit.reject`), "Nicht nötig" / "Doch nötig"; counts move to the core helpers
    (`queries/permits.ts`, `notifications-company.ts`, `services/permits.ts`, `core/permits/action.ts`). *Test:*
    integration counts + e2e reject and apply again.

## Finish (every package)

- Docs: `data-model.md`, `glossary.md` (Typvorlage, Markt-Vorlage), `ux-concept.md`, `user-flows` where the flow
  changes; the Fahrplan step ticked.
- `pnpm check`, integration (`TEST_DATABASE_URL=…_test`), e2e against the package's own port and `_e2e` database.
- Rebase on `origin/main` before pushing; regenerate the migration if main gained one.
