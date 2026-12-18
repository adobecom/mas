import { expect } from '@esm-bundle/chai';
import { html } from 'lit';
import { fixture, fixtureCleanup, waitUntil } from '@open-wc/testing-helpers/pure';
import { sendKeys } from '@web/test-runner-commands';
import sinon from 'sinon';
import '../../src/swc.js';
import '../../src/mas-confirm-dialog.js';
import '../../src/mas-folder-picker.js';
import Store from '../../src/store.js';
import Events from '../../src/events.js';
import { Router } from '../../src/router.js';
import {
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    PAGE_NAMES,
    TAG_MERCH_CARD,
    TAG_MODEL_ID_MAPPING,
    WCS_LANDSCAPE_DRAFT,
} from '../../src/constants.js';
import { MasBaselineCards } from '../../src/baselines/mas-baseline-cards.js';
import { MasOfferField } from '../../src/common/components/mas-offer-field.js';
import { clearProductCache } from '../../src/services/product-api.js';
import { Wcs } from '../../../web-components/src/wcs.js';

const CARD_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const FOLDER = '/content/dam/mas/acom-cc/en_US/mini-compare';

const wcsOffer = (commitment, term) => ({
    productArrangementCode: 'ccsn_direct_individual',
    commitment,
    term,
    marketSegments: ['COM'],
    productArrangement: { productCode: 'CCSN' },
});

const OFFERS = {
    'ccpro-abm': wcsOffer('YEAR', 'MONTHLY'),
    'ccpro-abm-team': wcsOffer('YEAR', 'MONTHLY'),
    'ccpro-abm-trial': wcsOffer('YEAR', 'MONTHLY'),
    'ccpro-m2m': wcsOffer('MONTH', 'MONTHLY'),
    'ccpro-puf': wcsOffer('YEAR', 'ANNUAL'),
    'ccpro-m2m-alt': wcsOffer('MONTH', 'MONTHLY'),
    'ccpro-abm-edu': { ...wcsOffer('YEAR', 'MONTHLY'), marketSegments: ['EDU'] },
};

const longText = { type: 'long-text', multiple: false, mimeType: 'text/html' };
const field = (name, values, options = {}) => ({ name, type: 'text', multiple: false, values, ...options });

const createCard = ({
    id = CARD_ID,
    path = `${FOLDER}/cc-pro-individual`,
    modelPath = CARD_MODEL_PATH,
    osi = 'ccpro-abm',
} = {}) => ({
    id,
    title: 'CC: Mini Compare Mweb: CC Pro: Individual: default',
    path,
    model: { id: TAG_MODEL_ID_MAPPING[TAG_MERCH_CARD], path: modelPath },
    tags: [],
    fields: [
        field('variant', ['mini-compare-chart-mweb']),
        field('osi', [osi]),
        field('cardTitle', ['<h3>Creative Cloud Pro</h3>']),
        field('prices', ['<p><span is="inline-price" data-wcs-osi="ccpro-abm"></span></p>'], longText),
        field(
            'ctas',
            [
                '<p><a is="checkout-link" data-wcs-osi="ccpro-abm" data-analytics-id="buy-now">Buy now</a><a is="checkout-link" data-wcs-osi="ccpro-abm-trial" data-analytics-id="free-trial">Free trial</a></p>',
            ],
            longText,
        ),
        field('callout', [''], longText),
    ],
});

const notFound = () => Object.assign(new Error('Fragment not found'), { status: 404 });

describe('mas-baseline-cards', () => {
    let sandbox;
    let service;
    let repository;
    let createdFragments;
    let initialSearch;
    let initialPage;
    let initialLandscape;
    let initialBaselines;

    const createRepository = (fragments = { [CARD_ID]: createCard() }) => {
        const getById = sandbox.stub().callsFake(async (id) => {
            if (!fragments[id]) throw new Error('Failed to get fragment: 404 Not Found');
            return fragments[id];
        });
        return {
            aem: {
                tags: { exists: sandbox.stub().resolves(true) },
                saveValidTags: sandbox.stub().callsFake(async (id, tags) => tags),
                sites: {
                    cf: {
                        fragments: {
                            getById,
                            getByPath: sandbox.stub().callsFake(async (path) => {
                                const fragment =
                                    createdFragments.get(path) ??
                                    Object.values(fragments).find((pasted) => pasted.path === path);
                                if (!fragment) throw notFound();
                                return fragment;
                            }),
                            getWithEtag: sandbox.stub().callsFake(async (id) => {
                                const fragment = [...createdFragments.values(), ...Object.values(fragments)].find(
                                    (candidate) => candidate.id === id,
                                );
                                return structuredClone(fragment);
                            }),
                            save: sandbox.stub().callsFake(async (fragment) => {
                                createdFragments.set(fragment.path, fragment);
                                return fragment;
                            }),
                            ensureFolderExists: sandbox.stub().resolves(true),
                        },
                    },
                },
            },
            createFragment: sandbox
                .stub()
                .callsFake(async ({ modelId, parentPath, name, fields = [], data = {}, tags = [] }) => {
                    const path = `${parentPath}/${name}`;
                    const dataFields = Object.entries(data).map(([field, value]) => ({ name: field, values: [value].flat() }));
                    const fragment = {
                        id: path,
                        path,
                        model: { id: modelId },
                        fields: [...fields, ...dataFields],
                        tags: tags.map((id) => ({ id })),
                    };
                    createdFragments.set(path, fragment);
                    return fragment;
                }),
            processError: sandbox.stub(),
        };
    };

    const mount = () => fixture(html`<mas-baseline-cards></mas-baseline-cards>`);

    const query = (el, selector) => el.shadowRoot.querySelector(selector);
    const createButton = (el) => query(el, '.create-actions sp-button');
    const statuses = (el) => [...el.shadowRoot.querySelectorAll('sp-table-cell.status')].map(({ dataset }) => dataset.status);
    const offerField = (el, plan, role = 'osi') =>
        query(el, `.plan[data-plan="${plan}"] .offer[data-role="${role}"] mas-offer-field`);
    const offerButton = (el, plan, role = 'osi') => offerField(el, plan, role).shadowRoot.querySelector('sp-action-button');
    const removeButton = (el, plan, role = 'osi') =>
        query(el, `.plan[data-plan="${plan}"] .offer[data-role="${role}"] > sp-action-button`);

    const pasteLinks = async (el, text) => {
        const links = query(el, '#links');
        links.value = text;
        links.dispatchEvent(new Event('input'));
        await el.updateComplete;
    };

    const selectOffer = async (el, plan, osi, role = 'osi') => {
        await waitUntil(() => offerField(el, plan, role), 'offers not shown');
        offerField(el, plan, role).dispatchEvent(new CustomEvent('change', { detail: { osi, offer: null } }));
        await el.updateComplete;
    };

    const beforeUnloadPrevented = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
    };

    const allDone = (el) => statuses(el).every((status) => ['created', 'baselines-enabled'].includes(status));

    const waitForCreatable = (el, rows) =>
        waitUntil(
            () => el.shadowRoot.querySelectorAll('sp-table-row').length === rows && !createButton(el).disabled,
            'Create is not enabled',
        );

    const resolveDraftOffers = (draftOffers) => {
        service.resolveOfferSelectors = ({ wcsOsi }) => {
            const draftOffer = Store.landscape.value === WCS_LANDSCAPE_DRAFT ? draftOffers[wcsOsi] : undefined;
            return [Promise.resolve([draftOffer ?? OFFERS[wcsOsi]])];
        };
    };

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        clearProductCache();
        createdFragments = new Map();
        service = document.createElement('mas-commerce-service');
        service.collectPriceOptions = ({ wcsOsi }) => ({ wcsOsi });
        service.flushWcsCache = sandbox.stub();
        service.resolveOfferSelectors = ({ wcsOsi }) => [Promise.resolve([OFFERS[wcsOsi]])];
        service.flushWcsCache = () => {};
        document.body.append(service);
        initialSearch = Store.search.get();
        initialPage = Store.page.get();
        initialLandscape = Store.landscape.get();
        initialBaselines = Store.baselines.list.data.get();
        Store.search.set((prev) => ({ ...prev, path: 'acom-cc' }));
        repository = createRepository();
        sandbox.stub(MasBaselineCards.prototype, 'repository').get(() => repository);
    });

    afterEach(() => {
        fixtureCleanup();
        service.remove();
        sandbox.restore();
        Store.filters.set((prev) => ({ ...prev, locale: 'en_US' }));
        Store.search.set(initialSearch);
        Store.page.set(initialPage);
        Store.landscape.set(initialLandscape);
        Store.baselines.list.data.set(initialBaselines);
        Store.baselines.creating.set(false);
        Store.confirmDialogOptions.set(null);
        clearProductCache();
    });

    it('switches the locale to en_US when it opens', async () => {
        Store.filters.set((prev) => ({ ...prev, locale: 'fr_FR' }));

        await mount();

        expect(Store.filters.value.locale).to.equal('en_US');
    });

    it('reports why a pasted link cannot be used', async () => {
        const ids = {
            missing: '11111111-1111-4111-8111-111111111111',
            collection: '22222222-2222-4222-8222-222222222222',
            baseline: '33333333-3333-4333-8333-333333333333',
            sandbox: '44444444-4444-4444-8444-444444444444',
            french: '55555555-5555-4555-8555-555555555555',
        };
        repository = createRepository({
            [CARD_ID]: createCard(),
            [ids.collection]: createCard({ id: ids.collection, modelPath: COLLECTION_MODEL_PATH }),
            [ids.baseline]: createCard({
                id: ids.baseline,
                path: '/content/dam/mas/acom-cc/en_US/baselines/mini-compare-chart-mweb/ccsn_direct_individual/baseline',
            }),
            [ids.sandbox]: createCard({ id: ids.sandbox, path: '/content/dam/mas/sandbox/en_US/cards/card' }),
            [ids.french]: createCard({ id: ids.french, path: '/content/dam/mas/acom-cc/fr_FR/mini-compare/card' }),
        });
        const el = await mount();

        await pasteLinks(
            el,
            [
                `https://mas.adobe.com/studio.html#page=fragment-editor&fragmentId=${CARD_ID}&path=acom-cc`,
                ...Object.values(ids),
                `https://mas.adobe.com/studio.html#page=content&path=acom-cc&query=${CARD_ID}`,
            ].join('\n'),
        );
        await waitUntil(() => !el.shadowRoot.querySelector('.link sp-progress-circle'), 'links not loaded');

        const errors = [...el.shadowRoot.querySelectorAll('.link')].map(
            (link) => link.querySelector('.link-error')?.textContent ?? '',
        );
        expect(errors).to.deep.equal([
            '',
            'Not found.',
            'Not a card.',
            'A baseline, not a card.',
            'Surface sandbox, not acom-cc.',
            'Locale fr_FR, not en_US.',
            'Already added.',
        ]);
        await waitUntil(() => query(el, '.links-announcement').textContent, 'link errors not announced');
        const announcement = query(el, '.links-announcement').textContent;
        expect(announcement).to.include(`${ids.missing}: Not found.`);
        expect(announcement).to.include('CC: Mini Compare Mweb: CC Pro: Individual: default: Not a card.');
    });

    it('retries a link that failed to load on the next edit', async () => {
        const { getById } = repository.aem.sites.cf.fragments;
        getById.onFirstCall().rejects(new Error('Failed to get fragment: 503 Service Unavailable'));
        const el = await mount();

        await pasteLinks(el, CARD_ID);
        await waitUntil(() => query(el, '.link-error'), 'no load error');
        expect(query(el, '.link-error').textContent).to.equal('Failed to get fragment: 503 Service Unavailable');

        await pasteLinks(el, `${CARD_ID}\n`);
        await waitUntil(() => query(el, '.link sp-icon-checkmark-circle'), 'link not retried');

        expect(getById.callCount).to.equal(2);
    });

    it('debounces fragment retries until 300 ms after the last links input', async () => {
        const { getById } = repository.aem.sites.cf.fragments;
        getById.rejects(new Error('Failed to get fragment: 503 Service Unavailable'));
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitUntil(() => query(el, '.link-error'), 'no load error');
        const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

        await pasteLinks(el, `${CARD_ID}\n`);
        await clock.tickAsync(200);
        await pasteLinks(el, `${CARD_ID}\n\n`);
        await clock.tickAsync(299);
        expect(getById.callCount).to.equal(1);

        await clock.tickAsync(1);
        expect(getById.callCount).to.equal(2);
    });

    it('debounces regrouping cards with unresolved offers until the last links input settles', async () => {
        repository = createRepository({ [CARD_ID]: createCard({ osi: 'unresolved' }) });
        const resolve = sandbox.spy(service, 'resolveOfferSelectors');
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitUntil(() => query(el, '.link-error'), 'no unresolved offer error');
        const calls = resolve.callCount;
        const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

        await pasteLinks(el, `${CARD_ID}\n`);
        await clock.tickAsync(200);
        await pasteLinks(el, `${CARD_ID}\n\n`);
        await clock.tickAsync(299);
        expect(resolve.callCount).to.equal(calls);

        await clock.tickAsync(1);
        await el.updateComplete;
        expect(resolve.callCount).to.equal(calls + 1);
    });

    it('disables Create without cards and while an offer is invalid', async () => {
        const el = await mount();
        expect(createButton(el).disabled).to.be.true;

        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        await selectOffer(el, 'm2m', 'ccpro-puf');
        await waitUntil(() => offerField(el, 'm2m').error, 'no offer error');

        expect(offerField(el, 'm2m').error).to.equal(
            'The ccsn_direct_individual offer is YEAR / ANNUAL, M2M needs MONTH / MONTHLY.',
        );
        expect(createButton(el).disabled).to.be.true;
    });

    it('reports a conflict in a negative toast, keeps unsaved changes and does not retry it', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        let conflictPath;
        repository.createFragment.onSecondCall().callsFake(async ({ parentPath, name }) => {
            const path = `${parentPath}/${name}`;
            conflictPath = path;
            createdFragments.set(path, { id: path, path, model: { id: 'other-model' }, fields: [], tags: [] });
            throw new Error('Failed to create fragment: 409 Conflict');
        });
        const toast = sandbox.spy(Events.toast, 'emit');

        createButton(el).click();
        await waitUntil(() => toast.called, 'conflict toast not shown');
        await el.updateComplete;

        expect(statuses(el)).to.deep.equal(['created', 'baselines-enabled', 'conflict']);
        expect(query(el, 'sp-table-cell.status[data-status="conflict"] sp-status-light').variant).to.equal('negative');
        expect(query(el, 'sp-table-cell.status[data-status="conflict"]').textContent).to.include('Conflict');
        expect(query(el, 'sp-table-cell.status[data-status="conflict"] .item-differences').textContent).to.include('Model');
        const existingLink = query(el, 'sp-table-cell.status[data-status="conflict"] a');
        expect(existingLink.textContent.trim()).to.equal('Open existing fragment');
        expect(existingLink.getAttribute('aria-label')).to.equal(
            `Open existing fragment for ${el.items.find(({ path }) => path === conflictPath).title}`,
        );
        expect(existingLink.target).to.equal('_blank');
        expect(existingLink.getAttribute('href')).to.include(`fragmentId=${encodeURIComponent(conflictPath)}`);
        expect(toast.calledOnceWithExactly({ variant: 'negative', content: '1 of 3 items could not be created.' })).to.be.true;
        expect(createButton(el).disabled).to.be.true;
        expect(el.hasChanges).to.be.true;
    });

    it('reports failed and blocked items in a negative toast and retries only them on the next Create', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        repository.aem.sites.cf.fragments.save.onFirstCall().rejects(new Error('Failed to save card.'));
        const toast = sandbox.spy(Events.toast, 'emit');

        createButton(el).click();
        await waitUntil(() => toast.called, 'failure toast not shown');
        await el.updateComplete;

        expect(statuses(el)).to.deep.equal(['created', 'failed', 'blocked']);
        expect(toast.calledOnceWithExactly({ variant: 'negative', content: '2 of 3 items could not be created.' })).to.be.true;
        expect(el.running).to.be.false;
        expect(createButton(el).disabled).to.be.false;

        createButton(el).click();
        await waitUntil(() => toast.calledTwice, 'retry toast not shown');
        await el.updateComplete;

        expect(statuses(el)).to.deep.equal(['exists', 'baselines-enabled', 'created']);
        expect(repository.createFragment.callCount).to.equal(2);
    });

    it('shows a card whose offer cannot be resolved and groups it once its offer resolves on the next edit', async () => {
        const unresolvedId = '66666666-6666-4666-8666-666666666666';
        repository = createRepository({ [unresolvedId]: createCard({ id: unresolvedId, osi: 'ccpro-new' }) });
        const el = await mount();

        await pasteLinks(el, unresolvedId);
        await waitUntil(() => query(el, '.link-error'), 'unresolved offer not reported');
        expect(query(el, '.link-error').textContent).to.equal('Its offer could not be resolved.');
        expect(query(el, '.product')).to.be.null;

        OFFERS['ccpro-new'] = wcsOffer('YEAR', 'MONTHLY');
        try {
            await pasteLinks(el, `${unresolvedId}\n`);
            await waitUntil(() => query(el, '.product'), 'card not grouped after its offer resolved');
        } finally {
            delete OFFERS['ccpro-new'];
        }

        expect(query(el, '.link-error')).to.be.null;
        expect(query(el, '.product').dataset.product).to.equal('ccsn_direct_individual');
    });

    it('requests a card offer from WCS again on the next edit once its lookup failed', async () => {
        const unresolvedId = '66666666-6666-4666-8666-666666666667';
        repository = createRepository({ [unresolvedId]: createCard({ id: unresolvedId, osi: 'ccpro-wcs' }) });
        const wcs = Wcs({
            settings: { env: 'PROD', wcsURL: 'https://wcs.test/artifact', wcsApiKey: 'test', landscape: 'PUBLISHED' },
        });
        service.collectPriceOptions = ({ wcsOsi }) => ({ wcsOsi: [wcsOsi], country: 'US', language: 'en' });
        service.resolveOfferSelectors = wcs.resolveOfferSelectors;
        service.flushWcsCache = wcs.flushWcsCacheInternal;
        const fetch = sandbox.stub(window, 'fetch').callThrough();
        const wcsFetch = fetch.withArgs(sinon.match(/^https:\/\/wcs\.test\//));
        wcsFetch.resolves(new Response('', { status: 503 }));
        const el = await mount();

        await pasteLinks(el, unresolvedId);
        await waitUntil(() => query(el, '.link-error'), 'unresolved offer not reported');

        const offer = { ...wcsOffer('YEAR', 'MONTHLY'), offerSelectorIds: ['ccpro-wcs'] };
        wcsFetch.resolves(new Response(JSON.stringify({ resolvedOffers: [offer] })));
        await pasteLinks(el, `${unresolvedId}\n`);
        await waitUntil(() => query(el, '.product'), 'card not grouped after WCS recovered');

        const offerRequests = wcsFetch.args.filter(
            ([url]) => new URL(url).searchParams.get('offer_selector_ids') === 'ccpro-wcs',
        );
        expect(offerRequests).to.have.lengthOf(2);
        expect(query(el, '.link-error')).to.be.null;
    });

    it('resolves a card whose offer is only in Draft once the landscape switches to Draft', async () => {
        const draftId = '77777777-7777-4777-8777-777777777777';
        repository = createRepository({ [draftId]: createCard({ id: draftId, osi: 'ccpro-draft' }) });
        resolveDraftOffers({ 'ccpro-draft': wcsOffer('YEAR', 'MONTHLY') });
        const el = await mount();
        await pasteLinks(el, draftId);
        await waitUntil(() => query(el, '.link-error'), 'unresolved offer not reported');

        Store.landscape.set(WCS_LANDSCAPE_DRAFT);

        await waitUntil(() => query(el, '.product'), 'card not grouped in the Draft landscape');
        expect(query(el, '.link-error')).to.be.null;
    });

    it('checks the selected offers again once the landscape changes, without the offers of the previous one', async () => {
        resolveDraftOffers({ 'ccpro-m2m': wcsOffer('YEAR', 'ANNUAL') });
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);

        Store.landscape.set(WCS_LANDSCAPE_DRAFT);

        await waitUntil(() => offerField(el, 'm2m').error, 'offer not checked again in the Draft landscape');
        expect(offerField(el, 'm2m').error).to.equal(
            'The ccsn_direct_individual offer is YEAR / ANNUAL, M2M needs MONTH / MONTHLY.',
        );
        expect(createButton(el).disabled).to.be.true;
        await waitUntil(() => offerField(el, 'm2m').details.term === 'ANNUAL', 'offer details not resolved in Draft');
        await offerField(el, 'm2m').updateComplete;
        const details = offerField(el, 'm2m').shadowRoot.querySelector('.offer-details').textContent;
        expect(details).to.include('Commitment: YEAR');
        expect(details).to.include('Term: ANNUAL');
    });

    it('drops old landscape checks and planned offers while replacement checks are pending', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        service.resolveOfferSelectors = ({ wcsOsi }) => [gate.then(() => [OFFERS[wcsOsi]])];

        Store.landscape.set(WCS_LANDSCAPE_DRAFT);
        await el.updateComplete;
        try {
            expect(el.checks.size).to.equal(0);
            expect(el.items.some(({ plan }) => plan === 'm2m')).to.be.false;
        } finally {
            release();
        }
        await waitForCreatable(el, 5);
    });

    it('drops planned items for edited offers until the new offers are checked', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        service.resolveOfferSelectors = ({ wcsOsi }) => [gate.then(() => [OFFERS[wcsOsi]])];

        await selectOffer(el, 'm2m', 'ccpro-m2m-alt');
        try {
            expect(el.items.some(({ plan }) => plan === 'm2m')).to.be.false;
        } finally {
            release();
        }
        await waitForCreatable(el, 5);
    });

    it('ignores the resolved change event for an already selected offer', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);
        const offers = el.offers;
        const checks = el.checks;

        offerField(el, 'm2m').dispatchEvent(
            new CustomEvent('change', { detail: { osi: 'ccpro-m2m', offer: OFFERS['ccpro-m2m'] } }),
        );
        await el.updateComplete;

        expect(el.offers).to.equal(offers);
        expect(el.checks).to.equal(checks);
    });

    it('removes the products and items of all cards once their links are cleared, with a card whose offer is unresolved', async () => {
        const unresolvedId = '66666666-6666-4666-8666-666666666666';
        repository = createRepository({
            [CARD_ID]: createCard(),
            [unresolvedId]: createCard({ id: unresolvedId, path: `${FOLDER}/cc-pro-new`, osi: 'ccpro-new' }),
        });
        const el = await mount();
        await pasteLinks(el, `${CARD_ID}\n${unresolvedId}`);
        await waitForCreatable(el, 3);
        expect(query(el, '.link-error').textContent).to.equal('Its offer could not be resolved.');

        await pasteLinks(el, '');
        await waitUntil(() => !el.grouping && !query(el, '.product'), 'products of the removed cards kept');

        expect(statuses(el)).to.have.length(0);
        expect(createButton(el).disabled).to.be.true;
    });

    it('names a product after the product catalog, keeping its PA code in the details', async () => {
        sandbox.stub(sessionStorage, 'getItem').callsFake((key) => (key === 'masAccessToken' ? 'token' : null));
        sandbox.stub(window, 'fetch').resolves({
            ok: true,
            json: async () => [{ arrangement_code: 'ccsn_direct_individual', copy: { name: 'Creative Cloud Pro' } }],
        });
        const el = await mount();

        await pasteLinks(el, CARD_ID);
        await waitUntil(() => query(el, '.product h3')?.textContent === 'Creative Cloud Pro', 'product name not shown');

        expect(query(el, '.product-meta').textContent).to.include('ccsn_direct_individual');
    });

    it('warns when cards of the same template have offers of the same product', async () => {
        const otherId = '66666666-6666-4666-8666-666666666666';
        repository = createRepository({
            [CARD_ID]: createCard(),
            [otherId]: { ...createCard({ id: otherId, path: `${FOLDER}/reader` }), title: 'Reader card' },
        });
        const el = await mount();

        await pasteLinks(el, CARD_ID);
        await waitUntil(() => query(el, '.product'), 'product not shown');
        expect(query(el, '.shared-offer')).to.be.null;
        const announcement = query(el, '.product [aria-live="polite"]');
        expect(announcement).to.exist;

        await pasteLinks(el, `${CARD_ID}\n${otherId}`);
        await waitUntil(() => query(el, '.shared-offer'), 'shared offer warning not shown');

        expect(el.shadowRoot.querySelectorAll('.product')).to.have.length(1);
        expect(query(el, '.shared-offer').textContent).to.include('"Reader card"');
        expect(query(el, '.shared-offer').parentElement).to.equal(announcement);
    });

    it('keeps the offers of products with the same PA code apart by market segment', async () => {
        const eduId = '88888888-8888-4888-8888-888888888888';
        repository = createRepository({
            [CARD_ID]: createCard(),
            [eduId]: createCard({ id: eduId, path: `${FOLDER}/cc-pro-edu`, osi: 'ccpro-abm-edu' }),
        });
        const el = await mount();

        await pasteLinks(el, `${CARD_ID}\n${eduId}`);
        await waitForCreatable(el, 6);

        const abmOffers = [...el.shadowRoot.querySelectorAll('.plan[data-plan="abm"] .offer[data-role="osi"] mas-offer-field')];
        expect(abmOffers.map(({ osi }) => osi)).to.deep.equal(['ccpro-abm', 'ccpro-abm-edu']);
    });

    it('forgets the offers of a removed product', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);

        await pasteLinks(el, '');
        await waitUntil(() => !query(el, '.product'), 'product not removed');
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        expect(offerField(el, 'm2m').osi).to.equal('');
    });

    it('marks a card without an offer price as Free, adding it as is to the collections, until it is turned off', async () => {
        const freeId = '77777777-7777-4777-8777-777777777777';
        const reader = createCard({ id: freeId, path: `${FOLDER}/reader` });
        reader.title = 'Reader card';
        for (const name of ['prices', 'ctas']) reader.fields.find((field) => field.name === name).values = ['<p>Free</p>'];
        repository = createRepository({ [CARD_ID]: createCard(), [freeId]: reader });
        const el = await mount();

        await pasteLinks(el, `${freeId}\n${CARD_ID}`);
        await waitUntil(() => query(el, '.free-collections'), 'free card not shown');

        expect(query(el, `.link[data-id="${freeId}"] sp-switch`).checked).to.be.true;
        expect(el.shadowRoot.querySelectorAll('.product:not(.free)')).to.have.length(1);
        expect(query(el, '.free-collections').textContent).to.include('ABM');
        expect(query(el, '.shared-offer')).to.be.null;
        const announcement = query(el, '.product:not(.free) [aria-live="polite"]');
        expect(announcement).to.exist;
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitUntil(() => query(el, '.free-collections')?.textContent.includes('M2M'), 'free plans not updated');
        removeButton(el, 'm2m').click();
        await waitUntil(
            () => query(el, '.free-collections') && !query(el, '.free-collections').textContent.includes('M2M'),
            'removed free plan kept',
        );

        const freeSwitch = query(el, `.link[data-id="${freeId}"] sp-switch`);
        freeSwitch.checked = false;
        freeSwitch.dispatchEvent(new Event('change'));
        await waitUntil(() => query(el, '.shared-offer'), 'card not grouped with its offer product');

        expect(query(el, '.product.free')).to.be.null;
        expect(query(el, '.shared-offer').parentElement).to.equal(announcement);
    });

    it('shows a free card in no collection when no other card of its template and market segment has a plan card', async () => {
        const freeId = '77777777-7777-4777-8777-777777777777';
        const reader = createCard({ id: freeId, path: `${FOLDER}/reader` });
        reader.fields.find((field) => field.name === 'variant').values = ['plans'];
        for (const name of ['prices', 'ctas']) reader.fields.find((field) => field.name === name).values = ['<p>Free</p>'];
        repository = createRepository({ [CARD_ID]: createCard(), [freeId]: reader });
        const el = await mount();

        await pasteLinks(el, `${freeId}\n${CARD_ID}`);
        await waitUntil(() => query(el, '.product.free'), 'free card not shown');

        expect(query(el, '.free-collections')).to.be.null;
        expect(query(el, '.product.free sp-help-text').textContent).to.equal(
            'In no collection: no other plans COM card has a plan card.',
        );
    });

    it('drops a trial offer of another plan with a warning, without blocking Create', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await selectOffer(el, 'm2m', 'ccpro-puf', 'trialOsi');

        await waitUntil(() => offerField(el, 'm2m', 'trialOsi').error, 'no trial warning');
        expect(offerField(el, 'm2m', 'trialOsi').error).to.equal(
            'Wrong M2M trial for ccsn_direct_individual: the Free trial CTA is removed.',
        );
        await waitForCreatable(el, 5);
    });

    it('removes the trial offer of a plan along with its offer', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await selectOffer(el, 'm2m', 'ccpro-abm-trial', 'trialOsi');
        await waitForCreatable(el, 5);

        query(el, '.plan[data-plan="m2m"] .offer[data-role="osi"] sp-action-button').click();
        await el.updateComplete;

        expect(offerField(el, 'm2m').osi).to.equal('');
        expect(offerField(el, 'm2m', 'trialOsi').osi).to.equal('');
        await waitUntil(() => el.shadowRoot.activeElement === offerField(el, 'm2m'), 'focus not moved to the offer field');
        await waitForCreatable(el, 3);
    });

    it('reports a pasted card whose own offer is not ABM and takes the ABM offer of the next card of its product', async () => {
        const teamId = '66666666-6666-4666-8666-666666666666';
        repository = createRepository({
            [CARD_ID]: createCard({ osi: 'ccpro-m2m' }),
            [teamId]: createCard({ id: teamId, path: `${FOLDER}/cc-pro-team`, osi: 'ccpro-abm-team' }),
        });
        const el = await mount();

        await pasteLinks(el, `${CARD_ID}\n${teamId}`);
        await waitUntil(() => query(el, '.link-error'), 'non ABM card not reported');

        expect(query(el, '.link-error').textContent).to.equal(
            'The ccsn_direct_individual offer is MONTH / MONTHLY, ABM needs YEAR / MONTHLY.',
        );
        await waitUntil(() => offerField(el, 'abm')?.osi === 'ccpro-abm-team', 'ABM offer of the non ABM card used');
    });

    it('clears a non ABM card error when its offer becomes ABM in Draft', async () => {
        repository = createRepository({ [CARD_ID]: createCard({ osi: 'ccpro-m2m' }) });
        resolveDraftOffers({ 'ccpro-m2m': wcsOffer('YEAR', 'MONTHLY') });
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitUntil(() => query(el, '.link-error'), 'non ABM card not reported');
        expect(query(el, '.link-error').textContent).to.equal(
            'The ccsn_direct_individual offer is MONTH / MONTHLY, ABM needs YEAR / MONTHLY.',
        );

        Store.landscape.set(WCS_LANDSCAPE_DRAFT);
        await waitForCreatable(el, 3);

        expect(query(el, '.link-error')).to.be.null;
        expect(offerField(el, 'abm').osi).to.equal('ccpro-m2m');
        expect(offerField(el, 'abm').readonly).to.be.true;
    });

    it('takes the ABM offer of the next card of a product once its first card is removed', async () => {
        const teamId = '66666666-6666-4666-8666-666666666666';
        repository = createRepository({
            [CARD_ID]: createCard(),
            [teamId]: createCard({ id: teamId, path: `${FOLDER}/cc-pro-team`, osi: 'ccpro-abm-team' }),
        });
        const el = await mount();
        await pasteLinks(el, `${CARD_ID}\n${teamId}`);
        await waitUntil(() => offerField(el, 'abm')?.osi === 'ccpro-abm', 'ABM offer of the first card not shown');

        await pasteLinks(el, teamId);

        await waitUntil(() => offerField(el, 'abm').osi === 'ccpro-abm-team', 'ABM offer of the removed card kept');
    });

    it('shows the ABM offer and trial of the card read-only, warning about a wrong trial on its link only, without blocking Create', async () => {
        const offers = { ...OFFERS, 'ccpro-abm-trial': wcsOffer('MONTH', 'MONTHLY') };
        service.resolveOfferSelectors = ({ wcsOsi }) => [Promise.resolve([offers[wcsOsi]])];
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        for (const role of ['osi', 'trialOsi']) {
            expect(offerField(el, 'abm', role).readonly).to.be.true;
            expect(offerField(el, 'abm', role).shadowRoot.querySelector('sp-action-button')).to.be.null;
            expect(removeButton(el, 'abm', role)).to.be.null;
        }
        expect(offerField(el, 'abm', 'trialOsi').osi).to.equal('ccpro-abm-trial');
        expect(offerField(el, 'abm', 'trialOsi').error).to.equal('');
        expect(query(el, '.link-warning').textContent).to.equal(
            'Wrong ABM trial: the card keeps its Free trial CTA, fix it on the card.',
        );
        expect(offerField(el, 'm2m').readonly).to.be.false;
    });

    it('warns on the row of a card whose own trial is wrong, the first card of its product being valid, without blocking Create', async () => {
        const secondId = '66666666-6666-4666-8666-666666666666';
        const second = createCard({ id: secondId, path: `${FOLDER}/cc-pro-second` });
        second.fields = second.fields.map((item) =>
            item.name === 'ctas' ? { ...item, values: [item.values[0].replace('ccpro-abm-trial', 'ccpro-m2m')] } : item,
        );
        repository = createRepository({ [CARD_ID]: createCard(), [secondId]: second });
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        await pasteLinks(el, `${CARD_ID}\n${secondId}`);
        await waitForCreatable(el, 4);

        const warnings = [...el.shadowRoot.querySelectorAll('.link')].map(
            (link) => link.querySelector('.link-warning')?.textContent ?? '',
        );
        expect(warnings).to.deep.equal(['', 'Wrong ABM trial: the card keeps its Free trial CTA, fix it on the card.']);
        expect(offerField(el, 'abm', 'trialOsi').error).to.equal('');
    });

    it('tells apart a card whose own trial could not be checked, without blocking Create', async () => {
        const secondId = '66666666-6666-4666-8666-666666666666';
        const second = createCard({ id: secondId, path: `${FOLDER}/cc-pro-second` });
        second.fields = second.fields.map((item) =>
            item.name === 'ctas' ? { ...item, values: [item.values[0].replace('ccpro-abm-trial', 'ccpro-timeout')] } : item,
        );
        service.resolveOfferSelectors = ({ wcsOsi }) => [
            wcsOsi === 'ccpro-timeout' ? Promise.reject(new Error('Request timeout')) : Promise.resolve([OFFERS[wcsOsi]]),
        ];
        repository = createRepository({ [CARD_ID]: createCard(), [secondId]: second });
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        await pasteLinks(el, `${CARD_ID}\n${secondId}`);
        await waitForCreatable(el, 4);

        const warnings = [...el.shadowRoot.querySelectorAll('.link')].map(
            (link) => link.querySelector('.link-warning')?.textContent ?? '',
        );
        expect(warnings).to.deep.equal(['', 'The ABM trial could not be checked: the card keeps its Free trial CTA.']);
    });

    it('groups the cards only once all links are loaded', async () => {
        const teamId = '66666666-6666-4666-8666-666666666666';
        repository = createRepository({
            [CARD_ID]: createCard(),
            [teamId]: createCard({ id: teamId, path: `${FOLDER}/cc-pro-team`, osi: 'ccpro-abm-team' }),
        });
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        const { getById } = repository.aem.sites.cf.fragments;
        getById.withArgs(teamId).callsFake(async () => {
            await gate;
            return createCard({ id: teamId, path: `${FOLDER}/cc-pro-team`, osi: 'ccpro-abm-team' });
        });
        const el = await mount();

        await pasteLinks(el, `${CARD_ID}\n${teamId}`);
        await waitUntil(() => query(el, `.link[data-id="${CARD_ID}"] sp-icon-checkmark-circle`), 'first link not loaded');
        await el.updateComplete;
        expect(el.grouping).to.be.false;
        expect(Boolean(query(el, '.product'))).to.be.false;

        release();
        await waitUntil(() => query(el, '.product'), 'cards not grouped');
        expect(query(el, '.shared-offer')).to.exist;
    });

    it('aborts the link loads left when it closes', async () => {
        const { getById } = repository.aem.sites.cf.fragments;
        getById.callsFake(() => new Promise(() => {}));
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitUntil(() => getById.called, 'link not loaded');
        const [, abortController] = getById.firstCall.args;

        el.remove();

        expect(abortController.signal.aborted).to.be.true;
    });

    it('names the product groups, Free switches and open links after their card', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        const product = query(el, '.product');

        expect(product.getAttribute('role')).to.equal('group');
        expect(el.shadowRoot.getElementById(product.getAttribute('aria-labelledby')).textContent).to.equal(
            'ccsn_direct_individual',
        );
        expect(query(el, '.link sp-switch').textContent).to.include('CC: Mini Compare Mweb: CC Pro: Individual: default');

        createButton(el).click();
        await waitUntil(() => !el.running && allDone(el), 'items not created');
        const [row] = el.shadowRoot.querySelectorAll('sp-table-row');
        expect(row.querySelector('sp-table-cell.status a').getAttribute('aria-label')).to.equal(
            `Open ${row.querySelector('.item-title').textContent}`,
        );
    });

    it('names the form fields, offer fields and remove buttons after their plan', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);
        const accessibleName = (id) => query(el, `#${id}`).focusElement.getAttribute('aria-label');

        await waitUntil(() => accessibleName('links'), 'field labels not applied');
        expect(accessibleName('links')).to.equal('Links to the ABM cards');
        expect(accessibleName('collection-label')).to.equal('Collection label');
        const field = offerField(el, 'm2m', 'trialOsi');
        const group = field.shadowRoot.querySelector('[role="group"]');
        expect(field.shadowRoot.getElementById(group.getAttribute('aria-labelledby')).textContent.trim()).to.equal(
            'M2M trial offer',
        );
        expect(removeButton(el, 'm2m').getAttribute('aria-label')).to.equal('Remove M2M offer');
        expect(removeButton(el, 'm2m', 'trialOsi')).to.be.null;
    });

    it('associates an offer error with its offer field until the offer is fixed', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-puf');
        await waitUntil(() => offerField(el, 'm2m').error, 'no offer error');
        await offerField(el, 'm2m').updateComplete;
        const button = offerButton(el, 'm2m');

        expect(button.getAttribute('aria-invalid')).to.equal('true');
        expect(offerField(el, 'm2m').shadowRoot.getElementById(button.getAttribute('aria-describedby')).textContent).to.equal(
            'The ccsn_direct_individual offer is YEAR / ANNUAL, M2M needs MONTH / MONTHLY.',
        );

        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitUntil(() => !offerField(el, 'm2m').error, 'offer error kept');
        await offerField(el, 'm2m').updateComplete;

        expect(offerButton(el, 'm2m').hasAttribute('aria-invalid')).to.be.false;
        expect(offerButton(el, 'm2m').hasAttribute('aria-describedby')).to.be.false;
    });

    it('opens the offer selector of an offer field with the keyboard', async () => {
        const openOfferSelector = sandbox.stub(MasOfferField.prototype, 'openOfferSelector');
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitUntil(() => offerField(el, 'puf'), 'offers not shown');

        offerField(el, 'puf').focus();
        await sendKeys({ press: 'Enter' });

        expect(openOfferSelector.calledOnce).to.be.true;
        expect(openOfferSelector.firstCall.thisValue).to.equal(offerField(el, 'puf'));
    });

    it('turns a card Free with the keyboard', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        query(el, '.link sp-switch').focus();
        await sendKeys({ press: 'Space' });

        await waitUntil(() => query(el, '.product.free'), 'card not turned Free');
        expect(query(el, '.link sp-switch').checked).to.be.true;
    });

    it('removes an offer with the keyboard and keeps the focus on its offer field', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);

        removeButton(el, 'm2m').focus();
        await sendKeys({ press: 'Enter' });

        await waitUntil(() => offerField(el, 'm2m').osi === '', 'offer not removed');
        await waitUntil(
            () => offerField(el, 'm2m').shadowRoot.activeElement === offerButton(el, 'm2m'),
            'focus not kept on the offer field',
        );
        expect(removeButton(el, 'm2m')).to.be.null;
    });

    it('goes back to the Baselines page, asking first during a run', async () => {
        Store.page.set(PAGE_NAMES.BASELINE_CARDS);
        const confirmDialog = document.createElement('mas-confirm-dialog');
        document.body.append(confirmDialog);
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        const back = query(el, '.baseline-cards-header sp-action-button');
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        const createFragment = repository.createFragment;
        repository.createFragment = sandbox.stub().callsFake(async (...args) => {
            await gate;
            return createFragment(...args);
        });

        createButton(el).click();
        await waitUntil(() => el.running, 'run not started');
        back.click();
        await waitUntil(() => Store.confirmDialogOptions.get()?.title === 'Items are being created', 'no confirmation');
        await confirmDialog.updateComplete;
        confirmDialog.shadowRoot.querySelector('sp-dialog-wrapper').dispatchEvent(new CustomEvent('cancel'));
        await confirmDialog.updateComplete;
        expect(Store.page.value).to.equal(PAGE_NAMES.BASELINE_CARDS);
        release();
        await waitUntil(() => !el.running, 'run not finished');
        await el.updateComplete;

        back.click();
        await waitUntil(() => Store.page.value === PAGE_NAMES.BASELINES, 'not back on the Baselines page');
        confirmDialog.remove();
    });

    it('asks to confirm leaving the page once something is entered, until all items are created', async () => {
        const el = await mount();
        expect(beforeUnloadPrevented()).to.be.false;
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        expect(beforeUnloadPrevented()).to.be.true;
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        const createFragment = repository.createFragment;
        repository.createFragment = sandbox.stub().callsFake(async (...args) => {
            await gate;
            return createFragment(...args);
        });

        createButton(el).click();
        await waitUntil(() => el.running, 'run not started');
        expect(beforeUnloadPrevented()).to.be.true;

        release();
        await waitUntil(() => !el.running, 'run not finished');
        expect(beforeUnloadPrevented()).to.be.false;

        await pasteLinks(el, `${CARD_ID}\n11111111-1111-4111-8111-111111111111`);
        expect(beforeUnloadPrevented()).to.be.true;
        await waitUntil(() => query(el, '.link-error'), 'missing link not reported');
        expect(beforeUnloadPrevented()).to.be.true;
    });

    it('shows a created card as a conflict once its offer changes', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);

        createButton(el).click();
        await waitUntil(() => !el.running && allDone(el), 'items not created');
        await selectOffer(el, 'm2m', 'ccpro-m2m-alt');
        await waitUntil(() => statuses(el).includes('conflict'), 'changed card not reported');

        expect(statuses(el)).to.deep.equal(['created', 'baselines-enabled', 'conflict', 'created', 'created']);
        expect(el.hasChanges).to.be.true;
    });

    it('enables baselines on an existing card that only misses them on Create', async () => {
        let el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        createButton(el).click();
        await waitUntil(() => !el.running && allDone(el), 'items not created');
        const cardPath = query(el, 'sp-table-row[data-type="card"]').getAttribute('value');
        const createdCard = createdFragments.get(cardPath);
        createdFragments.set(cardPath, {
            ...createdCard,
            fields: createdCard.fields.map((field) =>
                field.name === 'enableBaselines' ? { ...field, values: [false] } : field,
            ),
        });
        fixtureCleanup();
        el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        expect(statuses(el)).to.deep.equal(['exists', 'enable-baselines', 'exists']);
        expect(query(el, 'sp-table-cell.status[data-status="enable-baselines"]').textContent).to.include(
            'Baselines will be enabled on the existing fragment.',
        );
        expect(createButton(el).textContent.trim()).to.equal('Update 1 item');
        expect(query(el, '.items-summary').textContent).to.equal('3 items · 2 reused, baselines to enable on 1');

        const toast = sandbox.spy(Events.toast, 'emit');
        createButton(el).click();
        await waitUntil(() => toast.called, 'toast not shown');
        await el.updateComplete;

        expect(statuses(el)).to.deep.equal(['exists', 'baselines-enabled', 'exists']);
        expect(createdFragments.get(cardPath).fields.find(({ name }) => name === 'enableBaselines').values).to.deep.equal([
            true,
        ]);
        expect(toast.firstCall.args[0]).to.deep.include({ variant: 'positive' });
        expect(toast.firstCall.args[0].content).to.match(/^Baselines enabled on 1 existing item in \d/);
        expect(query(el, '.items-summary').textContent).to.equal('3 items · 2 reused, baselines enabled on 1');
        expect(el.hasChanges).to.be.false;
    });

    it('counts the items to create and the existing items to update apart on Create', async () => {
        let el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        createButton(el).click();
        await waitUntil(() => !el.running && allDone(el), 'items not created');
        const cardPath = query(el, 'sp-table-row[data-type="card"]').getAttribute('value');
        const collectionPath = query(el, 'sp-table-row[data-type="collection"]').getAttribute('value');
        const createdCard = createdFragments.get(cardPath);
        createdFragments.set(cardPath, {
            ...createdCard,
            fields: createdCard.fields.map((field) =>
                field.name === 'enableBaselines' ? { ...field, values: [false] } : field,
            ),
        });
        createdFragments.delete(collectionPath);
        fixtureCleanup();
        el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        expect(statuses(el)).to.deep.equal(['exists', 'enable-baselines', 'pending']);
        expect(createButton(el).textContent.trim()).to.equal('Create 1 item, update 1 item');
    });

    it('checks again which items exist on the next edit when the check failed', async () => {
        const { getByPath } = repository.aem.sites.cf.fragments;
        getByPath.onFirstCall().rejects(new Error('Failed to get fragment: 503 Service Unavailable'));
        const el = await mount();

        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        expect(repository.processError.calledWith(sinon.match.any, 'Could not check which items already exist.')).to.be.true;
        const baselinePath = query(el, 'sp-table-row[data-type="baseline"]').getAttribute('value');
        const baselineLookups = () => getByPath.args.filter(([path]) => path === baselinePath).length;
        expect(baselineLookups()).to.equal(1);

        const label = query(el, '#collection-label');
        label.value = 'CC Pro plans';
        label.dispatchEvent(new Event('input'));
        await waitUntil(() => baselineLookups() === 2, 'baseline not checked again');
    });

    it('looks up the planned items once the edits settle, dropping the superseded ones', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        const { getByPath } = repository.aem.sites.cf.fragments;
        const setLabel = async (value) => {
            const label = query(el, '#collection-label');
            label.value = value;
            label.dispatchEvent(new Event('input'));
            await el.updateComplete;
            return query(el, 'sp-table-row[data-type="collection"]').getAttribute('value');
        };
        const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldClearNativeTimers: true });
        getByPath.resetHistory();

        const supersededPath = await setLabel('CC Pro plans');
        await clock.tickAsync(100);
        const plannedPath = await setLabel('CC Pro');
        await clock.tickAsync(299);
        expect(getByPath.called).to.be.false;
        await clock.tickAsync(1);
        await el.updateComplete;
        expect(getByPath.args.map(([path]) => path)).to.deep.equal([plannedPath]);

        expect(await setLabel('CC Pro plans')).to.equal(supersededPath);
        await clock.tickAsync(300);
        await el.updateComplete;

        expect(getByPath.args.map(([path]) => path)).to.deep.equal([plannedPath, supersededPath]);
        expect(statuses(el)).to.not.include('checking');
    });

    it('reports an offer check that fails and checks the offers again on the next offer change', async () => {
        sandbox.stub(MasOfferField.prototype, 'willUpdate');
        const error = new Error('Offer check failed.');
        let fail = true;
        const offer = wcsOffer('MONTH', 'MONTHLY');
        Object.defineProperty(offer, 'productArrangementCode', {
            get() {
                if (fail) throw error;
                return 'ccsn_direct_individual';
            },
        });
        OFFERS['ccpro-m2m-flaky'] = offer;
        try {
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);

            await selectOffer(el, 'm2m', 'ccpro-m2m-flaky');
            await waitUntil(() => repository.processError.calledWith(error, 'Could not check the offers.'), 'no check error');
            expect(createButton(el).disabled).to.be.true;

            fail = false;
            await selectOffer(el, 'puf', 'ccpro-puf');
            await waitForCreatable(el, 7);
        } finally {
            delete OFFERS['ccpro-m2m-flaky'];
        }
    });

    it('moves the focus to the items heading once a run started with the keyboard creates every item', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);

        createButton(el).focus();
        await sendKeys({ press: 'Enter' });
        await waitUntil(() => !el.running && allDone(el), 'items not created');

        await waitUntil(() => el.shadowRoot.activeElement === query(el, '#items-heading'), 'focus not restored');
    });

    it('moves the focus back to the Create button once a run started with the keyboard leaves items to retry', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        repository.createFragment.onSecondCall().rejects(new Error('Failed to create card.'));

        createButton(el).focus();
        await sendKeys({ press: 'Enter' });
        await waitUntil(() => !el.running && statuses(el).includes('failed'), 'run not finished');

        await waitUntil(() => el.shadowRoot.activeElement === createButton(el), 'focus not restored');
        expect(createButton(el).disabled).to.be.false;
    });

    it('stops creating the items once it closes during a run', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        const createFragment = repository.createFragment;
        repository.createFragment = sandbox.stub().callsFake(async (...args) => {
            await gate;
            return createFragment(...args);
        });
        const toast = sandbox.spy(Events.toast, 'emit');

        createButton(el).click();
        await waitUntil(() => repository.createFragment.called, 'run not started');
        el.promptDiscardChanges();
        expect(Store.confirmDialogOptions.get().title).to.equal('Items are being created');
        el.remove();
        release();
        await waitUntil(() => !Store.baselines.creating.get(), 'run not stopped');

        expect(repository.createFragment.callCount).to.equal(1);
        expect(toast.called).to.be.false;
    });

    it('keeps the new run creating when a stopped run finishes after it', async () => {
        const first = await mount();
        await pasteLinks(first, CARD_ID);
        await waitForCreatable(first, 3);
        const releases = [];
        const createFragment = repository.createFragment;
        repository.createFragment = sandbox.stub().callsFake(async (...args) => {
            await new Promise((resolve) => releases.push(resolve));
            return createFragment(...args);
        });

        createButton(first).click();
        await waitUntil(() => releases.length === 1, 'first run not started');
        first.remove();
        const second = await mount();
        await pasteLinks(second, CARD_ID);
        await waitForCreatable(second, 3);
        createButton(second).click();
        await waitUntil(() => releases.length === 2, 'second run not started');
        releases[0]();
        await waitUntil(() => !first.running, 'first run not stopped');

        expect(Store.baselines.creating.get()).to.be.true;

        repository.createFragment.callsFake(createFragment);
        releases[1]();
        await waitUntil(() => !second.running, 'second run not finished');
        expect(Store.baselines.creating.get()).to.be.false;
    });

    it('switches to another surface only once the run is over', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        const createFragment = repository.createFragment;
        repository.createFragment = sandbox.stub().callsFake(async (...args) => {
            await gate;
            return createFragment(...args);
        });

        createButton(el).click();
        await waitUntil(() => el.running, 'run not started');
        expect(Store.baselines.creating.get()).to.be.true;
        Store.search.set((prev) => ({ ...prev, path: 'express' }));
        await el.updateComplete;

        expect(statuses(el)).to.have.length(3);

        release();
        await waitUntil(() => !el.running, 'run not finished');
        expect(Store.baselines.creating.get()).to.be.false;
        await waitUntil(() => !el.linksText && !el.items.length, 'completed input not cleared on surface switch');

        expect(createFragment.callCount).to.equal(2);
        expect(el.hasChanges).to.be.false;
        expect(query(el, '.link-error')).to.be.null;
    });

    it('keeps the selected offers when leaving for another folder is cancelled', async () => {
        const listeners = {};
        const addEventListener = window.addEventListener.bind(window);
        sandbox.stub(window, 'addEventListener').callsFake((type, listener, options) => {
            if (type === 'hashchange') listeners.hashchange = listener;
            else addEventListener(type, listener, options);
        });
        const router = new Router({ hash: `#page=${PAGE_NAMES.BASELINE_CARDS}&path=acom-cc` });
        router.start();
        const confirmDialog = document.createElement('mas-confirm-dialog');
        const folderPicker = document.createElement('mas-folder-picker');
        document.body.append(confirmDialog, folderPicker);
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await waitForCreatable(el, 5);

        folderPicker._handleSelection('express');
        await waitUntil(
            () => new URLSearchParams(router.location.hash.replace(/^#/, '')).get('path') === 'express',
            'folder change not synced to hash',
        );
        await el.updateComplete;
        const navigation = listeners.hashchange({ preventDefault: () => {} });
        await waitUntil(() => Store.confirmDialogOptions.get()?.title === 'Unsaved changes', 'no confirmation');
        await confirmDialog.updateComplete;
        confirmDialog.shadowRoot.querySelector('sp-dialog-wrapper').dispatchEvent(new CustomEvent('cancel'));
        await navigation;
        await listeners.hashchange({ preventDefault: () => {} });

        expect(Store.search.value.path).to.equal('acom-cc');
        await waitForCreatable(el, 5);
        expect(offerField(el, 'm2m').osi).to.equal('ccpro-m2m');
        confirmDialog.remove();
        folderPicker.remove();
    });

    it('has unsaved changes when the label is set', async () => {
        const el = await mount();
        expect(el.hasChanges).to.be.false;

        const label = query(el, '#collection-label');
        label.value = 'CC Pro plans';
        label.dispatchEvent(new Event('input'));
        expect(el.hasChanges).to.be.true;
        label.value = ' ';
        label.dispatchEvent(new Event('input'));
        expect(el.hasChanges).to.be.false;
    });

    it('keeps a completed run clean when the folder picker changes surface before hashchange', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        createButton(el).click();
        await waitUntil(() => !el.running, 'run not finished');
        await el.updateComplete;
        expect(el.hasChanges).to.be.false;
        const folderPicker = document.createElement('mas-folder-picker');
        document.body.append(folderPicker);

        try {
            folderPicker._handleSelection('express');
            await el.updateComplete;

            expect(el.hasChanges).to.be.false;
            expect(await el.promptDiscardChanges()).to.be.true;
            expect(Store.confirmDialogOptions.get()).to.be.null;
        } finally {
            folderPicker.remove();
        }
    });

    it('clears discarded inputs when folder switching leaves the page mounted', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await waitForCreatable(el, 3);
        el.label = 'Discarded collection';
        el.freeOverrides = new Map([[CARD_ID, false]]);
        await el.updateComplete;
        Store.search.set((prev) => ({ ...prev, path: 'express' }));
        await el.updateComplete;
        const dialog = document.createElement('mas-confirm-dialog');
        document.body.append(dialog);
        const confirmation = el.promptDiscardChanges();
        await dialog.updateComplete;
        dialog.shadowRoot.querySelector('sp-dialog-wrapper').dispatchEvent(new CustomEvent('confirm'));
        dialog.remove();

        expect(await confirmation).to.be.true;
        await el.updateComplete;
        expect(el.linksText).to.equal('');
        expect(el.label).to.equal('');
        expect(el.freeOverrides.size).to.equal(0);
        expect(el.hasChanges).to.be.false;
        expect(el.items).to.have.length(0);
    });

    it('asks the confirm dialog before leaving only when there are unsaved changes', async () => {
        const el = await mount();
        expect(await el.promptDiscardChanges()).to.be.true;
        expect(Store.confirmDialogOptions.get()).to.be.null;

        await pasteLinks(el, CARD_ID);
        el.promptDiscardChanges();
        expect(Store.confirmDialogOptions.get().title).to.equal('Unsaved changes');
    });

    it('creates the items, then reuses them all on a second run', async () => {
        const el = await mount();
        await pasteLinks(el, CARD_ID);
        await selectOffer(el, 'm2m', 'ccpro-m2m');
        await selectOffer(el, 'puf', 'ccpro-puf');
        await waitForCreatable(el, 7);
        expect(createButton(el).textContent.trim()).to.equal('Create 6 items, update 1 item');
        let release;
        const gate = new Promise((resolve) => (release = resolve));
        const createFragment = repository.createFragment;
        repository.createFragment = sandbox.stub().callsFake(async (...args) => {
            await gate;
            return createFragment(...args);
        });

        createButton(el).click();
        await waitUntil(() => statuses(el)[0] === 'creating', 'baseline not being created');
        expect(statuses(el)).to.deep.equal([
            'creating',
            'enable-baselines',
            'pending',
            'pending',
            'pending',
            'pending',
            'pending',
        ]);
        release();
        await waitUntil(() => !el.running, 'run not finished');
        await el.updateComplete;

        expect(statuses(el)).to.deep.equal(['created', 'baselines-enabled', ...Array(5).fill('created')]);

        fixtureCleanup();
        const createCount = createFragment.callCount;
        const again = await mount();
        await pasteLinks(again, CARD_ID);
        await selectOffer(again, 'm2m', 'ccpro-m2m');
        await selectOffer(again, 'puf', 'ccpro-puf');
        await waitUntil(() => statuses(again).length === 7 && statuses(again).every((status) => status === 'exists'));

        expect(createButton(again).disabled).to.be.true;
        expect(createButton(again).textContent.trim()).to.equal('Create 0 items');
        expect(again.hasChanges).to.be.false;
        expect(createFragment.callCount).to.equal(createCount);
        const [row] = again.shadowRoot.querySelectorAll('sp-table-row');
        const open = row.querySelector('sp-table-cell.status a');
        expect(open.textContent.trim()).to.equal('open');
        expect(open.target).to.equal('_blank');
        expect(open.getAttribute('href')).to.include(`fragmentId=${encodeURIComponent(row.getAttribute('value'))}`);
    });

    describe('Copy all links', () => {
        const copyButton = (el) => query(el, '.items-toolbar sp-button');
        const clipboardText = async (write, type) => {
            const [[item]] = write.lastCall.args;
            return (await item.getType(type)).text();
        };

        const runCreate = async (el) => {
            const toast = sandbox.spy(Events.toast, 'emit');
            createButton(el).click();
            await waitUntil(() => toast.called, 'run toast not shown');
            await el.updateComplete;
            toast.resetHistory();
            return toast;
        };

        it('shows the toolbar once a pasted card is found', async () => {
            const el = await mount();
            expect(copyButton(el)).to.be.null;

            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            expect(copyButton(el)).to.exist;
        });

        it('disables the toolbar while running', async () => {
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            let release;
            const gate = new Promise((resolve) => (release = resolve));
            const original = repository.createFragment;
            repository.createFragment = sandbox.stub().callsFake(async (...args) => {
                if (repository.createFragment.callCount > 1) await gate;
                return original(...args);
            });

            createButton(el).click();
            await waitUntil(() => copyButton(el), 'toolbar not shown');
            expect(copyButton(el).disabled).to.be.true;
            release();
            await waitUntil(() => !el.running, 'run not finished');
            await el.updateComplete;
            expect(copyButton(el).disabled).to.be.false;
        });

        it('copies the links of the created items in table order', async () => {
            const write = sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            const toast = await runCreate(el);

            expect(query(el, '.items-summary').textContent).to.equal('3 items · 2 created, baselines enabled on 1');
            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');
            await el.updateComplete;

            expect(toast.calledOnceWithExactly({ variant: 'positive', content: '3 links copied to clipboard' })).to.be.true;
            const urls = (await clipboardText(write, 'text/plain')).split('\n');
            const params = urls.map((url) => new URLSearchParams(new URL(url).hash.slice(1)));
            expect(urls.every((url) => new URL(url).origin === window.location.origin)).to.be.true;
            expect(params.map((param) => param.get('page'))).to.deep.equal(Array(3).fill(PAGE_NAMES.FRAGMENT_EDITOR));
            const [baseline, card, collection] = el.items;
            expect(params.map((param) => param.get('fragmentId'))).to.deep.equal([baseline.path, CARD_ID, collection.path]);
            const anchors = new DOMParser().parseFromString(await clipboardText(write, 'text/html'), 'text/html').links;
            expect([...anchors].map((anchor) => anchor.getAttribute('href'))).to.deep.equal(urls);
            expect(anchors[0].textContent).to.equal(`Baseline : ${baseline.title}`);
            expect(anchors[1].textContent).to.equal(`Card · ${card.plan.toUpperCase()} : ${card.title}`);
            expect(copyButton(el).textContent.trim()).to.equal('Links copied');
        });

        it('skips the items without a fragment', async () => {
            const write = sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            repository.createFragment.onSecondCall().rejects(new Error('Failed to create collection.'));
            const toast = await runCreate(el);

            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');

            expect(query(el, '.items-summary').textContent).to.equal(
                '2 of 3 items · 1 created, baselines enabled on 1, 1 failed',
            );
            expect(toast.calledOnceWithExactly({ variant: 'positive', content: '2 of 3 links copied to clipboard' })).to.be
                .true;
            const urls = (await clipboardText(write, 'text/plain')).split('\n');
            expect(urls.map((url) => new URLSearchParams(new URL(url).hash.slice(1)).get('fragmentId'))).to.deep.equal([
                el.items[0].path,
                CARD_ID,
            ]);
        });

        it('copies the link of a conflicting fragment', async () => {
            const write = sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            repository.createFragment.onSecondCall().callsFake(async ({ parentPath, name }) => {
                const path = `${parentPath}/${name}`;
                createdFragments.set(path, { id: path, path, model: { id: 'other-model' }, fields: [], tags: [] });
                throw new Error('Failed to create fragment: 409 Conflict');
            });
            const toast = await runCreate(el);

            expect(query(el, '.items-summary').textContent).to.equal(
                '3 items · 1 created, baselines enabled on 1, 1 conflicting',
            );
            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');

            const urls = (await clipboardText(write, 'text/plain')).split('\n');
            expect(urls.map((url) => new URLSearchParams(new URL(url).hash.slice(1)).get('fragmentId'))).to.deep.equal([
                el.items[0].path,
                CARD_ID,
                el.items[2].path,
            ]);
            const anchors = new DOMParser().parseFromString(await clipboardText(write, 'text/html'), 'text/html').links;
            expect(anchors[2].textContent).to.match(/ \(conflict\)$/);
            expect(anchors[1].textContent).to.not.include('(');
        });

        const mountWithCardMissingBaselines = async () => {
            let el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            createButton(el).click();
            await waitUntil(() => !el.running && allDone(el), 'items not created');
            const cardPath = query(el, 'sp-table-row[data-type="card"]').getAttribute('value');
            const createdCard = createdFragments.get(cardPath);
            createdFragments.set(cardPath, {
                ...createdCard,
                fields: createdCard.fields.map((field) =>
                    field.name === 'enableBaselines' ? { ...field, values: [false] } : field,
                ),
            });
            fixtureCleanup();
            el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            return el;
        };

        it('keeps the toolbar while enabling baselines on existing items', async () => {
            const el = await mountWithCardMissingBaselines();
            let release;
            const gate = new Promise((resolve) => (release = resolve));
            repository.aem.sites.cf.fragments.save = sandbox.stub().callsFake(async (fragment) => {
                await gate;
                return fragment;
            });

            createButton(el).click();
            await waitUntil(() => statuses(el).includes('enabling-baselines'), 'baselines not being enabled');
            await el.updateComplete;

            expect(copyButton(el).disabled).to.be.true;
            expect(query(el, '.items-summary').textContent).to.equal('3 items · 2 reused');
            release();
            await waitUntil(() => !el.running, 'run not finished');
        });

        it('keeps an existing fragment whose baselines could not be enabled', async () => {
            const write = sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mountWithCardMissingBaselines();
            repository.aem.sites.cf.fragments.save = sandbox.stub().rejects(new Error('Failed to save.'));
            const toast = await runCreate(el);

            expect(query(el, '.items-summary').textContent).to.equal('3 items · 1 reused, 1 failed, 1 blocked');
            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');

            const anchors = new DOMParser().parseFromString(await clipboardText(write, 'text/html'), 'text/html').links;
            expect(anchors).to.have.lengthOf(3);
            expect(anchors[1].textContent).to.match(/ \(failed\)$/);
            expect(anchors[2].textContent).to.match(/ \(blocked\)$/);
        });

        it('resets the copied state after a delay', async () => {
            sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            await runCreate(el);
            const clock = sandbox.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldClearNativeTimers: true });

            copyButton(el).click();
            await clock.tickAsync(0);
            await el.updateComplete;
            expect(copyButton(el).textContent.trim()).to.equal('Links copied');

            await clock.tickAsync(2000);
            await el.updateComplete;
            expect(copyButton(el).textContent.trim()).to.equal('Copy all links');
        });

        it('resets the copied state when the links change', async () => {
            sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            const toast = await runCreate(el);
            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');
            await el.updateComplete;
            expect(copyButton(el).textContent.trim()).to.equal('Links copied');

            await pasteLinks(el, `${CARD_ID}\n`);

            expect(copyButton(el).textContent.trim()).to.equal('Copy all links');
        });

        it('resets the copied state when a lookup finds more items to copy', async () => {
            sandbox.stub(navigator.clipboard, 'write').resolves();
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            const toast = await runCreate(el);
            const collectionPath = () => query(el, 'sp-table-row[data-type="collection"]').getAttribute('value');
            const collection = createdFragments.get(collectionPath());
            let release;
            const gate = new Promise((resolve) => (release = resolve));
            repository.aem.sites.cf.fragments.getByPath.callsFake(async (path) => {
                await gate;
                if (!createdFragments.has(path)) throw notFound();
                return createdFragments.get(path);
            });
            const label = query(el, '#collection-label');
            label.value = 'CC Pro';
            label.dispatchEvent(new Event('input'));
            await el.updateComplete;
            createdFragments.set(collectionPath(), { ...collection, id: collectionPath(), path: collectionPath() });
            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');
            await el.updateComplete;
            expect(toast.calledOnceWithExactly({ variant: 'positive', content: '2 of 3 links copied to clipboard' })).to.be
                .true;
            expect(copyButton(el).textContent.trim()).to.equal('Links copied');

            release();
            await waitUntil(() => el.existing.has(collectionPath()), 'collection lookup not resolved');
            await el.updateComplete;

            expect(copyButton(el).textContent.trim()).to.equal('Copy all links');
        });

        it('keeps the copied state reset when the links change during the clipboard write', async () => {
            let release;
            sandbox.stub(navigator.clipboard, 'write').returns(new Promise((resolve) => (release = resolve)));
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            const toast = await runCreate(el);
            copyButton(el).click();
            await pasteLinks(el, `${CARD_ID}\n`);

            release();
            await waitUntil(() => toast.called, 'copy toast not shown');
            await el.updateComplete;

            expect(toast.calledOnceWithExactly({ variant: 'positive', content: '3 links copied to clipboard' })).to.be.true;
            expect(copyButton(el).textContent.trim()).to.equal('Copy all links');
        });

        it('reports a clipboard failure in a negative toast', async () => {
            sandbox.stub(navigator.clipboard, 'write').rejects(new Error('denied'));
            const el = await mount();
            await pasteLinks(el, CARD_ID);
            await waitForCreatable(el, 3);
            const toast = await runCreate(el);

            copyButton(el).click();
            await waitUntil(() => toast.called, 'copy toast not shown');
            await el.updateComplete;

            expect(toast.calledOnceWithExactly({ variant: 'negative', content: 'Failed to copy links' })).to.be.true;
            expect(copyButton(el).textContent.trim()).to.equal('Copy all links');
        });
    });
});
