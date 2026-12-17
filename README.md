<p align="center">
  <img src="assets/branding/logo.png" alt="KinetiRx logo" width="140" />
</p>

<h1 align="center">KinetiRx</h1>

<p align="center"><strong>Pharma Care Pro</strong> — a self-hosted pharmacy &amp; small-clinic management system.</p>

<p align="center">
  <img src="assets/branding/banner.png" alt="KinetiRx — Dashboard & Analytics, POS Billing, Inventory Management, Patient Records, OPD Scheduling, Expense Tracking, Role-based Staff Accounts, AI Purchase-bill OCR" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-AGPL--3.0-blue" alt="License" />
  <img src="https://img.shields.io/badge/backend-Go%20%2B%20Gin-00ADD8" alt="Backend" />
  <img src="https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite-646CFF" alt="Frontend" />
  <img src="https://img.shields.io/badge/self--hosted-CasaOS%20%7C%20ZimaOS%20%7C%20Docker-1f6feb" alt="Self-hosted" />
</p>

<p align="center">
  <a href="https://kinetirx.nodedr.com">Website</a> ·
  <a href="https://www.raktimranjit.com/projects/kinetirx">Case study</a> ·
  <a href="backend/API.md">API Docs</a> ·
  <a href="https://github.com/Raktim94/KinetiRx/wiki">Wiki</a> ·
  <a href="https://github.com/Raktim94/KinetiRx/issues">Report an Issue</a>
</p>

<p align="center">
  <img src="docs/assets/hero-animated.svg" alt="KinetiRx: animated overview with an illustrative sample screen" width="100%">
</p>


---

KinetiRx runs your pharmacy's day-to-day operations — point-of-sale billing,
medicine inventory, patient records, OPD scheduling, a due-khata (credit
ledger), daily cash-drawer reconciliation, expense tracking, and role-based
staff accounts — on a Postgres database you own, on hardware you control. No
subscription, no third-party SaaS dependency for core operations. Optional
Gemini AI integration adds purchase-bill OCR scanning and a clinical
assistant when you supply an API key; without one, the app runs fully
offline in fallback mode.

Built for independent pharmacies and small clinics that want a real,
auditable system of record instead of a spreadsheet — and that would rather
self-host than hand patient and financial data to a SaaS vendor.

## Integrate with AI Coding Agents

KinetiRx handles sensitive patient data and has no scoped API keys, so integration is intentionally narrow. Read [`prompts/AI_INTEGRATION_PROMPT.md`](prompts/AI_INTEGRATION_PROMPT.md) (capability map, data-protection rules, least-privilege MCP setup). See also [`AGENTS.md`](AGENTS.md) and [`llms.txt`](llms.txt).

## Table of contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Quick start (Docker Compose)](#quick-start-docker-compose)
- [Standalone Windows installer](#standalone-windows-installer)
- [Self-hosting on CasaOS / ZimaOS](#self-hosting-on-casaos--zimaos)
- [Development setup](#development-setup)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
- [MCP server (AI assistant integration)](#mcp-server-ai-assistant-integration)
- [Security notes](#security-notes)
- [Documentation](#documentation)
- [License](#license)

## Features

- **Dashboard** — daily/period overview and analytics: today's sales, total dues, drawer cash, stock valuation, revenue-vs-expense and inventory-turnover charts
- **Daily Sales** — sales register with cash-drawer reconciliation (opening cash, denominations, cash/UPI/card split, closing difference)
- **POS** — point-of-sale billing with GST invoicing, strip/loose dispensing, discounts, mixed payment modes (cash, UPI, card, due, partial), and 80mm/58mm thermal or A4 receipt printing (zero driver/setup — prints through the OS's native print dialog to whatever printer is already installed)
- **Live Sync** — a second cashier/pharmacist/director counter sees new sales, stock changes, due-khata updates, and register changes without a manual refresh (Server-Sent Events, not a full duplicate-state sync)
- **Master Security PIN** — an admin-configurable second factor (separate from login passwords) required to unlock System Reset, with a 5-attempt lockout
- **Due-Khata** — patient credit ledger (dues, payment history, WhatsApp reminders)
- **Medicine Orders** — track medicines needed/ordered from distributors, and generate a printable/downloadable/WhatsApp-shareable Purchase Order grouped by distributor straight from the shortage book
- **Inventory** — medicine & lab-test stock, batch/expiry tracking, rack location, distributor tracking, low-stock and short-expiry alerts
- **Inward OCR** — AI-powered purchase-bill scanning (Gemini) that extracts line items straight into inventory
- **OPD** — outpatient visit scheduling and follow-up reminders
- **Patients** — patient records, visit history, purchase history, blood-test tracking
- **Expenses** — day-to-day expense logging by category
- **Business Development** — doctor outreach / marketing campaigns and worksheet tasks
- **Employee Management** — role-based staff accounts with per-tab permissions
- **Invoice Settings** — store letterhead, GST/DL numbers, invoice retention policy, printer config
- **Encrypted Backups & System Reset** — full-database AES-256-GCM backups, daily/weekly/monthly first-login scheduling, restore from stored or downloaded archives, and reset protection that requires a verified pre-reset backup

Every route above (except health check and login) requires a valid JWT and
is authorized server-side against the employee's role/permissions — there is
no client-side-only access control.

## Screenshots

| Dashboard | Smart Pharmacy POS |
|---|---|
| ![Dashboard & Analytics](casaos/screenshot-1.png) | ![Smart Pharmacy POS](casaos/screenshot-2.png) |

| Medicine Stock Management | Patient Database Profiles |
|---|---|
| ![Medicine Stock Management](casaos/screenshot-3.png) | ![Patient Database Profiles](casaos/screenshot-4.png) |

| Due Register (Due-Khata) |
|---|
| ![Due Register](casaos/screenshot-5.png) |

## Tech stack

| Layer | Stack |
|---|---|
| Backend | Go + [Gin](https://gin-gonic.com/), PostgreSQL, JWT auth, bcrypt password hashing |
| Frontend | React 19 + Vite + TypeScript + Tailwind CSS v4, dark/light mode |
| AI | Google Gemini (`gemini-3.7-flash`) for invoice OCR and a clinical assistant — optional, degrades to offline fallback if unconfigured |
| Deployment | Docker Compose (Postgres + backend + nginx-served SPA); one-click install via the CasaOS/ZimaOS App Store |
| AI tooling | Optional MCP (Model Context Protocol) server — lets Claude or any MCP-aware assistant operate a running KinetiRx instance through tool calls |

## Quick start (Docker Compose)

<p align="center">
  <img src="docs/assets/install-animated.svg" alt="Animated terminal: clone the repo and run install.sh" width="100%">
</p>


```bash
git clone https://github.com/Raktim94/KinetiRx.git
cd KinetiRx

cp deploy/.env.example deploy/.env
# Edit deploy/.env and set at minimum:
#   POSTGRES_PASSWORD
#   JWT_SECRET              (openssl rand -hex 32)
#   GEMINI_API_KEY          (optional — enables AI OCR + assistant)

docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Open **http://localhost:3080** in a browser. On first visit you'll land on
a "Create Admin Account" screen — name + password, no manual configuration
needed. (You can instead set `KINETIRX_ADMIN_PASSWORD` in `deploy/.env`
before first boot to pre-seed employee ID `EMP-ADMIN-1` with that password
and skip the screen — whichever happens first wins.) There is no
password-reset flow yet, so keep your password safe.

The backend API is also published directly on **http://localhost:8080**
(for curl/health checks/admin scripts); the browser SPA never needs this
since nginx proxies `/api/*` internally. Postgres itself is not published to
the host by default.

## Standalone Windows installer

The Windows x64 installer runs the UI, Go backend, and PostgreSQL locally as
Windows services; it does not require Docker or WSL. The app and database
listen only on loopback. The installer initializes a local database and
generates private credentials under `%ProgramData%\KinetiRx`. Uninstalling
removes the services and application files but preserves that directory,
including the database and configuration. Back up `%ProgramData%\KinetiRx`
before removing its data manually.

To build `packaging/windows/dist/KinetiRx-Setup-x64.exe` from Linux, install
Go 1.26+, Node.js/npm, `curl`, `unzip`, `sha256sum`, and NSIS (`makensis`),
```bash
sudo apt-get update && sudo apt-get install -y nsis
```
then run:

```bash
bash packaging/windows/build.sh
```

The build downloads the pinned PostgreSQL 16 Windows x64 binaries and verifies
their SHA-256 checksum, then builds the frontend and Windows backend before
packaging them with NSIS. PostgreSQL requires the Microsoft Visual C++
2015-2022 Redistributable (x64), which must be installed separately if it is
not already present. Download it from
[Microsoft](https://aka.ms/vc14/vc_redist.x64.exe). The installer checks for
this prerequisite and reports a clear error if it is missing. Run the
resulting installer on 64-bit Windows 10 or later as an administrator. Open
KinetiRx from the Start Menu; first-time use prompts you to create the
administrator account. The application is available at
`http://127.0.0.1:3080` on that computer only.

## Self-hosting on CasaOS / ZimaOS

KinetiRx ships a ready-to-use [`casaos/docker-compose.yml`](casaos/docker-compose.yml)
(x-casaos v2 compose-extension spec) for one-click installation from the
CasaOS/ZimaOS App Store, plus the icon, thumbnail, and screenshots the store
listing needs (all under [`casaos/`](casaos/) — see that directory's own
[README](casaos/README.md) for the full install-now instructions and
publishing workflow).

**What it installs:** Postgres + the KinetiRx backend + the nginx-served
frontend, wired together on an internal Docker network, with persistent
storage under `/DATA/AppData/$AppID`. The Postgres password, JWT secret, and
admin password ship with real default values in the manifest — CasaOS has no
mechanism to auto-generate them at install time (verified against 189 real
apps in the official store: none use anything like that). **Change all
three before using this beyond a local trial** — the install prompt
(`tips.before_install`) says so, and each field's own description repeats
it.

- **Status:** images are built and pushed (multi-arch: `amd64`, `arm64`) to
  `ghcr.io/raktim94/kinetirx-backend` and `kinetirx-frontend` (tag
  `1.0.0`), and the manifest is submitted as a PR to
  [`IceWhaleTech/CasaOS-AppStore`](https://github.com/IceWhaleTech/CasaOS-AppStore)
  (`Apps/KinetiRx/`). Not merged into the official store index yet — PR
  review can take anywhere from about a day to several weeks. **Both ghcr.io
  packages must be flipped to public visibility** (Package settings →
  Danger Zone, GitHub's REST/GraphQL API cannot do this for a
  personal-account package) before any install — CasaOS or otherwise — can
  actually pull them; until that's done, install fails with an
  `unauthorized` error on the image pull.
- **Installing today, before the PR merges:** CasaOS's "Custom
  Install" / import-a-compose-file feature accepts
  `casaos/docker-compose.yml` directly (or its raw GitHub URL — see
  [`casaos/README.md`](casaos/README.md)) — paste its contents in, confirm
  the pre-filled WebUI port/volume/env fields (pulled from the `x-casaos`
  block), and install.
- Category: `Productivity` · Architectures: `amd64`, `arm64` · App ID:
  `com.nodedr.kinetirx`.

## Development setup

Requires Go 1.26+, Node.js, and a local Postgres instance (or run
`docker compose -f deploy/docker-compose.yml up postgres` for just the DB).

**Install and start PostgreSQL on Ubuntu/Debian:**
```bash
sudo apt update && sudo apt install -y postgresql
sudo service postgresql start
```
Alternatively, on systems using systemd, start it with:
```bash
sudo systemctl start postgresql
```
Set a password for the `postgres` database user and create the application
database. Enter the new password twice when prompted:
```bash
sudo runuser -u postgres -- psql
```
At the `psql` prompt, run:
```sql
\password postgres
CREATE DATABASE kinetirx;
```
To exit `psql` prompt, run:
```sql
\q
```
Alternatively, create the database after exiting `psql` with:
```bash
psql -U postgres -h localhost -c "CREATE DATABASE kinetirx;"
```
Use either database-creation method, not both.

**Backend:**
```bash
cd backend
cp .env.example .env   # set DATABASE_URL, JWT_SECRET
go run ./cmd/server
```
Runs on `:8080` by default; migrations in `backend/migrations/` run automatically on start.

**Frontend:**
```bash
cd frontend
cp .env.example .env   # optional — defaults to http://localhost:8080 if unset
npm install
npm run dev             # Vite dev server, http://localhost:5173
```
Other scripts: `npm run build` (production build), `npm run preview` (serve the build), `npm run lint` (`tsc --noEmit`).

## Environment variables

### Backend (`backend/.env.example`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | yes | — | Postgres connection string |
| `JWT_SECRET` | yes | — | Signs JWT access tokens; min 16 chars enforced at startup, use 32+ random bytes |
| `KINETIRX_ADMIN_PASSWORD` | no | unset | Optional. If set, pre-seeds the "Master Admin" account (`EMP-ADMIN-1`) with this password on first boot; bcrypt-hashed, never read again once the employees table has a row. If unset, create the admin account from the app's own first-run screen instead (`POST /api/auth/setup`) — whichever happens first wins |
| `GEMINI_API_KEY` | no | unset | Enables AI OCR (`/api/ocr/parse-bill`) and the clinical assistant (`/api/ai/ask`); both degrade to a fallback response when unset |
| `PORT` | no | `8080` | Backend listen port |
| `GIN_MODE` | no | `release` | Gin mode (`debug`/`release`) |
| `ALLOWED_ORIGINS` | no | `http://localhost:5173,http://localhost:3000` | CORS allow-list for direct (non-proxied) browser access |

### Frontend (`frontend/.env.example`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `VITE_API_URL` | no | `http://localhost:8080` (code default) | Base URL of the backend API; only needed when the backend isn't at the default local port |

### Deploy (`deploy/.env.example`) — Compose-level, in addition to the above

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `POSTGRES_USER` | no | `kinetirx` | Postgres role |
| `POSTGRES_PASSWORD` | yes | — | Postgres password |
| `POSTGRES_DB` | no | `kinetirx` | Postgres database name |
| `HTTP_PORT` | no | `3080` | Host port for the frontend (the app you visit) |
| `BACKEND_PORT` | no | `8080` | Host port for direct backend access |

Secrets are never committed — `.env` files are gitignored; only the
`.env.example` templates are tracked.

## Architecture

```
┌─────────────┐        ┌──────────────────┐        ┌─────────────┐
│   Browser   │──HTTP─▶│  frontend (nginx) │──/api─▶│   backend   │──▶  PostgreSQL
│   (React    │        │  serves the SPA,  │        │  (Go + Gin, │      (data of
│   19 SPA)   │◀───────│  reverse-proxies  │◀───────│  JWT auth)  │       record)
└─────────────┘        │  /api/* same-     │        └──────┬──────┘
                        │  origin           │               │
                        └──────────────────┘               ▼
                                                     Google Gemini
                                                (optional — OCR + AI assistant,
                                                 falls back offline if unset)
```

The frontend never talks to the backend cross-origin in production: nginx
proxies `/api/*` to the backend container over the internal Compose network,
so the browser only ever sees one origin. The backend is the sole source of
truth for authorization — every route (bar health-check and login) checks
the caller's JWT and role/permissions server-side, regardless of what the
SPA renders.

## MCP server (AI assistant integration)

`mcp-server/` is a [Model Context Protocol](https://modelcontextprotocol.io)
server that lets an MCP-aware AI assistant (Claude Desktop, Claude Code,
etc.) operate a running KinetiRx instance through tool calls — inventory
lookup, patient/due-khata lookup, daily register, recording sales/expenses,
and more. See [`mcp-server/README.md`](mcp-server/README.md) for the full
tool list and a ready-to-paste client config. It's gated behind the `mcp`
Compose profile (not part of the always-on stack) since it speaks MCP over
stdio, not a network port:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/.env \
  --profile mcp run --rm -T mcp-server
```

## Security notes

- Passwords are bcrypt-hashed; nothing sensitive is logged.
- JWT access tokens are the only auth mechanism — every non-public route is
  authorized server-side against the caller's role/permissions.
- Postgres is never published to the host in the Docker Compose or CasaOS
  deployment paths — only reachable from other containers on the same
  Compose network.
- There is currently no password-reset flow for the admin account — keep
  whatever password you choose (either at the first-run signup screen, or
  via `KINETIRX_ADMIN_PASSWORD`) somewhere safe.
- `POST /api/auth/setup` (first-run account creation) only ever succeeds
  once — it's permanently rejected the instant any employee row exists,
  same one-time gate `KINETIRX_ADMIN_PASSWORD`-based seeding already
  enforces on the backend.

## Documentation

- Full REST API contract: [`backend/API.md`](backend/API.md)
- Deeper guides (architecture, deployment troubleshooting, contributor setup, MCP server): see the [GitHub Wiki](https://github.com/Raktim94/KinetiRx/wiki)

## License

This project is licensed under the GNU Affero General Public License v3.0. See [`LICENSE`](LICENSE) for the full text. If you modify KinetiRx and make it available to users over a network, the AGPL-3.0 requires you to offer those users the corresponding source code.

---

<p align="center">
  <sub>
    <img src="assets/branding/logo.png" alt="" width="16" height="16" style="vertical-align:middle;border-radius:3px" />
    KinetiRx · made by
    <a href="https://www.nodedr.com">Nodedr Infotech Private Limited</a>
    · <a href="https://kinetirx.nodedr.com">kinetirx.nodedr.com</a>
  </sub>
</p>


## Case study

Read the [KinetiRx case study](https://www.raktimranjit.com/projects/kinetirx) for the product background and design decisions.

## Commercial licence

Licensed under the AGPL-3.0. A [commercial licence](COMMERCIAL-LICENSE.md) is available on request for use without the AGPL obligations. The KinetiRx name and logo are not covered by the AGPL.
