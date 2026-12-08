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

/** The MerchAtScaleOperations block of the manifest, up to the next package. */
function operationsManifest() {
    const src = read(MANIFEST);
    const start = src.indexOf('MerchAtScaleOperations:');
    const next = src.slice(start + 1).search(/\n {12}[A-Za-z]+:\n {16}license:/);
    return next === -1 ? src.slice(start) : src.slice(start, start + 1 + next);
}

/** Every $VAR the operations package asks the deploy to substitute. */
function manifestVars() {
    return new Set([...operationsManifest().matchAll(/\$([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]));
}

/** Vars in the core deploy step's env block, plus fields Vault steps export into the job environment. */
function workflowVars() {
    const src = read(WORKFLOW);
    const step = src.slice(src.indexOf('- name: Deploy core Studio actions'));
    const envBlock = step.match(/env:\n([\s\S]*?)\n\s*run:/);
    const stepVars = envBlock ? [...envBlock[1].matchAll(/^\s+([A-Z][A-Z0-9_]*):/gm)].map((m) => m[1]) : [];
    const coreVaultSteps = src.slice(0, src.indexOf('- name: Deploy core Studio actions'));
    const vaultVars = [...coreVaultSteps.matchAll(/env-fields: ([a-z0-9_,]+)/g)].flatMap((m) =>
        m[1].split(',').map((field) => field.toUpperCase()),
    );
    return new Set([...stepVars, ...vaultVars]);
}

describe('operations deploy inputs contract', () => {
    it('finds the operations package and the core deploy step', () => {
        expect(operationsManifest()).to.include('function: src/operations/actions/get-card.js');
        expect(read(WORKFLOW)).to.include('- name: Deploy core Studio actions');
        expect(manifestVars().size).to.be.above(0);
    });

    it('exports every operations input that has no fallback in code', () => {
        const provided = workflowVars();
        const unprovided = [...manifestVars()].filter((name) => !provided.has(name) && !(name in DEFAULTED_IN_CODE));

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

    it('binds AOS_API_KEY for every action that reads it without a fallback', () => {
        const chunks = operationsManifest().split('function: src/operations/actions/');
        const offenders = [];
        for (let i = 1; i < chunks.length; i += 1) {
            const name = chunks[i].slice(0, chunks[i].indexOf('.js') + 3);
            const source = read(path.join(ACTIONS_DIR, name));
            const readsWithoutFallback = source.includes('params.AOS_API_KEY') && !source.includes('params.AOS_API_KEY ||');
            if (readsWithoutFallback && !chunks[i].includes('AOS_API_KEY')) offenders.push(name);
        }
        expect(
            offenders,
            `read params.AOS_API_KEY with no fallback but the manifest does not bind it: ${offenders.join(', ')}`,
        ).to.deep.equal([]);
    });
});
