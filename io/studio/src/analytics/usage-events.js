const { init } = require('@adobe/aio-lib-state');
const { Core } = require('@adobe/aio-sdk');
const { getBearerToken, isAllowed, parseOwBody } = require('../../utils.js');
const { exposeRequestId } = require('../response-headers.js');

const DAY = 86400000;
const RETENTION_DAYS = 30;
const MAX_REPORT_EVENTS = 10000;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SURFACE = /^[a-z][a-z0-9-]{0,49}$/;
const EVENTS = ['view', 'edit', 'publish'];
const KINDS = ['card', 'collection', 'placeholder', 'bulkPublish', 'promotion'];
const ENVIRONMENTS = ['e59433', 'e59471', 'e155390'];
const STUDIO_ORG_ID = '3B962FB55F5F922E0A495C88';

function counters() {
    return { view: 0, edit: 0, publish: 0 };
}

function response(statusCode, body) {
    return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body };
}

async function hasStudioAccess(token) {
    if (!(await isAllowed(token, 'mas-studio'))) return false;
    const result = await fetch('https://ims-na1.adobelogin.com/ims/organizations/v5', {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) throw new Error('Unable to verify Studio membership');
    const organizations = await result.json();
    return organizations.some(
        ({ orgRef, groups }) =>
            orgRef?.authSrc === 'AdobeOrg' &&
            [STUDIO_ORG_ID, `${STUDIO_ORG_ID}@AdobeOrg`].includes(orgRef.ident) &&
            groups?.some(({ groupName }) => /^GRP-ODIN-MAS-/i.test(groupName)),
    );
}

function validateEvent({ id, fragmentId, event, kind, surfaces }) {
    return (
        UUID.test(id) &&
        UUID.test(fragmentId) &&
        EVENTS.includes(event) &&
        KINDS.includes(kind) &&
        Array.isArray(surfaces) &&
        surfaces.length <= 30 &&
        surfaces.every((surface) => SURFACE.test(surface))
    );
}

async function readEvents(state, environment, since, surface) {
    const prefix = `studioUsage_${environment}_`;
    const firstDay = new Date(since).toISOString().slice(0, 10);
    const keys = new Set();
    const match = surface === 'all' ? `${prefix}*` : `${prefix}*_${surface}_*`;
    for await (const page of state.list({ match })) {
        for (const key of page.keys) {
            if (key.slice(prefix.length, prefix.length + 10) < firstDay) continue;
            keys.add(key);
            if (keys.size > MAX_REPORT_EVENTS) return null;
        }
    }
    const events = [];
    const selected = [...keys];
    for (let i = 0; i < selected.length; i += 50) {
        const batch = await Promise.all(selected.slice(i, i + 50).map((key) => state.get(key)));
        for (const record of batch) {
            if (!record) continue;
            const event = JSON.parse(record.value);
            if (event.at >= since) events.push(event);
        }
    }
    return events;
}

/**
 * Aggregates anonymous operation events. A multi-surface event counts once overall and in each surface.
 * @param {object[]} events retained operation events
 * @param {number} since report window start
 * @param {number} until report window end
 * @param {string} surface selected surface or all
 * @returns {object} totals, trends, busiest UTC hours, and most viewed/saved fragments
 */
function summarizeEvents(events, since, until, surface = 'all') {
    const totals = counters();
    const surfaces = new Map();
    const features = new Map();
    const fragments = new Map();
    const days = new Map();
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, ...counters() }));
    for (let day = since; day <= until; day += DAY) {
        days.set(new Date(day).toISOString().slice(0, 10), counters());
    }
    days.set(new Date(until).toISOString().slice(0, 10), counters());
    let firstEventAt = null;
    for (const item of events) {
        if (item.at < since || item.at > until || (surface !== 'all' && !item.surfaces.includes(surface))) continue;
        firstEventAt = Math.min(firstEventAt ?? item.at, item.at);
        totals[item.event] += 1;
        for (const target of item.surfaces) {
            if (!surfaces.has(target)) surfaces.set(target, counters());
            surfaces.get(target)[item.event] += 1;
        }
        if (!features.has(item.kind)) features.set(item.kind, counters());
        features.get(item.kind)[item.event] += 1;
        if (!fragments.has(item.fragmentId)) {
            fragments.set(item.fragmentId, { fragmentId: item.fragmentId, kind: item.kind, ...counters() });
        }
        fragments.get(item.fragmentId)[item.event] += 1;
        const date = new Date(item.at);
        days.get(date.toISOString().slice(0, 10))[item.event] += 1;
        hours[date.getUTCHours()][item.event] += 1;
    }
    const top = (event) =>
        [...fragments.values()]
            .filter((item) => ['card', 'collection'].includes(item.kind) && item[event] > 0)
            .sort((a, b) => b[event] - a[event] || a.fragmentId.localeCompare(b.fragmentId))
            .slice(0, 10);
    return {
        since: new Date(since).toISOString(),
        until: new Date(until).toISOString(),
        firstEventAt: firstEventAt === null ? null : new Date(firstEventAt).toISOString(),
        totals,
        surfaces: Object.fromEntries(surfaces),
        features: [...features].map(([kind, counts]) => ({ kind, ...counts })),
        days: [...days].map(([day, counts]) => ({ day, ...counts })),
        hours,
        topViewed: top('view'),
        topEdited: top('edit'),
    };
}

/**
 * Records Studio-observed operations or returns a shared report for an AEM environment.
 * Events expire after 30 days and contain no user identity, tokens, titles, or content.
 * @param {object} params authenticated Runtime request
 * @returns {Promise<object>} HTTP action response
 */
async function main(params) {
    const method = (params.__ow_method ?? 'get').toLowerCase();
    if (!['get', 'post'].includes(method)) return response(405, { error: 'Method not allowed' });
    try {
        if (!(await hasStudioAccess(getBearerToken(params)))) return response(403, { error: 'Studio access required' });
        const input = parseOwBody(params);
        if (!ENVIRONMENTS.includes(input.environment)) return response(400, { error: 'Invalid AEM environment' });
        const now = Date.now();
        if (method === 'post') {
            if (!validateEvent(input)) return response(400, { error: 'Invalid usage event' });
            const state = await init();
            const day = new Date(now).toISOString().slice(0, 10);
            const { id, fragmentId, event, kind } = input;
            const surfaces = [...new Set(input.surfaces.length ? input.surfaces : ['other'])].sort();
            await state.put(
                `studioUsage_${input.environment}_${day}_${surfaces.join('_')}_${id}`,
                JSON.stringify({ fragmentId, event, kind, surfaces, at: now }),
                { ttl: RETENTION_DAYS * 86400 },
            );
            return response(202, { recorded: true });
        }
        const days = Number(input.days ?? 7);
        const surface = input.surface ?? 'all';
        if (![1, 7, 30].includes(days) || !SURFACE.test(surface)) return response(400, { error: 'Invalid report selection' });
        const state = await init();
        const since = now - days * DAY;
        const events = await readEvents(state, input.environment, since, surface);
        if (!events) return response(413, { error: 'Choose a shorter activity period; this report exceeds 10000 events.' });
        return response(200, summarizeEvents(events, since, now, surface));
    } catch (error) {
        Core.Logger('studio-usage-events').error('Studio usage request failed', error);
        return response(503, { error: 'Studio activity is unavailable' });
    }
}

exports.main = exposeRequestId(main);
exports.summarizeEvents = summarizeEvents;
