# M@S Studio localization and translation troubleshooting

## Purpose and scope

Use this guide when a content author reports trouble creating, submitting or receiving localized M@S content.
It separates authoring problems, Studio/Runtime submission problems, downstream localization problems and publishing
problems. Start with read-only checks; changing or resubmitting a project is not the default recovery.

**Implementation baseline:** 6 October 2026,
[`honstar/mas` commit `2531edbb023d4c17557406cef86e4ffe3558094f`](https://github.com/honstar/mas/tree/2531edbb023d4c17557406cef86e4ffe3558094f).
Check the affected environment's deployed version before applying implementation-specific conclusions. This guide is
based on repository code and the available Odin diagnostic-tool contracts; it is not a live production verification.

**Most important distinction:** “Translation project sent to localization successfully” means Studio received successful
acceptance from the Runtime starter. “Sent to loc” means the submission worker received a successful HTTP response from
Odin. Neither proves all selected fragments were translated, returned to AEM or published.

The checkout includes completion-tracking helpers, but no deployed Hoolihan callback action or completion-status mapping
in Studio. A project remaining “Sent to loc” is therefore not, by itself, evidence of stuck translation.

## First response to an author

1. Ask for the Studio URL, selected surface, project title, project ID/link, affected source item and target locale.
2. Record when they saved and when they clicked “Send to Localization,” including timezone. Ask for the exact toast and
   screenshot of the project status.
3. Confirm whether the project type is **Translation** or **Rollout**. Rollout synchronizes source content; it does not
   request translated text.
4. Ask whether the problem affects one item/locale, the whole project, or multiple projects/authors. Do not ask them to
   keep clicking Send, clear submission metadata or delete the project.
5. Check whether they saved their latest item/locale selection before sending. The worker reloads the saved AEM project,
   not unsaved browser changes.

Record credentials nowhere in the ticket. Redact Authorization headers, cookies, access tokens and Runtime credentials
from screenshots, HAR files and activation data. Job payloads contain the author's bearer token: never paste a complete
payload or unredacted activation parameters into chat/wiki/tickets.

## How the system works

```text
Author saves project in AEM
  -> Studio calls Runtime translation-project-start
  -> starter stamps submissionDate + QUEUED, stores job, invokes dispatcher
  -> dispatcher starts a worker when a slot is available
  -> worker validates and updates target dictionary/variation references
  -> worker submits to Odin localization or locale rollout
  -> downstream localization services execute/retrieve translation
  -> translated target CFs can be checked in AEM
  -> publishing is a separate operation
```

Projects live under `/content/dam/mas/<surface>/translations`. Source selections normally use `en_US`.
For `/content/dam/mas/acom/en_US/example`, the `de_DE` target path is
`/content/dam/mas/acom/de_DE/example`. Preserve the relative path; do not assume titles are unique identifiers.

There are several different IDs:

| Identifier               | What it identifies                                            | Where to use it                                           |
| ------------------------ | ------------------------------------------------------------- | --------------------------------------------------------- |
| Studio project ID        | Translation-project CF                                        | Project lookup and Runtime summary                        |
| Starter `jobId`          | Currently the same project CF ID, not a unique submission run | Queue and payload correlation                             |
| Runtime activation ID    | One starter/dispatcher/worker execution                       | Runtime result/log inspection                             |
| Odin localization job ID | Downstream localization submission                            | Odin localization status, if recovered downstream         |
| GLaaS task name          | Translation task in downstream history                        | Loc Tracker / GLaaS investigation                         |
| GLaaS retrieval job ID   | A re-retrieval job, not the original localization job         | Retrieval investigation and direct target-CF verification |

The Studio worker does not retain the returned Odin localization job ID. Do not pass the Studio `jobId` to Odin's job
status lookup. Search using the source CF path and the actual task history instead.

## Interpret Studio's status correctly

| Studio label | AEM project `status`                                                     | Meaning and next check                                                          |
| ------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Pending      | `QUEUED`                                                                 | Starter accepted the project; check dispatch/worker availability                |
| Running      | `RUNNING`                                                                | Worker is preparing target references or submitting to Odin                     |
| Sent to loc  | `ASYNC_PROCESSING`                                                       | Odin handoff returned HTTP success; inspect downstream task and target CFs      |
| Failed       | `FAILED`                                                                 | Worker failed; inspect summary `lastError` and worker logs                      |
| N/A          | Empty, `IN_PROGRESS`, `COMPLETED`, `CANCELLED` or another unmapped value | Read the actual CF field; the formatter does not recognize every backend status |

The list reads the **AEM CF status**, not the Runtime summary. A status-mirror warning can leave those records different.
Refresh/reopen the list and compare a fresh AEM read before concluding a worker is still running.

The editor uses `submissionDate` to disable editing and Send. A read-only project only proves a submission timestamp was
written. Even a later starter failure can leave that timestamp behind. “Sent on” is not a completion timestamp.
Duplicate, archive and cancel actions are disabled in the current translation-project list.

## Quick symptom routing

| Symptom                                         | First checks                                                            | Likely route                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| Cannot create/save a project                    | Title rules, nonempty item selection, target locales, AEM save response | Authoring first; AEM permissions/model if valid       |
| Imported link rejected                          | Item type, surface, source locale, access, confirm/save selection       | Authoring/import issue                                |
| Send disabled/read-only                         | Project `submissionDate`, previous request/activation                   | Expected after acceptance, or partial starter failure |
| Send shows generic failure                      | Browser request URL/status/body, fresh project metadata, starter logs   | Studio routing/authentication or Runtime/AEM          |
| Pending does not advance                        | Dispatcher result, queue head/payload, active worker slots              | Runtime scheduling/retention                          |
| Running does not advance                        | Worker activation, 429 waits, target reference preparation              | AEM throttling/data/permissions or worker timeout     |
| Failed                                          | Summary `lastError`, validation/sync/HTTP logs                          | Correct data/configuration or investigate backend     |
| Sent to loc but no translation                  | Project type, actual flow, Loc Tracker, target CF                       | Downstream localization or scope issue                |
| Only some items localized                       | Saved explicit selection, nested references, per-CF downstream outcome  | Scope/authoring or downstream partial result          |
| Placeholder unresolved/grouped variation absent | Localized CF plus target dictionary/parent reference                    | Target reference or delivery/publishing               |
| AEM has translated content, live site does not  | Publication and delivery of target/dependencies                         | Publishing/delivery, not resubmission                 |
| N/A after completion                            | Raw CF status and current formatter                                     | Studio display limitation                             |

## Check the environment before debugging

Compare the affected Studio page, its Runtime request URL and the action's `ODIN_ENDPOINT`. All must point to the intended
environment. Studio obtains the API prefix from `<meta name="io-base-url">`; use the actual Network request as the routing
evidence, not a guessed namespace.

The action package is `MerchAtScaleStudio`. Branch deployments use the package `MerchAtScaleStudio-<slug>` in the PR author's personal Runtime workspace and QA Odin;
merge deployments use stage then production. A personal workspace is not proof of a production-content failure.
Workspace setup and CI routing are documented in the Runtime README linked below.

For a branch-only sign-in failure, check the documented `MWPW-XXXXXX` branch-name requirement before diagnosing localization.
Select the matching QA, stage or production Odin connection for every read. No production mutation is needed for triage.

## Procedure A: Cannot create or save the project

**Check authoring inputs**

- A title is required. After trimming it must be at most 255 characters, contain a letter or digit, and use only
  `A-Z`, `a-z`, `0-9`, `.`, `_` and `-`. Spaces, accents, slashes and consecutive dots are invalid.
  `Release-2026.10-fr` is valid; `Release October`, `../Release` and `---` are not.
- Select at least one card, collection or placeholder and at least one target locale. Confirm both selection dialogs,
  then save.
- The normal language picker shows the surface's default locales and excludes `en_US`; regional locale codes are not
  automatically listed. Compare the surface locale definitions and Odin localization configuration before requesting a
  locale change. Do not manually substitute a country-only or hyphenated code.
- For imported links, use supported Studio item links from the current surface. Placeholder imports must match the
  current source locale. “Already added,” “Fragment not found,” “Type not allowed here,” or “... not allowed here”
  should be resolved before submission.

**If valid inputs still fail**, capture the AEM create/save request's response and check access to
`/content/dam/mas/<surface>/translations` and the translation-project model. An HTTP 412 suggests a stale ETag/concurrent
edit: reopen the project and reconcile changes before saving, rather than overwriting another author's work.

**Resolution evidence:** reopen the saved project and verify the persisted `title`, selection fields, `targetLocales` and
`projectType`. Successful selection in a dialog is not enough.

## Procedure B: Send fails, or the project becomes read-only unexpectedly

In browser DevTools Network, locate:

```text
POST <actual-io-base-url>/translation-project-start?projectId=<project-id>&surface=<surface>
Authorization: Bearer <redacted>
```

The normal acceptance response is HTTP **202** with `jobId` and `submissionDate`. Studio treats any successful HTTP status
as success and does not poll worker completion.

| Observation                                  | What to check/do                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| No request, malformed URL or wrong namespace | Studio API-prefix configuration, console errors and environment routing                                                     |
| Browser network/CORS error                   | Determine whether Runtime received a starter activation before retrying; no browser response does not prove no side effects |
| 400                                          | Read response for missing header/`projectId`/`surface`; ordinary title/items/locales validation occurs later in the worker  |
| 401 / “Authorization failed”                 | Reauthenticate and check token client allowlist (`mas-studio` by default); use authorized identity, never bypass checks     |
| 404                                          | Distinguish a missing Runtime route from a missing AEM project in the starter logs                                          |
| 500                                          | Inspect starter failure and fresh AEM metadata; failure can occur after stamping or enqueueing                              |
| 202 followed by worker failure               | Submission was accepted; investigate the worker, not the Send request                                                       |
| `submissionDate` exists despite Send failure | Check queue/payload/activations and downstream history before any recovery                                                  |

Starter failures can occur while fetching/patching the project, persisting State, enqueueing, invoking the dispatcher or
patching diagnostics. These steps are not a transaction. A failed response can coexist with a queued/dispatched job.

**Safe action:** capture evidence and involve the backend owner if submission metadata and queue/activations disagree.
Do not clear `submissionDate`, manually set `status`, delete the project or create a replacement task until existing
downstream work has been checked.

## Procedure C: Pending does not advance

An engineer with access to the **affected Runtime workspace** should inspect the starter, dispatcher and worker
activations. With the Adobe I/O CLI already configured for that workspace:

```sh
aio where
aio runtime activation list --limit 20
aio runtime activation get <activation-id>
aio runtime activation logs <activation-id>
```

These are diagnostic reads. Verify `aio where` before using the activation results, and redact secrets before sharing.
A Runtime invocation/result is not the same thing as the web request's HTTP status: inspect the action's returned
body/status as well as platform execution success.

Inspect only the necessary State fields using authorized engineering access; no translation-status web endpoint is
configured here.

| Record                                           | Inspect                                                                                                                 |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `translation-status.project.<projectId>.summary` | `status`, `updatedAt`, `lastError`, queue timestamps, dispatcher invocation timestamp, worker dispatch/start/activation |
| `translation-queue.pending`                      | Whether this project ID is queued and which ID is at the head                                                           |
| `translation-job.<jobId>.payload`                | Existence/expiry and safe metadata only; do not dump the token                                                          |
| `translation-worker.slots`                       | Active owners, activation IDs and `leaseUntil`                                                                          |
| `translation-queue.lock`                         | Owner and `leaseUntil`                                                                                                  |

Dispatcher results distinguish:

| Result `reason`                   | Interpretation                                     | Safe response                                                                                  |
| --------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `empty_queue`                     | Nothing scheduled                                  | Compare this project's summary/worker activation; it may already have been removed by a worker |
| `queue_locked`                    | Another dispatch/mutation holds the lease          | Inspect owner/timing; one occurrence is not a failure                                          |
| `no_slots_available`              | Capacity occupied                                  | Inspect active worker logs; defaults permit two submission workers                             |
| `missing_payload`                 | Queue head's payload is absent                     | Escalate for controlled stale-head recovery; this blocks later FIFO jobs                       |
| Worker dispatched but no progress | Invocation, worker start, payload or lease problem | Follow the recorded activation ID and logs                                                     |

Queue IDs default to seven-day retention, but payloads to 24 hours. A stale queue head can therefore survive without its
payload. The dispatcher does not remove that head automatically. No periodic translation dispatcher is configured;
starter/worker invocations drive dispatch. Expired locks/slots do not, by themselves, wake the queue.

**Engineer-only recovery:** after proving no submission worker or downstream task is active, the owner may invoke the
private dispatcher in the correct workspace when the head payload is valid. A missing-payload head needs targeted queue
reconciliation first. Use the existing queue helpers and a reviewed procedure; do not delete the entire queue/slot keys.
Record the action and resulting worker activation. Dispatch is a mutation and may submit content.

**Resolution evidence:** a worker actually starts and progresses through preparation/handoff; changing a label or seeing
a dispatcher invocation alone is insufficient.

## Procedure D: Running stalls or the project fails

Use the worker activation and Runtime summary `lastError`. Relevant logger names are `translation-starter`,
`translation-dispatcher`, `translation-worker`, `translation` and `common`.

| Log/error                                                      | Interpretation                                                 | Check and action                                                                                                    |
| -------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Title validation error                                         | Saved title violates task-name rules                           | Verify persisted title; plan corrected submission only after checking partial work                                  |
| “Translation project is incomplete (missing items or locales)” | Empty selections/locales, or reference derivation failed       | Check saved fields and earlier “Failed to get items to sync” / parent lookup logs                                   |
| “Grouped variation: Failed to get parent ...”                  | `/pzn/` source variation has no resolvable same-surface parent | Inspect `referencedBy`, source parent's `variations`, access and surface                                            |
| “Failed to sync: ...”                                          | At least one target-reference update failed                    | Use logged failed paths; earlier successful updates may remain                                                      |
| “Failed to fetch fragment at ...”                              | Missing/inaccessible target dictionary or parent               | Check target path exists and author's permissions; request intended target creation through the content workflow    |
| “Field entries not found ...”                                  | Target dictionary model/content is unsuitable                  | Verify `dictionary/index` and `entries`; involve content/model owner                                                |
| `/bin/sendToLocalisationAsync` failure                         | Translation submission failed                                  | Inspect HTTP logs, configured flow/locales and downstream acceptance history                                        |
| `/bin/localeSync` failure                                      | Rollout submission failed                                      | Inspect source/target paths, permissions and rollout response                                                       |
| HTTP 401/403 from Odin                                         | Queued author token invalid/expired or insufficient access     | Distinguish expiry from permissions; the worker does not refresh the author token                                   |
| HTTP 412                                                       | ETag conflict                                                  | Identify conflicting CF write; generic PUT retries keep the old ETag, so do not expect them to resolve the conflict |
| HTTP 429                                                       | Odin throttling                                                | Honor retry waits; inspect concurrency/load rather than asking the author to resend                                 |
| “Failed to renew worker slot ...”                              | Worker lost/expired lease                                      | Inspect activation and downstream handoff before retrying                                                           |
| Runtime timeout/abrupt termination                             | Worker may not have finalized State/cleanup                    | Compare activation timing, queue/lease and downstream history; do not assume no submission happened                 |
| “Failed to mirror project status ...”                          | Summary and AEM status may diverge                             | Read both; this warning does not negate a successful handoff                                                        |
| “Failed to seed locale tracking ...”                           | Handoff succeeded but tracking bootstrap failed                | Inspect downstream task/content; do not resend just to recreate diagnostics                                         |
| “Failed to trigger dispatcher ...” / queue removal warning     | Queue progress/cleanup needs investigation                     | Inspect the next head/payload and subsequent dispatcher activation                                                  |

Defaults are two worker slots, preparation batches of two items and batch pacing of two items/second. One item may make
multiple HTTP calls, so this is not a namespace-wide two-HTTP-requests/second guarantee.
The worker timeout is 30 minutes. Slot leases are 90 seconds, renewed every 30 seconds.

Odin HTTP 429 handling makes up to three attempts and uses `Retry-After`, with a 65-second fallback. Translation/rollout
POSTs and full PUTs also have up to three outer HTTP-response attempts. Network exceptions are not automatically retried
by that loop. Repeated submission attempts can have downstream effects; logs must be checked before recovery.

**Resolution evidence:** for a preparation issue, the intended target reference exists without loss of previous values;
for a handoff issue, downstream task/CF checks confirm the intended work. A worker error or timeout after submission
does not guarantee that nothing was accepted.

## Procedure E: Sent to loc, but translation is missing or incomplete

1. Read the saved `projectType`. For **Rollout**, compare source-to-target synchronization; do not expect translated text
   or a GLaaS task.
2. Verify the flow against the affected deployment's mapping:
   `acom`, `acom-cc`, `acom-dc`, `express` use transcreation;
   `adobe-home`, `ccd`, `commerce` use human translation without a flow flag;
   `sandbox`, `nala` use machine translation.
   An unmapped surface falls back to transcreation in the starter. Validate Odin supports that surface/flow and exact
   target locale codes.
3. Compare **persisted explicit source paths** with the reported missing item. Nested translation and nested rollout are
   disabled. Selecting a collection does not automatically select its cards; selecting a card does not automatically
   select every referenced placeholder.
4. Use the matching environment's read-only Odin localization tools or Loc Tracker UI to inspect downstream status.
5. Read the actual target CF and its translated field values in AEM. Existence alone is not proof: the copy may still
   contain source text or an earlier translation. Compare modification times and the intended source changes.

### Downstream read-only checks

The available Odin tool contracts distinguish transient submission jobs from retained task history:

| Diagnostic capability                                 | Use                                                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `get-localization-config`                             | Discover source/target locales and translation-flow configuration; compare with Studio's mapping                                           |
| `get-localization-status` with source `path`          | Find in-flight localization jobs when the worker did not retain the Odin job ID                                                            |
| `get-localization-status` with an actual Odin `jobId` | Inspect a known localization submission and correlated subtasks                                                                            |
| `get-loc-tracker-tasks`                               | Search durable task history by title/requestor/project/product, including completed/older tasks; inspect per-locale status and `gmsstatus` |
| Fragment lookup/read                                  | Inspect target copy path, fields and timestamps                                                                                            |

Select tools for the affected environment and paginate results as needed. Missing results from the transient Sling job
queue do **not** prove no task was sent: completed/older jobs drop out. Use Loc Tracker history and target content.
HTTP acceptance counts do not prove every CF was processed; use downstream per-CF/per-locale outcomes.

Use the actual task name from Loc Tracker rather than reconstructing it from the title. The operational tool contract
describes names with timestamp/requestor suffixes, whereas the unused local correlation helper only accepts
`<title>.<14-digit timestamp>` and rejects multiple projects sharing a title. Do not infer reliable run correlation from
that helper or repair a task by renaming its project.

### Translation completed downstream, but did not land in AEM

Confirm GLaaS completion for the affected locale and inspect the target CF before requesting retrieval recovery.
An authorized localization operator can use `retrigger-glaas-task` to requeue retrieval of completed assets, rather than
sending the source for translation again. This is **not a read-only or idempotent operation**.

Use the actual product, project, task name and exact case-sensitive locale from task history. Prefer a single affected
locale. Do not normalize underscores/hyphens/case or omit the locale casually: retrieval client selection can differ.
The returned retrieval job ID is not suitable for `get-localization-status`.

**Resolution evidence:** reread the target CF and verify the translated fields landed. For current asset names ending in
`.json`, the retrieval-tool contract describes the part before `.json` as the fragment identifier; resolve its path and
read the correct target copy. Do not use another successful translation submission as the resolution criterion.

### Target is correct, but the Studio project never says Completed

In this baseline, automatic completion updates are not wired and the list formatter does not recognize `COMPLETED`.
The backend has locale aggregation, CF completion-mirror and service-token helpers, but they have no deployed callback
caller here. “Sent to loc” or “N/A” can be a tracking/display gap even when target content is correct.

If the affected deployment contains a newer callback integration, investigate that version separately: callback
delivery, task/run correlation, summary retention, State aggregation and AEM ETag mirror failures.
Default summary/task-index retention is 30 days from writes; absence after expiry is not evidence of translation failure.
CF completion helpers return `field-not-found` or `etag-conflict-retries-exhausted` on known failures; a callback caller
must handle these explicitly rather than acknowledge success. No such redelivery wiring is supplied by this checkout.

## Procedure F: Placeholder or grouped variation is missing

**Placeholder**

Read the selected source placeholder, its localized target CF and
`/content/dam/mas/<surface>/<targetLocale>/dictionary/index`. Check that the target placeholder path is present in
`entries`. The submission worker adds selected target paths to existing entries; it does not create the index or
automatically find all placeholders used by selected cards.

If the translated placeholder CF is correct but rendering is wrong, verify the requested surface/default/regional locale,
dictionary publication and delivery. Do not resend the translation to solve a dictionary-link or cache problem.

**Grouped variation**

Read the `/pzn/` source variation and the same-surface parent whose `variations` includes that source path. Then inspect
the corresponding target-locale parent: its `variations` must include the target-locale variation path.
Cross-surface parents are deliberately ignored. The target parent must exist before the worker prepares references.

The parent update uses full PUT because of live-relationship field constraints. Coordinate concurrent edits before
retrying an ETag conflict. A correct relationship does not prove the variation's own fields were translated/published;
check those separately.

**Resolution evidence:** the correct target CF, dictionary/parent link and rendered locale agree, with existing unrelated
references preserved.

## Procedure G: Correct in AEM, wrong on the live surface

Localization submission does not publish content. Compare author/preview with published target content and inspect
publication of the target CF and relevant dictionary/collection/variation dependencies. Confirm the consuming page uses
the intended fragment, surface and locale.

If published content is correct but delivery is stale, route to the delivery/cache owner using the affected URL and
fresh author/published evidence. A purge or republish is a separate controlled action, not an automatic localization
recovery. Do not create duplicate translation tasks for a publication/delivery incident.

## Safe recovery rules

| Operation                                                                      | Who/when                                              | Required evidence                                                                           |
| ------------------------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Refresh/reopen; read project/target/task/logs                                  | Author/support/engineer with appropriate access       | Correct environment and identifiers                                                         |
| Correct draft inputs and save                                                  | Author, before submission                             | Reopened project matches intended selection                                                 |
| Resume dispatch                                                                | Backend owner only                                    | Valid queued payload, capacity, no competing active submission; record resulting activation |
| Reconcile a missing-payload queue head                                         | Backend owner only                                    | Exact stale ID, queue impact, active/downstream work checked; preserve other jobs           |
| Re-retrieve completed GLaaS translation                                        | Localization operator only                            | Exact task/locale completed, missing/stale target content; verify target afterward          |
| Submit a corrected/replacement project                                         | Author with backend/localization approval when needed | Existing accepted work accounted for; distinct valid title and intended explicit scope      |
| Reset metadata, patch statuses, remove State records or cancel downstream work | Owner-approved incident procedure only                | Snapshot of safe diagnostic data, known partial effects and documented verification         |

There is no supported one-click retry/reset/cancel flow for translation projects in this baseline. Queue deduplication
does not provide exactly-once submission: a repeated starter call can overwrite the same payload/summary and dispatch
again. Never use deletion of an AEM project as cancellation of an active Runtime or GLaaS task.

## Escalation

Route invalid/unsaved inputs to the author/content owner; Studio routing/display and Runtime queue/worker issues to the
M@S engineering team; downstream task/flow/retrieval issues to the Odin/localization owner; and publication/delivery
issues to their respective owners. The repository names `#merch-at-scale` as the team support channel.

No translation turnaround SLA is defined in this repository. Use the localization team's agreed SLA when assessing
human translation or transcreation delays; do not invent a timeout from the Runtime worker's 30-minute submission limit.
Escalate sooner for explicit failures, stalled queue-wide progress or multiple affected authors.

### Copy/paste incident handoff

```text
Summary:
Observed at (date, time, timezone):
Author/requestor (no credentials):
Studio URL and selected surface:
Environment / Runtime namespace / Odin environment:
Deployed version, if known:
Project title, ID and AEM path:
Project type and expected translation flow:
Saved source paths and exact target locales:
Expected behavior:
Actual behavior / exact toast:
Browser starter request URL, HTTP status and redacted response:
submissionDate and raw AEM project status:
Runtime summary status, updatedAt and lastError:
Starter / dispatcher / worker activation IDs:
Queue head, payload existence and active-slot evidence (if applicable):
Downstream task name, product/project and per-locale status:
Target CF path, translated-field and timestamp evidence:
Publication/delivery evidence (if relevant):
Scope (one item/locale/project or multiple authors/projects):
Checks and mutations already performed:
Owner and requested next action:
```

Before closing, confirm the author's actual outcome: the intended translation or rollout is present for the intended
item/locale, references are correct, and publication is complete if that was part of the report. Record a separate
tracking/display limitation when content succeeded but the Studio label did not.

## Implementation references

All implementation links below are pinned to the inspected baseline, so this page can be copied into the wiki without
repository-relative links.

- [Architecture Decision Record](https://github.com/adobecom/mas/blob/main/docs/decisions/localization/LOC-0001-decouple-localization-through-runtime-actions.md)
  (available after this documentation is merged).
- [Runtime manifest and surface flows](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/app.config.yaml)
- [Starter: authentication, acceptance and metadata](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/project-start.js)
- [Dispatcher](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/project-start-dispatcher.js),
  [queue](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/queue.js) and
  [worker leases](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/worker-slots.js)
- [Worker: statuses, tracking bootstrap and cleanup](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/project-start-worker.js)
- [Submission service: validation, dictionary/variation sync and payloads](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/project-start-service.js)
- [Shared HTTP retries and batch pacing](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/common.js)
- [State/task correlation helpers](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/state.js)
  and [unwired service authentication helper](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/src/translation/service-auth.js)
- [Studio editor: validation, Send and read-only behavior](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/studio/src/translation/mas-translation-editor.js)
  and [project status formatter](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/studio/src/translation/mas-translation.js)
- [Import/selection behavior](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/studio/src/common/components/mas-items-selector.js),
  [language picker](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/studio/src/translation/mas-translation-languages.js) and
  [surface locale definitions](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/www/src/fragment/locales.js)
- [Translation-project model](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/cfmodels/translation-project.model.json)
  and [project storage/repository](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/studio/src/mas-repository.js)
- [Runtime workspace setup/deployment](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/README.md)
  and [team support/branch naming](https://github.com/honstar/mas/blob/2531edbb023d4c17557406cef86e4ffe3558094f/README.md)
- [Backend behavior tests](https://github.com/honstar/mas/tree/2531edbb023d4c17557406cef86e4ffe3558094f/io/studio/test/translation)

Downstream operational behavior in this guide also uses the exposed contracts for Odin `get-localization-config`,
`get-localization-status`, `get-loc-tracker-tasks` and `retrigger-glaas-task`. Those service/tool contracts can evolve
independently of this repository; verify current documentation before a retrieval mutation.
