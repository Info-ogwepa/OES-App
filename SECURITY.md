# Security and production-readiness status

This is an internal source/configuration review, not a penetration test, compliance assessment, or production certification. The local automated test suite and a production-dependency audit passed on 2026-11-20; neither establishes that a deployed system is secure.

## Controls present in source

- Passwords use bcrypt; legacy scrypt hashes are upgraded at login. Failed-login lockout, password changes, admin-triggered temporary password reset, and token revocation are implemented.
- TOTP MFA, encrypted MFA secrets, hashed recovery codes, and optional MFA-required administration are implemented.
- Application-level tenant checks, permission checks, input validation, parameterized database queries, audit events, request limits, security headers, signed payment webhooks, and OIDC checks are present and have automated test coverage.
- `npm audit --omit=dev --audit-level=moderate` reported zero known production dependency vulnerabilities on 2026-11-20.

## Gaps and go-live conditions

1. **Deployment secrets:** Compose now requires `DB_PASSWORD`; Kubernetes Secret values remain placeholders and must be replaced securely. Use URL-safe database passwords for the current connection-string templates, keep `.env` out of source control, and review all other secrets before deployment.
2. **File durability:** DMS blobs are stored under `OES_FILES_DIR` (default `./files`) and are not included in tenant JSON backups. Compose and Kubernetes templates now mount separate persistent file storage, but operators must verify volume capacity, permissions, backup coverage, and a database-plus-files restore.
3. **Runtime hardening:** the API Docker image now runs as the non-root `node` user. The image was not built or run in this environment; verify the image and mounted-volume permissions in the target runtime.
4. **Scaling:** request-rate limits are in-memory and per process. Use a shared limiter before running multiple API instances or relying on distributed abuse controls. Realtime chat/presence is also process-local.
5. **Browser session/CSP:** authentication tokens are held in `sessionStorage`; the CSP permits `unsafe-inline` scripts and styles. Review an httpOnly, SameSite cookie/CSRF design and remove inline allowances before exposing the app to untrusted content.
6. **Database isolation and resilience:** tenant isolation is enforced in application code; PostgreSQL row-level security is not enabled. The templates use a single PostgreSQL instance and do not demonstrate HA/failover.
7. **DMS malware scanning:** without a correctly configured `OES_AV_COMMAND`, uploads receive built-in EICAR-string detection only, not a full antivirus scan. Configure and test a maintained scanner in the deployment environment.
8. **Operational recovery:** tenant JSON backups include password hashes and omit DMS file bytes. Protect backups as sensitive data, persist them off-host, and rehearse a full database-plus-files restore.
9. **Regulated/business-critical modules:** clinical workflows, pharmacy controls, payroll/tax calculations, and records retention require jurisdiction-specific legal, privacy, safety, and domain validation. They are not certified. `HR_TAX_RATE` is explicitly illustrative.
10. **Independent assurance:** no production/staging deployment, SAST/DAST, container scan, load test at a stated target, or independent penetration test was available for this review.

## Evidence boundary

The test and dependency-audit results above are reproducible local evidence only. They do not prove regulatory compliance, uptime, performance at scale, security against real attackers, or superiority to another product. See [the all-module benchmark and readiness report](docs/ALL-MODULE-BENCHMARK.md) for the full scope and findings.
