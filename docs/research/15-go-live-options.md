# Research 15 — Go-live options: host, file bucket, repo visibility (December 2026)

*Session 2026-12-11, for Fahrplan step `44`. Prices, limits and terms were read on the provider pages on
**2026-12-11** (linked next to each figure). Anything marked **(unverified)** could not be confirmed on an official
page that day. Prices exclude VAT. US-dollar figures are converted at an assumed **~€0.90 per $** (an assumption, not
a quoted rate). This document compares and recommends; **it decides nothing**. The decision goes into ADR 0006 and
`open-questions.md` once Arda has chosen.*

---

## Summary in plain words (one page)

**What has to be decided.** Before real data goes in, marktwerk needs (1) a place where the live app and its
database run, (2) a European place for uploaded files (permit PDFs, photos), and (3) a choice whether the program code
on GitHub stays publicly visible.

**Recommended combination: "stay on what already works, but on paid plans"**

| Piece | Provider and plan | Monthly cost (estimate) |
|---|---|---|
| App | **Vercel Pro**, servers in Frankfurt | $20 (≈ €18) |
| Database | **Neon Launch**, Frankfurt, with a 7-day "rewind" (point-in-time restore) | $8–21 (≈ €7–19), usage based |
| Files | **Scaleway Object Storage**, Paris (French company), with file versioning | under €1 at 10–50 GB |
| Error reports / uptime alarm | Sentry (free plan, EU data) · UptimeRobot (free plan) | €0 |
| Code | GitHub repository made **private** | €0–10 (CI minutes beyond the free allowance) |
| **Total** | | **≈ €26–48 per month** |

**Why.** The deployed dev app already runs on Vercel in Frankfurt and the branch test environments already run on
Neon, so this is the shortest, lowest-risk path to a live pilot: no new platform to learn, no server to maintain. The
paid plans fix three real problems of today's free setup: Vercel's free plan forbids commercial use and cannot deploy a
private company repository; GitHub's scheduler drops most background-job ticks (about 5 of ~97 a day arrived in
Oct/Nov), while Vercel Pro runs scheduled jobs on the minute; and Neon gives a cheap 7-day "rewind" of the database,
which answers the client's question *"if the cloud breaks, do they have backups?"*. Leaving later stays cheap: the
app is a plain Node.js program with a plain Postgres database.

**The catch.** Vercel and Neon (owned by Databricks) are **US companies**. Data sits in Frankfurt and both offer EU
Standard Contractual Clauses, which is legally workable for a German company, but in October Arda wanted an
**EU-owned** provider (ADR 0006). If that wish is firm, take the runner-up.

**Runner-up: Scalingo** (French, EU-only, the candidate in ADR 0006). App, background worker and database in Paris
for **≈ €29–49 per month** (plus the same Scaleway bucket). No US company involved, the background jobs run in their
own always-on process (no scheduler problem at all), daily + weekly backups and a 7-day rewind are included. It costs
a few days of one-off setup work (a "spike"), and the dev app would stay on Vercel, so there would be two platforms
to look after.

**Third option, not recommended for now:** a rented server at Hetzner (German) with Coolify. Cheapest and fully German
(≈ €28–31), but Arda would be the system administrator: updates, database backups, monitoring. Too much for a
non-ops owner during a pilot.

**Repo visibility: make it private before real data goes in.** No passwords or keys were found in the code or its
history, but the repo holds the client meeting notes, the client's internal checklists, user-test notes and the exact
security setup of the app. Making it private requires Vercel Pro (included in the recommendation).

**What Arda needs to answer first** (details in §7): the budget ceiling; who pays and owns the accounts (Arda or the
company); whether "EU-owned only" is a must; and who controls the company domain for `app.<domain>` (Jerome).

---

## 1. What the code needs from a host (checked 2026-12-11 on `main`)

| Need | What the code does today | Consequence for hosting |
|---|---|---|
| Web app | Next.js 16 with `output: "standalone"` (`apps/web/next.config.ts`) | Runs on Vercel or any Node host / Docker |
| Database | Plain Postgres 17, schema `app`, Drizzle migrations; no Supabase/Neon-specific features (ADR 0017) | Any managed Postgres 17; moving = new connection strings + dump/restore |
| Migrations | Run in the Vercel build (`apps/web/vercel.json`, gate in `packages/db/scripts/migrate-gate.ts`); without `VERCEL_ENV` they always run | On Vercel: as today. Elsewhere: a `postdeploy` step |
| Scheduled jobs | 7 idempotent jobs in `packages/jobs/src/index.ts` (`JOBS`). Two ways to run them: the **pg-boss worker** (`apps/worker`, long-running, schedules every job itself) or **HTTP**: `POST /api/cron/<job>` with `Authorization: Bearer $CRON_SECRET`, today called by `.github/workflows/cron.yml` | **No always-on worker is required.** The worker only schedules the same handlers; the web app enqueues nothing into pg-boss (no `boss.send` anywhere). The HTTP route covers everything, if something calls it reliably |
| Job frequency | `send-emails` every 5 min, `deadline-sweep` every 15 min, reminders hourly, `task-rollover` 00:05, `daily-digest` 07:00, `payroll-reminders` 07:05 (Berlin) | A scheduler with minute precision, or the worker |
| Uploads | `POST /api/documents` reads the whole multipart body; `DOCUMENT_MAX_BYTES` = **15 MB** (`packages/core/src/finance/files.ts`; "a phone photo is 2–8 MB") | Vercel's 4.5 MB request limit blocks most phone photos (§2.2) |
| Downloads | `GET /api/documents/[id]` loads the whole file into memory and returns it as one buffer (not streamed) | On Vercel, **files over 4.5 MB already fail to download** (response limit, §2.2). Fix with a presigned download link or streaming |
| File storage | `STORAGE_DRIVER=local` writes to `./.data/files`; `createS3Storage()` is a stub that throws (`apps/web/src/server/storage.ts`) | Every option needs the S3 driver (step `58`); local disk is lost on redeploy on every PaaS |
| Login throttling | Better Auth default (in memory, per instance) | Step `66` must move it to the database on any serverless host |

**Finding (not in the Fahrplan yet):** production "starts empty" (deployment.md), but the only way to create logins,
the company record and reference data (legal parameters, the permit starter list, the Grundvorlage) is the synthetic
seed (`apps/web/scripts/seed.ts` + `seed/*.ts`), which AU33 will rightly block on production. No migration inserts that
reference data. A small **production bootstrap** (first owner login + company + reference data, no synthetic data) is
needed before step `64` can be used. This is independent of the host. *(Checked by reading the scripts and grepping
the migrations; worth a closer look when planning `51`.)*

---

## 2. Decision 1: production host for app + database

### 2.1 Comparison

| | **A. Vercel Pro + Neon Launch** (recommended) | **A′. Vercel Pro + Supabase Pro** | **B. Scalingo** (runner-up) | **C. Hetzner server + Coolify** |
|---|---|---|---|---|
| **Monthly cost at our size** | Vercel $20 (1 developer seat, includes $20 usage credit) + Neon $8–21 usage ⇒ **$28–41 ≈ €25–37** | $20 + $25 (Pro incl. Micro compute) ⇒ **$45 ≈ €41**; 7-day point-in-time restore +$100 | web M €14.40 + worker S €7.20 + Postgres Starter 512M €7.20 ⇒ **€28.80**; with Business 512M (2 nodes) €20 ⇒ **€41.60**; worker M instead of S +€7.20 | CPX22 (2 vCPU, 4 GB, Nuremberg) €19.99 + server backups from €1.10 + Object Storage €6.49 ⇒ **≈ €28–31** |
| **Company / jurisdiction** | Vercel Inc. (US); Neon contracted by Databricks Inc. (US) | Vercel Inc. + Supabase Inc. (US) | Scalingo SAS (FR), hosting by Outscale (FR) | Hetzner Online GmbH (DE) |
| **Data location** | Functions `fra1` (Frankfurt); DB AWS eu-central-1 (Frankfurt). Vercel DPA: "primary processing facilities are in the United States", backups "globally replicated" | Same; DB eu-central-1 | Paris (osc-fr1); DB backups on Outscale OOS in France | Nuremberg / Falkenstein |
| **DPA / GDPR** | Vercel DPA for Pro and Enterprise, 2021 EU SCCs ([vercel.com/legal/dpa](https://vercel.com/legal/dpa)); Neon terms via Databricks ([neon.com/dpa](https://neon.com/dpa)); SCCs there **(unverified)**. Third-country transfer → name it in the Art. 30 record | Supabase DPA is part of the terms; accepting them counts as signing the SCCs ([supabase.com/legal/dpa](https://supabase.com/legal/dpa)) | DPA is "an integral part of the Agreement" ([scalingo.com/data-processing-agreement](https://scalingo.com/data-processing-agreement)); no US transfer for hosting (some support/billing tools are US) | AVV (German DPA) in the Hetzner console **(unverified today)** |
| **Backups included** | Restore window up to 7 days on Launch (default 1 day; set it to 7), billed $0.20/GB-month; 100 manual snapshots; scheduled backups on paid plans | Daily backups, 7 days; no point-in-time restore without the $100 add-on | Starter: daily 7 days, weekly 4 weeks, PITR 7 days; Business: + monthly for 12 months, PITR 7 days on shared plans | Server image backups (7 slots); **database backups are our job** (Coolify scheduled dumps to S3; no point-in-time restore unless we set up WAL archiving) |
| **Scheduled jobs** | Vercel Cron on Pro: per-minute precision, 100 jobs per project; best-effort delivery, no retries. Needs a small code change (Vercel calls `GET`, our route is `POST`) | Same | pg-boss **worker** as its own process (`worker:` line in the Procfile): no external scheduler at all | Worker as a Docker container next to the app |
| **Uploads > 4.5 MB** | **Presigned uploads/downloads needed** (or the 20 MiB request-body beta, which needs the 4 GB "Performance" memory setting) | Same | Router limit **(unverified)**; first response within 30 s, then 60 s windows ([routing doc](https://doc.scalingo.com/platform/networking/public/routing)) → probably fine for 15 MB, check in the spike | No platform limit |
| **Domain + TLS** | CNAME at the DNS provider, certificate automatic | Same | Custom domain + automatic Let's Encrypt | Coolify/Traefik with Let's Encrypt |
| **Logs / monitoring** | Runtime logs kept **1 day** on Pro; log drains configurable; errors → Sentry | Same + Supabase dashboard | Logs in the dashboard/CLI, metrics, alerts | What we set up ourselves |
| **Preview deployments** | Yes, per branch (already in use) | Yes | Review apps exist, each needs its own DB; dev would stay on Vercel | Possible in Coolify, more work |
| **Setup effort (one-off)** | **Low**: new Vercel project + Neon project, env vars, domain; code: cron `GET`, presigned uploads | Low | **Medium**: spike (Procfile, standalone build, `postdeploy` migrations, worker, pnpm build check) ≈ 2–4 agent days + account/DNS | **High**: server hardening, Coolify, Postgres container, backups, restore test, monitoring |
| **Running effort (non-ops owner)** | Very low (managed, auto-deploy from git) | Very low | Low (managed PaaS) | **High** (OS/security updates, disk, Postgres upgrades, backup checks) |
| **Lock-in** | Low: plain Next.js + plain Postgres; Vercel-specific bits are `vercel.json` (crons, region, build command) | Low | Low: Procfile + plain Node | Lowest (Docker) |
| **Main risks** | US ownership / CLOUD Act; cost surprises if usage grows (set Spend Management); 1-day log retention; private-repo deploy rules (§4.4) | Same, plus PITR is expensive | Two platforms (dev on Vercel, prod on Scalingo) behave differently; Scalingo's smaller ecosystem; spike may find build snags | Single server, single admin; mistakes in backups are found only when needed |

Sources (all read 2026-12-11): Vercel [pricing](https://vercel.com/pricing), [Hobby plan](https://vercel.com/docs/plans/hobby)
(Pro developer seats "$20 per user / month", runtime logs 1 day), [function limits](https://vercel.com/docs/functions/limitations),
[cron usage](https://vercel.com/docs/cron-jobs/usage-and-pricing), [cron management](https://vercel.com/docs/cron-jobs/manage-cron-jobs);
Neon [pricing](https://neon.com/pricing) and [plans](https://neon.com/docs/introduction/plans);
Supabase [pricing](https://supabase.com/pricing), [compute sizes](https://supabase.com/docs/guides/platform/compute-and-disk),
[backups](https://supabase.com/docs/guides/platform/backups); Scalingo [pricing](https://scalingo.com/pricing),
[backup policies](https://doc.scalingo.com/databases/about/backup-policies), [scheduler](https://doc.scalingo.com/platform/app/task-scheduling/scalingo-scheduler),
[Node.js buildpack README](https://github.com/Scalingo/nodejs-buildpack) (supports `pnpm-lock.yaml`);
Hetzner [regular performance](https://www.hetzner.com/cloud/regular-performance/), [cost-optimized](https://www.hetzner.com/cloud/cost-optimized/).

### 2.2 Details that matter

**Vercel Hobby forbids commercial use.** ADR 0017 already notes that Hobby is "officially for non-commercial use". The
plan pages read today list the Hobby limits but no longer quote the wording **(unverified on the current page)**; Vercel
community answers still state it. Either way, a live system for a paying client belongs on Pro.

**Vercel request and response limits** ([function limits](https://vercel.com/docs/functions/limitations), 2026-12-11):
- Request bodies up to **4.5 MB**; up to **20 MiB** as a public beta, only with fluid compute, the 4 GB "Performance"
  memory setting and `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`.
- Responses limited to **4.5 MB** "except for streamed responses". Our download route sends one buffer, so a 6 MB photo
  already fails on the deployed dev app today.
- Vercel's own advice: upload directly from the browser to storage and serve large files through a signed URL instead
  of through the function. With an S3 bucket that means **presigned PUT for upload, presigned GET (redirect) for
  download**.

**Vercel Cron vs. today's GitHub cron.** GitHub's `schedule` event "can be delayed during periods of high loads" and
"some queued jobs may be dropped" ([GitHub docs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows));
our own log shows about 5 of ~97 daily ticks arriving. Vercel Pro invokes "within the minute specified", sends
`Authorization: Bearer <CRON_SECRET>` automatically (our variable already has that name), runs only on production
deployments, does not retry, and may rarely skip or double a run (our jobs are idempotent). Two code changes: a `GET`
export on `/api/cron/[job]`, and a `crons` list in `apps/web/vercel.json`. Cron times are UTC; the newer Vercel
"Schedules" add time zones **(not tested)**. The Berlin-time windows of `cron.yml` (digest 07:00–11:59 etc.) would move
into the route or the job.

**Vercel Daemons** (long-running containers, [docs](https://vercel.com/docs/daemons)) could run the pg-boss worker, but
they are a public beta, production-only, and not needed because the jobs run over HTTP. Not recommended for the pilot.

**Neon cost estimate** ([pricing](https://neon.com/pricing), 2026-12-11: $0.106 per CU-hour, $0.35 per GB-month,
restore history $0.20 per GB-month, no monthly minimum, scale to zero after 5 min idle):
- Smallest compute 0.25 CU. If a job wakes the database every 5 minutes it never sleeps: 0.25 × 730 h × $0.106 ≈
  **$19.30**. With only the 15-minute sweep (mail off during the pilot) it sleeps roughly two thirds of the night and
  weekend: **≈ $6–10**.
- Data: our database is well under 2 GB for years → storage + 7-day history **< $1.50**.
- So **$8–21/month**. Neon's own "light usage" example comes to $2.31, its mid example to $23.47.

**Supabase instead of Neon (A′).** Same Vercel side; $25/month including the Micro compute, 7 daily backups, but a
point-in-time restore costs **$100/month** for 7 days. Advantage: the dev database is already there, and 100 GB of file
storage are included (§3). Disadvantage: about twice Neon's cost for less restore flexibility, and the restore test in
step `67` is written for Neon branches.

**Scalingo sizing.** Containers: S 256 MB €7.20, M 512 MB €14.40, L 1 GB €28.80. PostgreSQL Starter 512M (10 GB,
30 connections) €7.20; Business 512M €20.00 ([pricing](https://scalingo.com/pricing), 2026-12-11). A Next.js server
fits in M; the worker probably in S (**to measure in the spike**). Scalingo's own scheduler (`cron.json`) is not an
alternative: minimum interval 10 minutes, max 5 tasks, "Execution is not guaranteed". The worker is the right tool there.
30-day free trial.

**Hetzner note.** All "cost-optimized" CX/CAX servers were marked "currently unavailable" on 2026-12-11; the cheapest
German "regular performance" server with 4 GB is CPX22 at €19.99. Coolify itself is open source and free to self-host
**(not re-verified)**.

### 2.3 Also looked at, briefly

| Option | Why not first choice |
|---|---|
| **Render** (US) | Pro workspace $25 + web $7 + worker $7 + Postgres 1 GB $19 ⇒ ≈ $58/month; PITR 7 days on Pro ([render.com/pricing](https://render.com/pricing), 2026-12-11). Frankfurt region not shown on the pricing page **(unverified)**. Dearer than A and still US |
| **Clever Cloud** (FR) | EU-owned PaaS with Node.js, PostgreSQL and its own S3 (Cellar), comparable to Scalingo. Prices only in an interactive calculator, **not retrievable (unverified)**. Worth a quote if Scalingo's spike fails |
| **Fly.io** (US) | Not researched in depth: US company, more hands-on than Vercel, no advantage for us |

---

## 3. Decision 2: EU S3 bucket for documents and photos

Our need: 10–50 GB over the first years, little download traffic (a few office users), **versioning** (an
accidental delete or overwrite can be undone), **presigned URLs** (needed for option A), an EU location and a DPA.

| Provider | Company | Price for 10–50 GB / month | Egress (downloads) | Versioning / lock | DPA | Source (2026-12-11) |
|---|---|---|---|---|---|---|
| **Scaleway** Object Storage, Multi-AZ Standard (recommended) | Scaleway SAS (FR, Iliad group) | ~€0.0146/GB ⇒ **€0.15–0.73** | 75 GB/month free, then €0.01/GB | Versioning + object lock **(per Scaleway docs, not re-read today)** | Part of the terms **(unverified)** | [pricing](https://www.scaleway.com/en/pricing/storage/) returned 403 to the fetcher; figures from the page's search snippet, the Italian page shows €0.01606/GB ⇒ treat as **≈ €0.015/GB** |
| **Hetzner** Object Storage (runner-up) | Hetzner Online GmbH (DE) | **€6.49 flat** (includes 1 TB storage + 1 TB egress) | 1 TB included, then €1/TB | Versioning, object lock, presigned URLs, expiry rules: listed | AVV in console **(unverified)** | [hetzner.com/storage/object-storage](https://www.hetzner.com/storage/object-storage/) |
| OVHcloud Object Storage Standard | OVH SAS (FR) | ~$0.0081–0.0095/GB ⇒ **< €0.50** | Free according to the classes page; the Canadian page says charged **(conflicting)** | Yes **(unverified)** | Yes **(unverified)** | [object storage](https://www.ovhcloud.com/en-gb/public-cloud/object-storage/classes/) |
| IONOS Object Storage | IONOS SE (DE) | ~€0.007/GB per 30 days ⇒ **€0.07–0.35** | Tiered by account traffic, figure not found | **(unverified)** | Yes **(unverified)** | [IONOS price list](https://docs.ionos.com/cloud/support/general-information/price-list/ionos-cloud-eur-en) (search snippet) |
| Backblaze B2 (EU region) | Backblaze Inc. (US) | $6.95/TB, first 10 GB free ⇒ **$0–0.30** | Free up to 3× stored data | Object lock (not on the pricing page, **unverified**) | **(unverified)** | [pricing](https://www.backblaze.com/cloud-storage/pricing); EU region not on that page |
| Cloudflare R2, EU jurisdiction | Cloudflare Inc. (US) | $0.0185/GB (existing accounts $0.015 until 15 Mar 2027), 10 GB free ⇒ **$0–0.74** | **Free** | "Bucket locks" (retention rules); versioning **not documented (unverified)** | Cloudflare DPA **(unverified)** | [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [data location](https://developers.cloudflare.com/r2/reference/data-location/), [bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/) |
| AWS S3, eu-central-1 (Frankfurt) | Amazon (US) | $0.0245/GB ⇒ **$0.25–1.23**; PUT $0.0054/1,000, GET $0.0043/10,000 | First 100 GB/month free across AWS, then ≈ $0.09/GB **(rate unverified)** | Versioning + object lock | AWS DPA in the service terms | [AWS price list for eu-central-1](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/eu-central-1/index.csv) (effective 2026-12-01) |
| Supabase Storage | Supabase Inc. (US) | **100 GB included in Pro** ($25), then $0.0213/GB | 250 GB included, then $0.09/GB | No object versioning **(unverified)** | Supabase DPA | [pricing](https://supabase.com/pricing). Only sensible with option A′ |
| Vercel Blob | Vercel Inc. (US) | $0.023/GB, plus operations | Included in Pro's "Flat Rate CDN" | Private blobs + signed URLs; region choice "Regional" **(unverified)** | Vercel DPA | [Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing). Proprietary API (not S3), so our driver would differ |

**Recommendation: Scaleway** (French, EU-owned, cents per month at our size, versioning, S3-compatible, presigned
URLs) in `fr-par`, with **versioning on** and a lifecycle rule that deletes old versions after 30–90 days.
**Runner-up: Hetzner** if one German contract for everything matters more than €6/month (it is a flat €6.49 even for
1 GB). Both work with every host option. Any of them needs a **CORS rule** for the app's domain when the browser
uploads directly (option A).

Note for step `69`: the same bucket provider can also hold encrypted database dumps, in a separate bucket with object
lock, which gives a second copy outside the database host before the NAS copy exists.

---

## 4. Decision 3: repository visibility

### 4.1 What a public repo exposes (checked 2026-12-11)

**No secrets found.** The full history (884 commits, all branches) was scanned for `.env` files, database URLs with
passwords, and AWS / GitHub / JWT / Neon / Supabase key patterns: only `localhost` and `db.example` URLs and
`.env.example`. The seed's development password is public on purpose and is accepted only for a local database
(`apps/web/scripts/seed.ts`).

**Business and personal information that is public today:**

| File | What it reveals |
|---|---|
| `docs/research/05-client-meeting-2026-10.md` | Summary of the client meeting: first names and roles of the client's team, internal pain points, pricing details, plans for new formats |
| `docs/research/13-client-checklists-and-wall-calendar.md` | The client's internal checklists and wall calendar; the separate sister company |
| `docs/archive/research/11-user-test-2026-11.md`, `12-user-test-2026-11-13.md` | User-test notes with the client's contact person and his reactions |
| `docs/fahrplan.md`, `docs/fahrplan-done.md`, `docs/open-questions.md`, `docs/product/roadmap.md` | Client decisions, the contact person's first name, the go-live plan |
| `docs/development/deployment.md` | Deployment URLs, Neon project and branch ids, which account owns what (identifiers, not secrets) |
| `packages/synthetic/src/dictionaries/venues.ts`, `presets.ts`, `README.md` | Real market and place names (decided 2026-11-13); people and contact details are fictional |
| `docs/research/14-public-website-markets.md` | Data from the client's public website (already public) |
| Git history | Commit author names and e-mail addresses |
| Actions logs | Cron and CI runs are public; the cron route already returns no error details for that reason |

Real operational data (vendors, staff, documents) never goes into the repo: it lives in the production database and
bucket. The risk of staying public is therefore **not a data breach**, but (a) the client's internal notes and
decisions being readable by anyone, which the client has not explicitly agreed to **(ask Jerome)**, and (b) an attacker
getting a full map of the app (routes, auth setup, cron endpoint, deploy URLs). Neither is a vulnerability by itself,
but together with a production URL they lower the effort of an attack.

### 4.2 Cost of going private (GitHub, read 2026-12-11)

- `coelln-konzept` is a **GitHub Free** organization (1 seat). Standard runners are **free for public repos**. For
  private repos, Free orgs get **$12/month of included compute**, Team **$18/month** ([Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions));
  a Linux 2-core runner costs **$0.006/min**, so that is 2,000 and 3,000 minutes ([github.com/pricing](https://github.com/pricing):
  Team $4 per user/month).
- **Our usage, measured** (`gh run list`, 2026-11-11 to 2026-12-11): CI ran 389 times (265 green, 56 failed, 68
  cancelled). A green run bills about **12 minutes** (check + e2e, each rounded up per job). Estimate: 265 × 12 + 56 × 8
  + 68 × 3 ≈ **3,800 min ≈ $23/month** ⇒ about **$11 over** the Free allowance (≈ $9 total on Team incl. the seat).
  This month is the busy building phase; during the pilot it will be far less.
- **Cron on a private repo:** today ~168 runs/month arrived × ~3.7 billed minutes ≈ 620 min (≈ $4). If GitHub delivered
  every tick (12 mail + 4 sweep ticks an hour, 2–7 jobs each) it would be roughly **34,000 min ≈ $200/month**. So with a
  private repo, `cron.yml`'s schedule must go: production uses Vercel Cron (option A) or the worker (B/C), and the dev
  app either uses Vercel Cron too (needs Pro) or runs jobs by hand.
- Ways to stay inside the free allowance: run e2e only on pull requests (not again on the push to `main`), skip CI for
  docs-only changes (`paths-ignore`).
- On a private repo of a Free org, branch protection/rulesets are not available **(per GitHub's plan matrix, not
  re-read today)**. `main` is not protected today anyway.

### 4.3 Effect on hosting

- **Vercel Hobby cannot deploy private repositories owned by a GitHub organization** (Vercel community answers; Vercel's
  docs page was not found, **unverified**). Going private therefore needs **Vercel Pro first**, or the dev app breaks.
  Order: upgrade Vercel → check a deploy → switch the repo to private.
- On a private repo Vercel checks that the **commit author** belongs to the Vercel team **(unverified for Pro)**.
  26 of the last 300 commits on `main` are authored as "Claude"; merge commits are authored by Arda. If preview
  deploys get blocked, agents should commit with Arda's identity, or the check is relaxed in project settings.
- Scalingo, Hetzner/Coolify, Neon and the bucket providers do not care about repo visibility (they connect through a
  GitHub app or deploy keys).
- In a public repo, scheduled workflows are disabled after 60 days without activity; private repos are not affected.

### 4.4 Recommendation

Make the repo **private before the first real data goes into production** (step `51`), after Vercel Pro is active.
Optional, not needed: rewriting history to remove the client notes (it would break every open branch and worktree,
and a private repo hides the history anyway).

---

## 5. What each choice means for the Fahrplan

Nothing here changes a Fahrplan line; these are the consequences to write into the steps once Arda has chosen.

| Step | A. Vercel Pro + Neon (+ Scaleway) | B. Scalingo (+ Scaleway) | C. Hetzner + Coolify |
|---|---|---|---|
| **AU33** (db guards) | Add the production Neon host to the refuse rules; `APP_ENV=production` refuses anyway | Same with the Scalingo DB host | Same |
| **58** (S3 driver) | S3 driver **plus presigned uploads (browser → bucket) and presigned download redirects** (old step `59` comes back). Bucket CORS. Also fixes downloads > 4.5 MB on the dev app | S3 driver only; presigned optional (check the router limit in the spike). Downloads can stay streamed through the app | S3 driver only |
| **51** (provision prod) | New Vercel project `marktwerk-prod` (or promote the existing one), Neon prod project, env vars, domain CNAME, **Vercel Cron** (`GET` on the cron route + `crons` in `vercel.json`), Sentry EU, uptime check. Decide which branch production follows (see §7) | **Spike first** (the checklist in `deployment.md`): Procfile with `web`, `worker`, `postdeploy`; standalone build copying `.next/static` + `public`; `HOSTNAME=0.0.0.0`; worker env. Then domain, env vars, Sentry, uptime. No cron needed | Server hardening, Coolify, app + worker + Postgres containers, TLS, backups, monitoring; the largest step by far |
| **66** (security) | `headers()` in `next.config.ts`; Better Auth rate limit with database storage (in-memory does not hold on serverless); HSTS also via Vercel | Same code; in-memory would work with one container, database storage is still better | Same |
| **67** (backups, GDPR) | Set Neon restore window to 7 days; restore test = branch from a point in time (as the step's check already says); DPAs: Vercel, Neon/Databricks, Scaleway; Art. 30 record names the US transfers (SCCs) | Restore test = restore a Scalingo backup/PITR into a new addon; DPAs: Scalingo, Scaleway; no third-country transfer for hosting | Restore test of our own dumps; DPAs: Hetzner (one contract) |
| **62** (SMTP, post-pilot) | `send-emails` every 5 min via Vercel Cron (per-minute precision on Pro). EU SMTP provider either way | Worker sends every 5 min | Same as B |
| **69** (NAS copy, post-pilot) | No worker: let the **NAS pull** a nightly `pg_dump` (no inbound access to the NAS needed), or a GitHub Action (private-repo minutes) | Worker job or NAS pull | Cron on the server pushes to the NAS |
| **New (suggested)** | Production bootstrap: first owner login + company + reference data without synthetic data (§1 finding); `cron.yml` schedule removed once Vercel Cron runs | Same bootstrap; dev keeps `cron.yml` or Vercel Pro | Same bootstrap |

**Ignored Build Step** (asked in step `44`): with two Vercel projects building from one repo, an Ignored Build Step
(e.g. `git diff --quiet HEAD^ HEAD -- apps packages pnpm-lock.yaml`) skips deploys for docs-only commits. Useful, not
required; it matters more if production follows `main` directly.

### 5.1 Setup checklist for the recommended option (A), in order

**Arda alone, before any code:**
1. Answer the questions in §7 (budget, who pays and owns the accounts, EU-owned or not, domain).
2. **Vercel:** upgrade the team to **Pro** (ideally a team owned by the company or with the company as billing
   contact). Set **Spend Management** (e.g. notify at $30, pause at $60). Check that the dev app still deploys.
3. **GitHub:** switch `coelln-konzept/marktwerk` to **private** (Settings → General → Danger Zone). Then check that a
   push still deploys the dev app and that CI runs. Delete the `APP_URL` repository variable once Vercel Cron runs, so
   `cron.yml` stops.
4. **Neon:** create a paid org (company billing), project `marktwerk-prod`, region `aws-eu-central-1`, Postgres 17;
   set the restore window to **7 days**; create the `marktwerk_app` role as in `deployment.md`; keep the URLs in a
   gitignored `.env.neon-prod`.
5. **Scaleway:** create an organization and project, a bucket in `fr-par` (Multi-AZ Standard), **versioning on**,
   lifecycle rule for old versions, CORS for `https://app.<domain>`, an API key limited to that bucket.
6. **DPAs:** download and file the Vercel DPA, the Neon/Databricks terms and the Scaleway DPA (step `67`).
7. **Sentry:** create an organization with **EU data residency** (chosen at creation, cannot be moved later
   **(unverified)**); Developer plan is free for 1 user and 5,000 errors ([sentry.io/pricing](https://sentry.io/pricing/), 2026-12-11).

**Agent work (PRs, in this order):** AU33 → 58 (S3 driver + presigned uploads/downloads) → cron `GET` + `vercel.json`
crons → 64 + production bootstrap → 66 → Sentry SDK.

**Arda + Jerome, go-live day (step `51`):**
8. **Vercel prod project:** import the repo, root `apps/web`; choose the production branch (see §7); set variables,
   marked sensitive where secret: `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `BETTER_AUTH_SECRET` (new),
   `BETTER_AUTH_URL` and `APP_URL` (`https://app.<domain>`), `CRON_SECRET` (new, letters and digits only),
   `APP_TIMEZONE=Europe/Berlin`, `APP_ENV=production`, `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`,
   `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, Sentry DSN.
9. **DNS with Jerome:** a `CNAME` for `app` to the value Vercel shows; TLS comes automatically. Add the domain in Vercel.
10. **First deploy:** watch the build log for the migration line; open `/api/health` (`ok: true`); run the production
    bootstrap; sign in as owner; create the office logins (step `64`).
11. **Cron:** Vercel → Observability → Schedules → Cron Jobs lists the jobs; the first runs answer 2xx.
12. **Uptime:** UptimeRobot (free: 50 monitors, 5-minute checks; commercial use allowed per its help centre, read
    2026-12-11 via search) on `https://app.<domain>/api/health`, alerts to Arda and one person at the company.
13. **Error test:** trigger a test error, see it in Sentry EU.
14. **Restore test** (step `67`): create a Neon branch from a point in time an hour ago, connect locally, check a
    record; note the steps in `deployment.md`.

For option B the list is the same in spirit: Scalingo account and 30-day trial, app with PostgreSQL addon in
`osc-fr1`, the spike checklist from `deployment.md`, `worker` process scaled to 1, domain + Let's Encrypt in the
Scalingo dashboard, Scalingo DPA; no cron and no presigned uploads unless the spike shows a need.

---

## 6. The five trade-offs that matter most

1. **EU-owned vs. least effort.** Scalingo keeps everything with EU companies; Vercel + Neon is what already runs and
   needs the least new work, but both are US companies (data in Frankfurt, SCCs).
2. **Scheduled jobs.** Today's GitHub scheduler is unreliable. Vercel Pro (Cron) or Scalingo (worker) both fix it;
   staying on free tiers does not.
3. **Uploads on Vercel need presigned URLs.** Phone photos over 4.5 MB cannot pass through a Vercel function, and
   downloads over 4.5 MB already fail. That is a few days of extra agent work in step `58`; Scalingo probably avoids it.
4. **Backups for the money.** Neon Launch gives a 7-day rewind for cents; Supabase charges $100/month for the same;
   Scalingo includes it; on Hetzner it is our own job.
5. **Private repo ⇄ Vercel plan.** A private org repo needs Vercel Pro and costs some GitHub minutes; staying public
   costs nothing but leaves the client's internal notes readable.

---

## 7. Open questions for Arda (and Jerome)

1. **Budget ceiling:** is €50/month for hosting acceptable? (All three options fit; option A′ with point-in-time
   restore would not.)
2. **Who pays and who owns the accounts:** Arda personally, or the company (card, invoices with VAT ID, account owner)?
   If Arda leaves the project, the company must be able to take over Vercel, Neon, Scaleway, Sentry and GitHub.
3. **EU-owned only?** Does the company (or its data-protection adviser) require providers without a US parent? If yes:
   Scalingo + Scaleway.
4. **Domain:** who controls the DNS of the company domain, and which name (`app.coelln-konzept.de`?) Jerome sets up.
5. **Client notes in the repo:** is the client fine with the meeting notes and checklists having been public, and
   should they stay in the repo once it is private?
6. **Which branch production follows:** every merge to `main` (simple) or a separate `production` branch that Arda
   moves forward after checking the dev app (safer, matches `release.md` step 9)?
7. **Who is alerted** when the uptime check or Sentry fires, and who may restore a backup?
8. **Data-protection officer / adviser:** does the company have one who should see the DPAs and the Art. 30 record
   before go-live (step `67`)?
