import { UserFriendlyError } from '../utils.js';
import { COLLECTION_MODEL_PATH } from '../constants.js';
import { storedValues } from './fragment.js';
import { isExplicitEmptyField } from '../../../io/www/src/fragment/utils/explicit-empty.js';
import Events from '../events.js';

const NETWORK_ERROR_MESSAGE = 'Network error';
const MAX_POLL_ATTEMPTS = 10;
const POLL_TIMEOUT = 250;
const MAX_NAME_ATTEMPTS = 10;
const COPY_WAIT_TIME = 1000;
const PUBLISH_BATCH_SIZE = 50;

const defaultSearchOptions = {
    sort: [{ on: 'created', order: 'ASC' }],
};

export function buildFragmentSavePayload({ title, description, fields }) {
    return {
        title,
        description,
        fields: fields.map((field) => {
            const type = field.type || 'text';
            const isReference = type === 'content-fragment' || type === 'content-reference';
            const values =
                field.multiple && isReference
                    ? (field.values || []).filter((value) => value != null && value !== '')
                    : storedValues(field.values || [], field.multiple === true, isExplicitEmptyField(field.name));
            return { ...field, type, values };
        }),
    };
}

const filterByTags = (tags) => (item) => {
    if (!tags.length) return true;
    if (!item.tags || !item.tags.length) return false;
    // Group tags by their root namespace
    const tagsByRoot = {};
    for (const tag of tags) {
        const rootNamespace = tag.split('/')[0];
        if (!tagsByRoot[rootNamespace]) {
            tagsByRoot[rootNamespace] = [];
        }
        tagsByRoot[rootNamespace].push(tag);
    }

    // For each root namespace:
    // - Apply OR logic within the same root (at least one tag from this root must match)
    // - Apply AND logic between different roots (must have at least one match from each root)
    for (const rootTags of Object.values(tagsByRoot)) {
        // Check if at least one tag from this root matches (OR logic)
        let hasMatchFromThisRoot = false;
        for (const tag of rootTags) {
            if (item.tags.some((itemTag) => itemTag.id === tag)) {
                hasMatchFromThisRoot = true;
                break;
            }
        }
        // If no match from this root, return false (AND logic between roots)
        if (!hasMatchFromThisRoot) {
            return false;
        }
    }
    // All root namespaces have at least one matching tag
    return true;
};

class AEM {
    #author;
    constructor(bucket, baseUrlOverride) {
        this.#author = Boolean(bucket);
        const baseUrl = baseUrlOverride || `https://${bucket}.adobeaemcloud.com`;
        this.bucket = bucket;
        this.baseUrl = baseUrl;
        const sitesUrl = `${baseUrl}/adobe/sites`;
        this.cfFragmentsUrl = `${sitesUrl}/cf/fragments`;
        this.cfSearchUrl = `${this.cfFragmentsUrl}/search`;
        this.cfPublishUrl = `${this.cfFragmentsUrl}/publish`;
        this.cfReferencedByUrl = `${this.cfFragmentsUrl}/referencedBy`;
        this.wcmcommandUrl = `${baseUrl}/bin/wcmcommand`;
        this.csrfTokenUrl = `${baseUrl}/libs/granite/csrf/token.json`;

        this.headers = {
            // IMS users might not have all the permissions, token in the sessionStorage is a temporary workaround
            Authorization: `Bearer ${sessionStorage.getItem('masAccessToken') ?? window.adobeid?.authorize?.()}`,
            pragma: 'no-cache',
            'cache-control': 'no-cache',
            'x-aem-affinity-type': 'api',
        };
    }

    wait(ms = 1000) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async getCsrfToken() {
        const response = await fetch(this.csrfTokenUrl, {
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw new Error(`Failed to get CSRF token: ${response.status} ${response.statusText}`);
        }
        const { token } = await response.json();
        return token;
    }

    /**
     * POST a FormData body to a path with a fresh CSRF token attached.
     * @param {string} path - Path appended to baseUrl
     * @param {FormData} formData
     * @returns {Promise<Response>}
     */
    async postFormWithCsrf(path, formData) {
        const csrfToken = await this.getCsrfToken();
        return fetch(`${this.baseUrl}${path}`, {
            method: 'POST',
            headers: {
                ...this.headers,
                'CSRF-Token': csrfToken,
            },
            body: formData,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
    }

    /**
     * Search for content fragments.
     * @param {Object} params - The search options
     * @param {string} [params.path] - The path to search in
     * @param {Array} [params.tags] - The tags
     * @param {Array} [params.modelIds] - The model ids
     * @param {string} [params.query] - The search query
     * @param {AbortController} abortController used for cancellation
     * @returns A generator function that fetches all the matching data using a cursor that is returned by the search API
     */
    async *searchFragment({ path, query = '', tags = [], modelIds = [], sort, status, createdBy }, limit, abortController) {
        const filter = {
            path,
        };
        if (query) {
            filter.fullText = {
                text: query,
                // For info about modes: https://adobe-sites.redoc.ly/tag/Search#operation/fragments/search!path=query/filter/fullText/queryMode&t=request
                queryMode: 'EDGES',
            };
        }
        const searchQuery = { ...defaultSearchOptions, filter };
        if (sort) {
            searchQuery.sort = sort;
        }
        if (tags.length > 0) {
            filter.tags = tags;
        }
        if (modelIds.length > 0) {
            filter.modelIds = modelIds;
        }
        const statusValues = Array.isArray(status) ? status.filter(Boolean) : status ? [status] : [];
        if (statusValues.length > 0) {
            filter.status = statusValues;
        }
        if (createdBy?.length > 0) {
            filter.created ??= {};
            filter.created.by = createdBy.reduce((acc, curr) => {
                acc.push(curr, curr.toUpperCase());
                return acc;
            }, []);
        }
        const params = {
            query: JSON.stringify(searchQuery),
        };

        if (limit) {
            params.limit = limit;
        }

        let cursor;
        while (true) {
            if (cursor) {
                params.cursor = cursor;
            }
            const searchParams = new URLSearchParams(params).toString();
            const response = await fetch(`${this.cfSearchUrl}?${searchParams}`, {
                headers: this.headers,
                signal: abortController?.signal,
            });

            if (!response.ok) {
                throw new Error(`Search failed: ${response.status} ${response.statusText}`);
            }
            let items;
            ({ items, cursor } = await response.json());
            if (tags.length > 0) {
                // filter items by tags
                items = items.filter(filterByTags(tags));
            }

            yield items;
            if (!cursor) break;
        }
    }

    /**
     * @param {Response} res
     * @returns Fragment json
     */
    async getFragment(res) {
        const etag = res.headers.get('Etag');
        const fragment = await res.json();
        fragment.etag = etag;
        return fragment;
    }

    /**
     * Get fragment by ID
     * @param {string} baseUrl the aem base url
     * @param {string} id fragment id
     * @param {Object} headers optional request headers
     * @param {AbortController} abortController used for cancellation
     * @returns {Promise<Object>} the raw fragment item
     */
    async getFragmentById(baseUrl, id, headers, abortController, { references = 'direct-hydrated' } = {}) {
        const refParam = references ? `?references=${references}` : '';
        const response = await fetch(`${baseUrl}/adobe/sites/cf/fragments/${id}${refParam}`, {
            headers,
            signal: abortController?.signal,
        });
        if (!response.ok) {
            throw new Error(`Failed to get fragment: ${response.status} ${response.statusText}`);
        }
        return await this.getFragment(response);
    }

    /**
     * Get fragment by path
     * @param {string} path fragment path
     * @param {Object} options query options
     * @param {string} options.references references query value
     * @returns {Promise<Object>} the raw fragment item
     */
    async getFragmentByPath(path, options = {}) {
        const headers = this.#author ? this.headers : {};
        const params = new URLSearchParams({ path });
        if (options.references) params.set('references', options.references);
        const response = await fetch(`${this.cfFragmentsUrl}?${params.toString()}`, {
            headers,
            signal: options.signal,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw Object.assign(new Error(`Failed to get fragment: ${response.status} ${response.statusText}`), {
                status: response.status,
            });
        }
        const { items } = await response.json();
        if (!items || items.length === 0) {
            throw Object.assign(new Error('Fragment not found'), { status: 404 });
        }
        return items[0];
    }

    /**
     * Save given fragment
     * @param {Object} fragment
     * @returns {Promise<Object>} the updated fragment
     */
    async saveFragment(fragment, { refetchEtag = true } = {}) {
        if (!fragment?.id) {
            throw new Error('Invalid fragment data for save operation');
        }

        let etag;
        if (refetchEtag) {
            const latestFragment = await this.getFragmentWithEtag(fragment.id);
            if (!latestFragment) {
                throw new Error('Failed to retrieve fragment for update');
            }
            etag = latestFragment.etag;
        } else {
            etag = fragment.etag;
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${fragment.id}`, {
            method: 'PUT',
            headers: {
                ...this.headers,
                'Content-Type': 'application/json',
                'If-Match': etag,
            },
            body: JSON.stringify(buildFragmentSavePayload(fragment)),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (response.status === 412) {
            throw new UserFriendlyError('Fragment was modified by another user. Please reload and try again.');
        }

        if (!response.ok) {
            throw new Error(`Failed to save fragment: ${response.status} ${response.statusText}`);
        }

        try {
            await this.saveTags(fragment);
            return await this.pollUpdatedFragment(fragment);
        } finally {
            Events.fragmentChanged.emit();
        }
    }

    async saveTags(fragment) {
        const { newTags } = fragment;
        if (!newTags) return;
        // we need this to get the Etag
        const fragmentTags = await fetch(`${this.cfFragmentsUrl}/${fragment.id}/tags`, {
            method: 'GET',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!fragmentTags.ok) {
            throw new Error(`Failed to get fragment tags: ${fragmentTags.status} ${fragmentTags.statusText}`);
        }

        const etag = fragmentTags.headers.get('Etag');
        if (!etag) throw new Error('Could not confirm the fragment tags revision.');
        const headers = {
            ...this.headers,
            'Content-Type': 'application/json',
            'If-Match': etag,
        };

        const response = await fetch(`${this.cfFragmentsUrl}/${fragment.id}/tags`, {
            method: newTags.length ? 'PUT' : 'DELETE',
            headers,
            ...(newTags.length ? { body: JSON.stringify({ tags: newTags }) } : {}),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw new Error(`Failed to save fragment tags: ${response.status} ${response.statusText}`);
        }
        Events.fragmentChanged.emit();
    }

    async putTags(id, tags) {
        const url = `${this.cfFragmentsUrl}/${id}/tags`;
        const current = await fetch(url, { method: 'GET', headers: this.headers }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        const response = await fetch(url, {
            method: 'PUT',
            headers: { ...this.headers, 'Content-Type': 'application/json', 'If-Match': current.headers.get('Etag') },
            body: JSON.stringify({ tags }),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (response.ok) Events.fragmentChanged.emit();
        return response;
    }

    /**
     * Save tags on a fragment, skipping tag ids AEM does not know: it rejects the whole request
     * when one id is unknown, which would drop the valid ones too. Mirrors applyValidTags in
     * io/studio/src/operations/lib/aem-client.js.
     * @param {string} id - fragment id
     * @param {string[]} tags - tag ids
     * @returns {Promise<string[]>} the tag ids saved
     */
    async saveValidTags(id, tags) {
        let response = await this.putTags(id, tags);
        if (response.ok) return tags;
        const { detail = '' } = await response.json().catch(() => ({}));
        const listed = detail.match(/Tag id\(s\) not valid: \[([^\]]+)\]/)?.[1];
        if (!listed) throw new Error(`Failed to save tags: ${response.status}`);
        const invalid = listed.split(',').map((tag) => tag.trim());
        const valid = tags.filter((tag) => !invalid.includes(tag));
        if (!valid.length) return [];
        response = await this.putTags(id, valid);
        if (!response.ok) throw new Error(`Failed to save tags: ${response.status}`);
        return valid;
    }

    async pollCreatedFragment(newFragment) {
        let attempts = 0;
        while (attempts < MAX_POLL_ATTEMPTS) {
            attempts++;
            const fragment = await this.sites.cf.fragments.getById(newFragment.id);
            if (fragment) return fragment;
            await this.wait(POLL_TIMEOUT);
        }
        throw new UserFriendlyError('Creation completed but the created fragment could not be retrieved.');
    }

    async pollUpdatedFragment(oldFragment) {
        let attempts = 0;

        const isCollection = oldFragment.model?.path === COLLECTION_MODEL_PATH;
        const oldDefaultChild = isCollection
            ? oldFragment.fields?.find((f) => f.name === 'defaultchild')?.values?.[0]
            : undefined;

        while (attempts < MAX_POLL_ATTEMPTS) {
            attempts++;
            const newFragment = await this.sites.cf.fragments.getById(oldFragment.id);

            if (!newFragment) {
                await this.wait(POLL_TIMEOUT);
                continue;
            }

            const newDefaultChild = isCollection
                ? newFragment.fields?.find((f) => f.name === 'defaultchild')?.values?.[0]
                : undefined;
            const defaultChildChanged = isCollection && oldDefaultChild !== newDefaultChild;

            const wasModified = newFragment.modified !== oldFragment.modified;

            if (newFragment.etag !== oldFragment.etag || defaultChildChanged || wasModified) {
                return newFragment;
            }
            await this.wait(POLL_TIMEOUT);
        }
        throw new UserFriendlyError('Save completed but the updated fragment could not be retrieved.');
    }

    /**
     * Copy a content fragment using the AEM classic API
     * @param {Object} fragment
     * @returns {Promise<Object>} the copied fragment
     */
    async copyFragmentClassic(fragment) {
        const csrfToken = await this.getCsrfToken();
        const parentPath = fragment.path.split('/').slice(0, -1).join('/');
        const formData = new FormData();
        formData.append('cmd', 'copyPage');
        formData.append('srcPath', fragment.path);
        formData.append('destParentPath', parentPath);
        formData.append('shallow', 'false');
        formData.append('_charset_', 'UTF-8');

        const res = await fetch(this.wcmcommandUrl, {
            method: 'POST',
            headers: {
                ...this.headers,
                'CSRF-Token': csrfToken,
            },
            body: formData,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!res.ok) {
            throw new Error(`Failed to copy fragment: ${res.status} ${res.statusText}`);
        }
        Events.fragmentChanged.emit();
        const responseText = await res.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(responseText, 'text/html');
        const message = doc.getElementById('Message');
        const newPath = message?.textContent.trim();
        if (!newPath) {
            throw new Error('Failed to extract new path from copy response');
        }
        await this.wait(2000); // give AEM time to process the copy
        let newFragment = await this.getFragmentByPath(newPath);
        if (newFragment) {
            newFragment = await this.sites.cf.fragments.getById(newFragment.id);
            newFragment = await this.clearVariationsField(newFragment);
        }
        return newFragment;
    }

    /**
     * Create a new fragment in a given folder
     * @param {*} fragment sample fragment with minimum req fields for creation
     */
    async createFragment(fragment) {
        const { title, name, description, fields } = fragment;
        const parentPath = fragment.parentPath;
        const modelId = fragment.modelId || (fragment.model && fragment.model.id);

        if (!parentPath || !title || !modelId) {
            throw new Error(`Missing data to create a fragment: ${parentPath}, ${title}, ${modelId}`);
        }

        const response = await fetch(`${this.cfFragmentsUrl}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...this.headers,
            },
            body: JSON.stringify({
                title,
                name,
                modelId,
                parentPath,
                description,
                fields,
            }),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            try {
                const errorData = await response.json();
                if (errorData.detail) {
                    throw new UserFriendlyError(errorData.detail);
                }
            } catch (parseError) {}

            throw new Error(`Failed to create fragment: ${response.status} ${response.statusText}`);
        }

        try {
            const newFragment = await this.getFragment(response);
            return await this.pollCreatedFragment(newFragment);
        } finally {
            Events.fragmentChanged.emit();
        }
    }

    /**
     * Activate only this fragment through classic replication, without a reference workflow.
     * Requires crx:replicate on the fragment path for the calling user.
     * @param {Object} fragment
     * @returns {Promise<void>}
     */
    async replicateFragment(fragment) {
        const formData = new FormData();
        formData.append('cmd', 'Activate');
        formData.append('path', fragment.path);
        const response = await this.postFormWithCsrf('/bin/replicate', formData);
        if (!response.ok) {
            throw new Error(`Failed to replicate fragment: ${response.status} ${response.statusText}`);
        }
    }

    /**
     * Publish a fragment
     * @param {Object} fragment
     * @returns {Promise<void>}
     */
    async publishFragment(fragment, publishReferencesWithStatus = ['DRAFT', 'MODIFIED', 'UNPUBLISHED']) {
        const response = await fetch(this.cfPublishUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'If-Match': fragment.etag,
                ...this.headers,
            },
            body: JSON.stringify({
                paths: [fragment.path],
                filterReferencesByStatus: publishReferencesWithStatus,
                workflowModelId: '/var/workflow/models/scheduled_activation_with_references',
            }),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw new Error(`Failed to publish fragment: ${response.status} ${response.statusText}`);
        }
        return await response.json();
    }

    /**
     * Unpublish a fragment
     * @param {Object} fragment
     * @returns {Promise<void>}
     */
    async unpublishFragment(fragment) {
        const response = await fetch(this.cfPublishUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'If-Match': fragment.etag,
                ...this.headers,
            },
            body: JSON.stringify({
                paths: [fragment.path],
                workflowModelId: '/var/workflow/models/scheduled_deactivation',
            }),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw new Error(`Failed to unpublish fragment: ${response.status} ${response.statusText}`);
        }
        return await response.json();
    }

    /**
     * Publish multiple fragments, split into requests of at most PUBLISH_BATCH_SIZE paths
     * because the AEM publish API rejects larger payloads with a 400.
     * @param {Array<Object>} fragments - Array of fragment objects
     * @param {Array<string>} publishReferencesWithStatus - Statuses to include references for
     * @returns {Promise<Array<Object>>} One publish response per batch
     * @throws {Error} When a batch fails; `error.publishedFragments` lists fragments from batches that were already
     * accepted, so callers can report partial success.
     */
    async publishFragments(fragments, publishReferencesWithStatus = []) {
        if (!fragments || fragments.length === 0) {
            throw new Error('No fragments provided to publish');
        }
        const results = [];
        for (let i = 0; i < fragments.length; i += PUBLISH_BATCH_SIZE) {
            try {
                results.push(
                    await this.#publishFragmentsBatch(fragments.slice(i, i + PUBLISH_BATCH_SIZE), publishReferencesWithStatus),
                );
            } catch (error) {
                error.publishedFragments = fragments.slice(0, i);
                throw error;
            }
        }
        return results;
    }

    async #publishFragmentsBatch(fragments, publishReferencesWithStatus) {
        // Use the first fragment's etag for the If-Match header
        const etag = fragments[0].etag;
        const paths = fragments.map((fragment) => fragment.path);

        const response = await fetch(this.cfPublishUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'If-Match': etag,
                ...this.headers,
            },
            body: JSON.stringify({
                paths,
                filterReferencesByStatus: publishReferencesWithStatus,
                workflowModelId: '/var/workflow/models/scheduled_activation_with_references',
            }),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw new Error(`Failed to publish fragments: ${response.status} ${response.statusText}`);
        }
        return await response.json();
    }

    /**
     * Delete and unpublish a fragment using the AEM deleteAndUnpublish API.
     * Unpublishes before deleting and unlinks references from other fragments.
     * @param {Object} fragment
     * @returns {Promise<Response>} 202 Accepted (async workflow)
     */
    async deleteFragment(fragment) {
        const response = await fetch(`${this.cfFragmentsUrl}/${fragment.id}/deleteAndUnpublish`, {
            method: 'DELETE',
            headers: {
                'If-Match': fragment.etag,
                ...this.headers,
            },
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });
        if (!response.ok) {
            throw new Error(`Failed to delete fragment: ${response.status} ${response.statusText}`);
        }
        Events.fragmentChanged.emit();
        return response;
    }

    /**
     * Force delete a fragment using Sling POST servlet.
     * This bypasses CF API reference validation and deletes directly from JCR.
     * Use with caution - this can leave orphaned references.
     * @param {Object} fragment - Fragment with path property
     * @returns {Promise<Response>}
     */
    async forceDeleteFragment(fragment) {
        if (!fragment?.path) {
            throw new Error('Fragment path is required for force delete');
        }

        const csrfToken = await this.getCsrfToken();
        const formData = new FormData();
        formData.append(':operation', 'delete');

        const response = await fetch(`${this.baseUrl}${fragment.path}`, {
            method: 'POST',
            headers: {
                ...this.headers,
                'CSRF-Token': csrfToken,
            },
            body: formData,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw new Error(`Force delete failed: ${response.status} ${errorText}`);
        }
        Events.fragmentChanged.emit();
        return response;
    }

    /**
     * Validates that a fragment has the required properties for copying
     * @param {Object} fragment - The fragment to validate
     * @throws {Error} If fragment is invalid
     */
    validateFragmentForCopy(fragment) {
        if (!fragment?.path?.trim()) {
            throw new Error('Invalid fragment: missing or empty path');
        }
    }

    async ensureFolderExists(folderPath) {
        try {
            const response = await fetch(`${this.baseUrl}${folderPath}.json`, {
                method: 'GET',
                headers: this.headers,
            });

            if (response.ok) {
                return true;
            }

            if (response.status === 404) {
                const csrfToken = await this.getCsrfToken();
                const pathParts = folderPath.split('/').filter(Boolean);
                let currentPath = '';

                for (const part of pathParts) {
                    if (currentPath.startsWith('/content/dam/mas')) {
                        const testPath = `${currentPath}/${part}`;
                        const checkResponse = await fetch(`${this.baseUrl}${testPath}.json`, {
                            method: 'GET',
                            headers: this.headers,
                        });

                        if (!checkResponse.ok && checkResponse.status === 404) {
                            const formData = new FormData();
                            formData.append('jcr:primaryType', 'sling:Folder');
                            formData.append('jcr:title', part);

                            const createResponse = await fetch(`${this.baseUrl}${currentPath}/${part}`, {
                                method: 'POST',
                                headers: {
                                    ...this.headers,
                                    'CSRF-Token': csrfToken,
                                },
                                body: formData,
                            });

                            if (!createResponse.ok) {
                                throw new Error(`Failed to create folder ${part}: ${createResponse.statusText}`);
                            }
                        }
                    }
                    currentPath = currentPath ? `${currentPath}/${part}` : `/${part}`;
                }
                return true;
            }

            throw new Error(`Failed to check folder: ${response.statusText}`);
        } catch (err) {
            throw new Error(`Error ensuring folder exists: ${err.message}`);
        }
    }

    /**
     * Generates a unique name by appending a number suffix if the name already exists
     * @param {string} basePath - The target directory path
     * @param {string} assetName - The desired asset name
     * @returns {Promise<{name: string, renamed: boolean}>} The final name and whether it was renamed
     */
    async generateUniqueName(basePath, assetName) {
        let finalName = assetName;
        let attempt = 0;

        while (attempt < MAX_NAME_ATTEMPTS) {
            try {
                await this.sites.cf.fragments.getByPath(`${basePath}/${finalName}`);
                // Name exists, generate new one
                attempt++;
                const dotIndex = assetName.lastIndexOf('.');
                const [base, ext] =
                    dotIndex > 0 ? [assetName.substring(0, dotIndex), assetName.substring(dotIndex)] : [assetName, ''];
                finalName = `${base}-${attempt}${ext}`;
            } catch {
                // Name available
                return { name: finalName, renamed: attempt > 0 };
            }
        }

        throw new Error(`Cannot create unique name after ${MAX_NAME_ATTEMPTS} attempts`);
    }

    /**
     * Creates a copy of a fragment in the specified location
     * @param {Object} fullFragment - The complete fragment data to copy
     * @param {string} targetPath - The destination path for the copy
     * @param {string} name - The name for the copied fragment
     * @param {string} csrfToken - CSRF token for authentication
     * @returns {Promise<Object>} The newly created fragment
     */
    async createFragmentCopy(fullFragment, targetPath, name, csrfToken) {
        const fieldsWithoutVariations = fullFragment.fields.filter((field) => field.name !== 'variations');

        const copyData = {
            title: fullFragment.title,
            description: fullFragment.description,
            modelId: fullFragment.model.id,
            parentPath: targetPath,
            name,
            fields: fieldsWithoutVariations,
        };

        const response = await fetch(this.cfFragmentsUrl, {
            method: 'POST',
            headers: {
                ...this.headers,
                'Content-Type': 'application/json',
                'CSRF-Token': csrfToken,
            },
            body: JSON.stringify(copyData),
        });

        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw new Error(`Copy failed: ${response.status} ${errorText}`);
        }

        Events.fragmentChanged.emit();
        return response.json();
    }

    /**
     * Copies tags from the original fragment to the copied fragment
     * @param {Object} copiedFragment - The newly copied fragment
     * @param {Array} tags - Array of tags to copy
     * @returns {Promise<void>}
     */
    async copyFragmentTags(copiedFragment, tags) {
        if (!tags?.length) return;

        try {
            const tagIds = tags.map((tag) => tag.id || tag);
            await this.saveTags({ ...copiedFragment, newTags: tagIds });
        } catch {
            // Silent fail - tags are not critical
        }
    }

    async clearVariationsField(fragment) {
        const variationsField = fragment.fields.find((f) => f.name === 'variations');
        if (variationsField && variationsField.values?.length > 0) {
            variationsField.values = [];
            await this.sites.cf.fragments.save(fragment);
            return this.sites.cf.fragments.getById(fragment.id);
        }
        return fragment;
    }

    /**
     * Copies a fragment to a new folder location with optional renaming and locale support
     * The copied fragment is always created in draft status
     * @param {Object} fragment - The fragment to copy (must have path and id properties)
     * @param {string} targetPath - The destination folder path
     * @param {string} customName - Optional custom name for the copied fragment
     * @param {string} targetLocale - Target locale (defaults to 'en_US')
     * @returns {Promise<Object>} The copied fragment with metadata
     */
    async copyToFolder(fragment, targetPath, customName = null, targetLocale = 'en_US') {
        this.validateFragmentForCopy(fragment);

        const originalName = fragment.path.split('/').pop();
        const assetName = customName || originalName;
        const finalTargetPath = `${targetPath}/${targetLocale}`;

        const csrfToken = await this.getCsrfToken();

        try {
            await this.ensureFolderExists(finalTargetPath);

            const fullFragment = await this.sites.cf.fragments.getById(fragment.id);
            const { name: finalName, renamed } = await this.generateUniqueName(finalTargetPath, assetName);

            const copiedFragment = await this.createFragmentCopy(fullFragment, finalTargetPath, finalName, csrfToken);

            await this.wait(COPY_WAIT_TIME);
            await this.copyFragmentTags(copiedFragment, fullFragment.tags);

            const finalFragment = await this.sites.cf.fragments.getById(copiedFragment.id);

            if (renamed) {
                finalFragment.renamedTo = finalName;
            }

            return finalFragment;
        } catch (err) {
            throw new Error(`Failed to copy fragment: ${err.message}`);
        }
    }

    /**
     * Creates an empty variation fragment in the target locale folder.
     * The variation starts with no content fields - it inherits from parent at runtime.
     * @param {Object} parentFragment - The parent fragment to create a variation from
     * @param {string} targetLocale - Target locale for the variation (e.g., 'en_GB')
     * @returns {Promise<Object>} The newly created empty variation fragment
     */
    async createEmptyVariation(parentFragment, targetLocale) {
        this.validateFragmentForCopy(parentFragment);

        const parentPath = parentFragment.path;
        const pathParts = parentPath.split('/');
        const fragmentName = pathParts.pop();

        const sourceLocaleIndex = pathParts.findIndex((part) => /^[a-z]{2}_[A-Z]{2}$/.test(part));
        if (sourceLocaleIndex === -1) {
            throw new Error('Could not determine source locale from parent path');
        }

        pathParts[sourceLocaleIndex] = targetLocale;
        const targetFolder = pathParts.join('/');

        await this.ensureFolderExists(targetFolder);

        // Check if variation already exists - fail if it does
        const targetPath = `${targetFolder}/${fragmentName}`;
        const existingFragment = await this.sites.cf.fragments.getByPath(targetPath).catch(() => null);
        if (existingFragment) {
            throw new Error(`A variation already exists at ${targetPath}`);
        }

        const variationData = {
            title: parentFragment.title,
            description: parentFragment.description,
            modelId: parentFragment.model.id,
            parentPath: targetFolder,
            name: fragmentName,
            fields: [],
        };

        const response = await fetch(this.cfFragmentsUrl, {
            method: 'POST',
            headers: {
                ...this.headers,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(variationData),
        }).catch((err) => {
            throw new Error(`Network error: ${err.message}`);
        });

        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw new Error(`Failed to create variation: ${response.status} ${errorText}`);
        }

        try {
            const newFragment = await this.getFragment(response);
            await this.wait(COPY_WAIT_TIME);

            if (parentFragment.tags?.length) {
                await this.copyFragmentTags(newFragment, parentFragment.tags);
            }

            return await this.pollCreatedFragment(newFragment);
        } finally {
            Events.fragmentChanged.emit();
        }
    }

    /**
     * Updates the parent fragment's variations field to include a new variation path.
     * @param {Object} parentFragment - The parent fragment to update
     * @param {string} variationPath - The path of the variation to add
     * @returns {Promise<Object>} The updated parent fragment
     */
    async updateParentVariations(parentFragment, variationPath) {
        const variationsField = parentFragment.fields.find((f) => f.name === 'variations');
        const currentVariations = variationsField?.values || [];

        if (currentVariations.includes(variationPath)) {
            return parentFragment;
        }

        const updatedVariations = [...currentVariations, variationPath];

        const latestParent = await this.getFragmentWithEtag(parentFragment.id);
        if (!latestParent) {
            throw new Error('Failed to retrieve parent fragment for update');
        }

        const updatedFields = latestParent.fields.map((field) => {
            if (field.name === 'variations') {
                return { ...field, values: updatedVariations };
            }
            return field;
        });

        if (!variationsField) {
            updatedFields.push({
                name: 'variations',
                type: 'content-fragment',
                multiple: true,
                values: updatedVariations,
            });
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${parentFragment.id}`, {
            method: 'PUT',
            headers: {
                ...this.headers,
                'Content-Type': 'application/json',
                'If-Match': latestParent.etag,
            },
            body: JSON.stringify({
                title: latestParent.title,
                description: latestParent.description,
                fields: updatedFields,
            }),
        }).catch((err) => {
            throw new Error(`Network error: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to update parent variations: ${response.status} ${response.statusText}`);
        }

        try {
            return await this.pollUpdatedFragment(latestParent);
        } finally {
            Events.fragmentChanged.emit();
        }
    }

    async removeFromParentVariations(parentFragment, variationPath) {
        const latestParent = await this.getFragmentWithEtag(parentFragment.id);
        if (!latestParent) {
            throw new Error('Failed to retrieve parent fragment for update');
        }

        const variationsField = latestParent.fields.find((f) => f.name === 'variations');
        const currentVariations = variationsField?.values || [];

        if (!currentVariations.includes(variationPath)) {
            return latestParent;
        }

        const updatedVariations = currentVariations.filter((v) => v !== variationPath);

        const updatedFields = latestParent.fields.map((field) => {
            if (field.name === 'variations') {
                return { ...field, values: updatedVariations };
            }
            return field;
        });

        return this.saveFragment({ ...latestParent, fields: updatedFields });
    }

    /**
     * Finds all locale variations of a fragment by searching for fragments with the same name
     * across different locale folders in the same repository.
     * @param {Object} fragment - The parent fragment to find variations for
     * @returns {Promise<Array<{id: string, path: string}>>} Array of variation fragment info
     */
    async findVariationsByName(fragment) {
        const pathParts = fragment.path.split('/');
        const fragmentName = pathParts.pop();
        const localeIndex = pathParts.findIndex((part) => /^[a-z]{2}_[A-Z]{2}$/.test(part));

        if (localeIndex === -1) {
            return [];
        }

        const repoPath = pathParts.slice(0, localeIndex).join('/');

        const searchQuery = {
            filter: {
                path: repoPath,
                fullText: {
                    text: fragmentName,
                    queryMode: 'EXACT_WORDS',
                },
            },
        };

        const params = new URLSearchParams({
            query: JSON.stringify(searchQuery),
        });

        const variations = [];
        let cursor;

        do {
            if (cursor) {
                params.set('cursor', cursor);
            }

            const response = await fetch(`${this.cfSearchUrl}?${params.toString()}`, {
                headers: this.headers,
            });

            if (!response.ok) {
                console.error(`Failed to search for variations: ${response.status}`);
                return [];
            }

            const result = await response.json();
            cursor = result.cursor;

            for (const item of result.items || []) {
                const itemName = item.path.split('/').pop();
                if (itemName === fragmentName && item.id !== fragment.id) {
                    variations.push({ id: item.id, path: item.path });
                }
            }
        } while (cursor);

        return variations;
    }

    async listFolders(path) {
        const name = path?.replace(/^\/content\/dam/, '');
        const response = await fetch(
            `${this.baseUrl}/bin/querybuilder.json?path=${path}&path.flat=true&type=sling:Folder&p.limit=-1`,
            {
                method: 'GET',
                headers: this.headers,
            },
        ).catch((error) => console.error('Error:', error));
        if (!response?.ok) {
            throw new Error(`Failed to list folders: ${response?.status} ${response?.statusText}`);
        }
        const result = await response.json();
        return {
            self: { name, path },
            children: result.hits.map(({ name, title }) => ({
                name,
                title,
                folderId: `${path}/${name}`,
                path: `${path}/${name}`,
            })),
        };
    }

    async createFolder(parentPath, name, title = name) {
        const payload = [
            {
                path: `${parentPath}/${name}`,
                title,
            },
        ];
        const response = await fetch(`${this.baseUrl}/adobe/folders`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: this.headers.Authorization,
                'cache-control': 'no-cache',
                'x-api-key': 'mas-studio',
            },
            body: JSON.stringify(payload),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (response.status === 409) {
            return null;
        }

        if (!response.ok) {
            let detail;
            try {
                const errorData = await response.json();
                detail = errorData?.detail;
                if (detail) throw new UserFriendlyError(detail);
            } catch (parseError) {}
            throw new Error(`Failed to create folder: ${response.status} ${response.statusText}`);
        }

        try {
            return await response.json();
        } catch (error) {
            return null;
        }
    }

    async listTags(root) {
        const response = await fetch(
            `${this.baseUrl}/bin/querybuilder.json?path=${root}&type=cq:Tag&orderby=@jcr:path&p.limit=-1`,
            {
                method: 'GET',
                headers: this.headers,
            },
        ).catch((error) => console.error('Error:', error));
        if (!response?.ok) {
            throw new Error(`Failed to list tags: ${response?.status} ${response?.statusText}`);
        }
        return response.json();
    }

    /**
     * Check whether an AEM tag exists
     * @param {string} tagPath - Path of the tag, e.g. /content/cq:tags/mas/product_code/ccsn
     * @returns {Promise<boolean>}
     */
    async tagExists(tagPath) {
        const response = await fetch(`${this.baseUrl}${tagPath}.json`, {
            method: 'GET',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (response.ok) return true;
        if (response.status === 404) return false;
        throw new Error(`Failed to check tag: ${response.status} ${response.statusText}`);
    }

    /**
     * Create a new AEM tag, failing if one already exists at the given path
     * @param {string} tagPath - Path of the tag to create
     * @param {string} title - Title of the tag
     * @returns {Promise<Response>} - The create response
     */
    async createTag(tagPath, title) {
        const response = await fetch(`${this.baseUrl}${tagPath}.json`, {
            method: 'GET',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (response.ok) {
            throw new UserFriendlyError('Tag already exists.');
        }

        if (response.status !== 404) {
            throw new Error(`Failed to check tag: ${response.status} ${response.statusText}`);
        }

        const formData = new FormData();
        formData.append('jcr:primaryType', 'cq:Tag');
        formData.append('jcr:title', title);

        const createResponse = await this.postFormWithCsrf(tagPath, formData);

        if (!createResponse.ok) {
            throw new Error(`Failed to create tag: ${createResponse.status} ${createResponse.statusText}`);
        }

        return createResponse;
    }

    /**
     * Deletes the AEM tag
     * @param {string} tagPath - Path of the tag to delete
     * @returns {Promise<Response>} - The delete response
     */
    async deleteTag(tagPath) {
        const formData = new FormData();
        formData.append(':operation', 'delete');

        const deleteResponse = await this.postFormWithCsrf(tagPath, formData);

        if (!deleteResponse.ok) {
            throw new Error(`Failed to delete tag: ${deleteResponse.status} ${deleteResponse.statusText}`);
        }
        return deleteResponse;
    }

    /**
     * Get fragment by ID with its ETag in a single operation
     * @param {string} id - Fragment ID
     * @returns {Promise<Object>} - Fragment with its etag
     */
    async getFragmentWithEtag(id) {
        if (!id) {
            throw new Error('Fragment ID is required');
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${id}`, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                ...this.headers,
            },
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to get fragment: ${response.status} ${response.statusText}`);
        }

        return await this.getFragment(response);
    }

    /**
     * Get fragment versions following Adobe AEM API specification
     * @param {string} id - Fragment ID
     * @param {Object} options - Query options
     * @param {number} [options.limit] - Maximum number of versions to return
     * @param {number} [options.offset] - Number of versions to skip
     * @param {string} [options.sort] - Sort order (e.g., 'created:desc')
     * @returns {Promise<Object>} Versions response with items array
     */
    async getFragmentVersions(id, options = { limit: 50, sort: 'created:desc' }) {
        if (!id) {
            throw new Error('Fragment ID is required');
        }

        const queryParams = new URLSearchParams();
        if (options.limit) queryParams.append('limit', options.limit);
        if (options.offset) queryParams.append('offset', options.offset);
        if (options.sort) queryParams.append('sort', options.sort);

        const url = `${this.cfFragmentsUrl}/${id}/versions${queryParams.toString() ? `?${queryParams.toString()}` : ''}`;
        const response = await fetch(url, {
            method: 'GET',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to get fragment versions: ${response.status} ${response.statusText}`);
        }

        return await response.json();
    }

    /**
     * Get a specific fragment version by version ID
     * @param {string} fragmentId - Fragment ID
     * @param {string} versionId - Version ID
     * @returns {Promise<Object>} Version data
     */
    async getFragmentVersion(fragmentId, versionId) {
        if (!fragmentId || !versionId) {
            throw new Error('Fragment ID and Version ID are required');
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${fragmentId}/versions/${versionId}`, {
            method: 'GET',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to get fragment version: ${response.status} ${response.statusText}`);
        }

        return await this.getFragment(response);
    }

    /**
     * Create a new version of a fragment
     * @param {string} id - Fragment ID
     * @param {Object} versionData - Version data
     * @param {string} [versionData.label] - Version label
     * @param {string} [versionData.comment] - Version comment
     * @returns {Promise<Object>} Created version
     */
    async createFragmentVersion(id, versionData = {}) {
        if (!id) {
            throw new Error('Fragment ID is required');
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${id}/versions`, {
            method: 'POST',
            headers: {
                ...this.headers,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(versionData),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to create fragment version: ${response.status} ${response.statusText}`);
        }

        const location = response.headers.get('Location') ?? '';
        return location.split('/').pop();
    }

    /**
     * Restore a fragment to a previously saved version
     * @param {string} fragmentId - Fragment ID
     * @param {string} versionId - Version ID to restore
     * @returns {Promise<void>}
     */
    async restoreFragmentVersion(fragmentId, versionId) {
        if (!fragmentId || !versionId) {
            throw new Error('Fragment ID and Version ID are required');
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${fragmentId}/versions/restore/${versionId}`, {
            method: 'POST',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to restore fragment version: ${response.status} ${response.statusText}`);
        }
        Events.fragmentChanged.emit();
    }

    /**
     * Update version metadata (title and comment)
     * @param {string} fragmentId - Fragment ID
     * @param {string} versionId - Version ID
     * @param {Object} versionData - Updated version data (title, comment)
     * @returns {Promise<Object>} the updated version
     */
    async updateFragmentVersion(fragmentId, versionId, versionData = {}) {
        if (!fragmentId || !versionId) {
            throw new Error('Fragment ID and Version ID are required');
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${fragmentId}/versions/${versionId}`, {
            method: 'PUT',
            headers: {
                ...this.headers,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(versionData),
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to update fragment version: ${response.status} ${response.statusText}`);
        }

        return await response.json();
    }

    /**
     * Get translations/language copies for a fragment
     * @param {string} id - Fragment ID
     * @returns {Promise<Object>} Translations response with locale and languageCopies array
     */
    async getFragmentTranslations(id) {
        if (!id) {
            throw new Error('Fragment ID is required');
        }

        const response = await fetch(`${this.cfFragmentsUrl}/${id}/translations`, {
            method: 'GET',
            headers: this.headers,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to get fragment translations: ${response.status} ${response.statusText}`);
        }

        return await response.json();
    }

    /**
     * Get parent content fragment references for a fragment path.
     * Returns which content fragments reference the given path (experience fragments excluded).
     * @param {string} path - Fragment path
     * @param {AbortController} [abortController] - Optional abort controller for cancellation
     * @returns {Promise<Object>} Item with path and parentReferences: [{ type, title, path, status }]
     */
    async getReferencedBy(path, abortController) {
        if (!path || typeof path !== 'string' || !path.trim()) {
            throw new Error('Path is required and must be a non-empty string');
        }

        const response = await fetch(this.cfReferencedByUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...this.headers,
            },
            body: JSON.stringify({ paths: [path] }),
            signal: abortController?.signal,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to get referenced by: ${response.status} ${response.statusText}`);
        }

        const { items } = await response.json();
        const item = items?.[0] ?? { path, parentReferences: [] };
        const contentFragmentRefs = (item.parentReferences || []).filter((ref) => ref.type === 'content-fragment');
        return { ...item, parentReferences: contentFragmentRefs };
    }

    /**
     * Get parent content fragment references for a fragment by id (single page).
     * Unlike getReferencedBy (POST by path), the by-id GET endpoint returns each parent's `id`
     * and `model`, so references are link-ready without a second fetch. Page and experience
     * fragment parents are excluded. Follow `cursor` across calls to page through large lists.
     * @param {string} id - Fragment id (UUID)
     * @param {Object} [options]
     * @param {string} [options.cursor] - Opaque pagination cursor from a previous page
     * @param {number} [options.limit=50] - Page size (server caps at 50)
     * @param {AbortController} [options.abortController] - Optional abort controller
     * @returns {Promise<{ items: Array<Object>, cursor?: string }>} Content-fragment parents + next cursor
     */
    async getReferencedByFragmentId(id, { cursor, limit = 50, abortController } = {}) {
        if (!id) throw new Error('Fragment id is required');

        const params = new URLSearchParams({ limit: String(limit) });
        if (cursor) params.set('cursor', cursor);
        const url = `${this.cfFragmentsUrl}/${id}/referencedBy?${params.toString()}`;

        const response = await fetch(url, {
            method: 'GET',
            headers: this.headers,
            signal: abortController?.signal,
        }).catch((err) => {
            throw new Error(`${NETWORK_ERROR_MESSAGE}: ${err.message}`);
        });

        if (!response.ok) {
            throw new Error(`Failed to get referenced by fragment id: ${response.status} ${response.statusText}`);
        }

        const { items, cursor: nextCursor } = await response.json();
        const contentFragmentRefs = (items || []).filter((ref) => ref.type === 'content-fragment');
        return { items: contentFragmentRefs, cursor: nextCursor };
    }

    sites = {
        cf: {
            fragments: {
                /**
                 * @see AEM#searchFragment
                 */
                search: this.searchFragment.bind(this),
                /**
                 * @see AEM#getFragmentByPath
                 */
                getByPath: this.getFragmentByPath.bind(this),
                /**
                 * @see AEM#getFragmentById
                 */
                getById: (id, abortController, options) =>
                    this.getFragmentById(this.baseUrl, id, this.headers, abortController, options),
                /**
                 * @see AEM#getFragmentWithEtag
                 */
                getWithEtag: this.getFragmentWithEtag.bind(this),
                /**
                 * @see AEM#saveFragment
                 */
                save: this.saveFragment.bind(this),
                /**
                 * @see AEM#copyFragmentClassic
                 */
                copy: this.copyFragmentClassic.bind(this),
                /**
                 * @see AEM#createFragment
                 */
                create: this.createFragment.bind(this),
                /**
                 * @see AEM#publishFragment
                 */
                publish: this.publishFragment.bind(this),
                /**
                 * @see AEM#publishFragments
                 */
                publishFragments: this.publishFragments.bind(this),
                /**
                 * @see AEM#unpublishFragment
                 */
                unpublish: this.unpublishFragment.bind(this),
                /**
                 * @see AEM#deleteFragment
                 */
                delete: this.deleteFragment.bind(this),
                /**
                 * @see AEM#forceDeleteFragment
                 */
                forceDelete: this.forceDeleteFragment.bind(this),
                /**
                 * @see AEM#getFragmentVersions
                 */
                getVersions: this.getFragmentVersions.bind(this),
                /**
                 * @see AEM#getFragmentVersion
                 */
                getVersion: this.getFragmentVersion.bind(this),
                /**
                 * @see AEM#createFragmentVersion
                 */
                createVersion: this.createFragmentVersion.bind(this),
                /**
                 * @see AEM#restoreFragmentVersion
                 */
                restoreVersion: this.restoreFragmentVersion.bind(this),
                /**
                 * @see AEM#updateFragmentVersion
                 */
                updateVersion: this.updateFragmentVersion.bind(this),
                /**
                 * @see AEM#copyToFolder
                 */
                copyToFolder: this.copyToFolder.bind(this),
                /**
                 * @see AEM#ensureFolderExists
                 */
                ensureFolderExists: this.ensureFolderExists.bind(this),
                /**
                 * @see AEM#copyFragmentTags
                 */
                copyFragmentTags: this.copyFragmentTags.bind(this),
                /**
                 * @see AEM#pollCreatedFragment
                 */
                pollCreatedFragment: this.pollCreatedFragment.bind(this),
                /**
                 * @see AEM#pollUpdatedFragment
                 */
                pollUpdatedFragment: this.pollUpdatedFragment.bind(this),
                /**
                 * @see AEM#findVariationsByName
                 */
                findVariationsByName: this.findVariationsByName.bind(this),
                /**
                 * @see AEM#getFragmentTranslations
                 */
                getTranslations: this.getFragmentTranslations.bind(this),
                /**
                 * @see AEM#getReferencedBy
                 */
                getReferencedBy: this.getReferencedBy.bind(this),
                /**
                 * @see AEM#getReferencedByFragmentId
                 */
                getReferencedByFragmentId: this.getReferencedByFragmentId.bind(this),
            },
        },
    };
    tags = {
        /**
         * @see AEM#listTags
         */
        list: this.listTags.bind(this),
        /**
         * @see AEM#tagExists
         */
        exists: this.tagExists.bind(this),
        /**
         * @see AEM#createTag
         */
        create: this.createTag.bind(this),
        /**
         * @see AEM#deleteTag
         */
        delete: this.deleteTag.bind(this),
    };
    folders = {
        /**
         * @see AEM#listFolders
         */
        list: this.listFolders.bind(this),
        /**
         * @see AEM#createFolder
         */
        create: this.createFolder.bind(this),
    };
}

export { filterByTags, AEM };
