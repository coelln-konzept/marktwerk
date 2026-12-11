# Architecture overview

## System context

```mermaid
flowchart LR
    subgraph People
      O[Owner / office staff<br/>desktop browser]
      F[Field crew<br/>WhatsApp + magic link · PWA P3]
      V[Vendors<br/>old website form · email · phone]
    end
    subgraph marktwerk
      WEB[apps/web<br/>Next.js 16]
      WRK[apps/worker<br/>pg-boss jobs]
      DB[(PostgreSQL<br/>app data + job queue)]
      FS[(S3-compatible<br/>file storage, EU)]
    end
    M365[Microsoft 365<br/>shared mailbox · Graph API]
    SMTP[Transactional email<br/>EU SMTP / SES eu-central-1]
    BANK[Bank statements<br/>CSV / CAMT.053 upload]
    ACC[Tax advisor / payroll<br/>receipts bundle · hours export]
    WA[WhatsApp<br/>wa.me links → Cloud API]
    OLD[Old PHP website<br/>presets · dates · bookings]
    NAS[(Company server<br/>nightly backup copy)]

    O & F & V --> WEB
    WEB <--> DB
    WRK <--> DB
    WEB --> FS
    WRK --> SMTP
    WRK <--> M365
    M365 -->|change notifications| WEB
    BANK --> WEB
    WEB --> ACC
    WRK --> WA
    OLD -->|DB sync or booking emails P2| WRK
    DB -.->|nightly dump| NAS
```

## Deployable units

| Unit | Tech | Responsibility |
|---|---|---|
| `apps/web` | Next.js 16 (App Router, React 19, Server Actions), Better Auth, next-intl, Tailwind 4 + shadcn/ui (Base UI) | Back office UI, staff magic-link pages, field PWA (P3), webhooks (Graph, WhatsApp), new public booking form (P4) |
| `apps/worker` | Node 22+/24, pg-boss 12 | Schedules the job handlers of `packages/jobs` (`JOBS`: deadline sweep, task rollover, daily digest, obligation, installment and payroll reminders, sending queued email; all email paths are gated by `settings.email_enabled`, off by default). On the deployed dev app the same handlers run through `/api/cron/<job>` (ADR 0017). Later: async jobs (messages, PDFs, legacy-site/mailbox sync, bank import) |
| PostgreSQL | v17 (Docker locally, Supabase for the deployed dev app, Neon for branch environments; production host deferred, ADR 0006) | Single source of truth incl. job queue (`pgboss` schema) |

Both units import the same internal packages, so domain rules exist exactly once.

## Code layout

```
marktwerk/
├── apps/
│   ├── web/                     Next.js app
│   │   ├── src/app/(auth)/      login (public)
│   │   ├── src/app/(app)/       back office (requires session)
│   │   ├── src/app/api/         auth, cron (/api/cron/<job>), document and receipt downloads, health
│   │   ├── src/server/          server-only: env, db, auth, session/permissions, services
│   │   ├── src/components/      ui/ (shadcn), shell/, feature components
│   │   ├── src/i18n/            next-intl config
│   │   └── messages/            de/<area>.json, en/<area>.json
│   └── worker/                  pg-boss process (src/index.ts) that schedules the handlers in packages/jobs
├── packages/
│   ├── core/                    pure domain logic (no I/O): permissions, relative dates,
│   │                            reminders, holidays, pricing (P2), health computation
│   ├── db/                      Drizzle schema, migrations (drizzle/), db client
│   └── jobs/                    job handlers (worker + /api/cron) and the service paths they share
│                                with the web app: template instantiation
└── docs/                        research, product, architecture, ADRs, development
```

Route groups for later milestones (staff magic-link pages in M7, the field PWA, a public booking form) are added
with those milestones; they don't exist yet.

**Layering rule:** UI (pages/components) → server actions/route handlers → **services**
(`apps/web/src/server/services/*`, transactional, audited, permission-checked) → db. Pure
calculations live in `packages/core` and are unit-tested. The worker calls the same services
and core functions, never duplicates them. The first service path a job needs, template instantiation
(`task-instantiation.ts`), moved to `packages/jobs` and is re-exported by the web services; they take the transaction and an actor
(`{ id }`, null for a job), while permission checks stay in the web wrappers. A separate
`packages/services` package is still the plan once more paths follow.

## Cross-cutting concerns

| Concern | Approach |
|---|---|
| **AuthN** | Better Auth, email + password, sessions in Postgres, no self-signup; owner creates users (admin plugin). Staff without login: HMAC-signed magic links scoped to one staff member, revocable. Later: passkeys/2FA for owner. |
| **AuthZ** | `can(role, resource, action)` in `@marktwerk/core`; `requirePermission()` at the top of every page/action/handler; row-level scoping in queries (field users → only events with their shift/duty). |
| **Audit** | `audit_log` row in the same transaction for every business mutation (service layer helper). |
| **i18n** | next-intl; locale from user profile → cookie; messages in `apps/web/messages/{de,en}/<area>.json`; typed keys. Emails and PDFs use the recipient's locale (vendors default `de`). |
| **Time** | All instants UTC; market days as dates; company TZ `Europe/Berlin`; `resolveRelativeDue()` handles DST. |
| **Files** | Storage adapter (`local` in dev, S3-compatible EU bucket in prod); downloads only through an authorised route; virus scan optional later. |
| **Jobs** | pg-boss: cron + queues; idempotent handlers (dedupe keys); jobs carry IDs, not payload copies. |
| **Email out** | Nodemailer via SMTP (Mailpit in dev) for system mail; vendor-facing mail (confirmations) via Graph from the shared mailbox (P2); React Email templates; per-recipient locale. |
| **Staff messaging** | `outbound_message` queue with debounce + quiet hours; WhatsApp via wa.me links (step 1) then Cloud API (step 2), ADR 0011; signed magic links for staff pages. |
| **Legal parameters** | Minimum wage, Minijob limit, inspection intervals etc. in a dated `legal_parameter` table, never in code. |
| **Search** | Postgres full-text search (`tsvector`, German + simple configs) and `pg_trgm`; no external engine. Strg+K (`server/search-core.ts`): umlaut-folded word matches first; only when nothing starts a word anywhere, a second pass allows typos (`pg_trgm` `word_similarity` ≥ 0.5, or two swapped letters at a word start: "Flomarkt", "bnon"), ranked below every literal match. `pg_trgm` lives in schema `app` (migration 0021). |
| **Real-time** | Not in MVP. Revalidate on mutation; later SSE or Postgres LISTEN/NOTIFY for the inbox collision indicator (P2). |
| **Offline (P3)** | Serwist service worker for the shell + IndexedDB (Dexie) snapshot of the day sheet + an outbox of append-only commands with idempotency keys. No general offline editing. |
| **Observability** | Structured logs (pino) in both apps; Sentry (EU region) or GlitchTip self-hosted; uptime check. |
| **Security** | Today: secrets in env only. Every response carries `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS (2 years, no preload) and a minimal `Permissions-Policy` (`next.config.ts` → `src/lib/security-headers.ts`). App-wide CSP is only `frame-ancestors 'none'; base-uri 'self'; object-src 'none'` (no script/style policy, so nothing breaks; a nonce-based CSP is a later option); document downloads (`api/documents/[id]`) keep their own strict CSP (`default-src 'none'; sandbox; frame-ancestors 'none'`). Login throttle: Better Auth rate limit in Postgres (`app.rate_limit`, holds across serverless instances), 10 sign-in attempts per client IP, then a minute's wait (429); client IP from `x-forwarded-for` (Vercel overwrites it); on in production builds, off in `next dev`/tests, `AUTH_RATE_LIMIT=on/off` overrides. Sessions: 30 days, sliding (renewed daily while used); deactivating a login ends its sessions. Not yet: automated dependency updates (no Renovate or Dependabot config), backups with tested restore (once hosted), GDPR deletion/retention jobs. |

## Microsoft 365 mailbox integration (Phase 2)

Decisions from research 03, recorded as ADR 0008 (proposed):
- **Microsoft Graph only.** EWS is being blocked in Exchange Online since Oct 2026 and removed in Apr 2027.
- Entra ID app registration with **application permissions** `Mail.ReadWrite`, `Mail.Send`,
  **restricted to the shared mailbox(es) via Exchange RBAC for Applications**. No delegated tokens
  tied to an employee.
- Ingestion: **change notifications** (webhook → enqueue) plus a periodic **delta query** as a safety
  net, with subscription renewal and lifecycle-notification handling in the worker.
- **Mail stays in Exchange** (Outlook keeps working). marktwerk stores a copy of messages + metadata
  for search and linking. **Workflow state** (assignee, status, notes, links, snooze) lives only in marktwerk.
- Replies via Graph `sendMail` from the shared mailbox, so they appear in Sent Items.
- Threading by `conversationId`, plus `internetMessageId` / `In-Reply-To` as fallback.

## Environments

| Env | Where | Notes |
|---|---|---|
| local | Docker Compose: Postgres 17, Mailpit | `pnpm dev` runs web + worker; data from `packages/synthetic` |
| dev | Vercel + Supabase `marktwerk-dev` (ADR 0017) | The deployed app on `main`, the shared test system; synthetic data (ADR 0016); jobs via GitHub Actions cron |
| branch environments | Vercel preview + Neon (ADR 0023) | Set up by hand for a branch that needs its own schema and data; no cron |
| production | Later, EU only | Backups (PITR) + **nightly encrypted copy to the company server**, restore test, monitoring, separate secrets |

There is no staging deployment (ADR 0023). Production hosting is **deferred** (ADR 0006): Scalingo (`osc-fr1`, Paris)
is the documented candidate, revisited before the pilot with real data. Details, the production plan and the options
that were considered: [deployment.md](../development/deployment.md) and [ADR 0006](adr/0006-hosting.md).

The app is built with `output: "standalone"` and a stateless web tier, so moving providers later stays cheap.
