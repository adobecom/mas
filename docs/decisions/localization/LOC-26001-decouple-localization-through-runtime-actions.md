---
type: Decision
id: 'LOC-26001'
title: Decouple localization through Runtime actions
description: Translation projects are submitted, queued, dispatched and processed by separate I/O Runtime actions coordinated through I/O State.
status: stable
scope: project
---

# LOC-26001. Decouple localization through Runtime actions

## Context

M@S Studio authors select content and target locales in a M@s translation project. Preparing target content and submitting
it to localization can outlive a browser request and must limit load on downstream services. Studio needs a responsive
submission experience without owning backend scheduling or translation execution.

## Decision

We will separate authoring, submission, scheduling and processing through Adobe I/O Runtime actions, coordinated by I/O
State. Odin stores the content and translation projects; I/O Runtime State stores temporary execution and progress records.

### Architecture

```text
M@S Studio -- save/read project --> Odin
     |
     v
Submission action -- enqueue --> I/O State
     |
     v
Dispatcher -- invoke --> Worker -- synchronize/submit --> Odin localization
     ^                      |                                  |
     +-- dispatch next -----+                                  v
                                                    Downstream translation / rollout
```

Submission, dispatcher and worker share State for coordination. The worker mirrors execution status to the AEM project,
which Studio reads. Successful submission means acceptance; successful worker handoff does not mean translation or
publication has completed. Publishing remains a separate operation.

### Decoupled actions

| Action                             | Responsibility                                                                                                              |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `translation-project-start`        | Authorize the Studio request, stamp submission metadata, store the job and initial summary, enqueue it and invoke dispatch. |
| `translation-project-dispatcher`   | Inspect the queue and available worker capacity, invoke a worker and record its activation.                                 |
| `translation-project-start-worker` | Claim a worker lease, prepare and synchronize content, submit translation or rollout, update status and release resources.  |

The worker delegates content operations to a shared service module. Queue, lease and State helpers are shared modules,
not additional actions. Translation requests delegate text localization downstream; rollout requests synchronize content
without requesting translation.

### Queuing

Use a State-backed FIFO list of pending job IDs, with duplicate-ID suppression and a cooperative queue lock. The dispatcher
checks capacity; a worker must claim a renewable slot before removing its job. If no slot is available, the job stays
queued. Submission triggers dispatch, and a worker triggers further dispatch when releasing its slot.

This separates admission from execution and bounds intended concurrency. The queue and lease records use State
read/write operations, not atomic compare-and-set: they do not guarantee exactly-once execution or strict concurrency
under races.

### State records

| Record                 | Purpose                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Pending queue          | Ordered job IDs awaiting execution.                                                      |
| Queue lock             | Short-lived ownership for queue coordination.                                            |
| Worker leases          | Active job/activation ownership and renewable capacity reservations.                     |
| Job payload            | Temporary project, surface and submission context, including the author's authorization. |
| Project summary        | Execution status, timestamps, activation/error details and per-locale/fragment progress. |
| Task correlation index | Associate downstream task names with a project for completion tracking.                  |

Records have bounded retention; the worker deletes its payload after processing. State is not a permanent audit log or
the content store. Authorization context must remain private and must not be copied into documentation or support tickets.

Completion-tracking helpers exist, but this implementation does not register a completion callback action or a public
State-status API. Those integrations are separate work, not part of the implemented submission path.

## Rationale

- Separate short-lived submission from long-running work so Studio does not wait for downstream processing.
- Keep admission, scheduling and content processing independently understandable and configurable.
- Use shared State coordination rather than browser-managed queues, while keeping authored content in AEM.

## Consequences

### Positive

- Authors can submit projects without keeping a browser request open for processing.
- Worker capacity and downstream request pacing can be controlled independently of Studio.
- Execution records support diagnosis without changing authored content into a job store.

### Costs and risks

- Queue mutations, payload writes and action invocations are not one transaction; partial failures can leave work stranded.
- Cooperative locks, leases and duplicate suppression are not durable delivery or resubmission guarantees.
- Payload expiry, expired author authorization or an interrupted worker can require operator recovery.
- State progress and AEM status can diverge when status mirroring fails; acceptance is not end-to-end completion.

## References

- [Localization API reference](../../../io/studio/docs/localization-api.md)
- [Localization troubleshooting guide](../../../io/studio/docs/localization-troubleshooting.md)
- [Runtime action registration](../../../io/studio/app.config.yaml)
- [Submission, dispatcher, worker and shared helpers](../../../io/studio/src/translation/)
- [Studio submission integration](../../../studio/src/translation/mas-translation-editor.js)
