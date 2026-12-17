// One Adobe Developer Console workspace per IO change, in both IO projects (MerchAtScale for io/www, masStudio for
// io/studio), named after the branch: MWPW-12345 deploys to `mwpw12345`. CI creates it for PRs labeled
// `io-workspace`, deploys there and deletes it when the change is done (MWPW-219528).
//
// A workspace belongs to the branch its info actions report. One reporting another branch is never reused or deleted:
// two branches can share a name (mwpw-218561-1 and mwpw-21856-11). Deleting needs that proof that CI made it, per
// project: a workspace without a namespace, an info action or a branch in it may have been made by hand, so it is kept.
//
// Usage (AIO_CONSOLE_IMS_CLIENT_ID and AIO_CONSOLE_IMS_CLIENT_SECRET set):
//   node .github/scripts/io-workspace.mjs use <branch> <www|studio> <file>   create or reuse, write the project's config
//   node .github/scripts/io-workspace.mjs delete <branch>
//   node .github/scripts/io-workspace.mjs cleanup                             delete idle workspaces (GITHUB_TOKEN)
//   node .github/scripts/io-workspace.mjs comment <branch> <pr>               post the test URLs (GITHUB_TOKEN only)

import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ORG = '14257';
export const PROJECTS = {
    www: { id: '4566206088345320965', package: 'MerchAtScale' },
    studio: { id: '4566206088345345736', package: 'MerchAtScaleStudio' },
};
export const MARKER = '<!-- io-workspace -->';
export const IDLE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
// shortcut: a fixed wait, Console has no ready signal we know of. Upgrade if deploys to a new workspace still fail.
const READY_MS = 90_000;
const IMS_URL = 'https://ims-na1.adobelogin.com/ims/token/v3';
const IMS_SCOPE =
    'AdobeID,openid,read_organizations,additional_info.projectedProductContext,additional_info.roles,adobeio_api,read_client_secret,manage_client_secrets';

export const slug = (branch) =>
    branch
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 40);

// Only change workspaces: never Production, Stage, QA or a personal one. 40 is studio.html's `io.studio.env` limit.
export const isChangeWorkspace = (name) => /^mwpw[0-9][a-z0-9]{0,35}$/.test(name);

export function assertChangeWorkspace(name) {
    if (!isChangeWorkspace(name)) throw new Error(`"${name}" is not a change workspace name (mwpw<digits...>)`);
}

// `state` maps each project to null (no workspace) or { id, namespace, info }, info being the info action's body.
const present = (state) => Object.keys(PROJECTS).filter((project) => state[project]);
const deployedBranches = (state) => [...new Set(present(state).map((project) => state[project].info?.branch))].filter(Boolean);

export function ownerConflict(branch, state) {
    const other = deployedBranches(state).find((deployed) => deployed !== branch);
    return other ? `workspace ${slug(branch)} is deployed from branch ${other}, not ${branch}` : null;
}

export function createPlan(branch, state) {
    const refuse = ownerConflict(branch, state);
    return refuse ? { refuse } : { create: Object.keys(PROJECTS).filter((project) => !state[project]) };
}

// One entry per project with a workspace: { project, remove: reason } or { project, keep: reason }. `ended(branch)`
// returns why that branch's change is done, or null.
export function deletePlan(name, state, ended) {
    return present(state).map((project) => {
        const branch = state[project].info?.branch;
        if (!branch) return { project, keep: 'owner unknown' };
        const reason = slug(branch) === name && ended(branch);
        return reason ? { project, remove: reason } : { project, keep: `deployed from ${branch}` };
    });
}

// `prs` are open PRs from the GitHub API. Returns why the branch's change is done, or null.
export function idleReason({ branch, prs, now }) {
    const latest = prs
        .filter((pr) => pr.head.ref === branch)
        .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
    if (!latest) return `no open PR for ${branch}`;
    const days = Math.floor((now - Date.parse(latest.updated_at)) / DAY_MS);
    return days >= IDLE_DAYS ? `PR #${latest.number} idle for ${days} days` : null;
}

export function commentBody(name) {
    return [
        MARKER,
        `This PR deploys its IO changes to the Developer Console workspace \`${name}\`, not to your personal one.`,
        '',
        `- io/www: add \`?mas-io-url=${name}\` to a page with merch cards.`,
        `- Studio: add \`?io.studio.env=${name}\` to the Studio URL.`,
        '',
        `Only the projects this PR changes are deployed there. The workspace is deleted when the PR closes or after ${IDLE_DAYS} days without activity.`,
    ].join('\n');
}

// `effects`: list(project) -> [{ id, name }], namespace(project, id), info(project, namespace) -> body | null,
// create(project, name), createNamespace(project, id), remove(project, id).
export async function inspect(effects, name) {
    const state = {};
    for (const project of Object.keys(PROJECTS)) {
        const ws = (await effects.list(project)).find((candidate) => candidate.name === name);
        if (!ws) {
            state[project] = null;
            continue;
        }
        const namespace = await effects.namespace(project, ws.id);
        state[project] = { id: ws.id, namespace, info: namespace ? await effects.info(project, namespace) : null };
    }
    return state;
}

async function removeEnded(effects, name, state, ended) {
    const lines = [];
    for (const { project, remove, keep } of deletePlan(name, state, ended)) {
        if (keep) {
            lines.push(`kept, ${keep}: ${name} ${project}`);
            continue;
        }
        assertChangeWorkspace(name);
        await effects.remove(project, state[project].id);
        lines.push(`deleted, ${remove}: ${name} ${project}`);
    }
    return lines;
}

// shortcut: io/www and Studio deploys of one PR can race on the first create. The losing run fails, a re-run reuses it.
export async function ensureWorkspace(effects, branch) {
    const name = slug(branch);
    assertChangeWorkspace(name);
    const plan = createPlan(branch, await inspect(effects, name));
    if (plan.refuse) throw new Error(`Refusing to deploy: ${plan.refuse}`);
    for (const project of plan.create) await effects.create(project, name);
    const state = await inspect(effects, name);
    const withoutNamespace = Object.keys(PROJECTS).filter((project) => !state[project].namespace);
    for (const project of withoutNamespace) await effects.createNamespace(project, state[project].id);
    return { name, state, created: plan.create.length + withoutNamespace.length > 0 };
}

export async function deleteWorkspace(effects, branch) {
    const name = slug(branch);
    if (!isChangeWorkspace(name)) return [`${branch}: not a change branch, nothing to delete`];
    const state = await inspect(effects, name);
    const lines = await removeEnded(effects, name, state, (deployed) => deployed === branch && `${branch} is done`);
    return lines.length ? lines : [`no workspace: ${name}`];
}

export async function cleanupIdle(effects, { prs, now }) {
    const names = new Set();
    for (const project of Object.keys(PROJECTS)) {
        for (const ws of await effects.list(project)) if (isChangeWorkspace(ws.name)) names.add(ws.name);
    }
    const lines = [];
    let failed = false;
    for (const name of [...names].sort()) {
        try {
            const state = await inspect(effects, name);
            lines.push(...(await removeEnded(effects, name, state, (branch) => idleReason({ branch, prs, now }))));
        } catch (error) {
            lines.push(`error: ${name}: ${error.message}`);
            failed = true;
        }
    }
    return { lines, failed };
}

async function imsToken() {
    const { AIO_CONSOLE_IMS_CLIENT_ID: clientId, AIO_CONSOLE_IMS_CLIENT_SECRET: clientSecret } = process.env;
    if (!clientId || !clientSecret) throw new Error('AIO_CONSOLE_IMS_CLIENT_ID and AIO_CONSOLE_IMS_CLIENT_SECRET are required');
    const body = new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        scope: IMS_SCOPE,
    });
    const response = await fetch(IMS_URL, { method: 'POST', body });
    if (!response.ok) throw new Error(`IMS token request failed: HTTP ${response.status}`);
    return { token: (await response.json()).access_token, clientId };
}

async function fetchInfo(project, namespace) {
    const url = `https://${namespace}.adobeioruntime.net/api/v1/web/${PROJECTS[project].package}/info`;
    const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
}

// aio-lib-console comes with @adobe/aio-cli, a devDependency of io/studio.
async function consoleEffects() {
    const { init } = createRequire(new URL('../../io/studio/package.json', import.meta.url))('@adobe/aio-lib-console');
    const { token, clientId } = await imsToken();
    const client = await init(token, clientId);
    const id = (project) => PROJECTS[project].id;
    return {
        list: async (project) => (await client.getWorkspacesForProject(ORG, id(project))).body,
        namespace: async (project, ws) => (await client.getWorkspace(ORG, id(project), ws)).body.runtime_namespace,
        info: fetchInfo,
        create: (project, name) => client.createWorkspace(ORG, id(project), { name, title: name }),
        createNamespace: (project, ws) => client.createRuntimeNamespace(ORG, id(project), ws),
        remove: (project, ws) => client.deleteWorkspace(ORG, id(project), ws),
        config: async (project, ws) => (await client.downloadWorkspaceJson(ORG, id(project), ws)).body,
    };
}

async function github(path, { method = 'GET', body } = {}) {
    const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' },
        body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${response.status}`);
    return response.json();
}

async function githubAll(path) {
    const items = [];
    for (let page = 1; ; page++) {
        const batch = await github(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
        items.push(...batch);
        if (batch.length < 100) return items;
    }
}

async function syncComment(pr, body) {
    const mine = (await githubAll(`issues/${pr}/comments`)).find(
        (comment) => comment.user.login === 'github-actions[bot]' && comment.body.startsWith(MARKER),
    );
    if (!mine) await github(`issues/${pr}/comments`, { method: 'POST', body: { body } });
    else if (mine.body !== body) await github(`issues/comments/${mine.id}`, { method: 'PATCH', body: { body } });
}

async function main([command, ...args]) {
    if (command === 'use') {
        const [branch, project, file] = args;
        if (!PROJECTS[project] || !file) throw new Error('usage: use <branch> <www|studio> <file>');
        const effects = await consoleEffects();
        const { name, state, created } = await ensureWorkspace(effects, branch);
        console.log(`${name}: ${created ? 'created' : 'reused'}`);
        if (created) await sleep(READY_MS);
        writeFileSync(file, JSON.stringify(await effects.config(project, state[project].id)));
    } else if (command === 'delete') {
        // Deleting any other branch needs no Console credentials.
        const [branch] = args;
        const effects = isChangeWorkspace(slug(branch)) ? await consoleEffects() : null;
        console.log((await deleteWorkspace(effects, branch)).join('\n'));
    } else if (command === 'cleanup') {
        const prs = await githubAll('pulls?state=open');
        const { lines, failed } = await cleanupIdle(await consoleEffects(), { prs, now: Date.now() });
        console.log(lines.join('\n'));
        if (failed) process.exitCode = 1;
    } else if (command === 'comment') {
        const [branch, pr] = args;
        await syncComment(pr, commentBody(slug(branch)));
    } else {
        throw new Error(`unknown command "${command}": use, delete, cleanup or comment`);
    }
}

const isDirectRun = process.argv[1] && basename(process.argv[1]) === basename(fileURLToPath(import.meta.url));
if (isDirectRun) {
    await main(process.argv.slice(2));
}
