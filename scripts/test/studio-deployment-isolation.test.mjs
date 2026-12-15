import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import appConfig from '@adobe/aio-cli-lib-app-config';
import { deployActions, getDeploymentActions, getDeploymentRules } from '../../io/studio/scripts/deploy-actions.mjs';

const manifest = await appConfig.coalesce(new URL('../../io/studio/app.config.yaml', import.meta.url).pathname);

test('core deployment excludes AI actions but retains existing OST actions', () => {
    const actions = getDeploymentActions(manifest.config, 'core');
    assert.equal(actions.includes('MerchAtScaleStudio/ost-products-read'), true);
    assert.equal(actions.includes('MerchAtScaleStudio/ost-products-write'), true);
    assert.equal(actions.includes('MerchAtScaleStudio/ai-chat'), false);
    assert.equal(actions.includes('MerchAtScaleStudio/masa-api'), false);
});

const OPERATIONS_ACTIONS = [
    'get-card',
    'search-cards',
    'copy-card',
    'update-card',
    'get-fragment-variations',
    'create-grouped-variation',
    'search-offers',
    'get-offer-by-id',
    'list-products',
    'get-product-by-arrangement-code',
    'get-product-detail',
    'resolve-offer-selector',
    'link-card-to-offer',
    'create-release-cards',
    'list-context-cards',
];

test('core deployment includes every MerchAtScaleOperations action', () => {
    const core = getDeploymentActions(manifest.config, 'core');
    const assistant = getDeploymentActions(manifest.config, 'assistant');
    for (const name of OPERATIONS_ACTIONS) {
        assert.equal(core.includes(`MerchAtScaleOperations/${name}`), true, name);
        assert.equal(assistant.includes(`MerchAtScaleOperations/${name}`), false, name);
    }
});

test('operations actions keep their limits and auth annotations', () => {
    const { actions } = manifest.config.application.runtimeManifest.packages.MerchAtScaleOperations;
    assert.deepEqual(Object.keys(actions).sort(), [...OPERATIONS_ACTIONS].sort());
    assert.equal(actions['search-cards'].limits.timeout, 60000);
    assert.equal(actions['create-release-cards'].limits.timeout, 300000);
    for (const [name, action] of Object.entries(actions)) {
        assert.equal(action.web, 'yes', name);
        assert.equal(action.runtime, 'nodejs:22', name);
        assert.equal(action.annotations['require-adobe-auth'], false, name);
        assert.equal(action.annotations.final, true, name);
    }
});

test('assistant deployment includes only AI actions', () => {
    assert.deepEqual(getDeploymentActions(manifest.config, 'assistant'), ['MerchAtScaleStudio/ai-chat']);
});

test('deployment groups cover every action without overlap', () => {
    const core = getDeploymentActions(manifest.config, 'core');
    const assistant = getDeploymentActions(manifest.config, 'assistant');
    const masa = getDeploymentActions(manifest.config, 'masa');
    assert.deepEqual(masa, ['MerchAtScaleStudio/masa-api']);
    const total = Object.values(manifest.config.application.runtimeManifest.packages).reduce(
        (count, pkg) => count + Object.keys(pkg.actions).length,
        0,
    );
    assert.equal(new Set([...core, ...assistant, ...masa]).size, total);
    assert.equal(core.length + assistant.length + masa.length, total);
});

test('MASA action keeps raw HTTP, immutable inputs and its own preflight handler', () => {
    const action = manifest.config.application.runtimeManifest.packages.MerchAtScaleStudio.actions['masa-api'];
    assert.equal(action.web, 'raw');
    assert.equal(action.annotations.final, true);
    assert.equal(action.annotations['web-custom-options'], true);
    assert.equal(action.annotations['require-adobe-auth'], false);
    assert.equal(action.limits.timeout, 60000);
    for (const name of [
        'MASA_API_ENABLED',
        'MASA_API_SERVICE_TOKEN',
        'MASA_IDENTITY_PRIVATE_KEY_B64',
        'MASA_GATEWAY_CLIENT_SECRET',
        'MASA_GATEWAY_AUTH_CODE',
        'MASA_GATEWAY_API_KEY',
    ]) {
        assert.equal(Object.hasOwn(action.inputs, name), true);
    }
});

test('core deployment schedules only the unchanged hourly usage rollup', () => {
    assert.deepEqual(getDeploymentRules(manifest.config, 'core'), {
        actions: ['MerchAtScaleStudio/fragment-usage-rollup'],
        triggers: ['fragment-usage-hourly'],
        rules: ['fragment-usage-rollup-rule'],
    });
});

test('history cleanup has no scheduled or manual action in the manifest', () => {
    const pkg = manifest.config.application.runtimeManifest.packages.MerchAtScaleStudio;
    assert.equal(pkg.actions['history-cleanup'], undefined);
    assert.equal(pkg.triggers['history-cleanup-daily'], undefined);
    assert.equal(pkg.rules['history-cleanup-rule'], undefined);
});

test('the usage rollup fires on the clock, so a redeploy cannot restart its schedule', () => {
    // Every deploy recreates the trigger's feed. An interval alarm counts from that moment; a cron
    // alarm does not.
    const trigger = manifest.config.application.runtimeManifest.packages.MerchAtScaleStudio.triggers['fragment-usage-hourly'];
    assert.equal(trigger.feed, '/whisk.system/alarms/alarm');
    assert.equal(trigger.inputs.cron, '5 * * * *');
});

test('assistant deployment schedules nothing', () => {
    assert.deepEqual(getDeploymentRules(manifest.config, 'assistant'), { actions: [], triggers: [], rules: [] });
});

test('deployment groups cover every rule without overlap', () => {
    const core = getDeploymentRules(manifest.config, 'core').rules;
    const assistant = getDeploymentRules(manifest.config, 'assistant').rules;
    const total = Object.values(manifest.config.application.runtimeManifest.packages).reduce(
        (count, pkg) => count + Object.keys(pkg.rules ?? {}).length,
        0,
    );
    assert.equal(new Set([...core, ...assistant]).size, total);
    assert.equal(
        core.some((rule) => assistant.includes(rule)),
        false,
    );
});

test('unknown deployment groups fail closed', () => {
    assert.throws(() => getDeploymentActions(manifest.config, 'all'), /Unknown deployment group/);
});

const CACHE_FILE = 'last-deployed-actions.json';
const MARKER_FILE = 'last-deployed-namespace.json';

async function runDeploy({ marker, cacheNamespace, namespace, status = 0 }) {
    const distDir = await mkdtemp(join(tmpdir(), 'deploy-actions-'));
    await writeFile(join(distDir, CACHE_FILE), 'aio-cache');
    if (marker !== undefined) await writeFile(join(distDir, MARKER_FILE), marker);
    else if (cacheNamespace) await writeFile(join(distDir, MARKER_FILE), JSON.stringify({ namespace: cacheNamespace }));
    const logs = [];
    const spawned = [];
    const spawn = (...args) => {
        const cache = existsSync(join(distDir, CACHE_FILE)) ? readFileSync(join(distDir, CACHE_FILE), 'utf8') : undefined;
        spawned.push({ args, cache });
        return { status };
    };
    const config = {
        coalesce: async () => manifest,
        load: async () => ({ all: { application: { ow: { namespace } } } }),
    };
    const code = await deployActions('core', {
        config,
        spawn,
        deployRules: async () => {},
        distDir,
        env: { AIO_runtime_namespace: namespace },
        log: (line) => logs.push(line),
    });
    const read = (file) => readFile(join(distDir, file), 'utf8').catch(() => undefined);
    return { code, logs, spawned, distDir, cache: await read(CACHE_FILE), marker: await read(MARKER_FILE) };
}

const spawnedActions = (spawned) => spawned[0].args[1].filter((_, i, all) => all[i - 1] === '--action');

test('deploys all selected actions when the cache was recorded for a different namespace', async () => {
    const run = await runDeploy({ cacheNamespace: 'A', namespace: 'B' });
    assert.equal(run.spawned[0].cache, undefined);
    assert.deepEqual(spawnedActions(run.spawned), getDeploymentActions(manifest.config, 'core'));
    assert.deepEqual(JSON.parse(run.marker), { namespace: 'B' });
});

test('skips unchanged actions when the cache matches the current namespace', async () => {
    const run = await runDeploy({ cacheNamespace: 'A', namespace: 'A' });
    assert.equal(run.spawned[0].cache, 'aio-cache');
    assert.equal(
        run.logs.some((line) => line.includes('cache matches namespace A')),
        true,
    );
});

test('deploys everything when the cache is missing, unreadable or has no namespace', async () => {
    for (const marker of [undefined, 'not json', '{}']) {
        const run = await runDeploy({ marker, namespace: 'B' });
        assert.equal(run.spawned[0].cache, undefined);
        assert.deepEqual(spawnedActions(run.spawned), getDeploymentActions(manifest.config, 'core'));
    }
});

test('records the target namespace in the cache after a deploy', async () => {
    const ok = await runDeploy({ namespace: 'B' });
    assert.deepEqual(JSON.parse(ok.marker), { namespace: 'B' });
    const failed = await runDeploy({ namespace: 'B', status: 1 });
    assert.equal(failed.code, 1);
    assert.equal(failed.marker, undefined);
});

test('reports deployed or skipped actions and the reason, with no success message when nothing deployed because of a stale cache', async () => {
    const run = await runDeploy({ cacheNamespace: 'A', namespace: 'B' });
    const count = getDeploymentActions(manifest.config, 'core').length;
    assert.equal(
        run.logs.some(
            (line) =>
                line.includes(`${count} actions`) && line.includes('namespace B') && line.includes('recorded for namespace A'),
        ),
        true,
    );
    assert.equal(
        run.logs.some((line) => /success/i.test(line)),
        false,
    );
});

test('AI secret retrieval is separate from required core secrets', async () => {
    const workflow = await readFile(new URL('../../.github/workflows/io-studio-deploy.yaml', import.meta.url), 'utf8');
    assert.equal(/env-fields: aos_url,aos_api_key,ost_write_api_key,grafana_service_token\s*\n/.test(workflow), true);
    assert.equal(workflow.includes('run: node scripts/deploy-actions.mjs core'), true);
    assert.equal(workflow.includes('run: node scripts/deploy-actions.mjs assistant'), true);
    assert.equal(workflow.includes('run: node scripts/deploy-actions.mjs masa'), false);
});
