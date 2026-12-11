# Development setup

## Prerequisites
- Node.js **24** (see `.nvmrc`; minimum 22.18)
- pnpm **10** (`npm i -g pnpm@10.34.7` or `corepack enable`)
- Docker (for Postgres + Mailpit)

## First run
```bash
pnpm install
cp .env.example .env            # then set BETTER_AUTH_SECRET: openssl rand -base64 32
pnpm db:up                      # Postgres 17 on :5432 (= production major), Mailpit on :1025 / UI :8025
pnpm db:migrate                 # apply migrations
pnpm db:seed                    # synthetic dataset + logins (owner, manager, 2 staff, 1 field; dev password only for a local DB)
pnpm dev                        # web on http://localhost:3000 + worker
```
Log in with `owner@marktwerk.local` / `marktwerk-dev-123` (from `.env`). The field login for checking the
restricted view (only the events they have a duty at, no write access) is `logistik@marktwerk.local` with the same
password (the logistics lead of the synthetic data); other seeded logins: `burak.lax@example.com` (manager),
`natalia.schulze@example.com` and `annabel.green@example.com` (staff). On a non-local database no login is created
without `SEED_OWNER_PASSWORD` / `SEED_STAFF_PASSWORD`.

**Reset the data.** The seed generates the synthetic data as of the seed day (a handful of overdue tasks), and
refuses to seed a database that already holds it (some ids depend on the day). For a fresh, current state:
```bash
docker exec marktwerk-postgres-1 psql -U marktwerk -d postgres -c "drop database marktwerk with (force)" -c "create database marktwerk owner marktwerk"
pnpm db:migrate && pnpm db:seed
```
To seed "as of" a fixed day instead (e.g. to add rows to a database first seeded that day):
`SYNTHETIC_REFERENCE_DATE=2026-10-21 pnpm db:seed`.

**Safety lock of wipe and seed** (Fahrplan AU33). `pnpm db:wipe` and `pnpm db:seed` check the database they would
use (`DATABASE_MIGRATION_URL`, else `DATABASE_URL`) before they connect, and stop with exit code 1 when:
- `APP_ENV=production` (always, even for a local database), or
- the host is not this machine (`localhost`, `127.0.0.1`, `::1`, a Unix socket) and not listed in
  `DB_SCRIPT_ALLOWED_HOSTS`. A `?host=` parameter in the URL counts as the host, as it does for node-postgres.

`DB_SCRIPT_ALLOWED_HOSTS` is a comma-separated list of `host` or `user@host` entries (no scheme, no port; host
case-insensitive, user exact). Set it only for a dev or preview database, and only for that run or in that
environment's own env file, never in a production environment. Prefer `user@host`: a pooler host such as Supabase's
`aws-0-eu-central-1.pooler.supabase.com` serves many databases, and only the user (`postgres.<project-ref>`) says
which. The refusal message prints the exact `user@host` to allow (never the password). Example for a Neon branch
environment (`docs/development/deployment.md`): add
`DB_SCRIPT_ALLOWED_HOSTS='marktwerk_app@ep-….eu-central-1.aws.neon.tech'` to `.env.neon-seed-<env>`. The rules
live in `packages/core/src/ops/db-script-guard.ts` (tests next to it); the scripts call them through
`apps/web/scripts/db-script-guard.ts`.

To skip the login page locally, set `DEV_AUTO_LOGIN_EMAIL` and `DEV_AUTO_LOGIN_PASSWORD` in `.env` (see
`.env.example`): an unauthenticated visit then signs that account in. It only works with `pnpm dev` on localhost;
signing out pauses it until the browser closes, so other logins can still be tried.

### Windows without Docker
Plain Postgres works as well (no Mailpit then; only mail sending needs it). Without admin rights, e.g. the
EnterpriseDB "binaries" zip of PostgreSQL 17 extracted to `%LOCALAPPDATA%\marktwerk-pg`:
```powershell
$pg = "$env:LOCALAPPDATA\marktwerk-pg"
& "$pg\pgsql\bin\initdb.exe" -D "$pg\data" -U marktwerk --pwprompt -A scram-sha-256 -E UTF8 --locale=C   # password: marktwerk
# in $pg\data\postgresql.conf: timezone = 'UTC' (like the Docker image); port = 5433 if 5432 is taken
& "$pg\pgsql\bin\pg_ctl.exe" -D "$pg\data" -l "$pg\postgres.log" start      # after every reboot
& "$pg\pgsql\bin\psql.exe" -h localhost -p 5433 -U marktwerk -d postgres -c "create database marktwerk"
```
On another port, set `DATABASE_URL` and `TEST_DATABASE_URL` in `.env` accordingly (both are read from there). With
`core.autocrlf=true`, `.gitattributes` keeps the files on LF so Biome doesn't flag every line.

## Everyday commands
| Command | What |
|---|---|
| `pnpm dev` | web + worker in watch mode (Turborepo) |
| `pnpm check` | lint + typecheck + tests, run before every commit |
| `pnpm lint:fix` | Biome lint + format with fixes |
| `pnpm test` | Vitest in all packages + message check (no database needed) |
| `pnpm test:integration` | service tests against Postgres (`marktwerk_test`), see [testing.md](./testing.md) |
| `pnpm test:e2e` | Playwright smoke test against a running app, see [testing.md](./testing.md) |
| `pnpm build` | production build (web standalone + worker bundle) |
| `pnpm db:generate --name <change>` | create a migration after editing `packages/db/src/schema` |
| `pnpm db:migrate` | apply migrations |
| `pnpm db:studio` | Drizzle Studio (DB browser) |
| `pnpm synth` | generate the synthetic development dataset into `packages/synthetic/out/` (ADR 0016) |
| `pnpm --filter @marktwerk/web <script>` | run a script in one package |

## Adding shadcn/ui components
The repo has `apps/web/components.json`. From `apps/web`:
```bash
pnpm dlx shadcn@latest add tooltip
```
**Don't overwrite** the existing files in `src/components/ui/`: they are hand-written to match the Claude Design
tokens (see the archived `docs/archive/component-inventory.md` and `globals.css`). Restyle anything new to the tokens in `src/app/globals.css`.
Overlays and menus use Base UI (`@base-ui/react`) directly.

## Services in dev
- **Mailpit** catches all outgoing mail: http://localhost:8025. Locally the outbound mail fence is on (`APP_ENV=local`):
  set `MAIL_CATCH_ALL` in `.env` (see `.env.example`), or nothing is sent; mail to addresses off `MAIL_ALLOWLIST`
  arrives there addressed to the catch-all, with `[local]` in the subject
- **Postgres**: `postgres://marktwerk:marktwerk@localhost:5432/marktwerk`
- **pg-boss** tables live in schema `pgboss`
