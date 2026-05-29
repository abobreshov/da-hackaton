# AI Herders Jam — Online Chat Server

Classic web chat (rooms + DMs + presence + files + moderation). Hackathon build.

---

## 1. Quick start

### 1.1 Prerequisites

- Docker + Docker Compose (v2)
- Node **22+**
- Corepack-enabled Yarn 4.9.1 (`corepack enable && corepack prepare yarn@4.9.1 --activate`)
- Free host ports: `3006` (BFF), `3007` (frontend), `1025` + `8025` (Mailpit SMTP + UI), `9999` (Dozzle) for `dev.sh`; `5432` + `6379` additionally for `prod.sh`; `5433` + `6380` for `dev-local.sh`

Yarn 4 only — never `npm`.

### 1.2 Windows users — read this first

The stack itself runs in Docker, so the OS the containers are on is Linux either way. What's Windows-specific is **how you launch the `.sh` scripts** and how Docker reaches your filesystem.

1. **Install Docker Desktop with the WSL 2 backend** (Settings → General → "Use the WSL 2 based engine"). Docker Desktop for Windows requires Windows 10 22H2 / 11.
2. **Pick a shell that understands `.sh`:**
   - **WSL 2 (Ubuntu)** — recommended. `wsl --install -d Ubuntu`, then clone the repo **inside** the WSL filesystem (`/home/<you>/...`, not `/mnt/c/...`) for ~5× faster Docker bind-mount I/O. All subsequent commands run inside the WSL shell exactly like in §1.3.
   - **Git Bash** (bundled with Git for Windows) — works for `./dev.sh`, `./prod.sh`, `./scripts/gen-certs.sh`. Slower than WSL on volume mounts.
   - PowerShell / cmd.exe — won't work; the boot scripts are bash. Use `bash ./dev.sh` from inside Git Bash or WSL.
3. **Line endings.** Make sure the repo was cloned with LF (not CRLF) — Git for Windows defaults to `autocrlf=true` which corrupts shell scripts. Fix once: `git config --global core.autocrlf input`, then re-clone (or `git rm --cached -r . && git reset --hard`).
4. **OpenSSL for `gen-certs.sh`.** WSL/Ubuntu has it built-in. Git Bash ships OpenSSL too; if it's missing, install it via Chocolatey: `choco install openssl`.
5. **Free the host ports.** Windows often pre-occupies `5432` (local Postgres install) or `3306`. Use `prod.sh` (which needs 5432/6379) only if those are free, otherwise stick with `dev.sh` where Postgres/Redis stay inside the Docker network.

After that, the recipe in §1.3 + §1.4 + §1.5 is identical. URLs resolve via `localhost` because Docker Desktop forwards published ports to the Windows host transparently.

### 1.3 First-time setup

```bash
cd app
yarn install
./scripts/gen-certs.sh        # mints dev CA + per-service mTLS certs
```

### 1.4 Boot

```bash
cd app
./dev.sh                      # full Docker stack — hot-reload via Dockerfile.dev
./dev-local.sh                # infra in Docker, services on host
./prod.sh                     # prod-shaped multi-stage builds (no hot-reload, pruned devDeps)
```

Stop with `Ctrl-C`. Recovery: `./dev-doctor.sh --clean` if ports get stuck. Both `dev.sh` and `prod.sh` auto-reclaim ports `1025` / `8025` from an orphan `mailpit` container left over from a crashed prior run. `dev.sh` and `prod.sh` share host ports — only one stack can run at a time.

### 1.5 URLs + ports

Anything a human can open in a browser:

| URL | Purpose | Available in |
|---|---|---|
| http://localhost:3007 | Frontend (React + TanStack Router) — main app entry | `dev.sh`, `prod.sh`, `dev-local.sh` |
| http://localhost:3006/api/v1 | BFF REST surface (cookies, CSRF, login, rooms, messages) | `dev.sh`, `prod.sh`, `dev-local.sh` |
| http://localhost:3006/auth/* | BFF auth routes (`/auth/login`, `/auth/session`, `/auth/logout`, …) | `dev.sh`, `prod.sh`, `dev-local.sh` |
| http://localhost:8025 | Mailpit Web UI — view + search captured emails (verification, password-reset, invites) | all three stacks |
| http://localhost:8025/api/v1/info | Mailpit REST API root (useful for E2E + scripted polling) | all three stacks |
| http://localhost:9999 | Dozzle — live multi-container log viewer | `dev.sh` only |

Non-HTTP ports (services / clients connect here, not browsers):

| Port | Purpose | Available in |
|---|---|---|
| `1025` | Mailpit SMTP listener — auth-service + backend deliver outgoing mail here | all three stacks |
| `5432` | Postgres (`postgres / postgres / appdb`) — `psql -h localhost -p 5432 -U postgres appdb` | `prod.sh` |
| `6379` | Redis — `redis-cli -p 6379` | `prod.sh` |
| `5433` | Postgres (dev-local only, avoids clash with host pg) | `dev-local.sh` |
| `6380` | Redis (dev-local only) | `dev-local.sh` |
| `3003` | auth-service HTTP (debug/health) | `dev-local.sh` |
| `3004` | backend HTTP (debug/health) | `dev-local.sh` |

In `dev.sh`, Postgres and Redis are **not** published to host (compose override resets their port maps) — use `docker exec -it app-postgres-1 psql -U postgres appdb` if you need a shell.

### 1.6 Seed credentials

| Email | Password | Role |
|---|---|---|
| `admin@example.com` | `Admin123!` | admin |
| `user@example.com` | `User1234!` | user |
| `user2fa@example.com` | `Secure2FA!` | user (2FA on — secret in `app/.seed-admin-totp.txt`) |

Re-seed: `yarn workspace @app/auth-service seed`.

### 1.7 Database migrations

All tables — `users` (auth-service) and the room/message/domain tables (backend) — are created by committed Drizzle migrations under each service's `drizzle/`. **`dev.sh` applies them automatically** before seeding, so a fresh boot needs no manual step. Migrations are only ever *applied* (`db:migrate`); never run `db:generate` against a live DB — it mints a fresh non-deterministic migration that conflicts with the recorded journal (`42710 type already exists`). Run `db:generate` only when you change a schema, and commit the resulting files.

If you run services on the host (`dev-local.sh`) or need to migrate by hand:

```bash
cd app
yarn workspace @app/auth-service db:migrate
yarn workspace @app/backend db:migrate
```

Inside the Docker stack, run the same via the containers:

```bash
docker compose -f docker-compose.dev.yml -f docker-compose.override.yml exec -T auth-service yarn db:migrate
docker compose -f docker-compose.dev.yml -f docker-compose.override.yml exec -T backend      yarn db:migrate
```

**Why two separate tracking tables.** auth-service and backend migrate into the
*same* database (`appdb`) — backend's domain tables (`rooms`, `messages`, …)
carry foreign keys into auth-service's `users` table, and Postgres foreign keys
cannot cross databases. Each service therefore records its applied migrations in
its **own** tracking table (`__drizzle_migrations_auth` / `__drizzle_migrations_backend`,
set via `migrations.table` in each `drizzle.config.ts`). They must never share
one: `drizzle-kit migrate` only keeps a single `created_at` high-water mark, so
if both wrote to the default `drizzle.__drizzle_migrations`, whichever service
ran first (auth, in `dev.sh`) would stamp a timestamp newer than every migration
of the other service — and the second `migrate` would conclude it was already
up to date and silently apply **nothing**.

Symptom of skipped migrations: backend logs `relation "rooms" does not exist`
(42P01) and the rooms page shows "Couldn't load rooms" (auth tables exist, so
login/register still work). `db:migrate` alone will **not** recover a DB that
predates this split (one shared `drizzle.__drizzle_migrations` row blocks the
second service) — rebuild and reset so each service re-applies into its own
tracking table:

```bash
cd app
./dev.sh --build --reset-db   # --build bakes the drizzle config; --reset-db clears the poisoned tracking table
```

---

## 2. Walkthrough — try it in 5 minutes

Three flows cover the core product surface. Boot the stack first (§1.4) and open Chrome + a second browser (or incognito) so you get independent cookie jars.

### 2.1 Register a fresh user

1. Open http://localhost:3007/register.
2. Fill **email**, **username** (immutable after signup), **password** — min 10 chars, mixed case + digit + symbol.
3. Submit → "Check your inbox" screen. No auto-login; email ownership must be proven first (OWASP V3.1.1).
4. Open http://localhost:8025 (Mailpit) → open the verification email → click **Verify my email**.
5. Redirects to `/dashboard`. You're in.

Retrying step 2 with the same email or username returns a 409 — uniqueness is enforced server-side.

### 2.2 Create a room + invite members

1. Log in as `admin@example.com` / `Admin123!`.
2. Go to `/rooms` → **+ New room** → name, description, visibility = **public** → **Create**.
3. Catalog at `/rooms` shows the room with name, description, member count.
4. In the second browser log in as `user@example.com` / `User1234!` → `/rooms` → click the public room → **Join**. Admin sees the membership update in the right-pane Members list within ~2 s (WS fan-out).
5. Private room variant: create another room with visibility = **private**. The user browser does **not** see it in the catalog. Admin → Manage Room → **Invitations** → invite by username (fail-silent per ADR-005: response is always `{queued:true}` whether the user exists or not).

### 2.3 Send a message (+ reply + edit + delete)

1. Both browsers on the same room page.
2. Admin types in the composer and sends → user's viewport receives the bubble within ~200 ms.
3. Multiline: Shift+Enter inside the composer preserves newlines. UTF-8 emoji paste (e.g. `🎉`) works; no in-composer picker. Hard cap 3 KB.
4. **Reply:** hover any bubble → **Reply** → composer shows quote chip → send. Reply renders with the quoted parent block above the bubble.
5. **Edit own message:** hover own bubble → **Edit** → change text → **Save**. Both sides see the "(edited)" indicator.
6. **Delete own message:** hover → **Delete** → confirm. Tombstone "This message was deleted" replaces the body on both sides.
7. **Admin cross-author delete:** in a room they admin, the admin's bubble toolbar exposes **Delete** on every user bubble. Same tombstone shows for everyone.
8. Scroll up to load older history — keyset pagination pulls the next 50 per scroll hit, no duplicates, no jank.

That's the happy path. DM is the same composer + bubble UI — pick a friend from `/contacts` and the thread mounts the same component tree.

---

## 3. Repo layout

```
hackathone/
├── app/                     yarn workspace root — boot + code lives here
│   ├── src/
│   │   ├── auth-service/    NestJS — JWT, 2FA, refresh tokens
│   │   ├── backend/         NestJS — domain tables (Drizzle ORM) + WS gateway
│   │   ├── bff/             NestJS — session cookies, CSRF, TCP proxy
│   │   ├── frontend/        React 19 + TanStack Router
│   │   └── packages/contracts/  shared DTOs
│   ├── e2e-tests/           Playwright + POM
│   ├── docker-compose.*.yml
│   └── dev.sh / prod.sh / dev-local.sh / dev-doctor.sh
├── mng/                     specs, architecture, ADRs
└── CLAUDE.md                session guidance for Claude Code
```

Stack + service-wiring details: `app/CLAUDE.md`.

---

## 4. Architecture

- **Component overview + transport choices + security boundaries:** [`mng/architecture/architecture.md`](mng/architecture/architecture.md)
- **Sequence diagrams** (auth / realtime / presence / attachments / moderation / rooms etc.):
  - Top-level mermaid diagrams inside `architecture.md`
  - Per-EPIC flow notes under [`mng/architecture/flow/`](mng/architecture/flow/)
- **Architecture Decision Records:** [`mng/architecture/adr/`](mng/architecture/adr/) (ADR-007 committed; ADR-001..006 summarised in `mng/implementation-status.md`).

Diagrams are authored in Mermaid — GitHub renders them natively, no build step required.

---

## 5. Scripts (`.sh`) — what a judge can run locally

All scripts live under `app/` (boot scripts) or `app/scripts/` (helpers). Run from `app/` unless noted.

### Boot + lifecycle

| Script | Purpose | Common flags |
|---|---|---|
| `./dev.sh` | Full Docker stack — auth-service, backend, BFF, frontend, Postgres, Redis, Mailpit, Dozzle. Hot-reload via `src/` bind mounts. `Ctrl-C` tears down. Auto-reclaims mailpit SMTP/UI ports (1025/8025) from orphan containers. Migrations applied automatically before seed. | `--build` (rebuild images), `--no-seed` (skip DB seed), `--reset-db` (drop Postgres/Redis volumes for a fresh DB — fixes migration-journal mismatch / 42710) |
| `./prod.sh` | Prod-shaped Docker stack — multi-stage builds (`yarn workspaces focus --production` prunes devDeps), no hot-reload, `node dist/main` runtime. Uses `docker-compose.yml` only. Same mailpit-port preflight as `dev.sh`. Runs `gen-certs.sh` automatically if `secrets/internal-ca/` missing. | `--no-build` (reuse existing images), `--no-seed` |
| `./dev-local.sh` | Infra-only Docker (Postgres on `5433`, Redis on `6380`, Mailpit). All 4 services run on host via `yarn start:dev` / `yarn dev`. Logs land in `app/.dev-logs/*.log`. | `--skip-install`, `--skip-seed` |
| `./dev-doctor.sh` | Diagnose + free stuck dev-stack resources. Only touches processes whose cwd is inside `app/` — safe on a shared machine. | `--clean-services` (SIGTERM our node/nest/vite, keep infra), `--clean` (+ bring infra down), `--force` (SIGKILL), `--ports-only` |

### Setup + certs

| Script | Purpose | Common flags |
|---|---|---|
| `./scripts/gen-certs.sh` | Mint throwaway internal CA + per-service mTLS certs into `app/secrets/internal-ca/` (gitignored, 1-year expiry). Idempotent — re-run only regenerates when missing. | `--force` (rotate all), `--service-only <name>` (issue one more cert from existing CA) |

### Verification + observability

| Script | Purpose | Common flags |
|---|---|---|
| `./scripts/smoke.sh` | Reviewer-ready test gauntlet: build + unit-test every workspace, typecheck E2E, print a coloured summary table with per-workspace pass/fail counts. Exit 0 = all green. | `--skip-build`, `--skip-tests`, `--workspace=@app/<name>` |
| `yarn workspace @app/tests test` | Playwright E2E suite (`app/e2e-tests/`, POM under `pages/`, fixtures in `fixtures/test.ts`, specs in `e2e/`). Runs against `BASE_URL` (default `http://localhost:3007`) — dev stack must already be up via `./dev.sh` or `./dev-local.sh`. First run: `yarn workspace @app/tests install:browsers`. | `test:headed`, `test:ui`, `report` |
| `./scripts/logs.sh` | Live-tail the dev-local stack logs under `app/.dev-logs/` with coloured `[service]` prefixes + `pino-pretty` formatting. Requires `./dev-local.sh`. | `--service=<auth-service\|backend\|bff\|frontend>`, `--filter='<grep pattern>'` |

### Load testing

| Script | Purpose | Common flags |
|---|---|---|
| `./load-tests/seed-load.sh` | Idempotent baseline seed for k6 scripts: ensures seed users + demo rooms exist. | `--register N` (also register N throwaway load-test users via `/api/v1/auth/register`) |

### Typical judge recipe

```bash
cd app
yarn install
./scripts/gen-certs.sh        # once
./dev.sh                      # boot — wait for "frontend → http://localhost:3007"
# (walk §2 in the browser)

# --- in another terminal, stack still running ---
./scripts/smoke.sh                     # unit gauntlet (stack-independent)
yarn workspace @app/tests test         # Playwright E2E against the live stack

# if ports stick after Ctrl-C:
./dev-doctor.sh --clean
```

---

## 6. Further reading

- `mng/requirements/requirements.md` — hackathon brief.
- `mng/implementation-status.md` — per-EPIC progress + ADR index.
- `mng/specs/` — per-EPIC specs.
- `app/CLAUDE.md` — stack + service wiring + gotchas.

---

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| Rooms page shows "Couldn't load rooms" / backend logs `relation "rooms" does not exist` (42P01), but login/register work | Backend migrations were skipped (login works because auth tables exist). Recover with `cd app && ./dev.sh --build --reset-db`. Root cause + why a plain `db:migrate` won't fix a pre-split DB: §1.7 |
| `seed:demo` aborts with "auth-service seed must run first" | The demo seed needs `users`-table rows; it resolves `user@example.com` + `user2fa@example.com` (not `admin@example.com`, which lives in the `admins` table). Run the auth seed first: `yarn workspace @app/auth-service seed`, then `yarn workspace @app/backend seed:demo` |
| Sessions page is empty / "No active sessions" even though you're logged in | auth-service couldn't reach backend, so `sessions.recordLogin` was silently dropped (it's best-effort) and no `user_sessions` row was written. Cause: the `auth-service` compose block was missing `BACKEND_TCP_HOST` and defaulted to `127.0.0.1:4004` (itself). Both compose files now set `BACKEND_TCP_HOST: backend`; `cd app && ./dev.sh` (recreates the container). Then **log in fresh** — an existing cookie minted before the fix has no session row. The current browser is flagged "This device" via the `sid` carried in the session cookie. |
| `EADDRINUSE` on boot | `cd app && ./dev-doctor.sh --clean` (or `--force` if SIGTERM stalls) |
| `Bind for 0.0.0.0:1025 failed: port is already allocated` | Orphan `mailpit` container holds the SMTP port. Re-run `./dev.sh` or `./prod.sh` — the preflight stops it automatically; or manually `docker stop mailpit && docker rm mailpit` |
| BFF/backend container shows `Cannot find module '@willsoto/...'` or `ioredis` | Image baked before deps were added; rebuild with `./dev.sh --build` (compose mounts only `src/`, not `node_modules`) |
| `prod.sh` build fails on `workspace:* protocol` | Old `docker-compose.yml` build context. Pull latest — contexts now point at workspace root with `dockerfile: src/<svc>/Dockerfile` |
| Mailpit inbox empty | Check `app/.dev-logs/auth-service.log` for `SMTP_HOST`; confirm Mailpit container up |
| `TLS_ENABLED=true but cert files are missing` | `cd app && ./scripts/gen-certs.sh` |
| Playwright redis bleed | Handled — `e2e-tests/global-setup.ts` flushes Redis on each run |
| 2FA secret lost | `cat app/.seed-admin-totp.txt` |
| Stack won't tear down | `docker compose -f app/docker-compose.dev.yml down -v && docker compose -f app/docker-compose.infra.yml down -v` |
