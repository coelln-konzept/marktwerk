# 0025: Template chain (Grundvorlage → Typvorlage → Markt) and opt-in carry-forward from a date

**Status:** accepted (2026-12-01, product owner, from the user tests of late November 2026); **built 2026-12-01**
(Fahrplan TV2–TV15; the spec lists where the build deviates, open-questions.md the choices still to confirm). Design:
[spec](../../superpowers/specs/2026-12-01-templates-carry-forward-design.md). Partly reverses the 2026-10-22 decision
"one master event template replaces the per-type templates"; keeps the 2026-10-21 rule "template changes never
propagate automatically, nothing pre-selected".

## Context
User tests asked for (a) checklists per event type besides the master, and (b) changes made on one date to reach
the market's later dates, with new dates starting from what the previous date became. Today every market copies the
Grundvorlage once and is independent afterwards, and a new date is built from the market's template only, so work
done on a date (added or reworded tasks, shifted deadlines) is lost for the next one.

## Decision
1. **Copy chain.** Grundvorlage → optional **Typvorlage** (one per event type, starts as a copy of the Grundvorlage)
   → **Markt-Vorlage** (a new market copies its type's Typvorlage, else the Grundvorlage). Copies, never live
   layers. `stable_key` joins items across all levels; `synced_from_version_id` records the base of each copy.
2. **Downward push is deliberate.** "An Märkte weitergeben…" from the Grundvorlage or a Typvorlage: nothing
   pre-selected, three-way preview per target (add, update what the target did not change, show conflicts, offer
   removals unticked). One level per push.
3. **Upward carry-forward is opt-in per change.** On a date of a market, "Auch für künftige Termine von <Markt>"
   (off by default) writes the task change into the market's template (new published version) and applies it to the
   market's later open dates, through one service path `carryTaskChangeForward`. Never across markets.
4. **Catch-up when planning.** "Markt planen" lists the previous date's changes that are not in the template, nothing
   pre-ticked; ticked ones go through the same path before the new dates are built.
5. **Einzeltermin and import copy once.** An Einzeltermin can start from a market, a Typvorlage or the Grundvorlage
   but belongs to no market; "Aufgaben importieren…" copies chosen items or tasks into any date. Neither links back.

## Consequences
- Still exactly one path each for instantiation (`instantiateEvents`), date propagation and now carry-forward;
  the market push reuses the propagation merge rules one level up. Carry-forward applies one item to later dates
  through its own path built on the same merge helpers (not the whole-version apply).
- A market's template becomes the living record of how that market is run; dates stay instances.
- New schema: `checklist_template.type_template_for_id`, `checklist_template.synced_from_version_id` (0029), and
  `task.permit_type` (0032): an unlinked copy or an imported task keeps its item's permit type, so it applies for the
  date's permit like a linked template task and a permit never gets a second apply task (ADR 0024's rule holds for
  copies too).
- Old per-type templates can be promoted to Typvorlagen; nothing is migrated automatically.
- The same decision round reduced permit statuses to Fehlt · Beantragt · Erteilt (with "Abgelehnt" and "Nicht nötig"
  as actions); logged in `open-questions.md`, no ADR of its own.
