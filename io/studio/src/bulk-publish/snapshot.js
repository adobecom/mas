const { Core } = require('@adobe/aio-sdk');
const { fetchOdin, processBatchWithConcurrency } = require('../common.js');
const { createVersion, restoreVersion, fetchVersionHistory } = require('../common/aem-version.js');
const { assertBulkPublishPaths, assertBulkPublishTargets, assertBulkPublishEntries } = require('./access.js');

const logger = Core.Logger('bulk-snapshot', { level: 'info' });
const FRAGMENT_CONCURRENCY = 5;
const STATUS_PUBLISHED = 'PUBLISHED';
const STATUS_MODIFIED = 'MODIFIED';

async function getFragmentByPath(odinEndpoint, fragmentPath, authToken) {
    const response = await fetchOdin(odinEndpoint, `/adobe/sites/cf/fragments?path=${fragmentPath}`, authToken, {
        ignoreErrors: [404],
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.items?.[0] ?? null;
}

async function getFragmentById(odinEndpoint, fragmentId, authToken) {
    const response = await fetchOdin(odinEndpoint, `/adobe/sites/cf/fragments/${encodeURIComponent(fragmentId)}`, authToken, {
        ignoreErrors: [404],
    });
    if (response.status === 404) throw new Error(`404 Not Found: fragment ${fragmentId}`);
    if (!response.ok) throw new Error(`Failed to get fragment: ${response.status} ${response.statusText}`);
    return response.json();
}

async function unpublishFragment(odinEndpoint, fragmentPath, authToken) {
    await fetchOdin(odinEndpoint, '/adobe/sites/cf/fragments/publish', authToken, {
        method: 'POST',
        contentType: 'application/json',
        body: JSON.stringify({
            paths: [fragmentPath],
            workflowModelId: '/var/workflow/models/scheduled_deactivation',
        }),
    });
}

function getReferencePaths(fragment, { includeCards = false, includeVariations = false } = {}) {
    const paths = [];
    for (const field of fragment.fields ?? []) {
        if (includeCards && (field.name === 'cards' || field.name === 'collections')) {
            paths.push(...(field.values ?? []));
        }
        if (includeVariations && field.name === 'variations') {
            paths.push(...(field.values ?? []));
        }
    }
    return paths;
}

function isTranslationVersion(version) {
    return version.createdBy === 'odin-cf-versioning-user' || (version.comment ?? '').startsWith('Pre-rollout snapshot');
}

async function findNonTranslationVersion(odinEndpoint, fragmentId, authToken) {
    const versions = await fetchVersionHistory(odinEndpoint, fragmentId, authToken, { request: fetchOdin });
    // Odin returns /versions newest-first; .find picks the most recent non-translation version.
    const found = versions.find((v) => !isTranslationVersion(v));
    return found?.id ?? null;
}

function serializeEntries(snapshot) {
    return Object.entries(snapshot.fragments).map(([fragmentId, entry]) =>
        JSON.stringify({
            fragmentId,
            path: entry.path,
            versionId: entry.versionId,
            wasPublished: entry.wasPublished,
            createdAt: snapshot.createdAt,
        }),
    );
}

function deserializeEntries(entries) {
    const parsed = entries.map((e) => JSON.parse(e));
    return {
        createdAt: parsed[0].createdAt,
        fragments: Object.fromEntries(
            parsed.map(({ fragmentId, path, versionId, wasPublished }) => [fragmentId, { path, versionId, wasPublished }]),
        ),
    };
}

async function createSnapshot({
    paths,
    projectId,
    projectTitle,
    odinEndpoint,
    authToken,
    includeCards = false,
    includeVariations = false,
    access,
}) {
    await assertBulkPublishTargets({ paths, odinEndpoint, authToken, access, includeCards, includeVariations });
    const timestamp = Date.now();
    const snapshotId = `snap-${projectId}-${timestamp}`;
    const visited = new Set(paths);

    logger.info(JSON.stringify({ event: 'snapshot-start', projectId, count: paths.length, includeCards, includeVariations }));

    async function snapshotOne(path, required) {
        try {
            const fragment = await getFragmentByPath(odinEndpoint, path, authToken);
            if (!fragment) {
                if (required) return { path, error: `Fragment not found at path: ${path}` };
                return null;
            }
            assertBulkPublishPaths([fragment.path], access);
            const wasPublished = fragment.status === STATUS_PUBLISHED || fragment.status === STATUS_MODIFIED;
            const versionId = await createVersion(
                odinEndpoint,
                fragment.id,
                `Pre-bulk-publish - ${projectTitle}`,
                snapshotId,
                authToken,
                { request: fetchOdin },
            );
            if (!versionId) {
                if (required) return { path, error: `Failed to create version for fragment: ${path}` };
                return null;
            }
            return {
                id: fragment.id,
                path: fragment.path,
                versionId,
                wasPublished,
                refPaths: getReferencePaths(fragment, { includeCards, includeVariations }),
            };
        } catch (err) {
            if (err.statusCode === 403) throw err;
            return { path, error: err.message };
        }
    }

    const allEntries = [];
    const allFailures = [];

    async function processBatch(batchPaths, required) {
        const results = await processBatchWithConcurrency(batchPaths, FRAGMENT_CONCURRENCY, (path) =>
            snapshotOne(path, required),
        );
        const failures = results.filter((r) => r?.error);
        allFailures.push(...failures);
        const valid = results.filter((r) => r && !r.error);
        allEntries.push(...valid.map(({ id, path, versionId, wasPublished }) => [id, { path, versionId, wasPublished }]));
        const newRefs = [
            ...new Set(valid.flatMap((r) => r.refPaths).filter((p) => p.startsWith('/content/dam/mas/') && !visited.has(p))),
        ];
        for (const p of newRefs) visited.add(p);
        if (newRefs.length > 0) {
            await processBatch(newRefs, false);
        }
    }

    await processBatch(paths, true);

    const snapshot = {
        id: snapshotId,
        createdAt: new Date(timestamp).toISOString(),
        fragments: Object.fromEntries(allEntries),
    };

    logger.info(
        JSON.stringify({ event: 'snapshot-complete', projectId, count: allEntries.length, failures: allFailures.length }),
    );
    return { entries: serializeEntries(snapshot), expandedPaths: Array.from(visited), failures: allFailures };
}

async function revertSnapshot({ entries, odinEndpoint, authToken, access }) {
    await assertBulkPublishEntries({ entries, odinEndpoint, authToken, access });
    const snapshot = deserializeEntries(entries);
    const fragmentEntries = Object.entries(snapshot.fragments);

    logger.info(JSON.stringify({ event: 'revert-start', count: fragmentEntries.length }));

    const results = await processBatchWithConcurrency(fragmentEntries, FRAGMENT_CONCURRENCY, async ([fragmentId, entry]) => {
        let fragment;
        try {
            fragment = await getFragmentById(odinEndpoint, fragmentId, authToken);
        } catch (err) {
            if (err?.message?.includes('404')) return { skipped: fragmentId };
            return { path: fragmentId, error: err.message };
        }
        try {
            assertBulkPublishPaths([fragment.path], access);
            // No prior non-translation version exists and the fragment was already published:
            // there is nothing to restore and nothing to unpublish, so skip rather than silently succeed.
            if (!entry.versionId && entry.wasPublished) return { skipped: fragmentId };
            if (entry.versionId) {
                await restoreVersion(
                    odinEndpoint,
                    encodeURIComponent(fragmentId),
                    encodeURIComponent(entry.versionId),
                    authToken,
                    { request: fetchOdin },
                );
            }
            if (!entry.wasPublished) {
                await unpublishFragment(odinEndpoint, fragment.path, authToken);
            }
            return null;
        } catch (err) {
            if (err.statusCode === 403) throw err;
            return { path: fragment.path, error: err.message };
        }
    });

    const failures = results.filter((r) => r?.error);
    const skipped = results.filter((r) => r?.skipped).map((r) => r.skipped);
    logger.info(JSON.stringify({ event: 'revert-complete', failures: failures.length, skipped: skipped.length }));

    return { failures, skipped };
}

async function recordSnapshot({ paths, odinEndpoint, authToken, access }) {
    await assertBulkPublishTargets({ paths, odinEndpoint, authToken, access });
    const timestamp = Date.now();
    const createdAt = new Date(timestamp).toISOString();

    logger.info(JSON.stringify({ event: 'record-snapshot-start', count: paths.length }));

    const results = await processBatchWithConcurrency(paths, FRAGMENT_CONCURRENCY, async (path) => {
        try {
            const fragment = await getFragmentByPath(odinEndpoint, path, authToken);
            if (!fragment) return { path, error: `Fragment not found at path: ${path}` };
            assertBulkPublishPaths([fragment.path], access);
            const wasPublished = fragment.status === STATUS_PUBLISHED || fragment.status === STATUS_MODIFIED;
            // versionId may be null for new cards that have never been published.
            // Record them with versionId: null so revert can unpublish them instead.
            const versionId = await findNonTranslationVersion(odinEndpoint, fragment.id, authToken);
            return [fragment.id, { path: fragment.path, versionId, wasPublished }];
        } catch (err) {
            if (err.statusCode === 403) throw err;
            return { path, error: err.message };
        }
    });

    const failures = results.filter((r) => r?.error);
    const pairs = results.filter((r) => Array.isArray(r));

    const snap = {
        createdAt,
        fragments: Object.fromEntries(pairs),
    };

    logger.info(JSON.stringify({ event: 'record-snapshot-complete', count: pairs.length, failures: failures.length }));
    return { entries: serializeEntries(snap), failures };
}

async function checkModifications({ entries, odinEndpoint, authToken, access }) {
    await assertBulkPublishEntries({ entries, odinEndpoint, authToken, access });
    const snapshot = deserializeEntries(entries);
    const snapshotTime = new Date(snapshot.createdAt).getTime();
    const fragmentEntries = Object.entries(snapshot.fragments);

    logger.info(JSON.stringify({ event: 'check-modifications-start', count: fragmentEntries.length }));

    const results = await processBatchWithConcurrency(fragmentEntries, FRAGMENT_CONCURRENCY, async ([fragmentId]) => {
        try {
            const fragment = await getFragmentById(odinEndpoint, fragmentId, authToken);
            assertBulkPublishPaths([fragment.path], access);
            const modifiedAt = fragment.modified?.at;
            const modified = modifiedAt ? new Date(modifiedAt).getTime() > snapshotTime : false;
            return { fragmentId, path: fragment.path, modified };
        } catch (error) {
            if (error.statusCode === 403) throw error;
            return { fragmentId, path: fragmentId, modified: null };
        }
    });

    logger.info(JSON.stringify({ event: 'check-modifications-complete', count: results.length }));
    return results.sort((a, b) => a.path.localeCompare(b.path));
}

module.exports = {
    createSnapshot,
    revertSnapshot,
    checkModifications,
    recordSnapshot,
};
