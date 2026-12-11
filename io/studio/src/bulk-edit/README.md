# Bulk Find & Replace

Search MAS **card and collection** fragments across a surface, export matches, optionally filter via CSV upload, and apply changes to Odin — all as async jobs on Adobe I/O Runtime. Dictionary entries are not searched or updated.

Base path: `{host}/api/v1/web/MerchAtScaleStudio/`

**Web actions**

| URL path            | Role                                                                          |
| ------------------- | ----------------------------------------------------------------------------- |
| `bulk-edit-find`    | Start find jobs, poll progress, upload CSV subset, download find exports      |
| `bulk-edit-replace` | Start replace jobs (dry run or live), poll progress, download replace exports |

Both web actions share one Runtime function (`bulk-edit.js`). Find vs replace is selected via the action's `bulkEditMode` input (`find` or `replace`).

Example requests live in [`io/studio/requests.http`](../../requests.http).

---

## End-to-end workflow

```
Find (bulk-edit-find)
  1. POST  /bulk-edit-find              → start search with find + replace (202 + jobId)
  2. GET   /bulk-edit-find?jobId={id}    → poll until done=true, exportReady=true (exports.csv lists matches)
  3. Edit CSV locally                     → optional: delete rows to limit replace scope
  4. POST  /bulk-edit-find?jobId={id}    → optional: upload CSV to limit replace scope to those rows
  4b.DELETE /bulk-edit-find?jobId={id}   → optional: remove upload, restore full exports

Replace (bulk-edit-replace)
  5. POST  /bulk-edit-replace             → { findJobId, dryRun? } — dry run first, then live
  6. GET   /bulk-edit-replace?jobId={id}  → poll until done=true, exportReady=true (response includes exports.json)
```

Use the find endpoints for find jobs and the replace endpoints for replace jobs. Using the wrong endpoint for a `jobId` returns `400`.

---

## HTTP API

All requests require a valid `Authorization: Bearer <IMS token>`.

### Find — `POST /bulk-edit-find`

Start a search. **`replace` is required** — it defines the replacement text applied to each match at replace time (not stored in the CSV).

```json
{
    "surface": "sandbox",
    "find": "firefly",
    "replace": "Firefly Pro",
    "searchIn": "*",
    "matchCase": false,
    "locale": ["en_US"],
    "tags": ["mas:plan_type/abc"],
    "status": "PUBLISHED",
    "forceRefresh": false
}
```

| Field          | Required | Notes                                                                                                                                                                                                                       |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `surface`      | yes      | e.g. `sandbox`, `acom`                                                                                                                                                                                                      |
| `find`         | yes      | Text to search for                                                                                                                                                                                                          |
| `replace`      | yes      | Replacement text applied within each match at replace time                                                                                                                                                                  |
| `searchIn`     | no       | Field scope or `"*"` for all scopes in `SCOPE_FIELDS` (`prices`, `ctas`, `calloutText`, `productDescription`, `promoText`, `subtitle`, `badge`, `fragmentDescription`, `fragmentTitle`, `tags`) — not arbitrary Odin fields |
| `matchCase`    | no       | Default `false`                                                                                                                                                                                                             |
| `locale`       | no       | String or array; omit for all locales                                                                                                                                                                                       |
| `tags`         | no       | Filter by fragment tags                                                                                                                                                                                                     |
| `status`       | no       | e.g. `PUBLISHED`, `DRAFT`                                                                                                                                                                                                   |
| `limit`        | no       | Max matches per run (batch size). Omitted → unbounded (single pass). See [Batched find](#batched-find-limit).                                                                                                               |
| `forceRefresh` | no       | Re-run even if a cached job exists                                                                                                                                                                                          |

Response: `202 { jobId, reused }`

#### Batched find (`limit`)

For large result sets, set `limit` to cap matches per run and keep each job bounded (memory + duration). The worker stops collecting once it reaches `limit` matches — soft-capped at the Odin page boundary, so a run may overshoot by up to one page — then finalizes as `DONE`.

Work through the results in batches by **replace-then-re-search**: run find with a `limit`, replace that batch, then run find again for the next batch. No pagination state is persisted — because replace rewrites the matched text, the fixed fragments no longer match `find`, so a fresh search returns only the remaining (un-fixed) fragments. Re-running the identical find hits the cached `DONE` job (`reused: true`), so pass `forceRefresh: true` to force the new search after a replace. Repeat until find returns `total: 0`.

`limit` is part of the job identity — changing it starts a new job.

### Find — poll / upload

| Method   | URL                                 | Purpose                                                                                         |
| -------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| `GET`    | `/bulk-edit-find?jobId={id}`        | Progress envelope; when `exportReady`, includes `exports.json` and `exports.csv` presigned URLs |
| `POST`   | `/bulk-edit-find?jobId={findJobId}` | Upload CSV subset (filters exports and replace scope)                                           |
| `DELETE` | `/bulk-edit-find?jobId={findJobId}` | Remove uploaded CSV (restore full exports)                                                      |

Progress response (result rows are not included — download via `exports` URLs when ready):

```json
{
    "jobId": "abc…",
    "type": "find",
    "status": "DONE",
    "done": true,
    "total": 42,
    "report": { "total": 42, "byLocale": { "en_US": 30, "fr_FR": 12 } },
    "filteredByUpload": false,
    "exportReady": true,
    "exports": {
        "json": "https://…presigned…",
        "csv": "https://…presigned…"
    }
}
```

Export URLs are presigned Adobe I/O Files links (valid 24 hours). Follow them without the IMS `Authorization` header. If the Files copy is missing or expired, the poll GET regenerates exports from cached state results (7-day window) before returning fresh URLs.

Allowed when `status` is `DONE` or `CANCELLED`.

After a find completes, the full result set is retained internally. **Download JSON/CSV** (`results.json` / `results.csv`) reflects the current view:

- **No upload** — all matches from the search
- **After CSV upload** — only rows present in the uploaded CSV; upload response includes filtered `total` and `report`
- **After CSV delete** — restored to the full unfiltered result set

CSV upload: `Content-Type: text/csv` or `multipart/form-data` with a file part. Find job must be complete. Each row must match a `(fragment_id, field, find)` triple from the **full** find results (not only the currently filtered export). **The upload defines replace scope:** rows present in the file are eligible for replace; rows omitted from the file are excluded from exports and from replace (they are not processed and do not appear in the replace report). Extra rows not in the original find results are rejected.

Upload response:

```json
{
    "jobId": "abc…",
    "rowsAccepted": 3,
    "filteredByUpload": true,
    "total": 3,
    "report": { "total": 3, "byLocale": { "en_US": 3 } },
    "exportReady": true
}
```

Remove upload — `DELETE /bulk-edit-find?jobId={findJobId}`:

```json
{
    "jobId": "abc…",
    "filteredByUpload": false,
    "total": 42,
    "report": { "total": 42, "byLocale": { "en_US": 30, "fr_FR": 12 } },
    "exportReady": true
}
```

### Replace — `POST /bulk-edit-replace`

Apply replacements for a completed find job. Replace values are computed from the find job's `find` and `replace` params; the CSV (generated or uploaded) defines which rows are in scope.

- **No CSV uploaded** — all find matches where the computed replacement differs from `find` are processed.
- **CSV uploaded on the find job** — only rows in that upload are processed. Other matches from the search are left unchanged and are not listed in the replace export.

**Dry run** (preview, no Odin writes):

```json
{
    "findJobId": "abc…",
    "dryRun": true
}
```

**Live run:**

```json
{
    "findJobId": "abc…"
}
```

| Field       | Required | Notes                            |
| ----------- | -------- | -------------------------------- |
| `findJobId` | yes      | Completed find job (`DONE`)      |
| `dryRun`    | no       | `true` / `"true"` — preview only |

Response: `202 { jobId, reused, dryRun }`

### Replace — poll

| Method | URL                                       | Purpose                                                                      |
| ------ | ----------------------------------------- | ---------------------------------------------------------------------------- |
| `GET`  | `/bulk-edit-replace?jobId={replaceJobId}` | Progress envelope; when `exportReady`, includes `exports.json` presigned URL |

Suffix `.json` / `.csv` on `jobId` is not supported (`400`). Replace jobs export JSON only.

Progress response:

```json
{
    "jobId": "replace.abc….live.def…",
    "type": "replace",
    "status": "DONE",
    "done": true,
    "dryRun": false,
    "total": 10,
    "processed": 10,
    "succeeded": 8,
    "skipped": 2,
    "failed": 0,
    "conflicts": 0,
    "exportReady": true,
    "exports": {
        "json": "https://…presigned…"
    },
    "report": { "totalFragments": 10, "succeeded": 8 }
}
```

Poll until `done: true` and `exportReady: true`. Export URLs appear when `status` is `DONE`.

---

## CSV format

Fixed header (order matters):

```
fragment_id,path,locale,field,find,etag,status
06171e68-…,/content/dam/mas/sandbox/en_US/foo,en_US,subtitle,school offer,"""abc123""",PUBLISHED
```

- One row per **match** (a fragment with two field hits → two rows)
- `field` is the Odin field name (e.g. `cardTitle`, `subtitle`, `callout`, `badge`); badge matches appear as their own rows in exports and can be selected in a CSV subset upload; legacy scope labels (e.g. `productDescription`) are still accepted on CSV upload
- `find` — matched value at find time
- `etag` — fragment etag at find time; replace skips the write when the server etag differs (`SKIPPED`, `reason: etag_mismatch`)
- **Tags** can appear in find results but are never rewritten on replace (present rows come back `SKIPPED`)
- Legacy CSV headers that include a `replace` column are **rejected**

Row identity for validation: `fragment_id|field|find`.

---

## Job IDs and caching

**Find jobs** — derived from the normalized search parameters (including `replace`). Identical find+replace intents reuse the same `jobId` and return `{ reused: true }` while the job is still active or cached.

**Replace jobs** — a separate id tied to the find job, find run (`runId`), dry/live mode, and the actionable CSV rows (fragment, field, find, etag). Replace values come from the find job params, not the CSV. Refreshing a find job (new `runId`) produces a new replace id. Changing CSV rows or toggling dry/live also produces a new id. Once a replace job is `RUNNING` or `DONE`, an identical POST returns `{ reused: true }` and does not restart the worker.

**Force refresh** — `forceRefresh: true` on find clears prior uploads and exports, then re-runs the search.

**Retention** — completed find/replace jobs, search results, uploaded CSV, and reports are kept in state for **7 days**. Each poll or download GET on a terminal job refreshes that window. RUNNING jobs use a 30-minute TTL refreshed by worker progress.

**Export regeneration** — export files in Adobe I/O Files may expire independently of state. A poll GET regenerates missing exports from cached state results, then returns fresh presigned URLs in `exports`.

---

## Replace behavior

1. Replace reads CSV rows for scope — generated from find results or from an uploaded CSV subset.
2. Rows are grouped by fragment; multiple field updates on one fragment are applied in a single Odin PATCH.
3. Replace computes the write value from the find job's `find` and `replace` params when the current field value still matches `find`.
4. **Etag guard** — before writing, the worker compares the CSV `etag` to the live server etag. If they differ, the fragment is **skipped** with `reason: etag_mismatch` (no write, no retry).
5. **Partial PATCH** — only changed fields/properties are patched, not the full fragment.
6. **Omitted vs skipped** — a row removed from the uploaded CSV is never processed. A row that is processed but unchanged (e.g. tag field, find no longer matches, etag mismatch) gets status `SKIPPED` in the replace export.
7. **Dry run** — fetches each fragment from Odin, applies changes in memory (no PATCH), and exports JSON with modified fragment payloads (`WOULD_REPLACE`).
8. **Live run** — statuses are `REPLACED`, `SKIPPED`, or `FAILED`.
9. **429 rate limits** — PATCH retries with exponential backoff (after `fetchOdin`'s per-request retries). Persistent 429 marks the fragment `FAILED`; other fragments continue.
10. Large replace jobs may run across multiple worker activations until complete.
11. **Immutability** — a started dry or live replace job cannot be stopped or restarted for the same find run and CSV rows. Re-POST with the same inputs returns `{ reused: true }` while the job is `RUNNING` or `DONE`. Refresh the find job (`forceRefresh`) first to start a new replace.

`matchCase` for replace is inherited from the original find job.

---

## Backend-managed Undo (opt-in)

MWPW-217766 adds a separate durable operation contract. Requests without `undoEnabled: true` retain the legacy
replace job IDs, response shapes, exports and behavior described above. Dry runs never create Undo snapshots.
The MWPW-191345 frontend must be updated to use this contract; its browser-managed Undo is not automatically replaced.

### Snapshot-enabled Apply

```http
POST /bulk-edit-replace
Authorization: Bearer <current IMS token>
Content-Type: application/json

{
    "findJobId": "<completed find job ID>",
    "undoEnabled": true,
    "dryRun": false,
    "projectId": "<saved Bulk Edit project fragment ID>",
    "requestId": "<client-generated stable request ID>"
}
```

Returns `202 { operationId, status, reused }`, **not** a legacy replace `jobId` or a claim that Apply finished.
Persist the request ID before submitting. Retrying the identical request returns the same operation ID; changing
its selected rows, replacement configuration or find run with the same request ID returns `409`.
The selected actionable scope is frozen from the uploaded CSV subset, or generated find rows if there is no upload.
Unchanged, stale and failed-before-write targets remain separate from confirmed modifications.

Before each live PATCH, the worker verifies identity/path and the current ETag, persists and reads back an immutable
snapshot, then records write intent. The PATCH uses that same ETag with `If-Match`. Capture/storage failure prevents
the write. Retrying never replaces an operation's original baseline. The manifest, target records and snapshots live
under environment-partitioned `private/bulk-edit-undo/` Files paths, independent of expiring job caches.
Conditional blob updates follow the history service's Azure Files concurrency pattern.

New snapshots use schema `version: 2`: original content, conditional PATCH operations and a canonical
`expectedAfterHash`, rather than a second full content copy. The integrity checksum covers the version, original
revision, baseline, intended-result digest and patches. Snapshot creation uses `If-None-Match: *`, then a verified
read-back before any AEM mutation; a racing capture cannot overwrite the original baseline.
Existing unversioned snapshots remain readable for Apply, Undo and explicit reconciliation, with their original
before/after checksum. They are never rewritten as part of this transition. Unsupported versions and integrity
failures reject execution/reconciliation explicitly.

### Reusable execution boundaries

- [`replace.js`](./replace.js) provides the pure replacement planner. It accepts a current fragment and frozen
  feature input, returning `{ changed, patches, after }`. `after` is transient planning data, not a stored full copy.
- [`operation-worker.js`](./operation-worker.js) owns durable execution: revision checks, write intent, conditional
  mutation, confirmation, UNKNOWN outcomes, leases, progress and continuation. Its target executor accepts a planner
  without interpreting CSV rows. The current action wires the replacement planner at its entry point.
- [`operation-snapshots.js`](./operation-snapshots.js) owns content projection/digests, immutable capture, schema and
  integrity validation, and restoration of captured values while preserving current field metadata.
- [`fragment-client.js`](./fragment-client.js) owns AEM requests, identity/path checks, request pacing, shared
  cooldowns and bounded 429 retries. It does not retry ambiguous writes.
- [`operation-store.js`](./operation-store.js) owns leases, per-target progress and publication coordination over
  [`private-json.js`](../common/private-json.js). Manifest-only reads use `{ includeTargets: false }` for worker
  preflight, resume and cleanup; status and execution still load current target progress where required.

Other title, description or field-value edits can supply a planner to the same target executor and snapshot policy.
A future action must wire its planner and continuation dispatch together; no client-selectable operation registry or
new operation kind is exposed here. Tags, moves, create/delete, permissions and publication require an explicit
expanded capture/restore policy rather than silently reusing the content-only contract.
The HTTP response shapes, authorization, retention and publication boundaries are unchanged by these internal seams.

### Status, inspection and restoration

All Undo endpoints require current IMS authorization. Use `GET /bulk-edit-undo?operationId=<id>` to reopen or poll.
The response includes:

- `status`: `APPLY_QUEUED`, `APPLY_RUNNING`, `APPLIED`, `APPLY_PARTIAL`, `UNDO_QUEUED`, `UNDO_RUNNING`,
  `UNDO_PARTIAL`, `RESTORED` or `EXPIRED`.
- `phase`: the authoritative publication coordinator phase; `publicationBlocked` remains true for incomplete Undo.
- `total`, `applied`, `restored`, `skipped`, `failed`, `conflicts`, `unknown`, `restorationComplete`.
- `undoAvailable`, `undoUnavailableReason`, `expiresAt`, `applyFinishedAt`, `retentionPinned`, `workerLeaseUntil`, `error`.
- `items`: identity/path/title, current ETag and available modification metadata, original/post-Apply/post-restore
  revisions, `snapshotAvailable`, `eligible`, `applyStatus`, `restoreStatus`, `appliedBy`, `restoredBy` and explicit errors.
- `createdBy`, `undoRequestedBy`: the submitting and most recent Undo-requesting IMS identities, for auditing.

Per-target Apply statuses are `PENDING`, `WRITING`, `APPLIED`, `SKIPPED`, `FAILED`, `CONFLICT`, `UNKNOWN`.
Restore statuses are `WRITING`, `RESTORED`, `FAILED`, `CONFLICT`, `UNKNOWN` (or `null` before restoration).
`WRITING` with an interrupted/expired worker is an uncertain outcome, not a confirmed success or safe failure.
`eligible` identifies confirmed changed targets that have not been restored; the operation's availability and
publication boundary still determine whether Undo may be submitted. No snapshot content or presigned snapshot
URLs are returned.

Send these actions as `POST /bulk-edit-undo` JSON bodies, always including `operationId`:

| Action | Additional fields | Result |
| --- | --- | --- |
| `inspect` | None | `{ operationId, inspectionId, targets }` for confirmed, unrestored modifications |
| `undo` | `inspectionId`, optionally `acknowledgeChanges: true` | `202` queues restoration; does not report completion |
| `resume` | None | Resubmits interrupted work with the caller's current authorization |
| `reconcile` | `fragmentId`, `expectedEtag`, `acknowledgeResult: true` | Accepts a verified observed result for an uncertain write |
| `cleanup` | None | Removes expired snapshots if no active Apply or unfinished Undo needs them |

Inspection reports changed revisions and missing/unreadable metadata explicitly. A moved or deleted fragment is
unavailable, not unchanged. Current content access failures deny inspection/status rather than disclose stored content.
Subsequent edits or unavailable modification dates require explicit acknowledgement. Acknowledgement is bound to the
server-saved inspection ID and revisions; another edit before the restore PUT causes a conflict.
Unknown Apply outcomes must be reconciled before submitting Undo.

Restoration covers **title, description and all captured field values**, not tags, publication state, permissions,
model definitions or other unrelated metadata. Current field metadata is preserved. A changed field-name schema
requires manual recovery rather than silently changing the restore contract.
Only confirmed modifications are restored; unchanged/skipped/failed-before-write fragments are not touched.
`RESTORED` plus `restorationComplete: true` is the completion signal. `UNDO_PARTIAL` must keep project editing and
Publish locked; neither `202` nor a partially restored count is completion.

### Interruption, retries and credentials

At most five selected fragment operations run concurrently per operation. Workers continue in the backend without
the browser, chaining activations after a 25-minute soft budget. A durable 65-minute lease exceeds the configured
60-minute activation timeout; a crashed worker's replacement waits for that lease to expire. Writes have a 15-second
timeout and stop before lease expiry. Duplicate workers cannot repeat completed targets.
`RPS_LIMIT` configures proactive AEM request pacing for each operation-worker activation, counting every GET,
PATCH and PUT rather than fragments. For example, `RPS_LIMIT=5` spaces request starts by at least 200 ms while
retaining the five-fragment concurrency cap. Unset, empty or zero disables proactive pacing; invalid or negative
values fail explicitly. This limit is per worker, not a global quota across concurrent operations or other clients.
IMS and Files requests do not consume the AEM rate budget; status/inspection web actions do not inherit this worker setting.

Workers retry a known `429` rejection at most twice, preserving the original conditional request.
All pending requests share the cooldown and recheck pacing before starting, so they do not burst after a cooldown.
`Retry-After` seconds or HTTP dates are honored; a missing/invalid header falls back to 65 seconds, plus up to
five seconds of jitter. A retry never waits or starts a request past the worker's write deadline.
Web-action requests surface `429` without automatic retries. Exhausted rejections remain explicit failures
that can be resumed. Storage failures remain separate from AEM throttling.

A continuation is durably queued before worker ownership is released. If dispatch fails, its original error
remains visible and an authorized author can resume it without repeating completed targets.

Writes with a lost response, an interrupted write-intent record, or an unconfirmed accepted result remain `UNKNOWN`.
If the exact original revision is still current, a conditional retry is safe. Otherwise the worker does not infer
success from matching text. Use status to inspect the current revision, then explicitly reconcile only when the
observed content matches the recorded intended Apply result (or baseline for Undo). Reconciliation does not write
fragment content. If content differs from both states, manual investigation is required.

Any currently authorized Studio author can inspect, restore or resume an operation, regardless of who submitted it.
Each API call rechecks Studio organization membership and current access to the project. Status/inspection check
current target access; workers check target read/write permissions under the initiating or resuming author's token.
The submitting identity is retained for auditing, not as an access restriction. Confirmed writes record the acting
author in `appliedBy` or `restoredBy`; Undo submission records `undoRequestedBy`. An operation ID grants no authority.
Credentials are passed transiently to Runtime workers, never stored in manifests, snapshots or reports.
Expired/revoked user authorization requires an authorized `resume` with a fresh token; no refresh credentials are stored.

### Publication boundary

Bulk Publish's publisher obtains an atomic environment-scoped coordination reservation before contacting AEM.
Overlapping Apply, active Undo or partial Undo blocks publication. Starting explicit publication permanently disables
Undo for affected operations, even when publication later fails or its response is ambiguous.
Use the standard Bulk Publish revert workflow for published content.

Automatic AEM reference publication can reach outside the submitted paths. It is rejected while any reversible
snapshot operation exists in that environment. Submit an explicit reference list with `publishReferences: false`
instead. This is intentionally conservative and avoids silently publishing an uncoordinated Undo target.
These guarantees cover publication through this backend; direct AEM publication and other clients bypassing the
coordinator are not coordinated and must not be used concurrently with this workflow.

### Retention and cleanup

Snapshots expire **30 days after the first completed Apply attempt**, without extension on polling or retry.
New Undo requests after expiry return `410`; starting publication returns `409` for subsequent Undo.
An active or partially completed Undo pins its snapshots until restoration completes, even after the displayed
expiry timestamp. Unfinished Apply work without a completion timestamp is also retained for recovery.

The private `bulk-edit-undo-cleanup` action runs daily at `02:30 UTC` and retries incomplete deletions on later runs.
It uses the same atomic cleanup boundary as explicit cleanup, never deletes active Apply/Undo snapshots, and retains
small manifest/target diagnostic records after deleting content snapshots. Expiry is enforced immediately; physical
deletion occurs on the next successful cleanup run. Published operations remain eligible for expiry cleanup.

### Synthetic scale validation

Local Node 25.9.0, in-memory AEM/conditional Files transport, 2026-12-09. Each generated source fragment is exactly the
listed serialized size. All cases verify a duplicate Apply does not repeat writes and one failed Undo target can be
retried without repeating completed restoration. Maximum selected-fragment request concurrency was **5** in every case.
`RPS_LIMIT` was unset (proactive pacing disabled). These are local CPU/storage-shape measurements,
**not deployed throughput or latency guarantees**.

| Fragments | Bytes per fragment | Apply (ms) | Apply + inspect + Undo + partial-retry recovery (ms) | Stored bytes |
| --- | --- | --- | --- | --- |
| 100 | 10,000 | 17 | 44 | 1,078,390 |
| 100 | 100,000 | 54 | 132 | 10,078,390 |
| 1,000 | 10,000 | 144 | 383 | 10,778,590 |
| 1,000 | 100,000 | 520 | 1,105 | 100,778,590 |

Version 2 snapshots store one baseline plus patches, an intended-result digest and integrity metadata. Storage
savings depend on the size of the changed values; the small-edit fixtures above no longer duplicate the large,
unchanged field in an after-content copy. Mutable progress is stored per fragment rather than rewriting the entire
operation manifest for every write. Production duration, throughput, supported counts/payloads, token lifetime and
storage capacity still require deployed validation and agreed performance targets before scale acceptance.

## Known limitations

Product and UX edge cases to plan for in clients (e.g. MAS Studio). Not an exhaustive API contract.

| Situation                      | Expected client behavior                                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Presigned URL expired          | Poll again for fresh `exports` URLs (job must be within the 7-day cache window).                                                                               |
| Export file missing or expired | Poll GET regenerates exports from cached state results, then returns new presigned URLs.                                                                       |
| Job no longer found (`404`)    | Cache expired after 7 days — re-run find with the same search parameters; re-upload CSV if needed.                                                             |
| Stale find results             | Use `forceRefresh: true` on find before replace if content may have changed in Odin. A refreshed find gets a new `runId` and a new replace job id.             |
| Incomplete find (`CANCELLED`)  | Download partial results or refresh the search.                                                                                                                |
| Fragment edited after find     | Replace reports `SKIPPED` with `reason: etag_mismatch` — refresh find (re-upload CSV subset if used).                                                          |
| Partial replace outcome        | Review export statuses; adjust CSV and start a new replace run as needed.                                                                                      |
| Re-upload CSV                  | Overwrites prior upload; exports re-filter; start a new replace job (dry run, then live).                                                                      |
| Remove uploaded CSV            | `DELETE /bulk-edit-find?jobId=…` restores full find exports and `filteredByUpload: false`.                                                                     |
| Subset CSV upload              | Upload defines replace scope — only uploaded rows are processed; omitted find rows are excluded from exports and replace. Extra rows in the file are rejected. |
| Row omitted from uploaded CSV  | Field is not touched; row does not appear in replace export (not the same as `SKIPPED`).                                                                       |
| Tag matches in export          | Informational only — replace always skips tag fields (`SKIPPED` when the row is present).                                                                      |
| Following the redirect         | Do not send the IMS `Authorization` header to presigned `exports` URLs — use auth only on the bulk-edit API poll call.                                         |

---

## Logging & Splunk

Legacy actions log via `@adobe/aio-sdk`'s `Core.Logger`, one JSON-stringified event per line:

| Logger name                | File                |
| -------------------------- | ------------------- |
| `bulk-edit`                | `bulk-edit.js`      |
| `bulk-edit-find-worker`    | `find-worker.js`    |
| `bulk-edit-replace-worker` | `replace-worker.js` |

Undo uses `bulk-edit-undo`, `bulk-edit-undo-api`, `bulk-edit-operation-worker` and `bulk-edit-undo-cleanup`.
Target failures include the operation and fragment IDs, outcome and diagnostic, without snapshot bodies or credentials.

### Events

| `event`                            | Level | Fields                                                                                 | Emitted when                                                                                                             |
| ---------------------------------- | ----- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `bulk-edit-error`                  | error | `mode`, `error`                                                                        | Any uncaught exception in a web action's `find`/`replace` handler                                                        |
| `bulk-edit-find-worker-error`      | error | `jobId`, `error`                                                                       | Find worker invocation throws                                                                                            |
| `bulk-edit-replace-worker-start`   | info  | `jobId`, `total`, `dryRun`, `cursor`                                                   | Replace worker invocation begins/resumes                                                                                 |
| `bulk-edit-replace-progress`       | info  | `jobId`, `cursor`, `total`, `processed`, `succeeded`, `skipped`, `failed`, `conflicts` | After each processed batch                                                                                               |
| `bulk-edit-replace-429-cooldown`   | warn  | `cooldownUntil`, `error`                                                               | Odin returns 429 on a GET or PATCH; the worker-wide rate-limit gate trips (see [Replace behavior](#replace-behavior) #9) |
| `bulk-edit-replace-fragment-error` | error | `fragmentId`, `error`                                                                  | A single fragment's replace fails; other fragments continue                                                              |
| `bulk-edit-replace-continued`      | info  | `jobId`, `cursor`                                                                      | Soft time budget hit; worker re-invokes itself and returns                                                               |
| `bulk-edit-replace-worker-done`    | info  | `jobId`, `processed`, `succeeded`, `skipped`, `failed`, `conflicts`                    | Worker finishes this invocation's items (job may still be `RUNNING` if continued)                                        |
| `bulk-edit-replace-worker-error`   | error | `jobId`, `error`                                                                       | Replace worker invocation throws (surfaces as a `500` from `main`)                                                       |

### Finding these logs in Splunk

The `logger.*` calls above land in `splunk-us.corp.adobe.com`, index `adobeio_events_processing_nonprod` (or `_prod`). Example:

```spl
index="adobeio_events_processing_nonprod" action="/14257-masstudio-yesil/MerchAtScaleStudio/bulk-edit-replace-worker"
```

Add `"*<jobId>*"` or `"*bulk-edit-replace-429-cooldown*"` to narrow to a specific job or event.

---

## Tests

```bash
cd io/studio
npx --no-install mocha test/bulk-edit/*.test.js test/bulk-publish/*.test.js
MAS_UNDO_BENCHMARK=1 npx --no-install mocha test/bulk-edit/operations.test.js --grep 'synthetic scale'
```

Tests live under [`io/studio/test/bulk-edit/`](../../test/bulk-edit/).
