# 0026: Market-owned permits, season bundles, and date-change flags

**Status:** accepted (2026-12-08, product owner). Supersedes the permit and toilet-booking parts of [ADR 0024](0024-recurring-work-three-levels.md).

## Context
The venue-based permit logbook (`permit_requirement` on `venue`, M:N `event_permit`, 5 cadences, 7 DB statuses, 10 derived states, `permit_type` Postgres enum, `fillLogbookForEvents`, `permit-task-links`, `permit-apply-by`, `permit-orphans`) grew fragile and misaligned with how the office works:

1. **Wrong owner:** Permits belong to a **Markt (`event_preset`)**, not an **Ort (`venue`)**. Shared Orte (e.g. Altstadt & Altstadt Lifestyle, Stadion & P6, Rodenkirchen) forced manual workarounds.
2. **Rigid types & cadences:** A fixed 13-value `permit_type` enum and 5 cadences complicated specialized permits while duplicating simple seasonal vs. per-date rules.
3. **Disconnected seasonal bookings:** Toilets are booked once per season for all planned markets in the exact same workflow as city permits, yet lived separately under Firma → Pflichten.
4. **Competing task sources:** Spawning `"… beantragen"` tasks in `task` and trying to pair them with template tasks (`permit-task-links`) created complexity without value now that the team works with checklists rather than Kanban boards.
5. **Silent deadline shifts vs. real-world updates:** When a date changes after an application is sent, the office needs to know to notify the authority/provider — not have deadlines silently recomputed.

## Decision
Replace the permit model with a simpler, market-first design:

1. **Three clear scopes on `permit`:**
   - `market_season` (`preset_id` + `season`): covers all non-cancelled Termine of that Markt in that season (and later seasons if `valid_until` extends into them). No `event_permit` join table.
   - `event` (`event_id`): covers a single Termin (e.g. Halteverbot / PVBT, GEMA, ad-hoc). Cascades on event delete.
   - `season_bundle` (`season` + `permit_market` links): cross-market seasonal bookings (e.g. Toiletten Saison 2027).
2. **Market-owned blueprints (`market_permit_blueprint`) & customizable starter list (`permit_starter_item`):**
   - Blueprints live on `event_preset` with free-text `title`, `category` (`city` | `external`), `scope` (`per_season` | `per_event`), optional contact, `lead_time_days`, optional fixed `apply_by_md` (`MM-DD`), typical fee, and notes.
   - A customizable `permit_starter_item` table (editable in Einstellungen) pre-suggests starter permits when creating a Markt (with *Festsetzung (§ 69 GewO)* suggested for both municipal and private venues).
   - Reusable `season_bundle_template` (+ default markets) auto-creates season bundles (e.g. Toiletten) when a season's dates are planned, alongside ad-hoc creation.
3. **Three statuses + `not_required` + `dates_changed_at` flag:**
   - Statuses: `open`, `applied`, `granted`, `not_required`.
   - Adding, moving, or cancelling a Termin sets `dates_changed_at = now()` on any `applied` or `granted` `market_season` permit or `season_bundle` covering that Markt & season. One click (*"Nachgemeldet"*) clears it.
4. **No permit tasks and no auto-confirming Termine:**
   - Permits live purely in `/genehmigungen`, `/` (Übersicht), and `/veranstaltungen/[id]/genehmigungen`.
   - No `"… beantragen"` tasks are generated in `task`; `task.permit_id`, `task.permit_type`, `template_item.permit_type`, and `checklist.permit_id` are removed. The Grundvorlage carries a plain *"Genehmigungen & Buchungen prüfen"* checklist item as a human safety check.
   - Confirming a Termin (`planned` → `confirmed`) is strictly manual; `autoConfirmEvents` is removed from permit flows.

## Consequences
- `document.permit_id` and `payable.permit_id` stay intact — Dokumente and Finanzen require no schema changes.
- Five complex permit sync services (`permit-logbook`, `permit-task-links`, `permit-apply-by`, `permit-orphans`, `permit-event-links`) are deleted.
- Venue pages (`/orte/[id]`) no longer host permit requirements; they link to the Markets at that Ort.
