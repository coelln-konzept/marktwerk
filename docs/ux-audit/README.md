# UX audit

The three frameworks are now the **checklist for the lightweight pre-pilot walk-through** (Fahrplan step UX2 in
[`docs/fahrplan.md`](../fahrplan.md), decided 2026-12-10 in [open-questions.md](../open-questions.md)), not the brief
for another full multi-agent audit round. One or two people click through the core flows on desktop and a 390 px phone,
as an office person would, and log anything that blocks normal work as a fix. Pilot feedback drives deeper UX polish.

- [Frameworks](frameworks/) (v2, 2026-12-10, brought up to date with the simplified app: ADR 0026 permits, Board and
  notification centre retired, Märkte & Vorlagen split view, Saison planen):
  - [F1 heuristic scorecard](frameworks/F1-heuristic-scorecard.md): the flow catalogue FL1–FL14, criteria A–H with
    0–4 anchors, severity scale, applicability matrix.
  - [F2 task efficiency & cognitive walkthrough](frameworks/F2-task-efficiency.md): the 4 questions, step and KLM
    budgets per task class A–E.
  - [F3 robustness, accessibility & edge cases](frameworks/F3-robustness-a11y.md): WCAG 2.2 AA checks, state grid,
    input edge cases, error messages, phone checks, coverage matrix.

  Built from 17 research digests (NN/g, Baymard, W3C/WAI, GOV.UK and others; sources in each framework).
- [Round 1 (2026-11-13)](../archive/ux-audit/round-1.md) (archived record, on the v1 frameworks): 30 flows, 353 raw
  findings → 72 findings, 19 fix batches, product decisions (also in [open-questions.md](../open-questions.md)).

How the pre-pilot walk-through uses them: walk each flow of F1 §1.2 in the running dev app (seeded data), score the ★
criteria of F1 that the matrix marks for the screen, keep F2's budgets and F3's state grid and phone checks at hand,
mark findings observed or predicted, and rate severity after the walk. Blockers become fixes before the pilot; the rest
goes to the pilot feedback queue.

How round 1 ran (for reference): a seeded copy of the app (own database) was driven with Playwright by one evaluator per
flow, each applying all three frameworks; a synthesis step deduplicated, checked claims against the code, scored areas
and grouped fixes into batches that touch disjoint files.
