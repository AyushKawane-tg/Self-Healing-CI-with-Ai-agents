# API

Express 5.3 app built by `createApp(deps)` in `src/api/app.ts`. The entry point is `src/server.ts`. Default data store is `DATA_STORE=memory`.

## Authentication

Send `Authorization: Bearer <secret>` on every `/api/*` route except the webhook.

- `API_KEYS` holds comma-separated entries in the form `id:role:secret`. The server refuses to start when it is unset.
- Roles are ordered `viewer < operator < approver`. A higher role can call every lower-role route.
- Only SHA-256 digests of the secrets are kept in memory. Raw keys are never stored or logged.
- Missing or wrong key: 401. Role too low: 403.

## Rate limiting

A token bucket per API key. `API_RATE_LIMIT_CAPACITY` sets the bucket size and `API_RATE_LIMIT_REFILL_PER_SECOND` sets the refill rate. An empty bucket returns 429.

## Errors

Every error uses this shape and never includes a stack trace:

```json
{"error": {"code": "string", "message": "string"}}
```

Codes seen in the code include `not_retryable`, `queue_item_unavailable`, `not_awaiting_approval`, `patch_hash_mismatch` and `report_not_found`.

## Pagination

List routes take a `page` query parameter and a page size that is at most 100 items. Lists return a page object with `items` and `total`. Validation failures return 400.

## Endpoints

| Method | Path | Role | Description | Request body | Response |
|---|---|---|---|---|---|
| GET | `/health` | none | Process is up | none | `{"status":"ok"}` |
| GET | `/ready` | none | Data store is configured | none | 200 `{"status":"ready","dataStore":"memory"}`; 503 `{"status":"not_ready","reason":"..."}` |
| POST | `/api/webhooks/github` | signature | GitHub `workflow_run` intake | raw GitHub payload | accepted or ignored result |
| GET | `/api/repositories` | viewer | List registered repositories | none | page of `{id, fullName, createdAt}` |
| POST | `/api/repositories` | operator | Register a repository | `{"fullName":"owner/name"}` | 201 repository; 409 on duplicate |
| GET | `/api/jobs` | viewer | List jobs | none | page of job entities |
| GET | `/api/jobs/:jobId` | viewer | One job | none | job entity; 404 if unknown |
| POST | `/api/jobs/:jobId/retry` | operator | Re-queue a `failed`, `escalated` or `dead_letter` job | none | updated job; 409 `not_retryable` otherwise |
| POST | `/api/jobs/:jobId/cancel` | operator | Cancel a job | none | updated job; 409 on an illegal transition |
| GET | `/api/jobs/:jobId/attempts` | viewer | Repair attempts | none | page of attempts |
| GET | `/api/jobs/:jobId/report` | viewer | Stored report, including the validated patch SHA-256 | none | report; 404 `report_not_found` |
| POST | `/api/jobs/:jobId/approve` | approver | Approve the validated patch | `{"validatedPatchSha256":"<64 hex>"}` | updated job |
| POST | `/api/jobs/:jobId/reject` | approver | Reject the validated patch | `{"validatedPatchSha256":"<64 hex>"}` | updated job |

Two more routes exist in the working tree (added outside FEAT-006, with tests `tests/unit/api/events.test.ts` and `metrics.test.ts`):

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/metrics/summary` | viewer | Totals, success rate, pending approvals, average attempt duration, queue depth |
| GET | `/api/events` | viewer | Server-sent events stream. It needs the bearer header, so a client must read it with `fetch`, not `EventSource` |

## Webhook

`POST /api/webhooks/github` is not authenticated by an API key, because GitHub does not send one. It verifies `X-Hub-Signature-256` (HMAC-SHA256 over the raw body) against `GITHUB_WEBHOOK_SECRET`. A missing secret fails closed. Deliveries are deduplicated by `X-GitHub-Delivery` for 24 hours, and payloads with `updated_at` older than 24 hours are rejected. Only completed, failed `workflow_run` events are queued. Runs on `agentic-cicd/repair/` branches and runs started by the app bot are ignored.

## Approval

`approve` and `reject` need the approver role. The body must carry `validatedPatchSha256`, the SHA-256 of the bytes of `validated.patch`. Get it from `GET /api/jobs/:jobId/report`. The job must be `awaiting_human_approval`. A hash that does not match the stored one returns 409 `patch_hash_mismatch` and writes nothing. Each decision writes an approval record and an audit entry.

## Dashboard endpoints

All are read-only and need the viewer role. Wire types are in `src/api/contract.ts`, which the dashboard imports with `import type`. Report files are read from `reports/<jobId>/`. A stored directory outside the reports root, a link, or a file with more than one hard link returns 404.

| Method | Path | Description |
|---|---|---|
| GET | `/api/queue/status` | Queue depth (`waiting`, `active`, `deadLetter`). `workers` is `null` with `workersReason` because the queue port has no worker registry |
| GET | `/api/audit` | Paged audit history. Query: `limit`, `offset`, optional `jobId` |
| GET | `/api/jobs/:jobId/validations` | Stored validation summary plus `checks` and `qualityGates` from `report.json` (null before a report exists) |
| GET | `/api/jobs/:jobId/diff` | `validated.patch` text, its `sha256`, and `approvable` (true when the job awaits approval and the hash equals the job's validated hash) |
| GET | `/api/jobs/:jobId/retries` | Attempt history from the report, or from stored attempts when no report exists |
| GET | `/api/jobs/:jobId/root-cause` | Diagnosis from the report. 404 `diagnosis_not_found` before one exists |
| GET | `/api/jobs/:jobId/usage` | Token usage, or nulls with a `reason` (Omega and Tirion do not return usage today) |

The dashboard sends `Authorization: Bearer` on every request, including `/api/events`, which it reads with a fetch stream. It keeps the key in memory only, so a page reload asks the user to sign in again. In dev, Vite proxies `/api` to `http://localhost:3000`, so the API needs no CORS.
