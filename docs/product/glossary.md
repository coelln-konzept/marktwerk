# Glossary (DE ⇄ EN ⇄ code)

The business runs in German, the codebase is in English. This table maps the words staff use,
the words in the UI and the identifiers in code. **Add a row before introducing a new domain term.**

**Words we never use:** "customer"/"Kunde". It's ambiguous. A **vendor** rents a stall; a **visitor**
comes to the event (client's explicit rule, research 05).

## Wording
Product owner decision 2026-11-13 (Fahrplan 22, `docs/open-questions.md`). Applies to the German UI texts
(`apps/web/messages/de`) and to the German texts in `packages/synthetic`.

1. **"Markt" and "Veranstaltung" stay as they are.** Neither is renamed.
2. **Plain forms for people words**, no ":in", ":innen", "\*innen" or "/-innen": "Aussteller", "Ansprechpartner",
   "Mitarbeiter", "Teilnehmer". Use a neutral word (Team, Person, Geschäftsführung) where it fits naturally; don't
   force one. Check articles, plurals and endings after the change ("von Winzern", "von Produzenten").
3. **"bitte" only in error and missing-input messages** ("Bitte noch einmal versuchen.", "Bitte einen Grund
   angeben."). Labels, hints, help texts, placeholders, empty states and confirmations go without it ("Grund angeben",
   select placeholder "Auswählen …"). A key used both as a hint and as an error counts as an error.
4. **"Benutzer" and "Anmelden".** Someone who can sign in is a "Benutzer"; the action is "Anmelden" (sign-in page,
   buttons). "Login" never appears in German UI text ("Benutzer" or "Anmeldung", depending on the meaning), and
   "Konto" becomes "Benutzer" where it means the same ("Arbeitszeitkonto" is a different word and stays). Message
   keys in code keep their names.

## People
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Aussteller (earlier client wording: Händler) | Vendor | `vendor` | Rents a stall at an event. Private or commercial. UI-DE says "Aussteller" (client decision, route `/aussteller`). |
| Besucher | Visitor | `visitor` | Comes to an event. Only relevant for communication (flyers, newsletter, social). |
| Stammaussteller (Stammhändler) | Regular vendor | `vendor.is_regular` | Comes repeatedly, "family"; follows to new events. |
| Stammplatz | Usual spot | `regular_spot` | Preferred stall of a regular, a *preference*, not a right. |
| Mitarbeiter | Staff member | `staff_member` | A person who works for the company (office or field). May have no login. |
| Benutzer | User | `user` | Someone who can sign in to marktwerk (linked to a staff member). UI-DE never says "Login" or "Konto"; the action is "Anmelden". |
| Minijobber | Mini-jobber | `contract_type = minijob` | Employee under the Minijob earnings limit. |
| Geschäftsführung | Owner | `role: owner` | Permission role. |
| Büroleitung | Office manager | `role: manager` | Permission role. Receives escalations. |
| Platzteam | Field crew | `role: field` / staff without login | Works on event days; reached via WhatsApp. |
| Zuständigkeit (z. B. Marktleitung, Aufbau, Büro, Genehmigungen, Kasse) | Duty role | `duty_role` | What someone is responsible for at an event; template placeholder. |
| Behörde / Amt | Authority | `contact.kind = authority` | e.g. Ordnungsamt, Amt für Straßen und Verkehr. |
| Grundstückseigentümer / Vermieter | Landowner / landlord | `contact.kind = landowner` | Gives the "OK" when the ground isn't the city's. |
| Lieferant | Supplier | `contact.kind = supplier` | Toilets, stalls (incl. Lars's stall company), water utility… |

## Events
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Veranstaltung | Event | `event` | **Core record**: one occurrence (date or date range) of a market or other format. Menus may say "Märkte" where natural. |
| Veranstaltungsart | Event type | `event_type` | Current scope: **Flohmarkt** (`flea`), **Antikmarkt** (`antique`), **Stadtfest** (`city_festival`), **Food & Wine** (`food_wine`). Future: Designmarkt, Workshop, Turnier. Carries rules (new-goods share, online booking allowed). |
| Veranstaltungsvorlage (im alten System: "Preset") | Event preset | `event_preset` | Blueprint for a recurring event at a location: type, texts, prices, Marktregeln (own copy of the type's rules), templates, permit blueprints (`market_permit_blueprint`), equipment needs, default team. Optional recurrence. |
| Termin | Date / occurrence | `event.starts_on` | The old website calls each event date a "Termin". |
| Markt planen | Plan market | `createEventsFromPreset` | Picking the dates of **one** market (3-step side sheet on `/veranstaltungen`); also for markets and dates added during the year. |
| Saison planen | Plan season | `planSeason`, core `proposeSeasonDates` | Next season's dates for **all** markets at once (`/veranstaltungen/saison-planen`, UX-D16): each date of the source season moved to the same weekday in the same KW, nothing pre-ticked; weeks a market already has a date in are skipped, so it can run again. |
| Besprechung | Meeting | `appointment` | An office appointment with a contact (not a task, not an event date). Office only (own `appointment` grant: owner, manager, staff). |
| Ort / Veranstaltungsort / Gelände | Location / venue | `venue` | Physical place (square, promenade, car park, hall). |
| Städtisch / Privat | Municipal / private | `venue.kind = municipal / private` | Who owns the Ort: the city (permits from the city) or a private owner (Eigentümer). |
| Zone / Reihe | Zone / row | `zone`, `row` | Area of a venue; rows have a length in metres. |
| Standplatz | Stall | `stall` / placement | Position of a vendor at an event (metre interval on a row). |
| laufender Meter (lfm) | Linear metre | `length_cm` | Frontage length; main pricing unit (€15/m standard). |
| Autoplatz / PKW am Stand | Car at stall | `car_requested`, `car_granted` | Vehicle behind the stall. Limited; car length must not exceed booked length (Transit → 6 m). |
| Autoplätze ausgebucht | Car spaces sold out | `event.car_spaces_full` | Switch that removes the car option. |
| Buchungsschluss | Booking cut-off | anchor `booking_cutoff` | Default: Monday before the event. |
| geplant (öffentlich, nicht buchbar) | Planned / announced | `event.status = planned` | Published so vendors can plan; permit not confirmed yet. |
| buchbar / ausgebucht | Bookable / fully booked | `event.booking_state` | Booking flags, separate from lifecycle status. |
| Schwesterfirma-Termine | Sister-company dates | `external_listing` (Phase 4) | Third-party dates shown on the website. |
| Rahmenvertrag / Mehrjahresvereinbarung | Multi-year agreement | `location_agreement` | e.g. 4-year contract with fixed dates. |

## Permits ("Genehmigungen") and season bookings
Permits belong to a Markt, not to an Ort ([ADR 0026](../architecture/adr/0026-market-owned-permits-and-season-bundles.md)). Titles are free text; the rows below are the usual ones.

| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Genehmigung | Permit | `permit` | Any authorisation or booking an event needs. |
| Offen · Beantragt · Erteilt | Open · Applied · Granted | `permit.status` `open` · `applied` · `granted` | The three steps of a permit. Category Extern shows Bestellt · Bestätigt instead of Beantragt · Erteilt. "Nicht nötig" (`not_required`) / "Doch nötig" sit in the "…" menu. |
| Kategorie Stadt / Extern | City / external | `permit.category` | Client's own split: city permits vs. external providers and OKs. |
| Markt · Saison / Einzeltermin / Saison-Buchung | Market season / single date / season booking | `permit.scope` `market_season` · `event` · `season_bundle` | One permit per Markt and season covering all its non-cancelled Termine; a permit for one Termin; a booking across several Märkte for one season (`permit_market`). |
| Genehmigungsvorlage (am Markt) | Market permit blueprint | `market_permit_blueprint` | What a Markt needs, per season or per Termin, with lead time, optional fixed deadline ("Antrag bis" as `MM-DD`), Behörde and typical fee. Planning dates creates the permits from it. |
| Standard-Genehmigungen (Starter-Liste) | Starter list | `permit_starter_item` | Einstellungen → Genehmigungen: the items a new Markt starts with, chosen by its Ort's kind (Städtisch / Privat / alle); its blueprints can be changed on the Markt afterwards. Festsetzung (§ 69 GewO) is meant for both; the list starts empty (nothing seeds it yet). |
| Saison-Buchung Vorlage | Season bundle template | `season_bundle_template` (+ `season_bundle_template_market`) | Einstellungen → Genehmigungen: a cross-market booking such as Toiletten, created once per season as soon as dates are planned for one of its Märkte. |
| Termine geändert / Als nachgemeldet markieren | Dates changed / mark as reported | `permit.dates_changed_at`, `markPermitDatesNotified` | Flag on an applied or granted season permit or Saison-Buchung when one of its Termine is added, moved or cancelled: the authority or provider should be told. One click clears it. |
| Termine kopieren | Copy dates | core `formatPermitDatesForClipboard` | Copies the covered dates as plain text for an e-mail to the authority or provider. |
| Ordnungsbehördliche Erlaubnis | Public order permit | blueprint title | The city's main permit for a market on public ground (formerly called "Marktgenehmigung (Sondernutzung)"). Per Markt and season, applied for about six months before the season starts in March. |
| Festsetzung (§ 69 GewO) | Market fixing (§ 69 GewO) | blueprint title | The city fixes the market (type, place, times) under trade law; its own permit next to the Erlaubnis (user test 2, UT2-06), also on private ground. Per Markt and season. |
| Ausschankgenehmigung | Alcohol licence | blueprint title | The city's permit to serve drinks (Gestattung, § 12 GastG) where the market serves them (Stadtfest, Food & Wine). Per Markt and season, applied for with the Erlaubnis. |
| GEMA | GEMA (music rights) | blueprint title | Registering the music of one date (only where music is played). Per Termin. |
| Wasser / Hydrant / Standrohr | Water / standpipe | blueprint title + `rental` | Hydrant use; the standpipe is rented from the utility once per season. Ordering it for a date ("Standrohr bestellen") is a plain task of that date. |
| Plakatierung (mit Aufklebern/Plaketten) | Poster/signage permit (with stickers) | blueprint title | City issues stickers that must be on each poster. |
| Halteverbot (PVBT) | No-parking order | blueprint title | Temporary no-parking signs. Per Termin: each date has its own permit. |
| Toiletten | Toilets | Saison-Buchung | Booked once per season for all planned markets: a Saison-Buchung (`season_bundle`), not a permit of one Markt. |
| Einverständnis des Eigentümers | Landowner OK | blueprint title | External. On private ground, per Markt and season, in addition to the city's Festsetzung (and Ausschank where drinks are served). |
| Genehmigungen & Buchungen (Bereich, früher „Logbuch“) | Permits & bookings (area, formerly "logbook") | route `/genehmigungen` (`/logbuch` redirects) | Saison-Buchungen (marktübergreifend) on top, then one group per Markt. The sidebar badge counts the permits that need action. |
| Entscheidung erwartet | Expected decision | `expected_decision_on` | e.g. city collects all applications, decides in January. |
| Frist / Vorlaufzeit | Deadline / lead time | `apply_by` / `lead_time_days` | |

## Interface
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Übersicht | Overview | route `/` | Start screen, the same for everyone: Heute & nächste Tage, a Dieses Wochenende info box, and Genehmigungen (Saison-Anträge, then Demnächst). No KPI or season strip any more. |
| Kalender (Ebenen) | Calendar (layers) | route `/kalender`, `user_preference.saved_views` | Company-wide calendar; layers (events by type, deadlines, shifts, holidays) switched on per person. |
| Vorschau | Preview | `?vorschau=<type>:<id>` | Small read-only card for a list row (👁 or Space); Enter opens the page, Esc closes. |
| Drawer (Detailansicht) | Detail drawer | `?detail=<type>:<id>` | Panel from the right for real work on one record (task, permit, payable) while the list stays visible. |
| Design: System / Hell / Dunkel | Theme: system / light / dark | `user_preference.theme` | |
| Befehlspalette (Strg+K) | Command palette | — | Search and commands; opened from the search field or Strg+K / Ctrl+K. |

## Work
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Aufgabe | Task | `task` | |
| Checkliste / Ablauf | Checklist / timeline | `checklist`, `AblaufList` | Tasks from a template for one event; the event's task tab. |
| Vorlage (Ablaufvorlage) | Template | `checklist_template` | Versioned; published deliberately. |
| Märkte & Vorlagen (Navigation) | Markets & templates | sidebar entry, route `/einstellungen/bibliothek` | The sidebar name of Einstellungen → Bibliothek: the markets with their Vorlagen, the Typvorlagen and the Grundvorlage (UX-D12, 2026-12-01). |
| Grundvorlage | Master template | `checklist_template.is_master` | The basic tasks; top of the copy chain Grundvorlage → Typvorlage → Markt-Vorlage (ADR 0025). |
| Typvorlage | Type template | `checklist_template.type_template_for_id` | Optional, one per event type, starts as a copy of the Grundvorlage; a new market of the type copies it instead of the Grundvorlage. |
| Markt-Vorlage ("<Markt> – Aufgaben") | Market template | `checklist_template.owner_preset_id` | A market's own copy; new dates of the market get their tasks from it. |
| An Märkte weitergeben | Hand down to markets | `pushTemplate` | Deliberate push of a Grundvorlage or Typvorlage version one level down, with a three-way preview; never automatic. |
| Auch für künftige Termine (übernehmen) | Carry forward | `carryTaskChangeForward`, audit `template.carry_forward` | A change made on one date of a market, written by an explicit tick into the market's template (new version) and its later open dates ([ADR 0025](../architecture/adr/0025-template-chain-and-carry-forward.md)). The catch-up list in "Markt planen" offers the previous date's changes the same way. |
| Starten mit (Einzeltermin) | Start with | `createManualEvent(…, startWith)`, audit `event.create.startedFrom` | Where a one-off date's tasks come from: a market's template, the Typvorlage, the Grundvorlage or nothing. A one-off, unlinked copy; the date does not join the market. |
| Aufgaben importieren | Import tasks | `importTasks`, audit `task.import` | Copies chosen tasks from a template or another date onto a date; tasks that are already there ("schon vorhanden": same stable key) are refused. |
| Nachholen (Änderungen vom letzten Termin) | Catch-up list | `previousDateChanges`, `createEventsFromPreset(…, { carry })` | Step 3 of "Markt planen": the previous date's changes that are not in the market's template yet ("N Änderungen vom 14.03. sind noch nicht in der Vorlage"), nothing pre-ticked; ticked ones are carried forward before the new dates are made. |
| Erledigt (abhaken) | Done (tick) | `setTaskStatus` | Ticking applies at once, no question (UX-D1); the row stays crossed out with an inline "Rückgängig" plus the undo toast. |
| Vorbereitung / Durchführung / Nachbereitung | Before / During / After | `phase: pre \| live \| post` | |
| T-30 | T-minus 30 days | `offset_days = -30` | Relative to an anchor date. |
| Zeitaufwand (geschätzt) | Estimated effort | `estimate_minutes` | Per task/template item; drives the workload & hiring view. Hidden for now (`HIDDEN_MODULES.estimates`), the data stays. |
| Board / Kanban | Board | — | Retired (2026-12-08): `/board` redirects to the Übersicht; an event's task tab is the Checkliste (route `/veranstaltungen/[id]/board`), a list without kanban columns. |
| Übertrag (↻) | Carry-over | `rollover_count` | Unfinished overdue task moved to "today". |
| Schicht | Shift | `shift` | A staff member working an event in a role, with planned/actual times. |
| Personalbedarf | Staffing | `event_preset.staffing`, `event.staffing` | How many people of which role a market (Vorlage) or event needs per Zeitplan part (Aufbau, Markt, Abbau). |
| Bedarf | Shift need | `shift_need` | One open slot to fill: an event day, a role and a Zeitplan part with a headcount. The gap ("2 offen") is the headcount minus the people planned. |
| Stundenbudget | Monthly hour budget | `employment_contract.monthly_hour_budget`, `settings.default_monthly_hour_budget` | Hours per month a person may be planned for; the company default applies without a contract value. Going over warns, never blocks. |
| Nicht verfügbar | Unavailability | `staff_unavailability` | A day on which a person can't work (from WhatsApp, entered by the office). Planning them anyway asks "Trotzdem einplanen?". |
| Stundenzettel / Arbeitszeit | Timesheet / working time | `shift.actual_*` | §17 MiLoG: record within 7 days. |
| Monatsabschluss Stunden | Monthly hours close | `payroll_period` | Hours to the payroll office by the 15th. |
| Standgespräch | Vendor talk | `vendor_note.kind = talk` | 1–2 h per event talking to vendors; their strong suit. |

## Money
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Standgebühr | Stall fee | `fee` | |
| Online-/Buchungsgebühr (alt: "Internet") | Booking fee | `booking_fee_cents` | Legacy €2.50 "Internet" fee. |
| Platzkarte | Stall ticket | `stall_ticket` | Confirmation document; designed to double as a *Kleinbetragsrechnung*. |
| Rechnung (ggf. abweichender Empfänger) | Invoice (optional other recipient) | `invoice`, `invoice_recipient` | On request; immutable once issued. |
| Stornorechnung | Cancellation invoice | `invoice.kind = cancellation` | |
| Zahlungseingang prüfen | Payment check session | `payment_check` | Mon/Wed/Fri routine. |
| Zahlungserinnerung (manuell) | Payment reminder (manual) | `reminder` | A person presses send. |
| Verbindlichkeit / Zahlung an Dritte | Payable | `payable` | Money *we* owe (location fee, permit fee, rentals). |
| Rate | Instalment | `installment` | Part payment with its own due date. |
| Ausgabe / Beleg | Expense / receipt | `expense`, `document` | Receipt photo is evidence, not the transaction. |
| Abschluss (Veranstaltung) | Event close-out | `event.status = closed` | P&L: plan → committed → actual. |
| Steuerberater | Tax advisor | — | Does the books; we export to them. |

## Company & resources
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Fuhrpark & Pflichten (Bereich und Seitentitel) | Fleet & duties (area) | company area, route `/firma` | Recurring obligations (tab "Pflichten"), vehicles and defects: everything not tied to one event. Named "Pflichten" until 2026-12-01 (UX-D12). Not to be confused with **Firma** in Einstellungen, which holds the company data. |
| Pflichttermin / wiederkehrende Pflicht | Recurring obligation | `obligation` | e.g. HU/TÜV, UVV inspection, insurance renewal, KSK report. |
| Pflicht (Ganze Firma) | Obligation (whole company) | `obligation.scope = company` | Company work per year that belongs to no vehicle or Ort ([ADR 0024](../architecture/adr/0024-recurring-work-three-levels.md)): "Termine für die neue Saison planen", insurance for all markets, toilet booking, electricity contract, marketing. Shown as "Pflicht · Ganze Firma". |
| Fahrzeug | Vehicle | `vehicle` | Vans; HU every 24 months (≤ 3.5 t), UVV yearly. |
| Inventar / Material | Inventory / equipment | `item_type` | Bulk items: cables, power boxes, tables… |
| Bedarf | Requirement | `event_requirement` | What an event needs. |
| Engpass | Shortage | computed | Requirement > available. |
| Anmietung / Rückgabe bis | Rental / return by | `rental.due_return_on` | e.g. standpipes from the utility; deposit, late fee, meter readings. |
| Wissensdatenbank | Knowledge base | `kb_article` | |
| Postfach | Mailbox | `mailbox` | Connected Microsoft 365 mailbox. |

## The client's own words (research 13)
Terms from Coelln Konzept's checklists (2026-11). Most become task titles.
| German (UI-DE) | English (UI-EN) | Code | Meaning |
|---|---|---|---|
| Saison | Season | `event.season`, `permit.season` (the year) | Only the market year (the season starts in March), never a record or a screen ([ADR 0024](../architecture/adr/0024-recurring-work-three-levels.md)): work per season lives in Genehmigungen & Buchungen (one permit per Markt and season, Saison-Buchungen), work per year in Pflichten. |
| Termine planen | Plan the dates | Pflicht (Ganze Firma, yearly) | "Termine für die neue Saison planen": picking next season's dates, before the season's applications go out. Done with "Saison planen" (all markets at once). |
| Einzeichnen | Mark out | task | Chalking the stall plots on the ground, the day before or on the morning. |
| Abflattern | Tape off | task | Closing the area with barrier tape (Flatterband) the day before. |
| PVBT (Parkverbot) | No-parking signs | per-Termin permit (Halteverbot) | Set up at least 96 hours before; the client reminds 6 days before. |
| Bringto | Packing list | (later: equipment list) | What goes into the van for a market; loaded the day before ("Bringto einladen"). |
| Leihstände | Rental stalls | task | Stalls lent to vendors; built up the day before, taken down after. |
| Einweisen | Direct vendors | live task | Guiding vendors to their plots on the morning. |
| Nachkassieren | Collect on site | live task | Collecting fees on the day from vendors who did not pay ahead. |
| Tageswache "Ordner" / Nachtwache | Day stewards / night watch | live task | Stewards during opening; a watch overnight between two market days. |
| Vorbuchungen | Advance bookings | task | Bookings taken on site for the next date. |
| Hohlkammerplatten | Corrugated sign boards | task | Plastic boards for posters, hung with the city's stickers. |
| Festplätze | Fixed plots | task | Plots kept for regular vendors; checked for next year. |
| Ortsring | Local association | `contact` | Co-organiser in Hoffnungsthal. |
| Schausteller | Fairground operators | task | Their list goes to the city before the market. |
