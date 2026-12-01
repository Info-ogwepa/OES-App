# Ogwepa Enterprise Solution (OES) – Starter Platform

Working foundation of the OES PRD v2.0: multi-tenant API, 22-module registry, generic resource engine,
RBAC, audit log, live chat + presence + typing, WebRTC signalling for video, and a pluggable AI assistant.

The DMS module includes the integrated ECM workspace on the existing React/Vite, Express and PostgreSQL stack. See [docs/ECM.md](./docs/ECM.md) for its capabilities and API locations.

## v0.3 additions
- **Rules for all 22 modules** (domain.js + domain2.js): CRM deals, DMS four-eyes/immutability/retention/versions, school classes and grades, CMS scheduling, restaurant tables and service charge, HR leave balance and payroll, project dependencies, real-estate leases, fleet trips and servicing, manufacturing BOM/stock, membership giving tiers.
- **Local-first:** `OES_MODE=local`, local LLM (`LOCAL_LLM_URL`), manual payments, scheduled local backups, backup/restore, offline sync API, installable offline PWA, `docker-compose.local.yml` + Caddy HTTPS. See docs/LOCAL-DEPLOYMENT.md.
- **Integrated DMS/ECM:** secure file uploads, extraction and OCR, full-text search, version history and diffs, approvals, locks, favorites, shares, retention, legal holds, and recycle/restore, using OES tenant permissions and storage.
- **Innovation:** live insights, activity analytics, global search + command palette (Ctrl/Cmd+K), voice input and read-aloud, offline queue with conflict detection.

## v0.4 additions
- **Security:** bcrypt password hashes (legacy hashes upgrade on login), account lockout, token revocation, MFA secrets encrypted at rest, bcrypt-hashed one-time recovery codes, optional MFA-required admin access.
- **RBAC:** permission catalogue (`<module>:read|create|update|delete`, `admin:*`, `hr:payroll`, `fin:approve`), custom roles, escalation guards, last-admin guard; admin API under `/api/v1/admin/*`.
- **Multi-branch replication:** trigger-based change log + pull sync (`src/replication.js`), tested with two real server processes.
- **Depth for every module:** pagination, filters, sorting, CSV export, bulk import, comments, history, offline sync.
- **Virtual servers:** `docker-compose.virtual.yml`, `docker-compose.branches.yml`, `k8s/oes.yaml`, docs/VIRTUALIZATION.md. API contract test freezes the v1 surface.

## v0.5 additions (production depth, wave 1)
- **Hotel:** seasonal rate plans, folio charges and tax, housekeeping, check-in/out rules.
- **POS:** shifts and cash-up, permissioned discounts, receipts, returns with restock.
- **Accounting:** chart of accounts, period close, auto-posting from invoices and POS sales, trial balance / income statement / balance sheet.
- New permissions `pos:discount`, `pos:refund`. Web app has receipt, folio-charge and report screens.

## v0.6 additions (wave 2 + Estate Management)
- **Wave 2 rules for all remaining modules** (src/domain4*.js): see PRD Section 38. Flagship depth for Documents (content intelligence, classification, locks, approvals, share links, full-text search, diff, legal hold) and Hospital (allergy and interaction checks, NEWS2, MAR, appointments, immutable notes, break-glass, timeline, census, discharge summary).
- **Estate Management** (module `estate`, src/domain5.js + ops2.js): units, residents, service charges, ledger, late fees, visitor gate, work orders, amenities, polls, utilities, incidents, vendors, finance summary. Residents are own-records-only users.
- Background jobs (`src/jobs.js`, `POST /api/v1/admin/jobs/run`): scheduled publishing, SLA escalation, overdue notices, levy reminders.
- Automated module tests; run `cd server && npm test`.

## v0.7 additions
- **Document files** (`src/files.js`): upload/download with type allow-list, content sniffing, malware-scan hook (`OES_AV_COMMAND`), text/PDF/DOCX extraction, local OCR (`OES_OCR_COMMAND`, default Tesseract), dedupe, versions, audited downloads, share-link downloads. Files live in `OES_FILES_DIR` (default ./files) - back this folder up with the database.
- **Hospital:** lab catalogue and specimens, analyser import, tariffs, insurer co-pay and claims, theatre scheduling with safety checklist.
- Automated file and healthcare tests; run `cd server && npm test`.

## v0.8 additions
- **Experience:** responsive cream-and-green UI, accessible focus states, persistent light/dark preference, and updated installable app branding.
- **CRM:** tenant- and owner-scoped pipeline snapshot for contacts, active leads, conversion rate, lead score, deals, and weighted forecast (`GET /api/v1/crm/pipeline`).

## v0.9 additions
- **DMS governance workbench:** access-scoped document counts, approval and retention queues, legal-hold/lock visibility, and extraction follow-up indicators (`GET /api/v1/dms/dashboard`).
- **Hospital patient journey:** outpatient visit queue with guarded state transitions, clinician-entered diagnosis records, vaccination history, and an aggregate operations dashboard for beds, NEWS2 escalation, appointments, labs, critical results, and insurer claims (`GET /api/v1/hosp/dashboard`).
- These operational features do not constitute clinical decision support, regulatory certification, or proof of product superiority; validate local clinical, privacy, and records-retention requirements before production use.

## v0.10 additions
- **Retail workbench:** live sales/revenue, low-stock and open-shift indicators (`GET /api/v1/pos/overview`), multi-line checkout with stock reservation and cash settlement, permissioned discounts, shift reconciliation, receipts, and item returns.
- **Library circulation:** author and book catalogue metadata, live copy/member/loan/overdue/fine summary (`GET /api/v1/lib/overview`), and structured checkout, return, renewal, hold, and overdue workflows. Existing generic search, pagination, CSV export, and record history apply.
- **Learning delivery:** course curriculum lessons, assignments, learner submissions, course reviews, interactive quiz attempts, and automatic certificates; enrollment and grading eligibility are validated by the API.
- These are OES-native implementations of referenced workflows, not imports or claims of complete feature parity with third-party products.

## v0.11 additions
- **Hospital department navigation:** departments are grouped in an accessible dropdown with standard clinical/administrative workspaces and organization-defined departments.
- **Organization-level customization across all 22 modules:** admins can add typed custom fields, rename existing workflow stages, and choose shared dashboard summaries. Settings are tenant-scoped, permission-checked, audited, and custom-field values are validated by the API.

## v0.12 additions
- **React module workspaces:** each of the 22 management systems has a standalone React component in `web/src/modules/` with its own workspace properties, sections and links. Shared forms and API-backed operations remain connected to the existing backend. Direct module links use `/#/modules/{id}`.
- **Vite frontend build:** `web/` builds into `web/dist`; Docker builds the React frontend before packaging the Express server.

## v0.13 additions
- **Regional formatting:** organization admins can set a supported locale, ISO currency and IANA time zone. Shared dashboards and record history format numbers, money and dates consistently. Currency settings change display only; they do not convert amounts or change the existing minor-unit accounting model. UI labels remain English.
- **Accessible workspace state:** module navigation exposes its active page through pressed/current state for assistive technology.

## v0.14 additions
- **Operational workspaces:** Pharmacy, School Information, Restaurant, Real Estate, Manufacturing, Membership, Inventory, Hotel, Helpdesk, Fleet, Finance, Events, Estate, Content Management and Document Management now include module-specific dashboards with API-backed metrics, workflow queues, recent records and refresh controls.
- **Workflow views and actions:** CMS separates editorial pages by scheduled and published status; DMS includes governance and approval views. Other workspaces expose their module record queues and existing operational actions, including dispensing, stock adjustment, bill splitting, hotel folio charges, fleet reporting, SLA escalation, CMS revisions and estate ledgers.
- **Structured entry and filtering:** module-specific forms map fields to the existing backend record shapes, and record-type filters support CMS pages, Helpdesk tickets, restaurant orders and inventory items.
- **Verification:** `cd server && npm test` runs backend workflow and filter regression tests; `cd web && npm test` checks frontend formatting; `cd web && npm run build` builds the React app.

## Run
    cd web && npm install && npm run build
    cd web && npm test
    cd ../server && npm install && JWT_SECRET=change-me npm start    # http://localhost:3000
    npm test                                                          # end-to-end smoke test
For frontend development, run the API with `cd server && npm start`, then run `cd web && npm run dev`; Vite proxies `/api` and Socket.IO to port 3000.
Set `OES_PGDATA=./pgdata` to persist local PGlite data for development. Docker: `docker build -f server/Dockerfile -t oes .`

## What exists (v0.2)
- **PostgreSQL** with versioned SQL migrations (server/migrations). `DATABASE_URL` = real PostgreSQL; unset = PGlite (real Postgres in WASM) for dev/tests.
- **Auth:** bcrypt (legacy scrypt hashes upgrade on login), JWT, TOTP MFA (`/auth/mfa/setup|enable`), OIDC SSO (`/auth/oidc/login|callback`), roles admin/staff/customer.
- **Generic resource engine** for all 22 modules + **module rules** (server/src/domain.js): hotel availability and pricing, inventory and POS with stock/tax/low-stock alerts,
  library loans and fines, hospital bed/admission rules and FHIR Patient, pharmacy expiry-safe dispensing, balanced journals and invoices, event capacity, LMS enrolment, helpdesk SLA.
- **Payments:** Paystack initialise + signed webhook, cash POS payment, sandbox mode outside production.
- **Notifications:** stored, pushed live over sockets, optional email via SendGrid.
- **Realtime:** chat (history in Postgres), presence, typing, WebRTC signalling; the web app does peer-to-peer video calls.
- **AI:** Claude tool-calling assistant (set ANTHROPIC_API_KEY) acting only through permission-checked services; rule-based fallback.
- **Web app** (web/index.html) talks to the API; CI workflow, Dockerfile, docker-compose, SECURITY.md.

## Run
    cd server && npm install && npm test
    JWT_SECRET=dev npm start            # http://localhost:3000 (ephemeral PGlite by default; set OES_PGDATA for local persistence)
    docker compose up --build           # PostgreSQL + API (copy .env.example to .env first)

## Still to do
Hardening list in SECURITY.md, Redis rate limiting/scaling, regulated-module compliance review, LiveKit/TURN, payroll/tax logic, report builder, admin UI for users,
mobile packaging, load testing, cloud infrastructure as code, and live verification of Paystack, SendGrid, Claude and your OIDC provider with real credentials.
