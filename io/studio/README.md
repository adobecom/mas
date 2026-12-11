# SETUP

The `masa-api` adapter deploys separately; see its [contract and deployment guide](MASA_API.md).

## Setup your workspace

- install aio cli running `npm install -g @adobe/aio-cli`
- Request access to I/O Runtime in Adobe Corp org (you can do that on #milo-dev)
- navigate to Developer Console https://developer.adobe.com/console
- in 'Merch at Scale Studio' project, create a workspace with your github user id
- to enable the oauth-server flow, navigate to your personal workspace
- if there is no `I/O Management API` card present yet, click on `Add Service`, then select `API`
- in the list of API services, find `I/O Management API` and select it
- click `Next`
- click `Save configured API`
- in your workspace click on 'Download all' and copy the auth .json in root (/io/studio)

## Prepare .aio and .env files

With the aio-cli v11 installed locally, run the following commands in the terminal:

```bash
cd io/studio

# load the workspace config
# this should populate the `.env` and the `.aio` file in the project root (/io/studio)
aio app use <path_to_workspace_json>

# run `aio where` and verify output has your ldap in workspace
aio where

# extract the name of the oauth-credentials with jq and format string
aio config ls --json | jq -r '.project.workspace.details.credentials[] | select(.integration_type == "oauth_server_to_server") | .name' | tr '[:upper:]' '[:lower:]'

# set the returned string from above as current IMS context
aio context -s <string_from_above_command>
```

`aio app use` only writes the `AIO_runtime_*` connection vars. Ask a colleague (or read from Vault) for the remaining action-input values and add them to `.env`. See `env_template` for the full annotated list:

Ask a colleague for secret values and add them to your `.env` file:

| Name                              | Description                                                           | Default             | Required        |
| --------------------------------- | --------------------------------------------------------------------- | ------------------- | --------------- |
| `ODIN_ENDPOINT`                   | AEM author API base URL                                               | —                   | Local dev only¹ |
| `AOS_URL`                         | Adobe OST service URL                                                 | —                   | Local dev only² |
| `AOS_API_KEY`                     | Adobe OST service API key                                             | —                   | Local dev only² |
| `OST_WRITE_API_KEY`               | API key used to authenticate inbound requests to `ost-products-write` | —                   | Local dev only² |
| `TRANSLATION_JOB_PAYLOAD_TTL`     | TTL in seconds for translation job payloads in the state store        | `86400` (24 h)      | No              |
| `TRANSLATION_PROJECT_SUMMARY_TTL` | TTL in seconds for translation project summaries in the state store   | `2592000` (30 days) | No              |
| `WORKER_CONCURRENCY`              | Max concurrent translation worker slots                               | `2`                 | No              |
| `BATCH_SIZE`                      | Fragments processed per batch in the translation worker               | `2`                 | No              |
| `RPS_LIMIT`                       | Max Odin API requests per second in the translation worker            | `2`                 | No              |

¹ For CI deployments, `ODIN_ENDPOINT` is set automatically from the target environment's `odin_bucket` (QA for PR deploys, stage/prod on merge), so it does **not** need to be present in the `.env` stored in Vault. Add it only for running the actions locally.

² Stored once in the shared Vault path `cloudtech_wcms/merch-at-scale/aio-studio/common` (identical across all environments) and injected by CI at deploy time, so they do **not** need to be in the `.env` stored in Vault. Add them only for running the actions locally.

With these steps, your local `.aio` and `.env` are ready for local dev. To make them available to CI/CD, store them in Vault — see **Seed your Vault secrets** below.

## Bulk Publish reference publication

`POST /bulk-publish` accepts an optional `publishReferences` boolean, defaulting to `true` for existing manual workflows. Promotion-driven requests set it to `false` so AEM receives an empty `filterReferencesByStatus` list. This does not change `includeCards` or `includeVariations`, which control target expansion and snapshots.

Deploy both the `bulk-publish` dispatcher and `bulk-publish-worker` to the workspace configured by Studio's `io-base-url` before validating the promotion flow. An older dispatcher or worker does not honor the new flag. Index replication behavior is unchanged.

## Bulk Publish access for test identities

Studio resolves Bulk Publish access for `@adobetest.com` identities through `GET /bulk-publish-access` instead of LDAP membership. Other identities and all other tools retain their existing LDAP authorization.

The action validates the caller's `mas-studio` token and queries the fixed IMS organizations v5 endpoint. The token needs `read_organizations`. Only Curator (`GRP-ODIN-MAS-ACOM-CURATORS`) or Admin (`GRP-ODIN-MAS-ADMINS`) membership in Studio organization `3B962FB55F5F922E0A495C88` grants access. The action returns only `{ allowed }`, disables response caching, and fails closed on errors.

Deploy this action to the workspace configured by Studio's `io-base-url` before testing the frontend. A missing endpoint or unavailable IMS membership denies access; it does not fall back to LDAP for test identities. Verify the automation identity's organization and group in the live IMS response before E2E validation.

## Operations actions (Studio chat)

`src/operations/` holds the actions Studio's chat runs: card reads and writes against Odin, offer and product lookups against AOS and the OST product catalog. `app.config.yaml` declares them as a second package, `MerchAtScaleOperations`, so they are served at `.../api/v1/web/MerchAtScaleOperations/<action>` next to `MerchAtScaleStudio`. They deploy with the core Studio actions (`node scripts/deploy-actions.mjs core`) and read `AEM_BASE_URL`, `STUDIO_BASE_URL`, `AOS_URL` and `AOS_API_KEY`; `test/operations/deploy-inputs-contract.test.js` checks that the deploy provides them.

To point a local Studio at actions running under `aio app dev`, add `?mcp.server=<local-runtime-url>` to the Studio URL (localhost only).

## Localization documentation

- [Localization framework ADR](../../docs/decisions/localization/LOC-0001-decouple-localization-through-runtime-actions.md) — implemented architecture, boundaries and operational risks.
- [Localization API reference](docs/localization-api.md) — Studio submission and internal Runtime interfaces.
- [Localization troubleshooting guide](docs/localization-troubleshooting.md) — author-support and engineering procedures.

## CI/CD for I/O studio

Using Github workflows, the CI/CD of I/O studio is automated. Deployment secrets are fetched from the corporate **Vault** (HashiCorp, KV v2, mount `cloudtech_wcms`) at runtime via AppRole auth. The one exception is an author without a Vault path, whose branch envs use their io/www GitHub secrets (see preflight below). The workflows do the following:

- detect branches touching `io/studio/**`: deploy on their PR's events, which also run the tests, or on push while the branch has no PR
- **preflight**: pick the author's workspace creds: their Vault path when seeded, else their io/www GitHub secrets (`AIO_WWW_ENV_<login>`, `AIO_WWW_AIO_<login>`), so Studio deploys to their io/www workspace
- auto-deploy the I/O studio actions as a branch env, the package `MerchAtScaleStudio-<slug>`, to the personal I/O runtime workspace of the author of the branch's open PR, else the pusher (Piñata: `14257-merchatscale-pinata`), reading that workspace's `env`/`aio` as preflight picked them and the `odin_bucket` from the shared QA path. Branches never overwrite each other: the slug is the branch name in lowercase, every run of characters outside `[a-z0-9-]` and of dashes replaced by one `-`, cut to 60 characters, without a leading or trailing `-`. Open Studio with `?io.studio.env=<label or full namespace>&io.studio.branch=<slug>`, e.g. `?io.studio.env=14257-merchatscale-pinata&io.studio.branch=mwpw-123456`. Branch envs get no triggers or rules (namespace-wide), so no hourly `fragment-usage-rollup`. Branches no longer deploy the plain `MerchAtScaleStudio` package: only stage/prod merges and local `aio app deploy` update it, so a URL without `io.studio.branch` shows that code
- run a health-check against the deployed branch env
- delete the branch env when its PR closes, or when a branch that never had a PR is deleted (`.github/workflows/io-branch-cleanup.yaml`), and on every deploy the workspace's stale ones, by the same rules as io/www (`.github/scripts/io-branch-env.mjs`)
- on merge, auto-deploy to stage (with health-check) then prod, reading each environment's secrets from its own Vault path
- bind the deployed branch, commit and PR to the `info` action: `GET /api/v1/web/MerchAtScaleStudio[-<slug>]/info` returns them with links to the commit, the PR and the deploy workflow run, and the deploy time. A branch deploy reports the branch, its commit and its open PR (none when pushed before the PR was opened), a merge deploy `main` and the merge commit. Deploying `info` outside CI leaves it without them.

There is no QA fallback: without a Vault path or io/www GitHub secrets, the deploy fails. An io/www workspace's `.env` lacks the Studio-only `IMS_CLIENT_*` (translation webhook) and translation TTLs; everything else is injected by CI.

## CI/CD Prerequisites

Two repository-level GitHub secrets provide Vault access (set once, shared by every workflow — independent of team size):

| Name              | Value               |
| ----------------- | ------------------- |
| `VAULT_ROLE_ID`   | AppRole `role_id`   |
| `VAULT_SECRET_ID` | AppRole `secret_id` |

Beyond that, each developer who wants PR auto-deploy to their personal workspace seeds their **own** Vault path (self-service, see below). Without one, Studio deploys with their io/www GitHub secrets to their io/www workspace.

## Seed your Vault secrets

Your personal workspace secrets live in Vault at `cloudtech_wcms/merch-at-scale/aio-studio/<gh_user_id>` (the path is lowercased and matches your GitHub username / personal workspace name). Seed it with the contents of your local `.env` and `.aio` files:

| Field | Value                              |
| ----- | ---------------------------------- |
| `env` | contents of your local `.env` file |
| `aio` | contents of your local `.aio` file |

The workspace **namespace** is read from the `.env` blob (`AIO_runtime_namespace`) at deploy time, so it does **not** need its own field.

The field names are `env` and `aio` — **no leading dot**. The dot-prefixed filenames (`.env`, `.aio`) are produced by CI when it writes the files at deploy time; the Vault field name is just an identifier.

`odin_bucket` is **not** part of a developer path — PR deploys always use the shared QA `odin_bucket` from `cloudtech_wcms/merch-at-scale/aio-studio/qa`. Likewise, the shared service credentials (`aos_url`, `aos_api_key`, `ost_write_api_key`, `ai_foundry_api_key`) live once in the shared `cloudtech_wcms/merch-at-scale/aio-studio/common` path (admin-managed) and are injected by CI — you don't seed them. `ai_foundry_api_key` authenticates the ai-chat action against Adobe AI Foundry; the matching endpoint and model ids are not secrets and are set in the deploy workflow.

Using the Vault CLI (after `export VAULT_ADDR=https://vault-amer.adobe.net` or `export VAULT_ADDR=https://vault-emea.adobe.net` and logging in):

```bash
vault kv put cloudtech_wcms/merch-at-scale/aio-studio/<gh_user_id> \
  env=@.env \
  aio=@.aio
```

Once seeded, opening a PR against `io/studio` deploys to your personal workspace.

### Bot PR authors

`.github/workflows/resolve-aio-identity.yaml` resolves every PR author to the credentials their deploy uses. A GitHub App login carries a `[bot]` suffix (`pinatacode[bot]`) that is not legal in a GitHub secret name, so its `AIO_WWW_ENV_<login>` can never resolve. Bots on the resolver's allowlist deploy `io/www` to the shared **QA** namespace instead. QA is safe to share because no other workflow deploys to it, unlike `STAGE`, which `io-merge.yaml` owns for `main`. Other GitHub Apps get no IO deploy. Every other author still needs their own secrets, and fails the check without them.

`io/studio` has **no** QA mapping. Its credentials come from Vault, and the `qa` path holds only `odin_bucket`, no `env`/`aio`. The resolver only strips a trailing `[bot]` to produce a legal path segment, so `pinatacode[bot]` reads `cloudtech_wcms/merch-at-scale/aio-studio/pinatacode`, seeded exactly like a developer path above.

## How the `vault-secrets` action works

CI fetches secrets through the reusable composite action `.github/actions/vault-secrets`, which wraps [`hashicorp/vault-action`](https://github.com/hashicorp/vault-action) (AppRole auth, KV v2, mount `cloudtech_wcms`, `https://vault-amer.adobe.net`). It reads one Vault path and exposes each field in one of two ways, depending on how you request it.

### Inputs

| Input               | Description                                                                   |
| ------------------- | ----------------------------------------------------------------------------- |
| `role-id`           | AppRole `role_id` (from the `VAULT_ROLE_ID` GH secret)                        |
| `secret-id`         | AppRole `secret_id` (from the `VAULT_SECRET_ID` GH secret)                    |
| `path`              | Secret path relative to the `cloudtech_wcms` mount (lowercased before lookup) |
| `file-fields`       | Comma-separated `field=filename` pairs — written verbatim as files            |
| `env-fields`        | Comma-separated field names — exported as environment variables               |
| `working-directory` | Directory the `file-fields` files are written to (default: repo root)         |

At least one of `file-fields` / `env-fields` must be provided.

### How secrets are exposed

- **`file-fields`** → **files.** Each `field=filename` writes that field's value verbatim to `working-directory/filename`. Used for whole-file blobs (`env=.env,aio=.aio` recreates the `.env` and `.aio` files `aio app deploy` expects). Writing blobs to files avoids multi-line-env masking pitfalls.
- **`env-fields`** → **environment variables.** Each field is exported to `$GITHUB_ENV` as a **masked** variable named after the field, **UPPERCASED**: `odin_bucket` → `$ODIN_BUCKET`, `aos_url` → `$AOS_URL`. Used for scalar values. These are available to **every subsequent step in the same job**. Because they are masked, they cannot be reliably passed to a _different_ job via job outputs (GitHub empties masked outputs) — derive such values from a non-masked source instead (see the namespace note below).

All fetched values — and the Vault token — are masked in the workflow logs.

### Example

```yaml
- uses: ./.github/actions/vault-secrets
  with:
      role-id: ${{ secrets.VAULT_ROLE_ID }}
      secret-id: ${{ secrets.VAULT_SECRET_ID }}
      path: merch-at-scale/aio-studio/<path>
      file-fields: env=.env,aio=.aio # → io/studio/.env and io/studio/.aio
      env-fields: odin_bucket # → $ODIN_BUCKET
      working-directory: io/studio
```

### Notes

- **Same job only.** The files and env vars live on that job's runner and do not cross to other jobs. The separate health-check job gets the `namespace` it needs via a job **output**: the deploy job reads `AIO_runtime_namespace` from the deployed `.env` and emits it. It deliberately does **not** fetch `namespace` as a masked Vault field, because GitHub empties job outputs whose value is a masked secret.
- **Precedence over `.env`.** Env vars exported here win over values in the `.env` file — `aio`'s dotenv loader does not override variables already set in the environment. This is how CI forces the QA `odin_bucket` (→ `ODIN_ENDPOINT`) and the shared AOS/OST credentials regardless of what a developer put in their `.env`.
- The deploy job calls the action **three times**: workspace creds (`env`/`aio` files) from the workspace path, `odin_bucket` from the environment path (QA for PRs, stage/prod on merge), and the AOS/OST creds from the shared `common` path.
- After core deployment, it separately fetches the AI key and deploys AI actions. Missing AI secrets or an AI deployment failure produce a warning without blocking core Studio. Set the reusable workflow's `deploy_ai` input to `false` to skip that rollout; this does not remove previously deployed AI actions.

## Local Dev

- `aio app dev` to start your local Dev server
- App will run on `localhost:9080` by default
- open https://localhost:9080/api/v1/web/MerchAtScale/health-check

## Test & Coverage

- Run `aio app test` to run unit tests for ui and actions

## Deploy & Cleanup

From `io/studio`, use `node scripts/deploy-actions.mjs core` for existing Studio services or `node scripts/deploy-actions.mjs assistant` for AI actions. The groups are derived from the manifest and preserve existing action URLs. The normal workspace credentials are required for both groups.

Do not deploy all actions at the same time - this increases risks, provide -a <action-name> to specify what you are deploying.

- `aio app test && aio app deploy -a ost-products-read` to test and deploy an action to Runtime and static files to CDN
- `aio app undeploy` to undeploy the app

If you need to force re-deploy:

- `aio app deploy --force-deploy --no-publish`
  To deploy specific action
- `aio app deploy --force-deploy -a ost-products-read`

After deploying history actions, run `node scripts/history-migration.mjs --apply --namespace <configured-runtime-namespace>` from `io/studio` to retire legacy cleanup and migrate entries.

## Config

### `.env`

You can generate this file using the command `aio app use`. Be aware that it would remove all custom env vars, you will need to re-add them — see `env_template` for the complete annotated list of variables the I/O runtime actions require.

```bash
# This file must **not** be committed to source control

## please provide your Adobe I/O Runtime credentials
# AIO_RUNTIME_AUTH=
# AIO_RUNTIME_NAMESPACE=
```

### `app.config.yaml`

Main configuration file that defines an application's implementation.
