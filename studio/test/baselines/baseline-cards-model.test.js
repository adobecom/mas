import { expect } from '@esm-bundle/chai';
import {
    buildBaselineCardsPlan,
    buildBaselineFields,
    buildBaselineTitle,
    buildCollectionTitle,
    buildPlanCardFields,
    buildPlanTitle,
    checkPlanOffers,
    getAbmCardError,
    getCardMarketSegment,
    getPlanOfferError,
    getProductKey,
    getSharedTemplateCards,
    getTrialOsi,
    groupCardsByProduct,
    isFreeCard,
    parseFragmentIds,
    withPlanTypeTag,
} from '../../src/baselines/baseline-cards-model.js';

const FOLDER = '/content/dam/mas/acom-cc/en_US/mini-compare';
const BASELINES = '/content/dam/mas/acom-cc/en_US/baselines';
const TEMPLATE = 'mini-compare-chart-mweb';

const ILST_TEAM_OSI = 'Z3QWplJj6vfX1gmA3QRemOP9HTCmgt_pSt5GN0SkzxE';
const ILST_INDIVIDUAL_TRIAL_OSI = 'nlYSyCqrsegoFuLBJfEe-QqgnptUzduO5I-jA06CNFI';
const ILST_TEAM = 'ilst_direct_indirect_team';
const CCSN_INDIVIDUAL = 'ccsn_direct_individual';

const wcsOffer = (productArrangementCode, commitment, term, productCode, marketSegment = 'COM') => ({
    productArrangementCode,
    commitment,
    term,
    marketSegments: [marketSegment],
    productArrangement: { productCode },
});

const createCache = () =>
    new Map([
        [ILST_TEAM_OSI, wcsOffer(ILST_TEAM, 'YEAR', 'MONTHLY', 'ILST')],
        [ILST_INDIVIDUAL_TRIAL_OSI, wcsOffer('ilst_direct_individual', 'YEAR', 'MONTHLY', 'ILST')],
        ['ccpro-abm', wcsOffer(CCSN_INDIVIDUAL, 'YEAR', 'MONTHLY', 'CCSN')],
        ['ccpro-abm-trial', wcsOffer(CCSN_INDIVIDUAL, 'YEAR', 'MONTHLY', 'CCSN')],
        ['ccpro-m2m', wcsOffer(CCSN_INDIVIDUAL, 'MONTH', 'MONTHLY', 'CCSN')],
        ['ccpro-m2m-trial', wcsOffer(CCSN_INDIVIDUAL, 'MONTH', 'MONTHLY', 'CCSN')],
        ['ccpro-puf', wcsOffer(CCSN_INDIVIDUAL, 'YEAR', 'ANNUAL', 'CCSN')],
        ['ccpro-puf-trial', wcsOffer(CCSN_INDIVIDUAL, 'YEAR', 'ANNUAL', 'CCSN')],
        ['ccpro-edu-abm', wcsOffer(CCSN_INDIVIDUAL, 'YEAR', 'MONTHLY', 'CCSN', 'EDU')],
        ['unknown-osi', null],
    ]);

const longText = { type: 'long-text', mimeType: 'text/html' };
const field = (name, values, options = {}) => ({ name, type: 'text', multiple: false, values, ...options });

const pricesHtml = (osi) => `<p><span is="inline-price" data-template="price" data-wcs-osi="${osi}"></span></p>`;
const buyNow = (osi) =>
    `<a is="checkout-link" data-wcs-osi="${osi}" data-checkout-workflow-step="email" data-analytics-id="buy-now" class="con-button blue">Buy now</a>`;
const freeTrial = (osi) =>
    `<a is="checkout-link" data-wcs-osi="${osi}" data-analytics-id="free-trial" data-modal="twp" class="con-button">Free trial</a>`;
const SEE_TERMS = '<a is="checkout-link" data-wcs-osi="terms-osi" data-analytics-id="see-terms">See terms</a>';
const ctasHtml = (osi, trialOsi) => `<p slot="footer">${buyNow(osi)}${freeTrial(trialOsi)}${SEE_TERMS}</p>`;

const createCard = ({ title, cardName, osi, trialOsi, variant = TEMPLATE }) => ({
    id: title,
    title,
    path: `${FOLDER}/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    tags: [{ id: 'mas:plan_type/abm' }, { id: 'mas:product_code/ilst' }],
    fields: [
        field('variant', [variant]),
        field('osi', [osi]),
        field('cardTitle', ['<h3>Illustrator</h3>']),
        field('cardName', [cardName]),
        field('description', ['<p>Get Illustrator.</p>'], longText),
        field('mnemonicIcon', ['illustrator.svg'], { multiple: true }),
        field('badge', [''], longText),
        field('prices', [pricesHtml(osi)], longText),
        field('ctas', [ctasHtml(osi, trialOsi)], longText),
        field('callout', ['<p>Callout</p>'], longText),
        field('tags', ['mas:plan_type/abm', 'mas:product_code/ilst'], { type: 'tag', multiple: true }),
        field('variations', [`${FOLDER}/variation`], { type: 'content-fragment', multiple: true }),
        field('originalId', ['original-id']),
        field('compatVersion', [2], { type: 'number' }),
    ],
});

const illustratorTeamCard = () =>
    createCard({
        title: 'CC: Mini Compare Mweb: Illustrator: Team: default',
        cardName: 'CC Mini Compare: Illustrator: Teams: default',
        osi: ILST_TEAM_OSI,
        trialOsi: ILST_INDIVIDUAL_TRIAL_OSI,
    });

const ccProCard = () =>
    createCard({
        title: 'CC: Mini Compare Mweb: CC Pro: Individual: default',
        cardName: 'CC Mini Compare: CC Pro: Individual: default',
        osi: 'ccpro-abm',
        trialOsi: 'ccpro-abm-trial',
    });

const ccProEduCard = () =>
    createCard({
        title: 'CC: Mini Compare Mweb: CC Pro: Students: default',
        osi: 'ccpro-edu-abm',
        trialOsi: 'ccpro-abm-trial',
    });

const getField = (fields, name) => fields.find((item) => item.name === name);

const freeCard = ({ id, marketSegment = 'com' }) => ({
    id,
    title: `CC: Mini Compare Mweb: ${id}: Individual: default`,
    path: `${FOLDER}/${id}`,
    tags: [{ id: 'mas:plan_type/abm' }, { id: `mas:market_segments/${marketSegment}` }],
    fields: [
        field('variant', [TEMPLATE]),
        field('osi', ['ccpro-abm']),
        field('prices', ['<p>Free</p>'], longText),
        field('ctas', ['<p><a href="https://get.adobe.com/reader/download">Download now</a></p>'], longText),
    ],
});

const ccProProduct = (offers) => ({
    productArrangementCode: CCSN_INDIVIDUAL,
    marketSegment: 'COM',
    productCode: 'CCSN',
    cards: [ccProCard()],
    offers,
});

const ALL_CC_PRO_OFFERS = {
    abm: { osi: 'ccpro-abm', trialOsi: 'ccpro-abm-trial' },
    m2m: { osi: 'ccpro-m2m', trialOsi: 'ccpro-m2m-trial' },
    puf: { osi: 'ccpro-puf', trialOsi: 'ccpro-puf-trial' },
};

const checkedProducts = async (products, cache = createCache()) =>
    Promise.all(products.map(async (product) => ({ ...product, offers: await checkPlanOffers(product, { cache }) })));

describe('baseline-cards-model', () => {
    describe('parseFragmentIds', () => {
        it('reads the fragment ids of Studio search links, fragment editor links and bare ids, in order', () => {
            const text = [
                'https://mas.adobe.com/studio.html#page=content&path=acom-cc&query=6F0A4E52-1B1A-4F1E-9C1A-0B5B6C7D8E9F',
                'https://mas.adobe.com/studio.html#page=fragment-editor&fragmentId=0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d&path=acom-cc',
                'not a link',
                '11111111-2222-4333-8444-555555555555',
            ].join('\n');

            expect(parseFragmentIds(text)).to.deep.equal([
                '6f0a4e52-1b1a-4f1e-9c1a-0b5b6c7d8e9f',
                '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
                '11111111-2222-4333-8444-555555555555',
            ]);
        });
    });

    describe('getAbmCardError', () => {
        const fragment = (path, modelPath = '/conf/mas/settings/dam/cfm/models/card') => ({ path, model: { path: modelPath } });

        it('accepts an en_US card of the surface', () => {
            expect(getAbmCardError(fragment(`${FOLDER}/card`), 'acom-cc')).to.be.null;
        });

        it('rejects a collection, a baseline, a card of another surface and a card of another locale', () => {
            expect(
                getAbmCardError(fragment(`${FOLDER}/collection`, '/conf/mas/settings/dam/cfm/models/collection'), 'acom-cc'),
            ).to.equal('Not a card.');
            expect(getAbmCardError(fragment(`${BASELINES}/${TEMPLATE}/${ILST_TEAM}/baseline`), 'acom-cc')).to.equal(
                'A baseline, not a card.',
            );
            expect(getAbmCardError(fragment(`${FOLDER}/card`), 'sandbox')).to.equal('Surface acom-cc, not sandbox.');
            expect(getAbmCardError(fragment('/content/dam/mas/acom-cc/fr_FR/mini-compare/card'), 'acom-cc')).to.equal(
                'Locale fr_FR, not en_US.',
            );
        });
    });

    describe('groupCardsByProduct', () => {
        it('groups the cards by the PA code of their own offer, in paste order', async () => {
            const catalogCard = { ...illustratorTeamCard(), id: 'catalog' };
            catalogCard.fields = catalogCard.fields.map((item) =>
                item.name === 'variant' ? field('variant', ['catalog']) : item,
            );

            const { products } = await groupCardsByProduct([illustratorTeamCard(), ccProCard(), catalogCard], {
                cache: createCache(),
            });

            expect(products.map(({ productArrangementCode, cards }) => [productArrangementCode, cards.length])).to.deep.equal([
                [ILST_TEAM, 2],
                [CCSN_INDIVIDUAL, 1],
            ]);
        });

        it('splits the cards of a PA code by market segment, each with its own ABM offer', async () => {
            const { products } = await groupCardsByProduct([ccProCard(), ccProEduCard()], { cache: createCache() });

            expect(
                products.map(({ productArrangementCode, marketSegment, offers }) => [
                    productArrangementCode,
                    marketSegment,
                    offers.abm.osi,
                ]),
            ).to.deep.equal([
                [CCSN_INDIVIDUAL, 'COM', 'ccpro-abm'],
                [CCSN_INDIVIDUAL, 'EDU', 'ccpro-edu-abm'],
            ]);
        });

        it('reads the product, the ABM offer and the ABM trial from the card', async () => {
            const { products } = await groupCardsByProduct([illustratorTeamCard()], { cache: createCache() });

            expect(products[0]).to.deep.include({
                productArrangementCode: ILST_TEAM,
                marketSegment: 'COM',
                productCode: 'ILST',
                offers: { abm: { osi: ILST_TEAM_OSI, trialOsi: ILST_INDIVIDUAL_TRIAL_OSI } },
            });
        });

        it('reports a card whose own offer is not ABM instead of grouping it with the ABM cards of its product', async () => {
            const m2mCard = createCard({ title: 'CC: Mini Compare Mweb: CC Pro: M2M: default', osi: 'ccpro-m2m' });

            const { products, invalidCards } = await groupCardsByProduct([ccProCard(), m2mCard], { cache: createCache() });

            expect(products.map(({ cards }) => cards.map(({ id }) => id))).to.deep.equal([[ccProCard().id]]);
            expect(invalidCards).to.deep.equal([
                { card: m2mCard, error: 'The ccsn_direct_individual offer is MONTH / MONTHLY, ABM needs YEAR / MONTHLY.' },
            ]);
        });

        it('reads the ABM offer of a product from its first card with an ABM offer', async () => {
            const m2mCard = createCard({ title: 'CC: Mini Compare Mweb: CC Pro: M2M: default', osi: 'ccpro-m2m' });

            const { products } = await groupCardsByProduct([m2mCard, ccProCard()], { cache: createCache() });

            expect(products[0].offers.abm.osi).to.equal('ccpro-abm');
        });

        it('rejects a PUF card even when no ABM card precedes it', async () => {
            const card = createCard({ title: 'CC Pro: PUF: default', osi: 'ccpro-puf' });

            const result = await groupCardsByProduct([card], { cache: createCache() });

            expect(result).to.deep.equal({
                products: [],
                unresolvedCards: [],
                invalidCards: [{ card, error: 'The ccsn_direct_individual offer is YEAR / ANNUAL, ABM needs YEAR / MONTHLY.' }],
            });
        });

        it('reports a card whose offer has no commitment and term', async () => {
            const card = createCard({ title: 'CC Pro: default', osi: 'ccpro-no-terms' });
            const cache = createCache().set('ccpro-no-terms', wcsOffer(CCSN_INDIVIDUAL, undefined, undefined, 'CCSN'));

            const { invalidCards } = await groupCardsByProduct([card], { cache });

            expect(invalidCards).to.deep.equal([
                {
                    card,
                    error: 'The ccsn_direct_individual offer is missing its commitment & term, ABM needs YEAR / MONTHLY.',
                },
            ]);
        });

        it('reports the cards whose offer has no PA code', async () => {
            const card = createCard({ title: 'Unknown: default', osi: 'unknown-osi', trialOsi: 'x' });

            const { products, unresolvedCards } = await groupCardsByProduct([card], { cache: createCache() });

            expect(products).to.deep.equal([]);
            expect(unresolvedCards).to.deep.equal([card]);
        });
    });

    describe('getTrialOsi', () => {
        it('reads the OSI of the free trial CTA', () => {
            expect(getTrialOsi(ccProCard())).to.equal('ccpro-abm-trial');
        });

        it('reads nothing without a free trial CTA', () => {
            expect(getTrialOsi({ fields: [field('ctas', [`<p>${buyNow('osi')}</p>`])] })).to.be.undefined;
        });
    });

    describe('getCardMarketSegment', () => {
        it('reads the market segment tag in upper case', () => {
            expect(getCardMarketSegment(freeCard({ id: 'edu-card', marketSegment: 'edu' }))).to.equal('EDU');
        });

        it('reads a market segment tag given as a string id', () => {
            expect(getCardMarketSegment({ tags: ['mas:plan_type/abm', 'mas:market_segments/gov'] })).to.equal('GOV');
        });

        it('falls back to the default market segment without a market segment tag', () => {
            expect(getCardMarketSegment(ccProCard())).to.equal('COM');
        });

        it('falls back to the default market segment without tags', () => {
            expect(getCardMarketSegment({})).to.equal('COM');
        });
    });

    describe('getProductKey', () => {
        it('joins the PA code and the market segment', () => {
            expect(getProductKey({ productArrangementCode: CCSN_INDIVIDUAL, marketSegment: 'EDU' })).to.equal(
                `${CCSN_INDIVIDUAL}/EDU`,
            );
        });

        it('tells apart products with the same PA code in different market segments', () => {
            const com = getProductKey({ productArrangementCode: CCSN_INDIVIDUAL, marketSegment: 'COM' });
            const edu = getProductKey({ productArrangementCode: CCSN_INDIVIDUAL, marketSegment: 'EDU' });
            expect(com).to.not.equal(edu);
        });
    });

    describe('getSharedTemplateCards', () => {
        it('returns the templates with several cards, with their cards in paste order', () => {
            const first = ccProCard();
            const second = illustratorTeamCard();
            const other = createCard({ title: 'CC: Other: CC Pro: Individual: default', osi: 'ccpro-abm', variant: 'plans' });
            expect(getSharedTemplateCards({ cards: [first, other, second] })).to.deep.equal([[TEMPLATE, [first, second]]]);
        });

        it('returns nothing when each template has a single card', () => {
            const other = createCard({ title: 'CC: Other: CC Pro: Individual: default', osi: 'ccpro-abm', variant: 'plans' });
            expect(getSharedTemplateCards({ cards: [ccProCard(), other] })).to.deep.equal([]);
        });
    });

    describe('checkPlanOffers', () => {
        it('keeps the Illustrator Team ABM offer and removes its Illustrator Individual trial, without M2M', async () => {
            const product = {
                productArrangementCode: ILST_TEAM,
                marketSegment: 'COM',
                cards: [],
                offers: { abm: { osi: ILST_TEAM_OSI, trialOsi: ILST_INDIVIDUAL_TRIAL_OSI }, m2m: { osi: '' } },
            };

            expect(await checkPlanOffers(product, { cache: createCache() })).to.deep.equal({
                abm: { osi: ILST_TEAM_OSI, removedTrialOsi: ILST_INDIVIDUAL_TRIAL_OSI },
            });
        });

        it('lists the ABM cards of a product whose own trial is wrong, the first card being valid', async () => {
            const second = createCard({ title: 'CC: Plans: CC Pro: default', osi: 'ccpro-abm', trialOsi: 'ccpro-m2m-trial' });
            const product = { ...ccProProduct(ALL_CC_PRO_OFFERS), cards: [ccProCard(), second] };

            const checked = await checkPlanOffers(product, { cache: createCache() });

            expect(checked.abm).to.deep.equal({ ...ALL_CC_PRO_OFFERS.abm, wrongTrialCardIds: [second.id] });
            expect(checked.m2m).to.deep.equal(ALL_CC_PRO_OFFERS.m2m);
        });

        it('lists apart the ABM cards whose own trial could not be loaded', async () => {
            const second = createCard({ title: 'CC: Plans: CC Pro: default', osi: 'ccpro-abm', trialOsi: 'ccpro-timeout' });
            const product = { ...ccProProduct(ALL_CC_PRO_OFFERS), cards: [ccProCard(), second] };
            const cache = createCache().set('ccpro-timeout', null);

            const checked = await checkPlanOffers(product, { cache });

            expect(checked.abm).to.deep.equal({ ...ALL_CC_PRO_OFFERS.abm, uncheckedTrialCardIds: [second.id] });
        });

        it('keeps the offers and trials of Creative Cloud Pro Individual for all three plans', async () => {
            expect(await checkPlanOffers(ccProProduct(ALL_CC_PRO_OFFERS), { cache: createCache() })).to.deep.equal(
                ALL_CC_PRO_OFFERS,
            );
        });

        it('reports an offer of another plan type as an error', async () => {
            const checked = await checkPlanOffers(ccProProduct({ m2m: { osi: 'ccpro-puf' } }), { cache: createCache() });

            expect(checked.m2m.error).to.equal('The ccsn_direct_individual offer is YEAR / ANNUAL, M2M needs MONTH / MONTHLY.');
        });
    });

    describe('getPlanOfferError', () => {
        it('reports an offer of another product', () => {
            expect(
                getPlanOfferError(wcsOffer('other_pa', 'YEAR', 'MONTHLY'), { productArrangementCode: ILST_TEAM }, 'abm'),
            ).to.equal(`The offer is for other_pa, not ${ILST_TEAM}.`);
        });

        it('reports an offer that could not be loaded', () => {
            expect(getPlanOfferError(null, { productArrangementCode: ILST_TEAM }, 'abm')).to.equal(
                'The offer could not be loaded.',
            );
        });

        it('reports an offer of another market segment', () => {
            const offer = wcsOffer(CCSN_INDIVIDUAL, 'MONTH', 'MONTHLY', 'CCSN', 'EDU');

            expect(getPlanOfferError(offer, { productArrangementCode: CCSN_INDIVIDUAL, marketSegment: 'COM' }, 'm2m')).to.equal(
                'The offer is for EDU, not COM.',
            );
        });

        it('accepts an offer of the product and plan', () => {
            expect(
                getPlanOfferError(
                    wcsOffer(ILST_TEAM, 'YEAR', 'ANNUAL'),
                    { productArrangementCode: ILST_TEAM, marketSegment: 'COM' },
                    'puf',
                ),
            ).to.be.null;
        });
    });

    describe('buildBaselineFields', () => {
        it('takes the non empty card fields but the card own and plan fields', () => {
            expect(buildBaselineFields(ccProCard()).map(({ name }) => name)).to.deep.equal([
                'cardTitle',
                'cardName',
                'description',
                'mnemonicIcon',
                'callout',
            ]);
        });
    });

    describe('buildPlanCardFields', () => {
        const planCardFields = (options) =>
            buildPlanCardFields(ccProCard(), { plan: 'puf', osi: 'ccpro-puf', trialOsi: 'ccpro-puf-trial', ...options });

        it('keeps only the card own, plan and card name fields, without variations and original id', () => {
            expect(planCardFields().map(({ name }) => name)).to.deep.equal([
                'variant',
                'osi',
                'cardName',
                'prices',
                'ctas',
                'tags',
                'compatVersion',
                'enableBaselines',
            ]);
        });

        it('sets the plan offer and enables baselines', () => {
            const fields = planCardFields();

            expect(getField(fields, 'osi').values).to.deep.equal(['ccpro-puf']);
            expect(getField(fields, 'enableBaselines')).to.deep.equal({
                name: 'enableBaselines',
                type: 'boolean',
                multiple: false,
                values: [true],
            });
        });

        it('replaces the plan type tag', () => {
            expect(getField(planCardFields(), 'tags').values).to.deep.equal(['mas:product_code/ilst', 'mas:plan_type/puf']);
        });

        it('inserts the plan in the card name', () => {
            expect(getField(planCardFields(), 'cardName').values).to.deep.equal([
                'CC Mini Compare: CC Pro: Individual: PUF: default',
            ]);
        });

        it('gives prices and Buy now the plan offer and Free trial the plan trial, keeping the rest of the markup', () => {
            const fields = planCardFields();

            expect(getField(fields, 'prices').values).to.deep.equal([pricesHtml('ccpro-puf')]);
            expect(getField(fields, 'ctas').values).to.deep.equal([ctasHtml('ccpro-puf', 'ccpro-puf-trial')]);
        });

        it('removes the Free trial CTA without a plan trial', () => {
            expect(getField(planCardFields({ trialOsi: undefined }), 'ctas').values).to.deep.equal([
                `<p slot="footer">${buyNow('ccpro-puf')}${SEE_TERMS}</p>`,
            ]);
        });

        it('adds the offer to a card without it', () => {
            const card = { fields: [field('variant', [TEMPLATE])] };

            const fields = buildPlanCardFields(card, { plan: 'abm', osi: 'osi' });

            expect(fields.map(({ name, values }) => [name, values])).to.deep.equal([
                ['variant', [TEMPLATE]],
                ['osi', ['osi']],
                ['enableBaselines', [true]],
            ]);
        });
    });

    describe('titles', () => {
        it('inserts the plan before the last part of a card title', () => {
            expect(buildPlanTitle('CC: Mini Compare Mweb: Illustrator: Team: default', 'puf')).to.equal(
                'CC: Mini Compare Mweb: Illustrator: Team: PUF: default',
            );
        });

        it('replaces a plan already in the card title', () => {
            expect(buildPlanTitle('CC: Illustrator: Team: ABM: default', 'm2m')).to.equal(
                'CC: Illustrator: Team: M2M: default',
            );
        });

        it('ends a baseline title with baseline', () => {
            expect(buildBaselineTitle('CC: Mini Compare Mweb: Illustrator: Team: default')).to.equal(
                'CC: Mini Compare Mweb: Illustrator: Team: baseline',
            );
        });

        it('builds a collection title from the card prefix and template, the label and the plan', () => {
            expect(
                buildCollectionTitle(
                    'CC: Mini Compare Mweb: Illustrator: Team: default',
                    'Illustrator and CC Pro plans',
                    'abm',
                ),
            ).to.equal('CC: Mini Compare Mweb: Illustrator and CC Pro plans: ABM');
        });

        it('puts a market segment other than COM in a collection title', () => {
            const title = 'CC: Mini Compare Mweb: CC Pro: Students: default';

            expect(['COM', 'EDU'].map((segment) => buildCollectionTitle(title, 'CC Pro plans', 'abm', segment))).to.deep.equal([
                'CC: Mini Compare Mweb: CC Pro plans: ABM',
                'CC: Mini Compare Mweb: CC Pro plans: EDU: ABM',
            ]);
        });
    });

    describe('isFreeCard', () => {
        it('is true for a card without price nor CTA bound to an offer, whatever its osi field', () => {
            expect(isFreeCard(freeCard({ id: 'reader' }))).to.be.true;
        });

        it('is false for a card with an offer price', () => {
            expect(isFreeCard(ccProCard())).to.be.false;
        });

        it('is false for a card with free prices but a CTA bound to an offer', () => {
            const card = freeCard({ id: 'trial' });
            getField(card.fields, 'ctas').values = [`<p>${freeTrial('ccpro-abm-trial')}</p>`];

            expect(isFreeCard(card)).to.be.false;
        });
    });

    describe('withPlanTypeTag', () => {
        it('normalizes tag ids and keeps a single plan type tag', () => {
            expect(
                withPlanTypeTag([{ id: 'mas:plan_type/abm' }, '/content/cq:tags/mas/product_code/ilst'], 'm2m'),
            ).to.deep.equal(['mas:product_code/ilst', 'mas:plan_type/m2m']);
        });
    });

    describe('buildBaselineCardsPlan', () => {
        const LABEL = 'Illustrator and CC Pro plans';

        const illustratorTeamProduct = () => ({
            productArrangementCode: ILST_TEAM,
            marketSegment: 'COM',
            productCode: 'ILST',
            cards: [illustratorTeamCard()],
            offers: { abm: { osi: ILST_TEAM_OSI, trialOsi: ILST_INDIVIDUAL_TRIAL_OSI } },
        });

        const ccProEduProduct = () => ({
            productArrangementCode: CCSN_INDIVIDUAL,
            marketSegment: 'EDU',
            productCode: 'CCSN',
            cards: [ccProEduCard()],
            offers: { abm: { osi: 'ccpro-edu-abm' } },
        });

        const buildPlan = async (products) =>
            buildBaselineCardsPlan({
                surface: 'acom-cc',
                products: await checkedProducts(products),
                label: LABEL,
            });

        it('adds free cards as is, in paste order, to the collections of their template and market segment', async () => {
            const reader = freeCard({ id: 'reader' });
            const eduReader = freeCard({ id: 'edu-reader', marketSegment: 'edu' });
            const otherTemplate = { ...freeCard({ id: 'other' }), fields: [field('variant', ['plans'])] };
            const items = buildBaselineCardsPlan({
                surface: 'acom-cc',
                products: await checkedProducts([ccProProduct(ALL_CC_PRO_OFFERS), ccProEduProduct()]),
                freeCards: [reader, eduReader, otherTemplate],
                cardIds: [reader.id, ccProCard().id, otherTemplate.id, ccProEduCard().id, eduReader.id],
                label: LABEL,
            });

            expect(items.filter(({ type }) => type === 'collection').map(({ title, cards }) => [title, cards])).to.deep.equal([
                [`CC: Mini Compare Mweb: ${LABEL}: ABM`, [reader.path, ccProCard().path]],
                [
                    `CC: Mini Compare Mweb: ${LABEL}: M2M`,
                    [reader.path, `${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-m2m-default`],
                ],
                [
                    `CC: Mini Compare Mweb: ${LABEL}: PUF`,
                    [reader.path, `${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-puf-default`],
                ],
                [`CC: Mini Compare Mweb: ${LABEL}: EDU: ABM`, [ccProEduCard().path, eduReader.path]],
            ]);
            expect(items.filter(({ type }) => type !== 'collection')).to.have.length(6);
        });

        it('builds the Illustrator Team baseline and ABM collection, reusing the ABM card with baselines enabled', async () => {
            const card = illustratorTeamCard();
            const items = await buildPlan([illustratorTeamProduct()]);

            expect(items.map(({ type, path }) => [type, path])).to.deep.equal([
                ['baseline', `${BASELINES}/${TEMPLATE}/${ILST_TEAM}/baseline`],
                ['card', card.path],
                ['collection', `${FOLDER}/cc-mini-compare-mweb-illustrator-and-cc-pro-plans-abm`],
            ]);
            expect(items[1]).to.deep.include({ plan: 'abm', title: card.title, baseline: items[0].path, reused: true });
            expect(items[1].fields).to.deep.equal([
                ...card.fields,
                { name: 'enableBaselines', type: 'boolean', multiple: false, values: [true] },
            ]);
            expect(items[2].cards).to.deep.equal([card.path]);
        });

        it('enables baselines on an ABM card that has them disabled, without another enableBaselines field', async () => {
            const product = illustratorTeamProduct();
            product.cards[0].fields.push(field('enableBaselines', [false], { type: 'boolean' }));

            const [, abmCard] = await buildPlan([product]);

            expect(abmCard.fields.filter(({ name }) => name === 'enableBaselines')).to.deep.equal([
                field('enableBaselines', [true], { type: 'boolean' }),
            ]);
        });

        it('does not mutate the reused ABM card or its disabled baseline field', async () => {
            const product = illustratorTeamProduct();
            product.cards[0].fields.push(field('enableBaselines', [false], { type: 'boolean' }));
            const original = structuredClone(product.cards[0]);

            await buildPlan([product]);

            expect(product.cards[0]).to.deep.equal(original);
        });

        it('preserves an already enabled ABM card without duplicating its baseline field', async () => {
            const product = illustratorTeamProduct();
            product.cards[0].fields.push(field('enableBaselines', [true], { type: 'boolean' }));
            const original = structuredClone(product.cards[0]);

            const [, abmCard] = await buildPlan([product]);

            expect(abmCard.fields).to.deep.equal(original.fields);
            expect(product.cards[0]).to.deep.equal(original);
        });

        it('reuses an ABM card without CTAs or tags and creates its other plan card', async () => {
            const product = ccProProduct({ abm: ALL_CC_PRO_OFFERS.abm, m2m: ALL_CC_PRO_OFFERS.m2m });
            delete product.cards[0].tags;
            product.cards[0].fields = product.cards[0].fields.filter(({ name }) => !['ctas', 'tags'].includes(name));

            const items = await buildPlan([product]);
            const abmCard = items.find(({ type, plan }) => type === 'card' && plan === 'abm');
            const m2mCard = items.find(({ type, plan }) => type === 'card' && plan === 'm2m');

            expect(abmCard.path).to.equal(product.cards[0].path);
            expect(getTrialOsi(abmCard)).to.be.undefined;
            expect(abmCard.tags).to.deep.equal(['mas:plan_type/abm']);
            expect(m2mCard.tags).to.deep.equal(['mas:plan_type/m2m']);
        });

        it('builds the baseline for createBaseline with the card content as seed fields', async () => {
            const [baseline] = await buildPlan([illustratorTeamProduct()]);

            expect(baseline).to.deep.include({
                title: 'CC: Mini Compare Mweb: Illustrator: Team: baseline',
                osi: ILST_TEAM_OSI,
                surface: 'acom-cc',
                locale: 'en_US',
                template: TEMPLATE,
                productArrangementCode: ILST_TEAM,
                marketSegment: 'COM',
                productCode: 'ILST',
            });
            expect(baseline.fields).to.deep.equal(buildBaselineFields(illustratorTeamCard()));
        });

        it('builds a card per plan of Creative Cloud Pro Individual with its title and tags', async () => {
            const items = await buildPlan([ccProProduct(ALL_CC_PRO_OFFERS)]);
            const cards = items.filter(({ type }) => type === 'card');

            expect(cards.map(({ plan, title, tags }) => [plan, title, tags.at(-1)])).to.deep.equal([
                ['abm', 'CC: Mini Compare Mweb: CC Pro: Individual: default', 'mas:plan_type/abm'],
                ['m2m', 'CC: Mini Compare Mweb: CC Pro: Individual: M2M: default', 'mas:plan_type/m2m'],
                ['puf', 'CC: Mini Compare Mweb: CC Pro: Individual: PUF: default', 'mas:plan_type/puf'],
            ]);
        });

        it('leaves products without a plan out of that collection', async () => {
            const items = await buildPlan([illustratorTeamProduct(), ccProProduct(ALL_CC_PRO_OFFERS)]);
            const collections = items.filter(({ type }) => type === 'collection');

            expect(collections.map(({ title, cards }) => [title, cards])).to.deep.equal([
                [`CC: Mini Compare Mweb: ${LABEL}: ABM`, [illustratorTeamCard().path, ccProCard().path]],
                [`CC: Mini Compare Mweb: ${LABEL}: M2M`, [`${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-m2m-default`]],
                [`CC: Mini Compare Mweb: ${LABEL}: PUF`, [`${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-puf-default`]],
            ]);
            expect(getField(collections[1].fields, 'cards').values).to.deep.equal(collections[1].cards);
            expect(collections.map(({ fields }) => getField(fields, 'enableBaselines').values)).to.deep.equal([
                [true],
                [true],
                [true],
            ]);
        });

        it('builds one collection per template, market segment and plan', async () => {
            const items = await buildPlan([ccProProduct({ abm: ALL_CC_PRO_OFFERS.abm }), ccProEduProduct()]);

            expect(items.filter(({ type }) => type === 'collection').map(({ title, cards }) => [title, cards])).to.deep.equal([
                [`CC: Mini Compare Mweb: ${LABEL}: ABM`, [ccProCard().path]],
                [`CC: Mini Compare Mweb: ${LABEL}: EDU: ABM`, [ccProEduCard().path]],
            ]);
        });

        it('builds no ABM card nor ABM collection for a product without ABM, keeping its baseline', async () => {
            const items = await buildPlan([ccProProduct({ abm: { osi: '' }, puf: ALL_CC_PRO_OFFERS.puf })]);

            expect(items.map(({ type, plan }) => [type, plan])).to.deep.equal([
                ['baseline', undefined],
                ['card', 'puf'],
                ['collection', 'puf'],
            ]);
        });

        it('builds no card for an invalid offer', async () => {
            const items = await buildPlan([ccProProduct({ abm: ALL_CC_PRO_OFFERS.abm, m2m: { osi: 'ccpro-puf' } })]);

            expect(items.filter(({ type }) => type === 'card').map(({ plan }) => plan)).to.deep.equal(['abm']);
        });

        it('builds one baseline per template and PA code', async () => {
            const product = ccProProduct(ALL_CC_PRO_OFFERS);
            product.cards.push({ ...ccProCard(), id: 'duplicate', title: 'CC: Mini Compare Mweb: CC Pro: Individual: alt' });

            const items = await buildPlan([product]);

            expect(items.filter(({ type }) => type === 'baseline')).to.have.length(1);
        });

        it('builds a baseline per market segment for COM and EDU cards of a PA code, the EDU one under edu', async () => {
            const items = await buildPlan([ccProProduct({ abm: ALL_CC_PRO_OFFERS.abm }), ccProEduProduct()]);

            expect(
                items.filter(({ type }) => type === 'baseline').map(({ path, marketSegment }) => [path, marketSegment]),
            ).to.deep.equal([
                [`${BASELINES}/${TEMPLATE}/${CCSN_INDIVIDUAL}/baseline`, 'COM'],
                [`${BASELINES}/${TEMPLATE}/${CCSN_INDIVIDUAL}/edu/baseline`, 'EDU'],
            ]);
        });

        it('suffixes the plan card of a second card with the same title in the folder', async () => {
            const product = ccProProduct({ m2m: ALL_CC_PRO_OFFERS.m2m });
            product.cards.push({ ...ccProCard(), id: 'same-title', path: `${ccProCard().path}-1` });

            const items = await buildPlan([product]);
            const planCards = [
                `${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-m2m-default`,
                `${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-m2m-default-1`,
            ];

            expect(items.filter(({ type }) => type === 'card').map(({ path, name }) => [path, name])).to.deep.equal([
                [planCards[0], 'cc-mini-compare-mweb-cc-pro-individual-m2m-default'],
                [planCards[1], 'cc-mini-compare-mweb-cc-pro-individual-m2m-default-1'],
            ]);
            expect(items.find(({ type }) => type === 'collection').cards).to.deep.equal(planCards);
        });

        it('suffixes a plan card whose name is the one of a free card', async () => {
            const reader = {
                ...freeCard({ id: 'reader' }),
                path: `${FOLDER}/cc-mini-compare-mweb-cc-pro-individual-m2m-default`,
            };

            const items = buildBaselineCardsPlan({
                surface: 'acom-cc',
                products: await checkedProducts([ccProProduct({ m2m: ALL_CC_PRO_OFFERS.m2m })]),
                freeCards: [reader],
                cardIds: [ccProCard().id, reader.id],
                label: LABEL,
            });

            expect(items.find(({ type }) => type === 'card').path).to.equal(`${reader.path}-1`);
            expect(items.find(({ type }) => type === 'collection').cards).to.deep.equal([`${reader.path}-1`, reader.path]);
        });

        it('does not map a plan card onto the path of an ABM card with that plan in its title', async () => {
            const card = createCard({
                title: 'CC: Mini Compare Mweb: CC Pro: Individual: M2M: default',
                osi: 'ccpro-abm',
                trialOsi: 'ccpro-abm-trial',
            });
            const product = { ...ccProProduct({ m2m: ALL_CC_PRO_OFFERS.m2m }), cards: [card] };

            const items = await buildPlan([product]);

            expect(items.find(({ type }) => type === 'card').path).to.equal(`${card.path}-1`);
        });
    });
});
