import { expect } from 'chai';
import { CARD_MODEL_ID, COLLECTION_MODEL_ID } from '../../src/fragment/utils/common.js';
import { resolveActiveFragment, transformer as customize } from '../../src/fragment/transformers/customize.js';
import { preparePromoProjects } from '../../src/fragment/transformers/promotions.js';

const ROOT_PATH = '/content/dam/mas/sandbox/en_US/card';

const variation = (id, pznTags, fields = {}) => ({
    id,
    path: `${ROOT_PATH}/pzn/${id}`,
    fields: { badge: id, pznTags, ...fields },
});

function scenario({ variations = [], promos = {}, regionPromos = {}, references = {}, fields = {}, pzn, country = 'US' } = {}) {
    const body = {
        id: 'card',
        path: ROOT_PATH,
        model: { id: CARD_MODEL_ID },
        fields: { variant: 'plans', osi: 'OSI', badge: 'root', variations: variations.map(({ id }) => id), ...fields },
        references: {
            ...Object.fromEntries(variations.map((value) => [value.id, { type: 'content-fragment', value }])),
            ...references,
        },
        referencesTree: [],
    };
    const project = {
        id: 'campaign',
        seasonal: true,
        defaultVariations: promos,
        regionVariations: regionPromos,
    };
    const entry = {
        project,
        label: 'campaign',
        promoMap: { '*': 'CODE' },
        hasWildcard: true,
        fragmentPaths: new Set(['card']),
    };
    return {
        body,
        entry,
        context: {
            surface: 'sandbox',
            fragmentPath: 'card',
            parsedLocale: 'en_US',
            regionLocale: 'en_US',
            country,
            pzn,
            body,
            promoProjects: [entry],
            promises: {
                defaultLanguage: Promise.resolve({ status: 200, body, defaultLocale: 'en_US', regionLocale: 'en_US' }),
            },
        },
    };
}

describe('customize refactor contracts', () => {
    it('prepares request tokens once when the shared init result is supplied', async () => {
        let conversions = 0;
        const pzn = {
            toString() {
                conversions += 1;
                return ' EDU, smb,EDU ';
            },
        };
        const { context } = scenario({ pzn, variations: [variation('edu', ['mas:pzn/edu'])] });
        context.promises.customize = Promise.resolve(customize.init(context));

        expect((await customize.process(context)).body.variationId).to.equal('edu');
        expect(conversions).to.equal(1);
    });

    it('rejects all request tokens when any comma-separated component is empty', () => {
        expect(customize.init({ pzn: 'edu,,smb' })).to.deep.equal({ pzn: undefined, pznTokens: [] });
    });

    for (const pzn of [undefined, '', 0, ' edu, ,smb ']) {
        it(`keeps the synchronous resolver callable with raw pzn ${JSON.stringify(pzn)}`, () => {
            const { body, context } = scenario({ pzn });
            const result = resolveActiveFragment(
                body,
                { ...context, defaultLocale: 'en_US', isRegionLocale: false, references: undefined },
                null,
            );

            expect(result.fragment.id).to.equal('card');
            expect(result.fragment.fields.badge).to.equal('root');
        });
    }

    it('keeps the synchronous resolver compatible with explicitly supplied raw promo maps', () => {
        const { body, context, entry } = scenario({ promos: { card: variation('promo', []) } });
        const result = resolveActiveFragment(body, { ...context, defaultLocale: 'en_US', isRegionLocale: false }, entry);

        expect(result.fragment.variationId).to.equal('promo');
        expect(entry.project).not.to.have.property('defaultVariationCandidates');
    });

    it('indexes exact numeric names as well as their canonical suffixed ownership without mutating raw maps', () => {
        const { entry } = scenario({
            promos: {
                'card-10': variation('ten', []),
                'card-2-2': variation('nested', []),
                'card-2': variation('two', []),
                'card-02': variation('padded', []),
                'card-51': variation('outside', []),
            },
        });
        const [prepared] = preparePromoProjects([entry]);
        const candidates = prepared.project.defaultVariationCandidates;

        expect(candidates.card).to.deep.equal(['card-2', 'card-10']);
        expect(candidates['card-2']).to.deep.equal(['card-2', 'card-2-2']);
        expect(candidates['card-02']).to.deep.equal(['card-02']);
        expect(candidates['card-51']).to.deep.equal(['card-51']);
        expect(prepared.project.defaultVariations).to.equal(entry.project.defaultVariations);
        expect(entry.project).not.to.have.property('defaultVariationCandidates');
        expect(preparePromoProjects([prepared])[0].project.defaultVariationCandidates).to.equal(candidates);
    });

    it('ranks audience tokens above geo for PZN but geo above audience-only promo fallbacks', async () => {
        const audience = variation('audience', ['mas:pzn/edu', 'mas:pzn/smb']);
        const geo = variation('geo', ['mas:country/US']);
        const pzn = scenario({ variations: [audience, geo], pzn: 'edu,smb' });
        const promo = scenario({ promos: { card: audience, 'card-2': geo }, pzn: 'edu,smb' });

        expect((await customize.process(pzn.context)).body.variationId).to.equal('audience');
        expect((await customize.process(promo.context)).body.variationId).to.equal('geo');
    });

    it('keeps the first audience-only promo even when a later promo matches more tokens', async () => {
        const { context } = scenario({
            pzn: 'edu,smb',
            promos: {
                card: variation('first', ['mas:pzn/edu']),
                'card-2': variation('second', ['mas:pzn/edu', 'mas:pzn/smb']),
            },
        });

        expect((await customize.process(context)).body.variationId).to.equal('first');
    });

    it('preserves repeated request tokens when ranking PZN candidates', async () => {
        const { context } = scenario({
            pzn: 'edu,edu,smb',
            variations: [variation('smb', ['mas:pzn/smb']), variation('edu', ['mas:pzn/edu'])],
        });

        expect((await customize.process(context)).body.variationId).to.equal('edu');
    });

    it('selects tied suffix candidates numerically rather than in listing order', async () => {
        const { context } = scenario({
            promos: {
                'card-10': variation('ten', ['mas:country/US']),
                'card-2': variation('two', ['mas:country/US']),
            },
        });

        expect((await customize.process(context)).body.variationId).to.equal('two');
    });

    it('accepts suffix 50 but ignores suffix 51 and zero-padded suffixes', async () => {
        const { context } = scenario({
            promos: {
                'card-02': variation('padded', ['mas:locale/en_US']),
                'card-51': variation('outside', ['mas:locale/en_US']),
                'card-50': variation('limit', ['mas:country/US']),
            },
        });

        expect((await customize.process(context)).body.variationId).to.equal('limit');
    });

    it('retains the default promo identity when regional promo fields win', async () => {
        const { context } = scenario({
            promos: { card: variation('default', [], { description: 'default description' }) },
            regionPromos: { card: variation('regional', []) },
        });

        const { body } = await customize.process(context);

        expect(body.variationId).to.equal('default');
        expect(body.fields.badge).to.equal('regional');
        expect(body.fields.description).to.equal('default description');
    });

    it('distinguishes no promo from explicitly suppressing the ordinary geo variation', async () => {
        const { context, entry } = scenario({ variations: [variation('geo', ['mas:country/US'])] });
        const withoutPromo = await customize.process({ ...context, promoProjects: [] });
        entry.pznVariationPaths = new Set(['other/pzn/geo']);
        entry.pznVariationReferences = new Map();
        const suppressed = await customize.process(context);

        expect(withoutPromo.body.variationId).to.equal('geo');
        expect(suppressed.body.variationId).to.be.undefined;
        expect(suppressed.body.fields.badge).to.equal('root');
    });

    it('preserves reference precedence and serialized key order when promo adds a card', async () => {
        const child = { id: 'new-card', path: `${ROOT_PATH}-child`, fields: { badge: 'child' } };
        const promo = {
            ...variation('promo', [], { cards: ['new-card'] }),
            references: {
                'new-card': { type: 'content-fragment', value: child },
                tag: { type: 'tag', value: 'incoming' },
            },
            referencesTree: [{ fieldName: 'cards', identifier: 'new-card', referencesTree: [] }],
        };
        const { body, context } = scenario({
            fields: { cards: [] },
            references: { tag: { type: 'tag', value: 'original' } },
            promos: { card: promo },
        });
        body.model.id = COLLECTION_MODEL_ID;
        const original = structuredClone(body);

        const result = await customize.process(context);

        expect(Object.keys(result.body.references)).to.deep.equal(['new-card', 'tag']);
        expect(result.body.references.tag.value).to.equal('original');
        expect(result.body.references['new-card'].value.fields.badge).to.equal('child');
        expect(body).to.deep.equal(original);
    });

    it('preserves serialized field and nested metadata order after applying a baseline', async () => {
        const { body, context } = scenario({
            fields: {
                variant: 'compare-chart-column',
                features: { value: ['card'], mimeType: 'application/json' },
            },
        });
        context.baselines = {
            card: {
                offerBaseline: {
                    id: 'baseline',
                    path: `${ROOT_PATH}-baseline`,
                    fields: {
                        variant: 'compare-chart-column',
                        features: { mimeType: 'application/json', value: ['baseline'] },
                        mnemonicIcon: ['baseline.svg'],
                    },
                },
            },
        };

        const result = await customize.process(context);

        expect(JSON.stringify(result.body)).to.equal(
            JSON.stringify({
                id: body.id,
                path: body.path,
                model: body.model,
                fields: {
                    variant: 'compare-chart-column',
                    osi: 'OSI',
                    badge: 'root',
                    features: { value: ['baseline', 'card'], mimeType: 'application/json' },
                    mnemonicIcon: ['baseline.svg'],
                },
                offerBaselineId: 'baseline',
                promoProject: 'campaign',
                references: {},
                referencesTree: [],
            }),
        );
    });

    for (const { name, description, expected } of [
        {
            name: 'baselines replace a string with rich text',
            description: '<p>Product</p>',
            expected: { ...'<p>Product</p>', mimeType: 'text/html', value: '<p>Card</p>' },
        },
        {
            name: 'the first baseline omits the rich text field',
            description: undefined,
            expected: { value: '<p>Card</p>', mimeType: 'text/html' },
        },
    ]) {
        it(`preserves legacy metadata order when ${name}`, async () => {
            const { context } = scenario({
                fields: { description: { value: '<p>Card</p>', mimeType: 'text/html' } },
            });
            context.baselines = {
                card: {
                    fragmentBaseline: {
                        id: 'product',
                        path: `${ROOT_PATH}-product`,
                        fields: { description },
                    },
                    fragmentSegmentBaseline: {
                        id: 'segment',
                        path: `${ROOT_PATH}-segment`,
                        fields: { description: { mimeType: 'text/html', value: '<p>Segment</p>' } },
                    },
                },
            };

            const result = await customize.process(context);

            expect(JSON.stringify(result.body.fields.description)).to.equal(JSON.stringify(expected));
        });
    }

    it('does not contaminate inputs across country-specific requests', async () => {
        const { body, context } = scenario({
            variations: [variation('us', ['mas:country/US']), variation('be', ['mas:country/BE'])],
        });
        const original = structuredClone(body);

        const us = await customize.process(context);
        const be = await customize.process({ ...context, country: 'BE' });
        const usAgain = await customize.process(context);

        expect(us.body.variationId).to.equal('us');
        expect(be.body.variationId).to.equal('be');
        expect(JSON.stringify(usAgain.body)).to.equal(JSON.stringify(us.body));
        expect(body).to.deep.equal(original);
    });
});
