# Localization API reference

This reference describes the implemented Studio submission contract and internal Runtime action interfaces.
It complements the [localization ADR](../../../docs/decisions/localization/LOC-0001-decouple-localization-through-runtime-actions.md);
it does not introduce new APIs. Check the deployed version before using these contracts for an environment.

## Studio submission

`POST {io-base-url}/translation-project-start?projectId={projectId}&surface={surface}`

Studio obtains `io-base-url` from its page metadata. Save the AEM translation project before submitting: the worker reads
the saved project, not unsaved browser selections.

| Input           | Location     | Meaning                                                                   |
| --------------- | ------------ | ------------------------------------------------------------------------- |
| `Authorization` | Header       | `Bearer <IMS access token>`; validated against the allowed Studio client. |
| `projectId`     | Query string | ID of the saved AEM translation-project content fragment.                 |
| `surface`       | Query string | M@S surface used to select the configured localization flow.              |

Studio sends no request body. `allowedClientId`, `odinEndpoint` and `translationMapping` are deployment inputs, not
author-supplied options. The project stores its type, selected items and target locales. Project-content validation is
performed by the worker, so acceptance does not prove those selections are valid.

### Success

HTTP `202`, with a JSON body:

```json
{
    "jobId": "<project-fragment-id>",
    "submissionDate": "2026-12-07T12:00:00Z"
}
```

The starter stamps `submissionDate` and, when present, the AEM status field as `QUEUED`, stores the payload and initial
summary, enqueues the job and invokes the dispatcher asynchronously.

`jobId` currently equals the project fragment ID; it is not a unique submission-run ID or an Odin localization job ID.
A repeated request can overwrite submission records even though the pending queue suppresses duplicate IDs. This is
not an idempotent retry contract.

### Errors

The starter uses the Runtime web-action error envelope internally:

```json
{
    "error": {
        "statusCode": 400,
        "body": {
            "error": "missing parameter(s) 'projectId'"
        }
    }
}
```

The web-action boundary exposes the indicated HTTP status and error body.

| HTTP status | Meaning                                                                                                     |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| `400`       | Required header or parameter is missing.                                                                    |
| `401`       | IMS token/client validation failed.                                                                         |
| `500`       | Other submission failure, including project lookup, metadata update, State, queue or dispatcher invocation. |

There is no dedicated project-not-found response in the starter. An error can occur after AEM metadata or State was
written; do not assume failure rolled back the submission. Inspect the project and execution records before retrying.
Worker failures happen after acceptance and are not returned to the original browser request.

## Internal Runtime interfaces

These are non-web actions in `MerchAtScaleStudio`, invoked using Runtime credentials. They are not additional browser
endpoints. Calls use `blocking: false`: the invoker receives an activation ID, not the completed action result.
The following status codes and bodies describe the eventual activation result.

### `translation-project-dispatcher`

The starter passes `{ "jobId": "<project-fragment-id>" }`, but the dispatcher selects the queue head, not that argument.
The worker's follow-up dispatch can omit it. Capacity is supplied by the deployment's `workerConcurrency` input.

| Result             | Body fields                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `200`, dispatched  | `dispatched: true`, `jobId`, `projectId`, `activationId`.                                                   |
| `200`, no dispatch | `dispatched: false`, `reason`; some reasons also return `jobId` and, for exhausted capacity, `activeSlots`. |
| `500`              | `error` message.                                                                                            |

No-dispatch reasons are `queue_locked`, `empty_queue`, `no_slots_available` and `missing_payload`. A no-op leaves queued
work in place; it is not a translation failure response.

### `translation-project-start-worker`

Required invocation input: `{ "jobId": "<project-fragment-id>" }`. The worker loads the remaining context from State;
authorization is not passed in this invocation. Deployment inputs control concurrency, batch size and request pacing.

| Result | Body / meaning                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `200`  | `message: "Translation project started"` or `"Rollout project started"`; downstream handoff, not translation completion. |
| `202`  | `message`, `jobId`, `projectId`, `queued: true`; no worker slot available, payload and job remain queued.                |
| `400`  | `error`; missing job ID or worker project validation failure.                                                            |
| `404`  | `error`; job payload is absent or has no project ID.                                                                     |
| `500`  | `error`; unexpected processing or downstream submission failure.                                                         |

## Status and downstream boundaries

The submission path records `QUEUED`, then `RUNNING`, then `ASYNC_PROCESSING` after successful Odin handoff; processing
failures normally record `FAILED`. Mirroring these values to the AEM project is best effort. Studio's project list reads
the AEM field, not the State summary.

Translation submits the selected source paths and target locales with nested localization/synchronization disabled.
Rollout submits content/locale items without requesting translated text. The worker currently does not retain Odin's
returned localization job ID.

No public project-status endpoint or localization completion callback is registered in this implementation. Completion
helpers and task correlation records are not evidence of a deployed completion integration. Publishing is separate.

For the downstream request construction, see the [shared localization service](../src/translation/project-start-service.js).
For diagnosis and recovery boundaries, use the [troubleshooting guide](localization-troubleshooting.md).

## Implementation references

-   [Studio caller](../../../studio/src/translation/mas-translation-editor.js)
-   [Starter](../src/translation/project-start.js) and [web-action error helper](../utils.js)
-   [Dispatcher](../src/translation/project-start-dispatcher.js) and [worker](../src/translation/project-start-worker.js)
-   [Runtime invocation helper](../src/common.js) and [deployment manifest](../app.config.yaml)
