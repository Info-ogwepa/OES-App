# All-module feature benchmark and production-readiness validation

**Assessment date:** 2026-11-20  
**Verdict:** **Not production-ready or certified.** Functional evidence is encouraging, but this review did not have a production/staging target, live PostgreSQL deployment, running Docker engine, or Kubernetes cluster. The results below are local verification, not proof of market superiority.

## Executive summary

- The registry contains 22 modules. Existing automated tests exercise representative rules and flows across every module, plus cross-cutting authentication, authorization, tenant boundaries, audit, imports/exports, offline sync, and replication. This is meaningful functional evidence, not exhaustive acceptance testing for every workflow.
- `npm test`: **49 passed, 0 failed** on Node 24.13.1 / Windows.
- `npm audit --omit=dev --audit-level=moderate`: **0 reported production dependency vulnerabilities** at assessment time.
- Local smoke: `/health` and `/` returned HTTP 200. A bounded 80-request `/health` run at concurrency 10 completed with 80/80 successes; measured p50 10.89 ms, p95 38.81 ms, max 95.84 ms. This single-process, short run is not a load, capacity, or latency-SLA benchmark.
- All four Compose templates passed offline Compose parsing. The Docker CLI is installed but its Linux engine is unavailable. No Kubernetes context is configured, so the Kubernetes manifest could not be validated against a cluster or deployed.
- The Compose/Docker/Kubernetes templates were hardened during this review: Compose database passwords now require `DB_PASSWORD`; DMS blobs have persistent volume mounts; the API image runs as the non-root `node` user; and the Kubernetes API pod has a non-root security context. These changes were not image-built or deployment-tested here.

## Module-by-module evidence

“Verified” below means that at least one automated test exercises the listed behavior. It does not imply full workflow coverage, production-grade usability, or compliance.

| Module | Automated feature evidence | Important validation still needed |
|---|---|---|
| CRM | Lead scoring and conversion; owner- and tenant-scoped pipeline summaries and forecast (`wave2a`, `oes`). | Sales-team acceptance, import quality, analytics correctness on production-scale data, and CRM integrations. |
| DMS / Documents | Approval and four-eyes rules, versions, retention, legal hold, classification, locks, share links, full-text search, text/PDF/DOCX extraction, optional OCR and malware-scanner integration, audit and governance dashboard (`rules`, `wave2a`, `files`). | Records schedules/disposition, e-signature and connector requirements, large-corpus indexing/performance, scanner operations, recovery of blobs with database metadata, and ISO 15489-1 records-management assessment. |
| Hotel | Availability/double-booking prevention, seasonal rates, folio charges, housekeeping, check-in/out (`oes`, `depth2`). | Payment/PMS integrations, tax and local hospitality rules, concurrent booking/load tests, and operational acceptance. |
| Hospital | Patient admission/bed rules, outpatient visits, diagnoses, vaccination history, appointments, allergies/interactions, MAR, NEWS2, immutable notes, break-glass, census/discharge, labs/critical values, billing/claims and theatre checklist (`oes`, `wave2a`, `wave2e`). | Clinical safety case and clinician sign-off, local privacy/retention requirements, terminology validation, interoperability and real-device/workflow tests. A “WHO-style” checklist is not WHO certification. |
| Pharmacy | Prescription flow, controlled-drug rules and first-expiry-first-out dispensing (`wave2a`). | Jurisdictional controlled-substance rules, medication data sources, pharmacist verification, and real dispensing/inventory reconciliation. |
| Library | Member limits, renewals, holds, fines and overdue notices (`wave2b`, `oes`). | Barcode/catalogue interoperability, circulation edge cases, migration and branch-scale testing. |
| Learning / LMS | Enrollment-gated quizzes, attempt limits and automatic certificates (`wave2b`, `oes`). | Accessibility, grading policy, content standards, learner-scale tests and external learning-tool integration. |
| School / SIS | Attendance, timetable-clash prevention, fee-gated graduation and results (`wave2b`, `rules`). | School-calendar, safeguarding, transcript, parent/guardian and jurisdictional data-policy validation. |
| Content / CMS | Revisions and restore, scheduled publishing and SLA escalation (`wave2b`, `rules`). | Editorial workflow, localization, accessibility, cache/CDN behavior and publishing-load tests. |
| Supermarket / POS | Inventory-linked sales, tax and low-stock alerts; shifts, permissioned discounts, receipts, returns/restock and cash-up (`oes`, `depth2`). | Payment-terminal certification, fiscal/tax compliance, offline reconciliation and peak checkout load. |
| Restaurant | Recipes, menu pricing, table/service flow and split bills (`wave2b`, `rules`). | Kitchen/printer/POS integrations, modifier/refund edge cases and service-peak testing. |
| Inventory | Stock controls, purchase orders, average cost, counts, transfers and POS stock updates (`wave2b`, `oes`). | Multi-warehouse reconciliation, serial/lot/expiry requirements, concurrency and physical-count reconciliation. |
| HR & Payroll | Leave balances, overtime, payroll with overtime, appraisal-gated promotion (`wave2b`, `rules`). | Statutory tax/social-benefit calculations, payroll provider integration, privacy review and country-specific approval. `HR_TAX_RATE` is illustrative. |
| Accounting / Finance | Chart of accounts, period close, automatic posting, trial balance, income statement and balance sheet; invoice/journal rules (`depth2`, `rules`). | External audit/accountant acceptance, tax/local accounting standards, period-close rollback and large-ledger reconciliation. |
| Projects | Dependencies, timesheets and burn reporting (`wave2b`, `rules`). | Portfolio-scale scheduling, resource planning, accounting integration and project-manager acceptance. |
| Helpdesk | Knowledge-base deflection and first-response tracking/SLA escalation (`wave2c`, `oes`). | Mail/channel integration, SLA calendar correctness, notification delivery and peak ticket volume. |
| Events | Paid tickets and one-time check-in codes (`wave2c`, `oes`). | Payment/acquirer validation, offline venue entry, fraud controls and event-peak concurrency. |
| Real Estate | Monthly rent runs, arrears and maintenance (`wave2c`, `rules`). | Local tenancy law, payment reconciliation, lease accounting and property-manager acceptance. |
| Fleet | Licence checks, odometer integrity, fuel efficiency and service schedules (`wave2c`, `rules`). | Telematics/GPS integrations, jurisdictional driver checks, mobile/offline use and fleet-scale history. |
| Manufacturing | Quality gates, yield/scrap and costing (`wave2c`, `rules`). | ERP/MES/equipment integration, traceability/recall, production scheduling and plant-floor validation. |
| Membership | Giving tiers and recurring pledges (`wave2c`, `rules`). | Payment retry/mandate compliance, donor consent, reconciliation and privacy requirements. |
| Estate Management | Units/residents, levies, ledger/late fees, amenities, visitor gate, work orders, polls, utilities, incidents and finance dashboard (`estate`). | Local property/tenancy rules, resident-facing access controls, payment reconciliation, emergency processes and large-site acceptance. |

### Cross-module/platform evidence

`authz.test.js`, `contract.test.js`, `platform.test.js`, `replication.test.js`, `rules.test.js`, `oes.test.js`, and `depth2.test.js` exercise auth/MFA, role permissions, tenant isolation, module activation, audit, pagination/filtering/sorting, CSV, import, comments/history, offline conflict handling, backups/restore, local mode, and two-process replication. The tests do not establish exhaustive authorization coverage for every route or business-rule combination. Branch stock counters are not merged and chat/presence remain process-local; see [VIRTUALIZATION.md](VIRTUALIZATION.md).

## Product and standards comparison

This is a repository-evidence comparison against public vendor descriptions, not an apples-to-apples product trial. No competitor instance, configuration, customer workload, or independent product benchmark was available.

- **OpenKM:** its [official feature list](https://www.openkm.com/en/features.html) describes a broad enterprise document-management and workflow product. OES has tested overlap in file handling, search/extraction, approvals, versions, classification, retention and legal holds. The overlap does not establish parity in the breadth, configurability, integrations, scale, records-management controls, support or operational maturity of OpenKM.
- **LinkHMS:** its [official site](https://linkhms.com/) is the public comparison reference. OES has tested hospital workflows spanning patient administration, visits, pharmacy, laboratory, billing/claims and theatre. There is no matched-clinic trial or verified evidence of equivalent deployment, clinical validation, interoperability, regulatory fit, uptime, support or workflow breadth; therefore no superiority or parity claim is supported.
- **Standards are not certifications:** no conformance audit was performed against [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [HL7 FHIR R4](https://hl7.org/fhir/R4/), [ISO 15489-1](https://www.iso.org/standard/62542.html), or [ISO/IEC 27001](https://www.iso.org/standard/27001). The source contains some related controls/features, but feature presence is not standards conformance.

## Production readiness findings

### Remediated in templates; still requires runtime proof

1. Replaced the weak hard-coded database password in Compose templates with required `DB_PASSWORD` interpolation. Kubernetes secrets remain explicit placeholders. Use strong URL-safe values in `.env`, keep that file out of source control, and review the full secret set.
2. Added persistent DMS blob mounts in the Compose and Kubernetes templates. Tenant JSON backups still **do not contain file bytes**, so back up the blob volume as a separate, coordinated dataset and rehearse a full restore.
3. Set the API container to run as the non-root `node` user; set a corresponding Kubernetes pod security context. Bind-mounted `data/files` and `data/backups` must be writable by UID/GID 1000.
4. The default Compose file publishes port 3000 directly. Put it behind a TLS reverse proxy and do not expose the API port publicly.

### Remaining go-live blockers

1. **No production environment evidence:** the running local app uses the development PGlite path unless configured with `DATABASE_URL`; no target PostgreSQL cluster, jurisdiction, staging environment, uptime target, or production workload was supplied. The local app is not a production deployment.
2. **No deployment execution:** Docker engine unavailable; no image build/container run. Kubernetes has no current context; the manifest was not cluster-validated or applied. Compose syntax parsing is not a deployment test.
3. **Security assurance:** rate limiting is in-memory/per-process; tokens are stored in browser `sessionStorage`; CSP permits `unsafe-inline`; PostgreSQL RLS is not enabled. No SAST/DAST, container scan, independent penetration test or external security review was performed.
4. **DMS malware scanning:** without a working `OES_AV_COMMAND`, uploads only receive built-in EICAR-string detection, not a full antivirus scan. Configure and exercise a maintained scanner; verify fail-closed behavior and alerting.
5. **Backups and availability:** templates show a single PostgreSQL instance; there is no demonstrated HA/failover or off-host backup/restore. JSON backups include password hashes and omit file bytes. Test database and blob recovery together.
6. **Clinical, pharmacy, payroll and records governance:** require jurisdiction-specific legal/privacy review, clinical and pharmacist validation, approved terminology and safety workflows, statutory payroll rules, retention schedules and named operational owners before handling live data.
7. **Quality/performance:** no representative dataset, concurrency target, resource budget, soak test, failure-injection test, accessibility conformance audit, or mobile/browser compatibility matrix was supplied. The local health latency run is not a capacity claim.

## Prioritized go-live plan

1. **Gate the environment:** choose the deployment/jurisdiction and owners; replace all placeholders with managed secrets; provision supported PostgreSQL, TLS ingress, persistent DMS storage, off-host backups and an operational malware scanner.
2. **Prove recovery and security:** build and scan the container, validate the Kubernetes manifest in a real test cluster, test migrations and a database-plus-files restore, execute threat modeling/SAST/DAST and commission an independent penetration test.
3. **Prove workflow suitability:** run clinician/pharmacist/payroll/records-owner acceptance tests, establish applicable legal/clinical controls and interoperability requirements, and record sign-off before production data.
4. **Establish SLOs and usability:** define load/latency/availability targets, run representative load/soak/failover tests, test backups and alerts, complete WCAG 2.2 evaluation and supported-device testing.
5. **Only then benchmark competitors:** use the same scripted scenarios, user roles, data volume, environment and acceptance criteria against OES, OpenKM and LinkHMS; publish measured results and evidence sources rather than feature-count claims.

## Sources and evidence files

- Local tests: `server/test/*.test.js`; full run: `npm test` (49/49).
- Registry: `server/src/modules.js`; business rules: `server/src/domain*.js`.
- Security/deployment notes: [SECURITY.md](../SECURITY.md), [LOCAL-DEPLOYMENT.md](LOCAL-DEPLOYMENT.md), [VIRTUALIZATION.md](VIRTUALIZATION.md).
- Official product/standard references are linked in the comparison section; vendor pages are product claims, not independent test results.
