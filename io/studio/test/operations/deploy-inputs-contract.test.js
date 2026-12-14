import appConfig from '@adobe/aio-cli-lib-app-config';
import { expect } from 'chai';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST = path.join(HERE, '../../app.config.yaml');
const WORKFLOW = path.join(HERE, '../../../../.github/workflows/io-studio-deploy.yaml');
const ACTIONS_DIR = path.join(HERE, '../../src/operations/actions');

/**
 * `aio app deploy` substitutes every $VAR in the manifest from the environment.
 * A var the deploy workflow does not export becomes an EMPTY STRING on the
 * deployed action: no warning, no failure, just an action that 500s the first
 * time a user calls it. That is how AOS_API_KEY once shipped empty.
 *
 * The operations actions deploy with the core Studio actions, so their inputs
 * must come from that step's env block or from a Vault step that exports them
 * into the job environment. A var is fine to omit ONLY if the code falls back.
 */
const DEFAULTED_IN_CODE = {
    PRODUCTS_ENDPOINT: 'https://14257-masstudio.adobeioruntime.net/api/v1/web/MerchAtScaleStudio/ost-products-read',
    PRODUCTS_CACHE_TTL_MS: 'DEFAULT_CACHE_TTL_MS (10 minutes)',
    SEARCH_TIMEOUT_MS: 'the search-cards base timeout (parseInt of an empty value is NaN)',
};

const read = (file) => fs.readFileSync(file, 'utf8');
const CORE_STEP = '- name: Deploy core Studio actions';

/** The parsed MerchAtScaleOperations actions, keyed by action name. */
async function operationsActions() {
    const { config } = await appConfig.coalesce(MANIFEST);
    return config.application.runtimeManifest.packages.MerchAtScaleOperations.actions;
}

/** Every $VAR the operations actions ask the deploy to substitute. */
async function manifestVars() {
    const inputs = Object.values(await operationsActions()).flatMap((action) => Object.values(action.inputs ?? {}));
    return new Set(inputs.flatMap((value) => [...String(value).matchAll(/\$([A-Z][A-Z0-9_]*)/g)].map((m) => m[1])));
}

/**
 * Vars in the core deploy step's env block, plus fields that unconditional Vault
 * steps before it export into the job environment. A step that may be skipped or
 * may fail without stopping the job exports nothing the core deploy can rely on.
 */
function workflowVars() {
    const src = read(WORKFLOW);
    const step = src.slice(src.indexOf(CORE_STEP));
    const envBlock = step.match(/env:\n([\s\S]*?)\n\s*run:/);
    const stepVars = envBlock ? [...envBlock[1].matchAll(/^\s+([A-Z][A-Z0-9_]*):/gm)].map((m) => m[1]) : [];
    const earlierSteps = src.slice(0, src.indexOf(CORE_STEP)).split(/\n\s+- name: /);
    const vaultVars = earlierSteps
        .filter((block) => !/\n\s+(if|continue-on-error):/.test(block))
        .flatMap((block) => [...block.matchAll(/env-fields: ([^\n]+)/g)])
        .flatMap((m) => m[1].split(/\s*,\s*/).map((field) => field.trim().toUpperCase()));
    return new Set([...stepVars, ...vaultVars]);
}

describe('operations deploy inputs contract', () => {
    it('finds the operations package and the core deploy step', async () => {
        expect((await operationsActions())['get-card'].function).to.equal('src/operations/actions/get-card.js');
        expect(read(WORKFLOW)).to.include(CORE_STEP);
        expect((await manifestVars()).size).to.be.above(0);
    });

    it('exports every operations input that has no fallback in code', async () => {
        const provided = workflowVars();
        const unprovided = [...(await manifestVars())].filter((name) => !provided.has(name) && !(name in DEFAULTED_IN_CODE));

        expect(
            unprovided,
            `deployed as empty strings, so the action 500s on first use: ${unprovided.join(', ')}`,
        ).to.deep.equal([]);
    });

    it('does not claim a fallback the code does not actually have', async () => {
        const { ProductCatalog } = await import('../../src/operations/services/product-catalog.js');
        const withNothing = new ProductCatalog(null, undefined, undefined);
        expect(withNothing.productsEndpoint).to.equal(DEFAULTED_IN_CODE.PRODUCTS_ENDPOINT);
        expect(withNothing.cacheTtlMs).to.equal(10 * 60 * 1000);

        // An empty string is what a missing deploy var actually looks like.
        const withEmpty = new ProductCatalog(null, '', '');
        expect(withEmpty.productsEndpoint).to.equal(DEFAULTED_IN_CODE.PRODUCTS_ENDPOINT);
        expect(withEmpty.cacheTtlMs).to.equal(10 * 60 * 1000);
    });

    it('falls back to the search base timeout when SEARCH_TIMEOUT_MS is not deployed', () => {
        const source = read(path.join(ACTIONS_DIR, 'search-cards.js'));
        expect(source).to.include('parseInt(params.SEARCH_TIMEOUT_MS, 10) || baseTimeout');
    });

    it('binds AOS_API_KEY for every action that reads it without a fallback', async () => {
        const offenders = [];
        for (const [name, action] of Object.entries(await operationsActions())) {
            const source = read(path.resolve(path.dirname(MANIFEST), action.function));
            const readsWithoutFallback = source.includes('params.AOS_API_KEY') && !source.includes('params.AOS_API_KEY ||');
            if (readsWithoutFallback && !('AOS_API_KEY' in (action.inputs ?? {}))) offenders.push(name);
        }
        expect(
            offenders,
            `read params.AOS_API_KEY with no fallback but the manifest does not bind it: ${offenders.join(', ')}`,
        ).to.deep.equal([]);
    });
});
