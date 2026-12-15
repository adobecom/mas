import { spawnSync } from 'node:child_process';
import fsPromises from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import appConfig from '@adobe/aio-cli-lib-app-config';
import runtimeLib from '@adobe/aio-lib-runtime';

/** Keep the separately provisioned MASA adapter out of automatic core/assistant deployments. */
export function getDeploymentActions(config, group) {
    if (!['core', 'assistant', 'masa'].includes(group)) throw new Error(`Unknown deployment group: ${group}`);
    const selected = [];
    for (const [packageName, pkg] of Object.entries(config.application.runtimeManifest.packages)) {
        for (const [actionName, action] of Object.entries(pkg.actions)) {
            const actionGroup = actionName === 'masa-api' ? 'masa' : action.inputs?.AI_FOUNDRY_API_KEY ? 'assistant' : 'core';
            if (actionGroup === group) selected.push(`${packageName}/${actionName}`);
        }
    }
    return selected;
}

/**
 * Selects the rules that fire a group's actions, with their triggers and actions.
 *
 * `aio app deploy --action` deploys no triggers or rules, so these go in a second pass. It lists the
 * rules' actions too, because aio-lib-runtime rejects a rule whose action is outside its filter; an
 * action the first pass just deployed is unchanged, so it is not deployed again.
 */
export function getDeploymentRules(config, group) {
    const actions = getDeploymentActions(config, group);
    const selected = { actions: [], triggers: [], rules: [] };
    for (const [packageName, pkg] of Object.entries(config.application.runtimeManifest.packages)) {
        for (const [ruleName, rule] of Object.entries(pkg.rules ?? {})) {
            const action = `${packageName}/${rule.action}`;
            if (!actions.includes(action)) continue;
            selected.actions.push(action);
            selected.triggers.push(rule.trigger);
            selected.rules.push(ruleName);
        }
    }
    return selected;
}

const DEFAULT_DIST_DIR = fileURLToPath(new URL('../dist/', import.meta.url));
// Written by aio; with it present aio skips actions it believes are already deployed.
const AIO_CACHE_FILE = 'last-deployed-actions.json';
// Written by this script; aio's cache does not record which namespace it belongs to.
const NAMESPACE_MARKER_FILE = 'last-deployed-namespace.json';

/** Returns the namespace the aio cache was recorded for, or undefined when unknown. */
export async function readCachedNamespace(distDir, fs = fsPromises) {
    try {
        const { namespace } = JSON.parse(await fs.readFile(join(distDir, NAMESPACE_MARKER_FILE), 'utf8'));
        return typeof namespace === 'string' && namespace ? namespace : undefined;
    } catch {
        return undefined;
    }
}

/** Decides whether aio's cache may be reused for the target namespace. */
export function cacheDecision(cachedNamespace, targetNamespace) {
    if (!cachedNamespace) return { reuse: false, reason: 'no namespace recorded in cache' };
    if (cachedNamespace !== targetNamespace) {
        return { reuse: false, reason: `cache was recorded for namespace ${cachedNamespace}, target is ${targetNamespace}` };
    }
    return { reuse: true, reason: `cache matches namespace ${targetNamespace}` };
}

/** Records the namespace of the deployment that aio's cache now describes. */
export async function recordNamespace(distDir, namespace, fs = fsPromises) {
    await fs.mkdir(distDir, { recursive: true });
    await fs.writeFile(join(distDir, NAMESPACE_MARKER_FILE), JSON.stringify({ namespace }));
}

export async function deployActions(
    group,
    {
        config = appConfig,
        spawn = spawnSync,
        deployRules = runtimeLib.deployActions,
        distDir = DEFAULT_DIST_DIR,
        fs = fsPromises,
        log = console.log,
        env = process.env,
    } = {},
) {
    const { config: manifest } = await config.coalesce('app.config.yaml');
    const actions = getDeploymentActions(manifest, group);
    if (actions.length === 0) throw new Error('No actions selected; refusing an unfiltered deployment');
    // aio fills ow.namespace from this variable; reading it here keeps config loading after the deploy.
    const namespace = env.AIO_runtime_namespace;
    const decision = namespace
        ? cacheDecision(await readCachedNamespace(distDir, fs), namespace)
        : { reuse: false, reason: 'target namespace unknown' };
    if (decision.reuse) {
        log(`${decision.reason}; unchanged actions may be skipped`);
    } else {
        await fs.rm(join(distDir, AIO_CACHE_FILE), { force: true });
        log(`Deploying ${actions.length} actions to namespace ${namespace}: ${decision.reason}`);
    }
    const result = spawn('npx', ['aio', 'app', 'deploy', '-v', ...actions.flatMap((action) => ['--action', action])], {
        stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
    if (namespace) await recordNamespace(distDir, namespace, fs);
    const rules = getDeploymentRules(manifest, group);
    if (rules.rules.length > 0) {
        const { all } = await config.load();
        await deployRules(all.application, { filterEntities: rules });
    }
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exitCode = await deployActions(process.argv[2]);
}
