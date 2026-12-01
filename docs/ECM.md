# OES DMS / ECM

Enterprise content management is built into the DMS module; it is not a separate service or data store. The React workspace at `web/src/modules/dms.jsx` uses the existing Express API, tenant-scoped PostgreSQL records, OES authentication and RBAC, and the same file storage as the rest of OES.

## Capabilities

- Structured document metadata, classification, retention dates, legal holds, and required approvals.
- Uploads with content/type checks, file version history, deduplication, and audited downloads.
- Text extraction for supported formats, optional OCR, automatic tags and sensitive-data detection, and PostgreSQL full-text search.
- Review workflows with four-eyes approvals, editing locks, share links, favorites, version chains and diffs.
- Recycle and restore controls, retention governance, and a dashboard for approvals, overdue records, upcoming retention, legal holds, locked files, and unindexed uploads.

Create a document from the DMS record form and attach its initial file in the same step. The document details panel exposes upload/download, new-version creation, and lifecycle actions. The integrated repository search calls `GET /api/v1/dms/search`; selecting a result opens the same DMS record details and actions.

## Implementation and deployment

- Frontend: `web/src/modules/dms.jsx` and the shared record details in `web/app.js`.
- API: `server/src/files.js` for file operations and `server/src/ops2.js` for search, approvals, versions, sharing, locks, and lifecycle operations.
- Data: the tenant-scoped `records` table and the configured OES file directory.

Run DMS/ECM using the normal OES development and deployment instructions in [Local deployment](./LOCAL-DEPLOYMENT.md). There is no separate ECM server, MongoDB database, route proxy, or deployment overlay. Configure `OES_AV_COMMAND` to use a maintained local malware scanner in production.
