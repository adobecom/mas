import Store from '../store.js';
import { BULK_EDIT_PROJECTS_FOLDER, BULK_EDIT_PROJECT_MODEL_ID, BULK_PUBLISH_STATUS, ROOT_PATH } from '../constants.js';
import { Fragment } from '../aem/fragment.js';
import { FragmentStore } from '../reactivity/fragment-store.js';
import { normalizeKey } from '../utils.js';
import { getSearchSurface, loadProjectList, mergePendingProjects } from '../common/utils/project-list-utils.js';
import { publishBulk, saveSnapshotAction } from '../bulk-publish/bulk-publish-client.js';
import { buildProjectPayload, buildItemsMetadata, itemTypeFromFragment } from '../bulk-publish/bulk-publish-utils.js';

const PROJECT_TITLE_PATTERN = /^\S.*-(MWPW|DOTCOM)-\d+$/;

function bulkEditConnection() {
    const ioBaseUrl = document.querySelector('meta[name="io-base-url"]')?.content;
    const token = sessionStorage.getItem('masAccessToken') ?? window.adobeIMS?.getAccessToken()?.token;
    if (!ioBaseUrl) throw new Error('Studio IO base URL is not configured.');
    if (!token) throw new Error('An IMS access token is required for bulk editing.');
    return {
        ioBaseUrl,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'x-gw-ims-org-id': '3B962FB55F5F922E0A495C88',
        },
    };
}

async function readBulkEditResponse(response, operation = 'Bulk Find') {
    if (!response.ok) throw new Error(`${operation} request failed: ${response.status} ${await response.text()}`);
    return response.json();
}

async function pollBulkEditJob(endpoint, jobId, signal, operation) {
    for (let poll = 0; poll < 3600; poll++) {
        signal.throwIfAborted();
        const progress = await readBulkEditResponse(
            await fetch(`${endpoint}?jobId=${encodeURIComponent(jobId)}`, {
                headers: bulkEditConnection().headers,
                signal,
            }),
            operation,
        );
        if (progress.status === 'FAILED' || progress.status === 'CANCELLED') {
            throw new Error(progress.error || `${operation} job ${progress.status.toLowerCase()}.`);
        }
        if (progress.done && progress.exportReady) {
            if (!progress.exports?.json) throw new Error(`${operation} did not return a JSON export URL.`);
            const result = await readBulkEditResponse(await fetch(progress.exports.json, { signal }), operation);
            if (!Array.isArray(result.items)) throw new Error(`${operation} returned an invalid results export.`);
            return result;
        }
        await waitForBulkEditPoll(signal);
    }
    throw new Error(`${operation} did not finish within one hour. Please retry.`);
}

function csvValue(value) {
    let text = String(value ?? '');
    if (/^['=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Creates a fresh, exact-scope Find job and uploads only the selected fragments' editable match rows. */
export async function prepareBulkEditReplacement(
    { findText, replaceText, searchFields, matchCase, selectedFragments },
    signal,
) {
    signal.throwIfAborted();
    if (!findText.trim() || !replaceText || replaceText === findText.trim()) {
        throw new Error('Enter different, nonempty Find and Replace terms before applying.');
    }
    const scopes = searchFields.filter((field) => field !== 'tags');
    const selection = [...selectedFragments.values()];
    if (!selection.length || !scopes.length) throw new Error('Select fragments and at least one editable Search in field.');
    const surfaces = new Set(selection.map(({ path }) => path.split('/')[4]));
    if (surfaces.size !== 1) throw new Error('Selected fragments must belong to the same surface.');
    const locale = [...new Set(selection.map(({ path }) => path.split('/')[5]))];
    const { ioBaseUrl, headers } = bulkEditConnection();
    const endpoint = `${ioBaseUrl}/bulk-edit-find`;
    const job = await readBulkEditResponse(
        await fetch(endpoint, {
            method: 'POST',
            headers,
            signal,
            body: JSON.stringify({
                surface: [...surfaces][0],
                locale,
                find: findText.trim(),
                replace: replaceText,
                searchIn: scopes,
                matchCase,
                forceRefresh: true,
            }),
        }),
    );
    if (!job.jobId) throw new Error('Bulk Find did not return a job ID.');
    const result = await pollBulkEditJob(endpoint, job.jobId, signal, 'Bulk Find');
    const ids = new Set(selectedFragments.keys());
    const rows = [];
    const fragmentIds = new Set();
    const pattern = new RegExp(findText.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi');
    for (const fragment of result.items) {
        if (!ids.has(fragment.id)) continue;
        if (!fragment.etag || fragment.path !== selectedFragments.get(fragment.id).path) {
            throw new Error('Bulk Find returned an unverified fragment identity or ETag. Nothing was replaced.');
        }
        for (const match of fragment.matches ?? []) {
            if (match.field === 'tags') continue;
            if (match.value.replace(pattern, () => replaceText) === match.value) continue;
            rows.push(
                [fragment.id, fragment.path, fragment.locale, match.field, match.value, fragment.etag, fragment.status]
                    .map(csvValue)
                    .join(','),
            );
            fragmentIds.add(fragment.id);
        }
    }
    if (!rows.length) throw new Error('No editable matches remain in the selected fragments. Nothing was replaced.');
    await readBulkEditResponse(
        await fetch(`${endpoint}?jobId=${encodeURIComponent(job.jobId)}`, {
            method: 'POST',
            headers: { ...bulkEditConnection().headers, 'Content-Type': 'text/csv' },
            signal,
            body: `fragment_id,path,locale,field,find,etag,status\n${rows.join('\n')}\n`,
        }),
        'Bulk Find selection upload',
    );
    return { findJobId: job.jobId, fragmentIds: [...fragmentIds] };
}

/** Starts a real authored-content replacement; this never publishes the fragments. */
export async function startBulkEditReplacement(findJobId, signal) {
    const { url, init } = buildBulkEditReplaceRequest(findJobId, { dryRun: false });
    const job = await readBulkEditResponse(await fetch(url, { ...init, signal }), 'Bulk Replace');
    if (!job.jobId) throw new Error('Bulk Replace did not return a job ID.');
    return job.jobId;
}

/** Reads the completed replacement report without sending IMS credentials to its presigned export. */
export async function readBulkEditReplacement(jobId, signal) {
    const { ioBaseUrl } = bulkEditConnection();
    return pollBulkEditJob(`${ioBaseUrl}/bulk-edit-replace`, jobId, signal, 'Bulk Replace');
}

/** Creates a standard Bulk Publish project so publication can be reverted through Bulk Publish. */
export async function createBulkEditPublishProject(project, selectedFragments, repository, signal) {
    signal.throwIfAborted();
    const fragments = [...selectedFragments.values()];
    const surfaces = new Set(fragments.map(({ path }) => path.split('/')[4]));
    if (!fragments.length || surfaces.size !== 1) throw new Error('Select fragments belonging to the same surface.');
    const payload = buildProjectPayload({
        title: project.get().getFieldValue('title'),
        parentPath: repository.getBulkPublishParentPath([...surfaces][0]),
        status: BULK_PUBLISH_STATUS.DRAFT,
        urls: '',
        fragments: fragments.map(({ path }) => path),
        locales: [],
        items: buildItemsMetadata(
            fragments.map((fragment) => ({ path: fragment.path, type: itemTypeFromFragment(fragment), status: 'valid' })),
        ),
    });
    const raw = await repository.createFragment(payload, false);
    if (!raw?.id) throw new Error('Could not create the Bulk Publish project. Nothing was published.');
    return new FragmentStore(new Fragment(raw));
}

/** Publishes the linked Bulk Publish project without expanding locales, cards, or variations. */
export async function publishBulkEditProject(project, repository, signal) {
    signal.throwIfAborted();
    const { ioBaseUrl, headers } = bulkEditConnection();
    const token = headers.Authorization.slice(7);
    const snapshot = await saveSnapshotAction({ ioBaseUrl, projectId: project.id, token });
    const entries = snapshot.entries.map((entry) => JSON.parse(entry));
    const paths = new Set(project.get().getFieldValues('fragments'));
    if (
        snapshot.lastError ||
        !paths.size ||
        entries.length !== paths.size ||
        new Set(entries.map(({ path }) => path)).size !== paths.size ||
        entries.some(({ path, versionId, wasPublished }) => !paths.has(path) || (wasPublished && !versionId))
    ) {
        throw new Error(snapshot.lastError || 'Bulk Publish did not record a complete revert snapshot. Nothing was published.');
    }
    signal.throwIfAborted();
    const accepted = await publishBulk({
        ioBaseUrl,
        projectId: project.id,
        token,
        includeCards: false,
        includeVariations: false,
    });
    if (!accepted?.accepted) throw new Error('Bulk Publish did not accept the project.');
    await readBulkEditPublication(project, repository, signal);
}

/** Verifies publication from persisted project status, including after leaving and reopening the editor. */
export async function readBulkEditPublication(project, repository, signal) {
    for (let poll = 0; poll < 150; poll++) {
        signal.throwIfAborted();
        await repository.refreshFragment(project, { skipPromoMerge: true, skipReferences: true });
        const status = project.get().getFieldValue('status');
        if (status === 'Published') return;
        if (status === 'Failed' || status === 'Partially published') {
            throw new Error(
                project.get().getFieldValue('lastError') || `Bulk Publish ${status.toLowerCase()}. Review the project report.`,
            );
        }
        await waitForBulkEditPoll(signal, Math.min(2000 * 1.5 ** poll, 30000));
    }
    throw new Error('Bulk Publish did not finish in time. Check the project status before retrying.');
}

/** Records existing versions, or current content for unversioned fragments, without creating AEM versions. */
export async function saveBulkEditFragmentVersions(selectedFragments, repository, signal) {
    const versions = new Map();
    for (const { id, path } of selectedFragments.values()) {
        signal.throwIfAborted();
        const { items } = await repository.aem.sites.cf.fragments.getVersions(id, { limit: 1, sort: 'created:desc' });
        signal.throwIfAborted();
        const versionId = items[0]?.id;
        if (versionId) {
            versions.set(id, { id, path, versionId });
            continue;
        }
        const fragment = await repository.aem.sites.cf.fragments.getById(id, { signal }, { references: null });
        signal.throwIfAborted();
        if (fragment.id !== id || fragment.path !== path || !fragment.fields) {
            throw new Error(`Fragment ${id} could not be verified for Undo. The project was not saved.`);
        }
        const { title, description, fields } = fragment;
        versions.set(id, { id, path, snapshot: structuredClone({ title, description, fields }) });
    }
    return versions;
}

/** Resolves only baselines recorded when this project was saved, never the latest history entry. */
export function getBulkEditUndoTargets(selectedFragments, fragmentVersions) {
    const targets = [];
    for (const { id, path } of selectedFragments.values()) {
        const version = fragmentVersions.get(id);
        if ((!version?.versionId && !version?.snapshot) || version.path !== path) {
            throw new Error(`Fragment ${id} has no version saved with this project. No fragments were restored.`);
        }
        targets.push({
            id,
            path,
            ...(version.versionId ? { versionId: version.versionId } : { snapshot: version.snapshot }),
            restored: false,
        });
    }
    return targets;
}

/** Restores a project-saved baseline using an existing version or the unversioned content snapshot. */
export async function restoreBulkEditFragment(target, repository, signal) {
    signal.throwIfAborted();
    const fragments = repository.aem.sites.cf.fragments;
    if (target.versionId) {
        await fragments.restoreVersion(target.id, target.versionId);
        return;
    }
    if (!target.snapshot) throw new Error(`Fragment ${target.id} has no saved Undo snapshot.`);
    const current = await fragments.getById(target.id, { signal }, { references: null });
    signal.throwIfAborted();
    if (current.path !== target.path || current.id !== target.id || !current.etag) {
        throw new Error(`Fragment ${target.id} could not be verified for Undo. Nothing was restored.`);
    }
    await fragments.save({ ...current, ...structuredClone(target.snapshot) }, { refetchEtag: false });
}

/** Reads fresh fragment metadata to identify edits after the completed Apply job. */
export async function getBulkEditModifiedFragments(selectedFragments, repository, appliedAt, controller) {
    const appliedTime = Date.parse(appliedAt);
    if (Number.isNaN(appliedTime)) throw new Error('The Apply completion date is unavailable. Changes cannot be checked.');
    const modifiedFragments = [];
    for (const { id } of selectedFragments.values()) {
        controller.signal.throwIfAborted();
        const fragment = await repository.aem.sites.cf.fragments.getById(id, controller, { references: null });
        controller.signal.throwIfAborted();
        const modifiedTime = Date.parse(fragment.modified?.at);
        if (Number.isNaN(modifiedTime)) {
            throw new Error(`The modified date for fragment ${id} is unavailable. Changes cannot be checked.`);
        }
        if (modifiedTime > appliedTime) modifiedFragments.push(fragment);
    }
    return modifiedFragments;
}

function waitForBulkEditPoll(signal, delay = 1000) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer);
            reject(signal.reason);
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, delay);
        signal.addEventListener('abort', abort, { once: true });
    });
}

/** Starts a read-only Bulk Find job and yields local pages from its completed JSON export. */
export async function* searchBulkEditFragmentPages({ query, replace, locale, surface, tags, status }, limit, controller) {
    const { signal } = controller;
    signal.throwIfAborted();
    const { ioBaseUrl, headers } = bulkEditConnection();
    const endpoint = `${ioBaseUrl}/bulk-edit-find`;
    const job = await readBulkEditResponse(
        await fetch(endpoint, {
            method: 'POST',
            headers,
            signal,
            body: JSON.stringify({
                surface,
                find: query,
                replace: replace || query,
                searchIn: '*',
                matchCase: false,
                locale: [locale],
                ...(tags?.length ? { tags } : {}),
                ...(status?.length ? { status } : {}),
            }),
        }),
    );
    if (!job.jobId) throw new Error('Bulk Find did not return a job ID.');
    const result = await pollBulkEditJob(endpoint, job.jobId, signal, 'Bulk Find');
    for (let start = 0; start < result.items.length; start += limit) {
        signal.throwIfAborted();
        yield result.items.slice(start, start + limit).map((item) => {
            const fragment = { ...item };
            // Studio's Fragment derives locale from path via a getter-only property.
            delete fragment.locale;
            return fragment;
        });
    }
}

/**
 * Prepares, but does not send, a replacement request for a completed backend Find job.
 * Uses Studio's environment-resolved IO URL and IMS credentials, defaulting to a dry run.
 * @param {string} findJobId completed backend Find job ID, not a Studio project ID
 * @param {{ dryRun?: boolean }} [options] set dryRun to false only for an intentional live replacement
 * @returns {{ url: string, init: RequestInit }} URL and options for fetch
 */
export function buildBulkEditReplaceRequest(findJobId, { dryRun = true } = {}) {
    if (!findJobId) throw new Error('A completed backend Find job ID is required.');
    const { ioBaseUrl, headers } = bulkEditConnection();

    return {
        url: `${ioBaseUrl}/bulk-edit-replace`,
        init: {
            method: 'POST',
            headers,
            body: JSON.stringify({ findJobId, dryRun }),
        },
    };
}

export function isValidBulkEditProjectTitle(title) {
    return PROJECT_TITLE_PATTERN.test(title ?? '');
}

export function isBulkEditProjectTitleTaken(title, projectId) {
    const key = normalizeKey(title);
    return Store.bulkEditProjects.list.data.get().some((store) => {
        const project = store.get();
        return project.id !== projectId && normalizeKey(project.getFieldValue('title') ?? '') === key;
    });
}

export function getBulkEditProjectsPath() {
    return `${ROOT_PATH}/${BULK_EDIT_PROJECTS_FOLDER}/${getSearchSurface(Store.search.get()?.path)}`;
}

/** Serializes editor configuration using the existing bulk-edit project model. */
export function buildBulkEditConfigurationFields({
    findText,
    replaceText,
    searchFields,
    matchCase,
    resultFilters,
    selectedFragments,
    fragmentVersions,
    execution,
}) {
    const selection = [...selectedFragments.values()].map(({ id, path }) => ({ id, path }));
    const versions = selection.flatMap(({ id, path }) => {
        const version = fragmentVersions?.get(id);
        return version?.path === path ? [version] : [];
    });
    return [
        { name: 'searchTerm', type: 'text', values: [findText] },
        { name: 'replaceTerm', type: 'text', values: [replaceText] },
        { name: 'fieldNames', type: 'text', multiple: true, values: [...searchFields] },
        { name: 'fragments', type: 'content-fragment', multiple: true, values: selection.map(({ path }) => path) },
        // Selection stores identities; Undo baselines are persisted separately below.
        {
            name: 'items',
            type: 'text',
            values: [
                JSON.stringify({
                    matchCase,
                    resultFilters,
                    selection,
                    ...(versions.length ? { fragmentVersions: versions } : {}),
                    ...(execution ? { execution } : {}),
                }),
            ],
        },
    ];
}

/** Builds a draft project, optionally including its editor configuration. */
export function buildBulkEditProjectPayload({ title, status, configurationFields = [] }) {
    return {
        title,
        name: normalizeKey(title),
        modelId: BULK_EDIT_PROJECT_MODEL_ID,
        parentPath: getBulkEditProjectsPath(),
        fields: [
            { name: 'title', type: 'text', values: [title] },
            { name: 'status', type: 'text', values: [status] },
            ...configurationFields,
        ],
    };
}

export function loadBulkEditProjects(repository, abortController) {
    const path = getBulkEditProjectsPath();
    return loadProjectList(repository, {
        path,
        list: Store.bulkEditProjects.list,
        abortController,
        errorMessage: 'Could not load bulk edit projects.',
        transform: (projects) => mergePendingProjects(Store.bulkEditProjects.list.data, projects, path),
    });
}
