# 0027: Pilot hosting on Vercel Pro + Neon + Scaleway (supersedes 0006)

**Status:** accepted (2026-12-11, product owner). Supersedes [ADR 0006](0006-hosting.md) (Scalingo).

## Context
Fahrplan step 44 needed a production host, an EU bucket for uploaded files and a repo-visibility decision before real
data goes in. The comparison with prices, effort and setup steps is in
[research 15](../../research/15-go-live-options.md). ADR 0006 wanted an EU-owned provider; the dev app has run on
Vercel since ADR 0017.

## Decision
- **App:** Vercel **Pro** (one seat), functions in **Frankfurt (`fra1`)**. Vercel's free plan forbids commercial use
  and cannot deploy a private organisation repo.
- **Database:** **Neon** (Launch plan) in **Frankfurt**, with its point-in-time restore window.
- **Files:** **Scaleway Object Storage** (Paris), S3-compatible, behind the storage adapter (Fahrplan step 58).
- **US providers are acceptable** when the data is held in the EU and the contract uses the EU standard clauses (DPA
  signed with each provider, step 67). An EU-owned host is no longer a must.
- **One live environment in Phase 1:** production deploys from **`main`** on every merge. No separate staging
  ([ADR 0023](0023-test-environments.md)), and the experimental track (`exp/stand-allocation`) gets no live deployment of its
  own for now, to keep costs down.
- Expected cost: about **€26–48 per month** (research 15), plus free tiers for error tracking (EU) and uptime checks.

## Consequences
- Least new work: the app already runs on Vercel; Scalingo's trial setup (2–4 agent-days) is not needed.
- Scheduled jobs move from the GitHub scheduler (drops most runs) to **Vercel Cron**; `/api/cron/[job]` must accept
  Vercel's `GET` calls (step 51).
- Vercel caps request and response bodies at 4.5 MB, so step 58 adds **direct-to-bucket uploads and download links**
  (presigned URLs).
- Production needs a start path that creates the first owner login, the company record and reference data without the
  synthetic seed (AU33 blocks the seed on production): a new Fahrplan step.
- Still open in step 44: repo visibility (research 15 recommends private before real data, after Vercel Pro is active)
  and the account owner, budget and domain questions listed in research 15.
