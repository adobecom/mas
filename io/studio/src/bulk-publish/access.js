const { errorResponse, getBearerToken, isAllowed } = require('../../utils.js');
const { exposeRequestId } = require('../response-headers.js');
const { fetchOdin, processBatchWithConcurrency } = require('../common.js');
const { readProjectFragment, getProjectPaths, getProjectLocales, getProjectSnapshots } = require('./project.js');
const { resolvePaths } = require('./resolver.js');
const { init } = require('@adobe/aio-lib-state');

const STUDIO_ORG_ID = '3B962FB55F5F922E0A495C88';
const BULK_PUBLISH_GROUPS = new Set(['GRP-ODIN-MAS-ACOM-CURATORS', 'GRP-ODIN-MAS-ADMINS']);
const SCOPED_CURATOR_GROUP = 'GRP-ODIN-MAS-CCDAH-CURATORS';
const CURATOR_SURFACES = ['ccd', 'adobe-home'];
const AUTHORIZATION_CONCURRENCY = 5;

async function getCallerEmail(token) {
    try {
        const response = await fetch('https://ims-na1.adobelogin.com/ims/profile/v1', {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            throw Object.assign(new Error('Unable to verify IMS identity'), {
                statusCode: [401, 403].includes(response.status) ? response.status : 502,
            });
        }
        const profile = await response.json();
        const email = profile.email?.toLowerCase();
        if (!email) throw Object.assign(new Error('Verified IMS identity required'), { statusCode: 401 });
        return email;
    } catch (error) {
        throw Object.assign(new Error('Unable to verify IMS identity'), {
            statusCode: [401, 403].includes(error.statusCode) ? error.statusCode : 502,
        });
    }
}

async function getTestAccountGroups(token) {
    try {
        const response = await fetch('https://ims-na1.adobelogin.com/ims/organizations/v5', {
            headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            const statusCode = [401, 403].includes(response.status) ? response.status : 502;
            throw Object.assign(new Error('Unable to verify IMS membership'), { statusCode });
        }
        const organizations = await response.json();
        const organization = organizations.find(
            ({ orgRef }) =>
                orgRef?.authSrc === 'AdobeOrg' && [STUDIO_ORG_ID, `${STUDIO_ORG_ID}@AdobeOrg`].includes(orgRef.ident),
        );
        return organization?.groups?.map(({ groupName }) => groupName?.toUpperCase()) ?? [];
    } catch (error) {
        throw Object.assign(new Error('Unable to verify IMS membership'), {
            statusCode: [401, 403].includes(error.statusCode) ? error.statusCode : 502,
        });
    }
}

async function getLdapGroups(email) {
    try {
        const state = await init();
        const cached = await state.get('mas-users');
        const users = JSON.parse(cached?.value ?? 'null');
        if (!Array.isArray(users)) throw new Error('Membership cache unavailable');
        const user = users.find((entry) => entry.userPrincipalName?.toLowerCase() === email);
        const groups = user?.groups ?? [];
        if (!Array.isArray(groups) || groups.some((group) => typeof group !== 'string')) {
            throw new Error('Invalid cached membership');
        }
        return groups.map((group) => group.toUpperCase());
    } catch {
        throw Object.assign(new Error('Bulk publishing permissions are temporarily unavailable'), { statusCode: 503 });
    }
}

async function getBulkPublishAccess(token) {
    const email = await getCallerEmail(token);
    const groups = email.endsWith('@adobetest.com') ? await getTestAccountGroups(token) : await getLdapGroups(email);
    const unrestricted = groups.some((group) => BULK_PUBLISH_GROUPS.has(group));
    const scopedCurator = groups.includes(SCOPED_CURATOR_GROUP);
    return {
        allowed: unrestricted || scopedCurator,
        ...(scopedCurator ? { scopedCurator: true } : {}),
        ...(scopedCurator && !unrestricted ? { surfaces: CURATOR_SURFACES } : {}),
    };
}

async function requireBulkPublishAccess(token) {
    const access = await getBulkPublishAccess(token);
    if (!access.allowed)
        throw Object.assign(new Error('Bulk publishing requires admin or curator membership'), { statusCode: 403 });
    return access;
}

function assertBulkPublishPaths(paths, access = {}) {
    if (!access.surfaces) return;
    for (const path of paths) {
        if (
            !access.surfaces.some((surface) => path?.startsWith(`/content/dam/mas/${surface}/`)) ||
            /(?:^|\/)\.\.?(?:\/|$)|[\\?#%]/.test(path)
        ) {
            throw Object.assign(new Error('Bulk operation is outside the curator surfaces'), { statusCode: 403 });
        }
    }
}

async function assertBulkPublishTargets({
    paths,
    odinEndpoint,
    authToken,
    access,
    includeReferences = false,
    includeCards = false,
    includeVariations = false,
}) {
    if (!access?.surfaces) return;
    const visited = new Set(paths);
    let pending = [...visited];
    while (pending.length) {
        assertBulkPublishPaths(pending, access);
        const references = await processBatchWithConcurrency(pending, AUTHORIZATION_CONCURRENCY, async (path) => {
            const response = await fetchOdin(
                odinEndpoint,
                `/adobe/sites/cf/fragments?path=${encodeURIComponent(path)}`,
                authToken,
                { ignoreErrors: [404] },
            );
            if (!response.ok) return [];
            const { items = [] } = await response.json();
            const paths = [];
            for (const fragment of items) {
                assertBulkPublishPaths([fragment.path], access);
                for (const field of fragment.fields ?? []) {
                    if (
                        (includeReferences && field.type === 'content-fragment') ||
                        ((includeReferences || includeCards) && ['cards', 'collections'].includes(field.name)) ||
                        ((includeReferences || includeVariations) && field.name === 'variations')
                    ) {
                        paths.push(...(field.values ?? []));
                    }
                }
            }
            return paths;
        });
        pending = [...new Set(references.flat().filter((path) => !visited.has(path)))];
        for (const path of pending) visited.add(path);
    }
}

async function assertBulkPublishEntries({ entries, odinEndpoint, authToken, access }) {
    if (!access?.surfaces) return;
    await processBatchWithConcurrency(entries, AUTHORIZATION_CONCURRENCY, async (entry) => {
        const { fragmentId } = JSON.parse(entry);
        const response = await fetchOdin(
            odinEndpoint,
            `/adobe/sites/cf/fragments/${encodeURIComponent(fragmentId)}`,
            authToken,
            {
                ignoreErrors: [404],
            },
        );
        if (response.status === 404) return;
        const fragment = await response.json();
        assertBulkPublishPaths([fragment.path], access);
    });
}

async function assertBulkPublishProject({ projectId, odinEndpoint, authToken, access, ...options }) {
    if (!access?.surfaces) return;
    const { fragment } = await readProjectFragment(odinEndpoint, projectId, authToken);
    const paths = getProjectPaths(fragment);
    const entries = getProjectSnapshots(fragment);
    if (!paths.length && !entries.length) {
        throw Object.assign(new Error('Cannot verify curator surfaces for an empty project'), { statusCode: 403 });
    }
    await assertBulkPublishEntries({ entries, odinEndpoint, authToken, access });
    await assertBulkPublishTargets({
        ...options,
        paths: resolvePaths(paths, getProjectLocales(fragment)),
        odinEndpoint,
        authToken,
        access,
    });
}

async function main(params) {
    if ((params.__ow_method || 'get').toLowerCase() !== 'get') {
        return errorResponse(405, 'Method not allowed');
    }
    const token = getBearerToken(params);
    if (!token) return errorResponse(401, 'Authorization failed');
    try {
        if (!(await isAllowed(token))) return errorResponse(401, 'Authorization failed');
    } catch {
        return errorResponse(401, 'Authorization failed');
    }
    try {
        return {
            statusCode: 200,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
            body: await getBulkPublishAccess(token),
        };
    } catch (error) {
        return errorResponse(error.statusCode, error.message);
    }
}

exports.main = exposeRequestId(main);
exports.requireBulkPublishAccess = requireBulkPublishAccess;
exports.assertBulkPublishPaths = assertBulkPublishPaths;
exports.assertBulkPublishTargets = assertBulkPublishTargets;
exports.assertBulkPublishEntries = assertBulkPublishEntries;
exports.assertBulkPublishProject = assertBulkPublishProject;
