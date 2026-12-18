import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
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

export async function deployActions(
    group,
    { config = appConfig, spawn = spawnSync, deployRules = runtimeLib.deployActions } = {},
) {
    const { config: manifest } = await config.coalesce('app.config.yaml');
    const actions = getDeploymentActions(manifest, group);
    if (actions.length === 0) throw new Error('No actions selected; refusing an unfiltered deployment');
    const result = spawn(
        'npx',
        ['aio', 'app', 'deploy', '-v', '--force-deploy', ...actions.flatMap((action) => ['--action', action])],
        { stdio: 'inherit' },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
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
