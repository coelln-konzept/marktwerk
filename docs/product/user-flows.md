# User flows

Mermaid diagrams (render on GitHub). Phase markers: **P1** MVP, **P2** bookings inside, **P3** market day,
maps, communication, **P4** open up. Revised 2026-10-21 after the client meeting.

## 1. Event lifecycle (P1)

```mermaid
stateDiagram-v2
    [*] --> planned: create / plan a market or agreement (announced online right away)
    draft --> planned: manual
    planned --> draft: manual
    planned --> confirmed: all required permits granted or not needed (automatic) or manual
    confirmed --> live: event day
    live --> completed: event over, post tasks running
    completed --> closed: close-out (money, rentals, receipts, lessons)
    draft --> cancelled
    planned --> cancelled: permit refused / given up
    confirmed --> cancelled
    closed --> [*]
    note right of confirmed
      Booking flags are separate:
      booking_open · fully_booked · car_spaces_full
    end note
```

## 2. Creating an event: the logbook fills itself (P1)

```mermaid
flowchart TD
    P[Market (event preset)<br/>type · location · texts · price · own task template · team] -->|pick dates → preview| E[Events]
    N[New market<br/>copy of the Grundvorlage] --> P
    A[Multi-year agreement<br/>fixed dates] --> E
    E --> AN[Anchors<br/>event day · setup · booking cut-off = Monday before]
    E --> T[Timeline tasks<br/>with estimates, duty roles → people]
    E --> L{Logbook check per permit requirement}
    L -->|valid permit held| OK[✔ ticked, linked to document]
    L -->|missing, covers several dates| SP[Season permit, once per Ort and season<br/>own '… beantragen' task, made by the first date · ADR 0024]
    SP --> SA[Übersicht · Saison-Anträge]
    L -->|missing, per date| NP[New permit · apply-by from lead time / window<br/>+ prep tasks, sorted by urgency]
    NP --> PAY[Fee → payable with instalments]
    T & NP --> B[Event Checkliste]
```

### 2a. Planning a new season: all markets at once (UX-D16)

```mermaid
flowchart TD
    PF[Pflicht 'Termine für die neue Saison planen'] --> SP[Saison planen<br/>/veranstaltungen/saison-planen]
    SP -->|pick Saison 2027, source 2026| PV[Combined preview by market<br/>same weekday, same KW · nothing ticked]
    PV -->|week already has a date of the market| SK[left out, named under the table]
    PV -->|tick dates / Alle auswählen · edit · remove| ER[Erzeugen]
    ER -->|one transaction, one instantiation path per market| E[Events of 2027<br/>tasks · season permits via the logbook fill · audit]
    E --> T[Toast: N Termine für M Märkte · Rückgängig]
    E --> K[Kalender 2027]
    LATE[Market or date added during the year] --> MP[Markt planen, per market]
```

Run once a year for all markets (ADR 0024: the dates are planned in one go, then the season's applications go out);
it can be run again later, because weeks a market already has a date in are skipped. A new market or a single extra
date still goes through "Markt planen".

## 3. Kanban: assign by drag (hidden for now); WhatsApp notification (P2, M7)

The kanban columns and Team are hidden since 2026-11-03 (`HIDDEN_MODULES`: the event tab is the Checkliste, the
global Board and Team have no entry), so this flow is not in use; it returns with team allocation. When it does,
the drop assigns the task and notifies office users in-app/by email; field crew tasks are tracked by the office.
The WhatsApp part below starts in Phase 2.

```mermaid
sequenceDiagram
    actor M as Office manager
    participant B as Event board
    participant S as marktwerk
    participant P as Office phone (WhatsApp)
    actor D as Dieter (field crew)
    M->>B: drag "Standrohr abholen" onto Dieter
    B->>S: assign (undo toast 10 s)
    S->>S: queue message (debounce 3 min, quiet hours)
    S-->>M: "1 Nachricht bereit · Per WhatsApp senden"
    M->>P: click → wa.me opens with text + Dieter's magic link
    P->>D: WhatsApp message
    D->>S: opens magic link → "Zusagen" / "Erledigt"
    S-->>B: card shows ✓ / moves to Erledigt
    Note over S: Step 2 (Cloud API): sent automatically,<br/>quick-reply buttons "Erledigt" / "Übernehme ich"
```

## 4. Moving an event date (P1)

```mermaid
sequenceDiagram
    actor M as Manager
    participant App as marktwerk
    M->>App: change date 01.05 → 08.05
    App-->>M: preview "14 tasks +7 d · 2 overridden stay · booking cut-off → Mo 03.05 · 1 permit apply-by moves"
    M->>App: confirm
    App->>App: tx: anchors, due dates, apply-by, audit
    App->>App: one grouped "dates shifted" message per person (no push)
```

"Antrag bis" (UX-D3, built 2026-12-01): the permits of the date still to apply for follow the new first day by the
logbook fill's rule (`movedApplyBy`; a permit covering several dates only when its earliest date moved), with their open
"… beantragen" tasks. Dates a person set (`permit.apply_by_overridden`) and hand-made permits without a requirement stay
and are named as such. The preview lists both; the undo puts back what the move changed (kept in the `event.move` audit
entry).

## 5. Template change (P1): always deliberate

```mermaid
flowchart LR
    E[Edit template] --> DR[Draft version n+1]
    DR --> PUB[Publish]
    PUB --> NEW[New events use n+1]
    PUB -.->|optional, separate action| AP["Apply to events…"<br/>nothing pre-selected]
    AP --> PV[Preview per event]
    PV --> GO[Apply: done tasks, evidence untouched]
    EV[Change on a market's date] -.->|"'Auch für künftige Termine' ticked · ADR 0025"| CF[New published version n+1<br/>+ same change in an open draft]
    CF --> LATER[Later open dates of that market:<br/>add / update untouched / cancel removed]
    PREV[Previous date's changes<br/>not in the template] -.->|"'Markt planen' step 3: tick, nothing pre-ticked"| CF
    CF --> NEW
```

Changes made on one date of a market reach its template only when someone with `template:write` ticks
**"Auch für künftige Termine von <Markt>"** (task drawer: editing title/description/evidence and "+ Aufgabe"; the
delete toast offers "Auch aus künftigen Terminen entfernen"), or ticks them in the catch-up list of "Markt planen"
step 3 before "Erzeugen". Each carry-forward has an undo toast; never across markets.

A one-off date can **start with** a market's template, the type's Typvorlage or the Grundvorlage ("+ Neu →
Einzeltermin", "Starten mit"): its tasks are an unlinked copy, so no template change ever reaches it, and it never
appears in "Auf Veranstaltungen anwenden…". Any date can take tasks from a template or another date with
**"Aufgaben importieren …"** (Checkliste "…" menu): pick the source, tick the tasks (what is there already shows
"schon vorhanden"), check the due dates, import; the toast undoes it. Copies and imports keep the rule "one task
applies for a permit": a copied "… beantragen" task takes the place of the permit's own apply task, and an import
never adds a second one (TV15).

## 6. Deadlines, carry-over, escalation (P1)

```mermaid
flowchart TD
    C[Worker every 15 min] --> Q[Open tasks · permits · instalments · rentals · obligations · missing time records]
    Q --> S{due state}
    S -->|due soon| R[Reminder → responsible person<br/>office: in-app/email · field: WhatsApp]
    S -->|overdue| O[Overdue → responsible person]
    O --> E1{"+1 day still open?"}
    E1 -->|yes| MG[Escalate → office manager]
    N[Nightly 00:05] --> RO[Overdue tasks roll into 'Heute' ↻n<br/>not waiting ones]
    RO -->|"n = 1, once (not for permit tasks, if snoozed, past market or > 30 days overdue)"| AS[Notice → assignee]
    RO -->|"n = 3, once (same filters)"| MG
    R & O & MG --> DG[07:00 digest · Übersicht 'Heute & nächste Tage']
```

## 7. Staff hours & Minijob month (P1)

```mermaid
flowchart TD
    SH[Shift planned per event<br/>suggested by role + remaining allowance] --> W[Event day]
    W --> T[Actual times entered<br/>by lead or via magic link]
    T -->|missing on day 5| AL[Reminder staff + manager<br/>legal deadline day 7 §17 MiLoG]
    T --> TP[Team page: hours, pay, remaining allowance,<br/>YTD, overrun months]
    note1[P1: office enters times · P2: staff via magic link]:::n
    classDef n fill:none,stroke-dasharray: 3 3
    TP -->|> €603 planned| AM[Amber: only if unforeseeable / annual avg OK]
    TP -->|> €1,206 or 3rd overrun| RD[Red: needs documented reason]
    TP --> MC[Month close ~10th: lock → approve]
    MC --> EX[CSV / DATEV LODAS export → payroll office by 15th]
```

## 8. Payables with instalments (P1)

```mermaid
flowchart LR
    S[Location fee €15,000] --> G[Instalment plan<br/>e.g. 6,000 + 6,000 + 3,000]
    G --> R1[Reminders 14 d · 3 d · due day → finance role]
    R1 --> PD{Paid?}
    PD -->|mark paid + receipt photo| AC[Actual cost on event P&L]
    PD -->|overdue| ES[Escalate → manager · top of 'Heute fällig']
    AC --> EXP[Monthly bundle → tax advisor]
```

## 9. Booking intake while the old website stays (P2)

```mermaid
flowchart TD
    W[Old website booking form] -->|system email / DB sync| IN[Intake]
    EM[Free-text email] --> TRI[Inbox triage]
    PH[Phone after Monday cut-off] --> QE[Phone entry screen]
    IN --> SPLIT[Split multi-date request<br/>→ one request per event]
    TRI -->|human converts · P4: AI draft, human confirms| SPLIT
    QE --> SPLIT
    SPLIT --> Q1[Event A queue] & Q2[Event B queue]
    Q1 --> AL[Drag onto slot · Autoplatz yes/no per date]
    AL --> CF[Confirmation email + Platzkarte<br/>states car space per date · invoice if requested]
    CF --> PC[Payment check session Mon/Wed/Fri]
    PC -->|matched| PAID[paid · optional 'Zahlung erhalten']
    PC -->|after deadline| RM[Reminder draft → a person sends]
    RM -->|still unpaid| CX[Cancel with notice]
```

## 10. Payment check session (P2)

```mermaid
sequenceDiagram
    actor O as Office
    participant App as marktwerk
    O->>App: upload bank export (CSV / CAMT.053)
    App->>App: match by reference → amount + name
    App-->>O: 23 suggested matches · 4 unclear · 2 partial
    O->>App: confirm batch, resolve unclear by search
    App-->>O: unpaid after deadline: 6 → reminder drafts
    O->>App: review & send (logged who/when)
```

## 11. Rentals & shortages (P2)

```mermaid
flowchart LR
    R[Event requirements<br/>from preset: 3 standpipes, 12 cables…] --> AV{Availability over<br/>setup→teardown, all events that weekend}
    AV -->|ok| PK[Packing list]
    AV -->|shortage| SO["Solve shortage → rent"]
    SO --> RT[Rental: supplier · return by · deposit · meter readings]
    RT --> RR[Return reminders → responsible + manager]
    RR --> RET[Returned · deposit back · cost on event P&L]
```

## 12. Market day in the field (P3)

```mermaid
flowchart TD
    O[Evening before: day sheet cached offline] --> A[Set-up checklist with photos]
    A --> G[Vendor arrival: check-in, Autoplatz as confirmed]
    G --> NS{No-show?} -->|yes| RL[Release stall → walk-up]
    G --> VT[Vendor talks → quick notes to CRM]
    G --> L[Incidents, authority visits]
    L --> T[Tear-down, returns, cleaning photos]
    T --> CL[Day close-out → shifts actual times]
```
