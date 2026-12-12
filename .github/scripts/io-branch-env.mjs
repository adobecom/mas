#!/usr/bin/env node
// Per-branch I/O Runtime environments: every branch deploys its own copy of a package,
// `<Package>-<slug(branch)>`, into the author's workspace, so branches never overwrite each other.
//
//   io-branch-env.mjs slug <branch>            print the branch's package suffix
//   io-branch-env.mjs prepare <branch>         rewrite ./app.config.yaml for the branch, print the slug
//   io-branch-env.mjs delete <Package> <branch> delete the branch's package
//   io-branch-env.mjs sweep <Package>          delete the stale branch packages of the workspace
//
// Run from the app folder (io/www, io/studio): Runtime credentials are read from ./.env.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MAX_SLUG = 60;
// Runtime lists at most 50 entities per request.
const PAGE = 50;

/** Lowercase, every run of characters outside [a-z0-9-] becomes one '-', at most 60 characters. */
export const slugify = (branch) =>
    branch
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .slice(0, MAX_SLUG)
        .replace(/^-|-$/g, '');

/**
 * Renames every package to `<name>-<slug(branch)>`, annotates its actions with the branch, and drops its triggers
 * and rules: those are namespace-wide, so each branch deploy would overwrite the workspace's alarms.
 * Annotations, unlike parameters, read back unencrypted: they tell the sweep and the slug check whose package it is.
 */
export function branchConfig(config, branch) {
    const manifest = config.application.runtimeManifest;
    const packages = Object.fromEntries(
        Object.entries(manifest.packages).map(([name, { triggers, rules, ...pkg }]) => [
            `${name}-${slugify(branch)}`,
            {
                ...pkg,
                actions: Object.fromEntries(
                    Object.entries(pkg.actions).map(([action, def]) => [
                        action,
                        { ...def, annotations: { ...def.annotations, branch } },
                    ]),
                ),
            },
        ]),
    );
    return { ...config, application: { ...config.application, runtimeManifest: { ...manifest, packages } } };
}

/** Matches the branch packages of `prefix` only, never `prefix` itself or a longer package name. */
export const branchPackagePattern = (prefix) => new RegExp(`^${prefix}-[a-z0-9-]+$`);

/**
 * Whether a branch env can go.
 * `branch` is the branch the package's actions are annotated with (null when unknown), `github` its state ({ exists, openPr }),
 * `updated` the last deploy. Packages deployed in the last hour are kept: their branch may be deploying right now.
 */
export function isStale({ updated, branch, github }, now) {
    if (now - updated < HOUR) return false;
    if (!branch) return now - updated > 30 * DAY;
    if (!github.exists) return true;
    return !github.openPr && now - updated > 14 * DAY;
}

function runtime() {
    process.loadEnvFile('.env');
    const { AIO_runtime_auth: auth, AIO_runtime_namespace: namespace } = process.env;
    if (!auth || !namespace) throw new Error('AIO_runtime_auth or AIO_runtime_namespace missing from .env');
    const host = process.env.AIO_runtime_apihost || 'https://adobeioruntime.net';
    const headers = { Authorization: `Basic ${Buffer.from(auth).toString('base64')}` };
    const api = async (path, method = 'GET') => {
        const response = await fetch(`${host}/api/v1/namespaces/_/${path}`, { method, headers });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
        return response.json();
    };
    // The branch branchConfig annotated the package's actions with.
    const owner = async (pkg) =>
        (await api(`packages/${pkg}`))?.actions
            ?.flatMap((action) => action.annotations ?? [])
            .find(({ key }) => key === 'branch')?.value;
    return { api, owner, namespace };
}

function github() {
    const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
    if (!token || !repo) throw new Error('GITHUB_TOKEN or GITHUB_REPOSITORY missing');
    const get = async (path) => {
        const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
        });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`GET ${path}: ${response.status}`);
        return response.json();
    };
    return async (branch) => {
        if (!(await get(`branches/${encodeURIComponent(branch)}`))) return { exists: false };
        const pulls = await get(`pulls?state=open&head=${repo.split('/')[0]}:${encodeURIComponent(branch)}`);
        return { exists: true, openPr: pulls.length > 0 };
    };
}

async function deletePackage({ api }, name) {
    const pkg = await api(`packages/${name}`);
    if (!pkg) return false;
    await Promise.all(pkg.actions.map((action) => api(`actions/${name}/${action.name}`, 'DELETE')));
    await api(`packages/${name}`, 'DELETE');
    return true;
}

async function listPackages({ api }) {
    const all = [];
    for (let skip = 0; ; skip += PAGE) {
        const page = await api(`packages?limit=${PAGE}&skip=${skip}`);
        all.push(...page);
        if (page.length < PAGE) return all;
    }
}

async function prepare(branch) {
    const slug = slugify(branch);
    if (!slug) throw new Error(`branch '${branch}' has no usable characters for a package name`);
    // Resolved from the app folder, the only one with installed dependencies in the io/studio deploy.
    const yaml = createRequire(join(process.cwd(), 'package.json'))('js-yaml');
    const config = branchConfig(yaml.load(readFileSync('app.config.yaml', 'utf8')), branch);
    const rt = runtime();
    for (const name of Object.keys(config.application.runtimeManifest.packages)) {
        const owner = await rt.owner(name);
        if (owner && owner !== branch)
            throw new Error(`${rt.namespace}/${name} belongs to branch '${owner}', rename '${branch}'`);
    }
    writeFileSync('app.config.yaml', yaml.dump(config, { lineWidth: -1 }));
    return slug;
}

async function sweep(prefix) {
    const rt = runtime();
    const branchState = github();
    const pattern = branchPackagePattern(prefix);
    const now = Date.now();
    for (const { name, updated } of await listPackages(rt)) {
        if (!pattern.test(name)) continue;
        const branch = await rt.owner(name);
        const env = { updated, branch, github: branch && (await branchState(branch)) };
        if (isStale(env, now) && (await deletePackage(rt, name)))
            console.log(`deleted ${rt.namespace}/${name} (${branch ?? 'unknown branch'})`);
    }
}

async function main([command, ...args]) {
    if (command === 'slug') return console.log(slugify(args[0] ?? ''));
    if (command === 'prepare') return console.log(await prepare(args[0]));
    if (command === 'delete') {
        const slug = slugify(args[1] ?? '');
        if (!slug) throw new Error(`branch '${args[1]}' has no usable characters for a package name`);
        const rt = runtime();
        const name = `${args[0]}-${slug}`;
        return console.log((await deletePackage(rt, name)) ? `deleted ${rt.namespace}/${name}` : `no ${rt.namespace}/${name}`);
    }
    if (command === 'sweep') return sweep(args[0]);
    throw new Error(`usage: io-branch-env.mjs slug <branch> | prepare <branch> | delete <Package> <branch> | sweep <Package>`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main(process.argv.slice(2)).catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
