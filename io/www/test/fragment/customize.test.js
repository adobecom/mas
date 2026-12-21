import { expect } from 'chai';
import sinon from 'sinon';
import { createResponse } from './mocks/MockFetch.js';
import { MockState } from './mocks/MockState.js';
import { CARD_MODEL_ID, COLLECTION_MODEL_ID } from '../../src/fragment/utils/common.js';
import { deepMerge, transformer as customize } from '../../src/fragment/transformers/customize.js';
import { updateOffers, transformer as wcs } from '../../src/fragment/transformers/wcs.js';
import { resolveCountdownTimer } from '../../src/fragment/transformers/corrector.js';
import { transformer as defaultLanguage } from '../../src/fragment/transformers/defaultLanguage.js';
import { EXPLICIT_EMPTY_SENTINEL } from '../../src/fragment/utils/explicit-empty.js';
import FRAGMENT_RESPONSE_FR from './mocks/fragment-fr.json' with { type: 'json' };
import FRAGMENT_COLL_RESPONSE_US from './mocks/collection-customization.json' with { type: 'json' };
import DICTIONARY_RESPONSE from './mocks/dictionaryForCollection.json' with { type: 'json' };

const FAKE_CONTEXT = {
    status: 200,
    debugLogs: true,
    state: new MockState(),
    surface: 'sandbox',
    parsedLocale: 'en_US',
    networkConfig: {
        retries: 1,
        retryDelay: 0,
    },
    loggedTransformer: 'customize',
    requestId: 'mas-customize-ut',
};

let fetchStub;

function mockFrenchFragment() {
    fetchStub
        .withArgs('https://odin.adobe.com/adobe/contentFragments/some-fr-fr-fragment?references=all-hydrated')
        .returns(createResponse(200, FRAGMENT_RESPONSE_FR));
    fetchStub
        .withArgs(
            'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
        )
        .returns(createResponse(200, { id: 'some-fr-fr-fragment' }));
}

describe('customize collections', function () {
    it('should have a working deep Merge function', function () {
        const obj1 = {
            a: 1,
            b: {
                c: 2,
                d: 3,
            },
            e: [1, 2, 3],
            h: [7, 8],
        };
        const obj2 = {
            b: {
                c: 20,
                f: 4,
            },
            e: [4, 5],
            g: 6,
            h: [],
        };
        const expected = {
            a: 1,
            b: {
                c: 20,
                d: 3,
                f: 4,
            },
            e: [4, 5],
            g: 6,
            h: [7, 8],
        };
        const result = deepMerge(obj1, obj2);
        expect(result).to.deep.equal(expected);
    });

    it('should preserve nested id and path fields (e.g. model.id after pzn merge)', function () {
        const root = { id: 'root-id', path: '/root', model: { id: 'model-id', title: 'Card' } };
        const variation = { id: 'var-id', path: '/var', model: { title: 'Card Variation' } };
        const result = deepMerge(root, variation);
        // top-level id/path come from root (DO_NOT_MERGE_KEYS)
        expect(result.id).to.equal('root-id');
        expect(result.path).to.equal('/root');
        // nested model.id must be preserved — not dropped by DO_NOT_MERGE_KEYS recursion
        expect(result.model.id).to.equal('model-id');
        expect(result.model.title).to.equal('Card Variation');
    });

    it('should preserve left value when right has undefined (e.g. fields.variant)', function () {
        const left = { fields: { variant: 'regional-variant', title: 'Root' } };
        const right = { fields: { variant: undefined, title: 'Regional' } };
        const result = deepMerge(left, right);
        expect(result.fields.variant).to.equal('regional-variant');
        expect(result.fields.title).to.equal('Regional');
    });

    it('should erase variant when right has empty string', function () {
        const left = { fields: { variant: 'regional-variant' } };
        const right = { fields: { variant: '' } };
        const result = deepMerge(left, right);
        expect(result.fields.variant).to.equal('');
    });

    it('should preserve parent features when compare-chart-column template omits features', function () {
        const parent = {
            fields: {
                variant: 'compare-chart-column',
                features: { value: ['<p name="group-a@parent-only">Parent only</p>'] },
            },
        };
        const child = { fields: { title: 'Regional title' } };
        const result = deepMerge(parent, child);
        expect(result.fields.features.value).to.deep.equal(['<p name="group-a@parent-only">Parent only</p>']);
        expect(result.fields.title).to.equal('Regional title');
    });

    it('should append child features to parent features for compare-chart-column template', async function () {
        const childOnlyResult = deepMerge(
            {
                fields: {
                    variant: 'compare-chart-column',
                    title: 'Parent title',
                },
            },
            {
                fields: {
                    features: { value: ['<p name="group-a@child-only">Child only</p>'] },
                },
            },
        );
        expect(childOnlyResult.fields.features.value).to.deep.equal(['<p name="group-a@child-only">Child only</p>']);
        expect(childOnlyResult.fields.title).to.equal('Parent title');

        const body = {
            path: '/content/dam/mas/sandbox/en_US/compare-chart-card',
            id: 'compare-chart-card',
            title: 'Compare chart card',
            fields: {
                variant: 'compare-chart-column',
                features: {
                    value: ['<p name="group-a@parent-only">Parent only</p>', '<p name="group-a@override">Parent value</p>'],
                },
                variations: ['compare-chart-card-be'],
            },
            references: {
                'compare-chart-card-be': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_BE/compare-chart-card',
                        id: 'compare-chart-card-be',
                        fields: {
                            features: { value: ['<p name="group-a@override">Child value</p>'] },
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'compare-chart-card',
            locale: 'en_BE',
            parsedLocale: 'en_US',
            body,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.features.value).to.deep.equal([
            '<p name="group-a@parent-only">Parent only</p>',
            '<p name="group-a@override">Parent value</p>',
            '<p name="group-a@override">Child value</p>',
        ]);
    });

    it('should customize subcollections and sub fragments', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'another-collection',
            locale: 'en_KW',
            id: 'coll-en-us',
            body: FRAGMENT_COLL_RESPONSE_US,
        });

        expect(result.status).to.equal(200);

        expect(result.body.fields.collections[0], 'expecting main fragment collections field to keep default id').to.equal(
            'subcoll-en-us',
        );

        expect(
            result.body.referencesTree[0].identifier,
            'expecting main fragment reference tree to keep default fragment id',
        ).to.equal('subcoll-en-us');

        expect(
            result.body.references['subcoll-en-us'].value.fields.cards,
            'expecting cards field in references to be customized under default id',
        ).to.deep.equal(['some-card-en-us', 'some-other-card-en-us']);

        expect(result.body.references['subcoll-en-us'].value.id, 'merged subcollection keeps default id').to.equal(
            'subcoll-en-us',
        );

        expect(
            result.body.referencesTree[0].referencesTree[0].identifier,
            'expecting 1st card to not be customized in references tree',
        ).to.deep.equal('some-card-en-us');

        expect(
            result.body.referencesTree[0].referencesTree[1].identifier,
            'expecting 2nd card to keep default id after regional merge',
        ).to.deep.equal('some-other-card-en-us');

        const cardKW = result.body.references['some-other-card-en-us'].value;
        expect(cardKW.title).to.equal('Photography Promo KW');
        expect(cardKW.fields.cardTitle).to.equal('Photography  (1TB)');
        expect(cardKW.fields.backgroundImage).to.equal('https://www.adobe.com/my/image.jpg');
    });

    it('should merge personalization (PZN) variation when pznTags match regionLocale', async function () {
        const pznVariationId = 'pzn-var-en-kw';
        const pznOtherVariationId = 'pzn-test';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId, pznOtherVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_KW/PA-123/pzn/intro',
                        id: pznVariationId,
                        title: 'Intro pricing',
                        fields: {
                            pznTags: ['/content/cq:tags/mas/locale/en_KW'],
                            badge: 'Kuwait PZN badge',
                        },
                    },
                },
                [pznOtherVariationId]: {
                    path: '/content/dam/mas/sandbox/en_KW/PA-123/pzn/pzn-test',
                    id: pznOtherVariationId,
                    title: 'test variation',
                    description: 'has en_KW too, but appears second in the list',
                    fields: {
                        pznTags: [
                            '/content/cq:tags/mas/locale/en_US',
                            '/content/cq:tags/mas/locale/en_CA',
                            '/content/cq:tags/mas/locale/en_KW',
                        ],
                        badge: 'TEST badge',
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_KW',
            parsedLocale: 'en_US',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Kuwait PZN badge');
    });

    it('should merge personalization when pznTags end with pzn/country/<country>', async function () {
        const pznVariationId = 'pzn-var-country';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_KW/PA-123/pzn/country',
                        id: pznVariationId,
                        title: 'Country targeting',
                        fields: {
                            pznTags: ['experience-fragments:mas/sandbox/pzn/country/KW'],
                            badge: 'Kuwait country PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            country: 'KW',
            parsedLocale: 'en_US',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Kuwait country PZN');
    });

    it('should merge personalization using country implied by locale when country param is absent', async function () {
        const pznVariationId = 'pzn-var-br-locale-implied';
        const bodyWithPzn = {
            path: '/content/dam/mas/express/pt_BR/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/express/pt_BR/PA-484/pzn/individual-edu-country-br',
                        id: pznVariationId,
                        title: 'Brazil country targeting',
                        fields: {
                            pznTags: ['experience-fragments:mas/express/pzn/country/br'],
                            badge: 'Brazil country PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            surface: 'express',
            fragmentPath: 'pzn-test-fragment',
            locale: 'pt_BR',
            parsedLocale: 'pt_BR',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Brazil country PZN');
    });

    it('should merge personalization when country is MX and pznTags end with pzn/country/MX', async function () {
        const pznVariationId = 'pzn-var-mx';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/mx',
                        id: pznVariationId,
                        title: 'Mexico country targeting',
                        fields: {
                            pznTags: ['mas:sandbox/pzn/country/MX'],
                            badge: 'Mexico country PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            country: 'MX',
            parsedLocale: 'en_US',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Mexico country PZN');
    });

    it('should merge personalization when pzn is TEAMS, EDU and tags match pzn/TEAMS and pzn/EDU', async function () {
        const pznVariationId = 'pzn-var-teams-edu';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/teams-edu',
                        id: pznVariationId,
                        title: 'Teams and EDU',
                        fields: {
                            pznTags: ['mas:audiences/pzn/TEAMS', 'mas:audiences/pzn/EDU'],
                            badge: 'Teams and EDU PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'TEAMS, EDU',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Teams and EDU PZN');
    });

    it('should prefer TEAMS+EDU variation over TEAMS-only when pzn is TEAMS, EDU', async function () {
        const teamsOnlyId = 'pzn-teams-only';
        const teamsEduId = 'pzn-teams-edu-combo';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [teamsOnlyId, teamsEduId],
            },
            references: {
                [teamsOnlyId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/teams-only',
                        id: teamsOnlyId,
                        title: 'Teams only',
                        fields: {
                            pznTags: ['mas:offers/pzn/TEAMS'],
                            badge: 'Teams only badge',
                        },
                    },
                },
                [teamsEduId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/teams-edu-combo',
                        id: teamsEduId,
                        title: 'Teams and EDU combo',
                        fields: {
                            pznTags: ['mas:offers/pzn/TEAMS', 'mas:offers/pzn/EDU'],
                            badge: 'Teams and EDU combo badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'TEAMS, EDU',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Teams and EDU combo badge');
    });

    it('should prefer MX country plus TEAMS and EDU tags over TEAMS+EDU only when country is MX and pzn is TEAMS, EDU', async function () {
        const teamsEduOnlyId = 'pzn-mx-teams-edu-no-country-tag';
        const teamsEduMxId = 'pzn-mx-teams-edu-with-country';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [teamsEduOnlyId, teamsEduMxId],
            },
            references: {
                [teamsEduOnlyId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/no-country',
                        id: teamsEduOnlyId,
                        title: 'TEAMS+EDU no country tag',
                        fields: {
                            pznTags: ['mas:seg/pzn/TEAMS', 'mas:seg/pzn/EDU'],
                            badge: 'TEAMS EDU without MX',
                        },
                    },
                },
                [teamsEduMxId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/with-mx',
                        id: teamsEduMxId,
                        title: 'TEAMS+EDU with MX',
                        fields: {
                            pznTags: ['mas:seg/pzn/country/MX', 'mas:seg/pzn/TEAMS', 'mas:seg/pzn/EDU'],
                            badge: 'TEAMS EDU Mexico',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            country: 'MX',
            parsedLocale: 'en_US',
            pzn: 'TEAMS, EDU',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('TEAMS EDU Mexico');
    });

    it('should merge personalization when a tag ends with pzn/<token>', async function () {
        const pznVariationId = 'pzn-var-pzn-slash-token';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/pzn-slash',
                        id: pznVariationId,
                        title: 'pzn/ token',
                        fields: {
                            pznTags: ['mas:commerce/campaigns/pzn/winter-sale'],
                            badge: 'Winter sale PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'winter-sale',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Winter sale PZN');
    });

    it('should prefer personalization variation that matches more pzn tokens', async function () {
        const oneTokenId = 'pzn-one-token';
        const twoTokenId = 'pzn-two-tokens';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [oneTokenId, twoTokenId],
            },
            references: {
                [oneTokenId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/one',
                        id: oneTokenId,
                        title: 'One token',
                        fields: {
                            pznTags: ['mas:pzn/segment-a'],
                            badge: 'One token badge',
                        },
                    },
                },
                [twoTokenId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/two',
                        id: twoTokenId,
                        title: 'Two tokens',
                        fields: {
                            pznTags: ['mas:pzn/segment-a', 'mas:offers/pzn/promo-b'],
                            badge: 'Two tokens badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'segment-a,promo-b',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Two tokens badge');
    });

    it('should merge personalization when a comma-separated pzn token matches a tag suffix', async function () {
        const pznVariationId = 'pzn-var-token';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/token',
                        id: pznVariationId,
                        title: 'Token targeting',
                        fields: {
                            pznTags: ['mas:commerce/pzn/promo-tier-gold'],
                            badge: 'Gold tier PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'silver, promo-tier-gold ',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Gold tier PZN');
    });

    it('should match pzn tag when pzn is the top-level namespace (mas:pzn/edu, no intermediate folder)', async function () {
        const pznVariationId = 'pzn-var-edu';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/cc-plans-photoshop-individuals-default',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/phsp_direct_individual/pzn/photoshop-individual-edu',
                        id: pznVariationId,
                        title: 'EDU variation',
                        fields: {
                            pznTags: ['mas:pzn/edu'],
                            badge: 'Students badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'cc-plans-photoshop-individuals-default',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'edu',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Students badge');
        expect(result.body.variationId).to.equal(pznVariationId);
    });

    it('should coerce non-string pzn to string for token matching', async function () {
        const pznVariationId = 'pzn-numeric-token';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/numeric',
                        id: pznVariationId,
                        title: 'Numeric pzn',
                        fields: {
                            pznTags: ['mas:segments/pzn/42'],
                            badge: 'Numeric PZN badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 42,
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Numeric PZN badge');
    });

    it('should skip PZN variations with invalid or empty pznTags and merge a valid one', async function () {
        const emptyArrayId = 'pzn-empty-array-tags';
        const invalidArrayId = 'pzn-invalid-tags-array';
        const emptyTagsId = 'pzn-all-falsy-tags';
        const validId = 'pzn-valid-after-invalid';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [emptyArrayId, invalidArrayId, emptyTagsId, validId],
            },
            references: {
                [emptyArrayId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/empty-array',
                        id: emptyArrayId,
                        title: 'Empty pznTags array',
                        fields: {
                            pznTags: [],
                            badge: 'Empty array should not win',
                        },
                    },
                },
                [invalidArrayId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/invalid',
                        id: invalidArrayId,
                        title: 'Not an array',
                        fields: {
                            pznTags: 'mas:pzn/not-a-tag-array',
                            badge: 'Should not win',
                        },
                    },
                },
                [emptyTagsId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/empty-tags',
                        id: emptyTagsId,
                        title: 'Only falsy tag entries',
                        fields: {
                            pznTags: ['', null, undefined],
                            badge: 'Also should not win',
                        },
                    },
                },
                [validId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/valid',
                        id: validId,
                        title: 'Valid tags',
                        fields: {
                            pznTags: ['/content/cq:tags/mas/locale/en_US'],
                            badge: 'Valid PZN badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Valid PZN badge');
        expect(result.body.id).to.equal('root-fragment');
        expect(result.body.variationId).to.equal(validId);
    });

    it('should adapt referencesTree to match merged cards list (drop removed card, reorder)', async function () {
        // Default fragment has 4 cards in referencesTree but the variation (en_BE) only has 3 cards in a different order
        const body = {
            path: '/content/dam/mas/sandbox/en_US/coll-adapt-test',
            id: 'coll-root',
            title: 'Adapt test collection',
            fields: {
                cards: ['card-a', 'card-b', 'card-c', 'card-d'],
                collections: [],
                variations: ['coll-root-be'],
            },
            references: {
                'coll-root-be': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_BE/coll-adapt-test',
                        id: 'coll-root-be',
                        fields: {
                            // variation removes card-b and reorders
                            cards: ['card-c', 'card-a', 'card-d'],
                            collections: [],
                        },
                    },
                },
                'card-a': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-a',
                        id: 'card-a',
                        fields: { title: 'Card A', variations: [] },
                    },
                },
                'card-b': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-b',
                        id: 'card-b',
                        fields: { title: 'Card B', variations: [] },
                    },
                },
                'card-c': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-c',
                        id: 'card-c',
                        fields: { title: 'Card C', variations: [] },
                    },
                },
                'card-d': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-d',
                        id: 'card-d',
                        fields: { title: 'Card D', variations: [] },
                    },
                },
            },
            referencesTree: [
                { fieldName: 'cards', identifier: 'card-a', referencesTree: [] },
                { fieldName: 'cards', identifier: 'card-b', referencesTree: [] },
                { fieldName: 'cards', identifier: 'card-c', referencesTree: [] },
                { fieldName: 'cards', identifier: 'card-d', referencesTree: [] },
                { fieldName: 'variations', identifier: 'coll-root-be', referencesTree: [] },
            ],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'coll-adapt-test',
            locale: 'en_BE',
            parsedLocale: 'en_US',
            body,
        });

        expect(result.status).to.equal(200);

        // merged fragment cards should follow the variation order
        expect(result.body.fields.cards).to.deep.equal(['card-c', 'card-a', 'card-d']);

        // referencesTree should reflect the merged cards: card-b removed, order updated
        const cardEntries = result.body.referencesTree.filter((e) => e.fieldName === 'cards');
        expect(cardEntries.map((e) => e.identifier)).to.deep.equal(['card-c', 'card-a', 'card-d']);
        expect(result.body.references).to.have.all.keys('card-a', 'card-c', 'card-d');
    });

    it('should create stub referencesTree entry for a card added by a variation that had no entry in original tree', async function () {
        const body = {
            path: '/content/dam/mas/sandbox/en_US/coll-new-card-test',
            id: 'coll-new-card-root',
            title: 'New card stub test',
            fields: {
                cards: ['card-a'],
                collections: [],
                variations: ['coll-new-card-be'],
            },
            references: {
                'coll-new-card-be': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_BE/coll-new-card-test',
                        id: 'coll-new-card-be',
                        fields: { cards: ['card-a', 'card-new'], collections: [] },
                    },
                },
                'card-a': {
                    type: 'content-fragment',
                    value: { path: '/content/dam/mas/sandbox/en_US/card-a', id: 'card-a', fields: { variations: [] } },
                },
                'card-new': {
                    type: 'content-fragment',
                    value: { path: '/content/dam/mas/sandbox/en_US/card-new', id: 'card-new', fields: { variations: [] } },
                },
            },
            referencesTree: [
                { fieldName: 'cards', identifier: 'card-a', referencesTree: [] },
                // card-new has no entry in the original referencesTree
                { fieldName: 'variations', identifier: 'coll-new-card-be', referencesTree: [] },
            ],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'coll-new-card-test',
            locale: 'en_BE',
            parsedLocale: 'en_US',
            body,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.cards).to.deep.equal(['card-a', 'card-new']);
        const cardEntries = result.body.referencesTree.filter((e) => e.fieldName === 'cards');
        expect(cardEntries.map((e) => e.identifier)).to.deep.equal(['card-a', 'card-new']);
        // stub entry for card-new should have empty referencesTree
        expect(cardEntries[1].referencesTree).to.deep.equal([]);
    });

    it('should propagate adapted referencesTree of a child collection up to the parent', async function () {
        // Parent collection has no variation. Child subcollection has a pzn variation that swaps the last card.
        // Without propagation, the parent's referencesTree[subcoll].referencesTree still lists the base cards,
        // while references[subcoll].value.fields.cards lists the variation cards — causing renderers to mismatch.
        const body = {
            path: '/content/dam/mas/sandbox/en_US/root-coll',
            id: 'root-coll',
            title: 'Root',
            fields: {
                cards: [],
                collections: ['subcoll'],
                variations: [],
            },
            references: {
                subcoll: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/subcoll',
                        id: 'subcoll',
                        fields: {
                            cards: ['card-a', 'card-base-last'],
                            collections: [],
                            variations: ['subcoll-pzn'],
                        },
                    },
                },
                'subcoll-pzn': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-1/pzn/subcoll-en-us',
                        id: 'subcoll-pzn',
                        fields: {
                            pznTags: ['mas:locale/en_US'],
                            cards: ['card-a', 'card-pzn-last'],
                        },
                    },
                },
                'card-a': {
                    type: 'content-fragment',
                    value: { path: '/content/dam/mas/sandbox/en_US/card-a', id: 'card-a', fields: { variations: [] } },
                },
                'card-base-last': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-base-last',
                        id: 'card-base-last',
                        fields: { variations: [] },
                    },
                },
                'card-pzn-last': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-pzn-last',
                        id: 'card-pzn-last',
                        fields: { variations: [] },
                    },
                },
            },
            referencesTree: [
                {
                    fieldName: 'collections',
                    identifier: 'subcoll',
                    referencesTree: [
                        { fieldName: 'cards', identifier: 'card-a', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-base-last', referencesTree: [] },
                        { fieldName: 'variations', identifier: 'subcoll-pzn', referencesTree: [] },
                    ],
                },
            ],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'root-coll',
            locale: 'en_US',
            parsedLocale: 'en_US',
            body,
        });

        expect(result.status).to.equal(200);

        // sanity: subcoll value in references has the pzn cards
        expect(result.body.references.subcoll.value.fields.cards).to.deep.equal(['card-a', 'card-pzn-last']);

        // the parent's referencesTree[subcoll].referencesTree must reflect the pzn cards, NOT the base ones
        const subcollEntry = result.body.referencesTree.find((e) => e.identifier === 'subcoll');
        const subcollCardIds = subcollEntry.referencesTree.filter((e) => e.fieldName === 'cards').map((e) => e.identifier);
        expect(subcollCardIds).to.deep.equal(['card-a', 'card-pzn-last']);
    });

    it('should not merge personalization variation when no pznTags match regionLocale', async function () {
        const pznVariationId = 'pzn-var-other';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: { value: 'default badge', mimeType: 'text/html' },
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/promo',
                        id: pznVariationId,
                        title: 'PZN Promo',
                        fields: {
                            pznTags: ['/content/cq:tags/mas/locale/en_AE', '/content/cq:tags/mas/locale/fr_FR'],
                            badge: 'Other badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.deep.include({ value: 'default badge', mimeType: 'text/html' });
    });

    it('should NOT apply a pzn variation located under en_US when the fragment is in fr_FR', async function () {
        const pznVariationId = 'pzn-var-en-us-wrong-locale';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/fr_FR/some-fr-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/en-us-variant',
                        id: pznVariationId,
                        title: 'EN US pzn variant',
                        fields: {
                            pznTags: ['/content/cq:tags/mas/locale/en_US'],
                            badge: 'EN US PZN badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'some-fr-fragment',
            locale: 'fr_FR',
            parsedLocale: 'fr_FR',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        // pzn variation lives under en_US path, must NOT be applied to a fr_FR fragment
        expect(result.body.fields.badge).to.equal('default badge');
    });

    it('should ignore pzn and not apply any variation when pzn contains invalid characters', async function () {
        const pznVariationId = 'pzn-var-winter-sale';
        const bodyWithPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                variations: [pznVariationId],
            },
            references: {
                [pznVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/winter-sale',
                        id: pznVariationId,
                        title: 'Winter sale pzn',
                        fields: {
                            pznTags: ['mas:commerce/campaigns/pzn/winter-sale'],
                            badge: 'Winter sale PZN',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'pzn-test-fragment',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: '../evil;drop table',
            body: bodyWithPzn,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('default badge');
    });

    it('should normalize explicit_empty sentinel to empty string after regional variation merge', async function () {
        const regionVariationId = 'badge-clear-en-kw';
        const body = {
            path: '/content/dam/mas/sandbox/en_US/badge-sentinel-test',
            id: 'badge-sentinel-test',
            fields: {
                badge: 'Sale',
                variations: [regionVariationId],
            },
            references: {
                [regionVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_KW/badge-sentinel-test',
                        id: regionVariationId,
                        fields: { badge: EXPLICIT_EMPTY_SENTINEL },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'badge-sentinel-test',
            locale: 'en_KW',
            parsedLocale: 'en_US',
            body,
        });

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('');
    });
});

describe('customize baselines', function () {
    const baseline = (id, fields) => ({ id, path: `/content/dam/mas/sandbox/en_US/baselines/${id}`, fields });

    it('lets an explicit empty of a higher baseline clear a lower baseline value', async function () {
        const body = {
            id: 'card',
            path: '/content/dam/mas/sandbox/en_US/card',
            fields: {},
            references: {},
            referencesTree: [],
        };
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'card',
            locale: 'en_US',
            body,
            baselines: {
                card: {
                    fragmentBaseline: baseline('template', { backgrounds: ['base.png'], badge: 'Template badge' }),
                    fragmentSegmentBaseline: baseline('segment', {
                        backgrounds: [EXPLICIT_EMPTY_SENTINEL],
                        badge: EXPLICIT_EMPTY_SENTINEL,
                    }),
                },
            },
        });
        expect(result.body.fields.backgrounds).to.deep.equal([]);
        expect(result.body.fields.badge).to.equal('');
    });

    it('concatenates compare-chart-column features of every baseline layer, then the fragment', async function () {
        const features = (...values) => ({ value: values });
        const body = {
            id: 'column',
            path: '/content/dam/mas/sandbox/en_US/column',
            fields: { variant: 'compare-chart-column', features: features('own') },
            references: {},
            referencesTree: [],
        };
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'column',
            locale: 'en_US',
            body,
            baselines: {
                column: {
                    offerBaseline: baseline('offer', { features: features('offer') }),
                    fragmentBaseline: baseline('template', { features: features('template') }),
                    fragmentSegmentBaseline: baseline('segment', { features: features('segment') }),
                },
            },
        });
        expect(result.body.id).to.equal('column');
        expect(result.body.fields.features.value).to.deep.equal(['offer', 'template', 'segment', 'own']);
    });

    it('concatenates features of a partial layer inheriting the compare-chart-column variant', async function () {
        const body = {
            id: 'edu-segment',
            path: '/content/dam/mas/sandbox/en_US/baselines/edu-segment',
            fields: { features: { value: ['edu'] } },
            references: {},
            referencesTree: [],
        };
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'edu-segment',
            locale: 'en_US',
            body,
            baselines: {
                'edu-segment': {
                    fragmentBaseline: baseline('template', { variant: 'compare-chart-column', features: { value: ['base'] } }),
                },
            },
        });
        expect(result.body.fields.variant).to.equal('compare-chart-column');
        expect(result.body.fields.features.value).to.deep.equal(['base', 'edu']);
    });

    it('layers baselines once on a card referenced by nested collections', async function () {
        const card = {
            id: 'card',
            path: '/content/dam/mas/sandbox/en_US/card',
            fields: {
                variant: 'compare-chart-column',
                features: { value: ['own'] },
                backgrounds: [EXPLICIT_EMPTY_SENTINEL],
                variations: [],
            },
        };
        const body = {
            id: 'root',
            path: '/content/dam/mas/sandbox/en_US/root',
            fields: { cards: ['card'], collections: ['sub'], variations: [] },
            references: {
                card: { type: 'content-fragment', value: card },
                sub: {
                    type: 'content-fragment',
                    value: {
                        id: 'sub',
                        path: '/content/dam/mas/sandbox/en_US/sub',
                        fields: { cards: ['card'], collections: [], variations: [] },
                    },
                },
            },
            referencesTree: [
                { fieldName: 'cards', identifier: 'card', referencesTree: [] },
                {
                    fieldName: 'collections',
                    identifier: 'sub',
                    referencesTree: [{ fieldName: 'cards', identifier: 'card', referencesTree: [] }],
                },
            ],
        };
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'root',
            locale: 'en_US',
            body,
            baselines: {
                card: {
                    fragmentBaseline: baseline('template', { features: { value: ['base'] }, backgrounds: ['base.png'] }),
                },
            },
        });
        const { fields } = result.body.references.card.value;
        expect(fields.features.value).to.deep.equal(['base', 'own']);
        expect(fields.backgrounds).to.deep.equal([]);
    });

    describe('baseline layers', function () {
        const processLayers = (fields, template, segment) =>
            process({
                ...FAKE_CONTEXT,
                fragmentPath: 'card',
                locale: 'en_US',
                body: { id: 'card', path: '/content/dam/mas/sandbox/en_US/card', fields, references: {}, referencesTree: [] },
                baselines: {
                    card: {
                        fragmentBaseline: baseline('template', template),
                        fragmentSegmentBaseline: baseline('segment', segment),
                    },
                },
            });

        it('keeps a lower baseline value when a higher baseline field is empty', async function () {
            const result = await processLayers(
                {},
                { subtitle: 'Template subtitle', callout: { mimeType: 'text/html', value: '<p>Template callout</p>' } },
                { subtitle: '', callout: { mimeType: 'text/html', value: '' } },
            );
            expect(result.body.fields.subtitle).to.equal('Template subtitle');
            expect(result.body.fields.callout.value).to.equal('<p>Template callout</p>');
        });

        it('keeps a lower baseline value when a higher baseline field is null or holds empty entries', async function () {
            const result = await processLayers(
                {},
                { subtitle: 'Template subtitle', backgrounds: ['template.png'] },
                { subtitle: null, backgrounds: [''] },
            );
            expect(result.body.fields.subtitle).to.equal('Template subtitle');
            expect(result.body.fields.backgrounds).to.deep.equal(['template.png']);
        });

        it('keeps a lower baseline value when a higher baseline rich text field has a null or no value', async function () {
            const result = await processLayers(
                {},
                {
                    callout: { mimeType: 'text/html', value: '<p>Template callout</p>' },
                    description: { mimeType: 'text/html', value: '<p>Template description</p>' },
                },
                { callout: { mimeType: 'text/html', value: null }, description: { mimeType: 'text/html' } },
            );
            expect(result.body.fields.callout.value).to.equal('<p>Template callout</p>');
            expect(result.body.fields.description.value).to.equal('<p>Template description</p>');
        });

        it('keeps a lower baseline value when a higher baseline multi-value rich text field holds empty entries', async function () {
            const result = await processLayers(
                {},
                { customFields: { mimeType: 'text/html', value: ['<p>Template custom</p>'] } },
                { customFields: { mimeType: 'text/html', value: [''] } },
            );
            expect(result.body.fields.customFields.value).to.deep.equal(['<p>Template custom</p>']);
        });

        it('keeps the offer icon when higher layers only hold empty icons', async function () {
            const offerFields = { mnemonicIcon: ['offer.svg'], mnemonicAlt: ['Offer'] };
            const result = await process({
                ...FAKE_CONTEXT,
                fragmentPath: 'card',
                locale: 'en_US',
                body: {
                    id: 'card',
                    path: '/content/dam/mas/sandbox/en_US/card',
                    fields: { mnemonicIcon: [''] },
                    references: {},
                    referencesTree: [],
                },
                baselines: { card: { offerBaseline: baseline('offer', offerFields) } },
            });
            expect(result.body.fields.mnemonicIcon).to.deep.equal(['offer.svg']);
            expect(result.body.fields.mnemonicAlt).to.deep.equal(['Offer']);
        });

        it('keeps an empty card field when baselines only provide it empty', async function () {
            const result = await processLayers({ subtitle: '' }, { subtitle: '' }, {});
            expect(result.body.fields.subtitle).to.equal('');
        });

        it('never takes card own fields from a baseline', async function () {
            const result = await processLayers(
                { subtitle: 'Own subtitle' },
                { tags: ['mas:template'], osi: 'template-osi', badge: 'Template badge' },
                { pznTags: ['mas:pzn'], locReady: true },
            );
            const { fields } = result.body;
            expect(fields).to.not.have.any.keys('tags', 'osi', 'pznTags', 'locReady');
            expect(fields.badge).to.equal('Template badge');
        });
    });

    describe('empty card fields', function () {
        const processCard = (fields, baselineFields) =>
            process({
                ...FAKE_CONTEXT,
                fragmentPath: 'card',
                locale: 'en_US',
                body: { id: 'card', path: '/content/dam/mas/sandbox/en_US/card', fields, references: {}, referencesTree: [] },
                baselines: { card: { fragmentBaseline: baseline('template', baselineFields) } },
            });

        it('inherits a baseline value when the card text field is an empty string', async function () {
            const result = await processCard({ subtitle: '' }, { subtitle: 'Template subtitle' });
            expect(result.body.fields.subtitle).to.equal('Template subtitle');
        });

        it('inherits a baseline value when the card rich text field has an empty value', async function () {
            const result = await processCard(
                { callout: { mimeType: 'text/html', value: '' } },
                { callout: { mimeType: 'text/html', value: '<p>Template callout</p>' } },
            );
            expect(result.body.fields.callout.value).to.equal('<p>Template callout</p>');
        });

        it('inherits a baseline value when the card rich text field has no value', async function () {
            const result = await processCard(
                { callout: { mimeType: 'text/html' } },
                { callout: { mimeType: 'text/html', value: '<p>Template callout</p>' } },
            );
            expect(result.body.fields.callout.value).to.equal('<p>Template callout</p>');
        });

        it('inherits a baseline value when the card multi-value rich text field holds empty entries', async function () {
            const result = await processCard(
                { customFields: { mimeType: 'text/html', value: [''] } },
                { customFields: { mimeType: 'text/html', value: ['<p>Template custom</p>'] } },
            );
            expect(result.body.fields.customFields.value).to.deep.equal(['<p>Template custom</p>']);
        });

        it('inherits baseline values when the card fields are null or hold empty entries', async function () {
            const result = await processCard(
                { subtitle: null, backgrounds: [''] },
                { subtitle: 'Template subtitle', backgrounds: ['template.png'] },
            );
            expect(result.body.fields.subtitle).to.equal('Template subtitle');
            expect(result.body.fields.backgrounds).to.deep.equal(['template.png']);
        });

        it('clears a baseline value when the card stores the explicit empty sentinel', async function () {
            const result = await processCard(
                { subtitle: EXPLICIT_EMPTY_SENTINEL, callout: { mimeType: 'text/html', value: EXPLICIT_EMPTY_SENTINEL } },
                { subtitle: 'Template subtitle', callout: { mimeType: 'text/html', value: '<p>Template callout</p>' } },
            );
            expect(result.body.fields.subtitle).to.equal('');
            expect(result.body.fields.callout.value).to.equal('');
        });

        it('keeps an empty card field that no baseline provides', async function () {
            const result = await processCard({ subtitle: '', promoText: '' }, { subtitle: 'Template subtitle' });
            expect(result.body.fields.promoText).to.equal('');
        });

        it('keeps the card own value over the baseline value', async function () {
            const result = await processCard({ subtitle: 'Own subtitle' }, { subtitle: 'Template subtitle' });
            expect(result.body.fields.subtitle).to.equal('Own subtitle');
        });
    });
});

describe('customize icon alt text', function () {
    const CARD_PATH = '/content/dam/mas/sandbox/en_US/card';
    const baseline = (id, fields) => ({ id, path: `/content/dam/mas/sandbox/en_US/baselines/${id}`, fields });
    const icon = (name) => ({ mnemonicIcon: [`${name}.svg`], mnemonicAlt: [name] });
    const templateBaseline = { fragmentBaseline: baseline('template', { badge: 'Template badge' }) };
    const variationOf = (variation, regionalVariation) => {
        if (variation) {
            return {
                id: 'pzn',
                path: `${CARD_PATH}/pzn/ar`,
                fields: { pznTags: ['mas:pzn/country/AR'], ...variation },
            };
        }
        return regionalVariation && { id: 'be', path: '/content/dam/mas/sandbox/en_BE/card', fields: regionalVariation };
    };
    const processCard = (fields, { variation, regionalVariation, baselines, maskFragment } = {}) => {
        const layer = variationOf(variation, regionalVariation);
        return process({
            ...FAKE_CONTEXT,
            fragmentPath: 'card',
            locale: regionalVariation ? 'en_BE' : 'en_US',
            country: regionalVariation ? 'BE' : 'AR',
            maskFragment,
            baselines: baselines && { card: baselines },
            body: {
                id: 'card',
                path: CARD_PATH,
                model: { id: CARD_MODEL_ID },
                fields: layer ? { ...fields, variations: [layer.id] } : fields,
                references: layer ? { [layer.id]: { type: 'content-fragment', value: layer } } : {},
                referencesTree: layer ? [{ fieldName: 'variations', identifier: layer.id, referencesTree: [] }] : [],
            },
        });
    };

    describe('across baselines', function () {
        it('drops the alt text of a lower baseline when a higher one sets its own icon', async function () {
            const { body } = await processCard(
                {},
                {
                    baselines: {
                        fragmentBaseline: baseline('template', icon('Template')),
                        fragmentSegmentBaseline: baseline('segment', { mnemonicIcon: ['segment.svg'] }),
                    },
                },
            );
            expect(body.fields.mnemonicIcon).to.deep.equal(['segment.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });

        it('never gives the card icon the alt text of a baseline', async function () {
            const { body } = await processCard(
                { mnemonicIcon: ['card.svg'] },
                {
                    baselines: {
                        offerBaseline: baseline('offer', icon('Offer')),
                        fragmentBaseline: baseline('template', { mnemonicAlt: ['Template'] }),
                    },
                },
            );
            expect(body.fields.mnemonicIcon).to.deep.equal(['card.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });

        it('lets a layer above the icon override its alt text alone', async function () {
            const { body } = await processCard(
                { mnemonicAlt: ['Card'] },
                {
                    baselines: {
                        offerBaseline: baseline('offer', icon('Offer')),
                        fragmentSegmentBaseline: baseline('segment', { mnemonicAlt: ['Segment'] }),
                    },
                },
            );
            expect(body.fields.mnemonicIcon).to.deep.equal(['Offer.svg']);
            expect(body.fields.mnemonicAlt).to.deep.equal(['Card']);
        });
    });

    describe('of a variation', function () {
        it('keeps the card alt text on its own icon when the card has no baselines', async function () {
            const { body } = await processCard(icon('Card'), { variation: { mnemonicIcon: ['pzn.svg'] } });
            expect(body.variationId).to.equal('pzn');
            expect(body.fields.mnemonicIcon).to.deep.equal(['pzn.svg']);
            expect(body.fields.mnemonicAlt).to.deep.equal(['Card']);
        });

        it('never gives its own icon the alt text of a card with baselines', async function () {
            const { body } = await processCard(icon('Card'), {
                variation: { mnemonicIcon: ['pzn.svg'] },
                baselines: templateBaseline,
            });
            expect(body.variationId).to.equal('pzn');
            expect(body.fields.mnemonicIcon).to.deep.equal(['pzn.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });

        it('keeps the card alt text on cleared icons when the card has no baselines', async function () {
            const { body } = await processCard(icon('Card'), { variation: { mnemonicIcon: [''] } });
            expect(body.fields.mnemonicAlt).to.deep.equal(['Card']);
        });

        it('never gives cleared icons the alt text of a card with baselines', async function () {
            const { body } = await processCard(icon('Card'), {
                variation: { mnemonicIcon: [''] },
                baselines: templateBaseline,
            });
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });

        it('keeps the card icon and alt text when it has no icons', async function () {
            const { body } = await processCard(icon('Card'), { variation: { mnemonicIcon: [] } });
            expect(body.fields.mnemonicIcon).to.deep.equal(['Card.svg']);
            expect(body.fields.mnemonicAlt).to.deep.equal(['Card']);
        });

        it('overrides the alt text of the card icon', async function () {
            const { body } = await processCard(icon('Card'), { variation: { mnemonicAlt: ['PZN'] } });
            expect(body.fields.mnemonicIcon).to.deep.equal(['Card.svg']);
            expect(body.fields.mnemonicAlt).to.deep.equal(['PZN']);
        });

        it('never gives its own icon the alt text of the card baselines', async function () {
            const { body } = await processCard(
                {},
                { variation: { mnemonicIcon: ['pzn.svg'] }, baselines: { offerBaseline: baseline('offer', icon('Offer')) } },
            );
            expect(body.fields.mnemonicIcon).to.deep.equal(['pzn.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });

        it('keeps the card alt text on the icon of a regional variation when the card has no baselines', async function () {
            const { body } = await processCard(icon('Card'), { regionalVariation: { mnemonicIcon: ['be.svg'] } });
            expect(body.variationId).to.equal('be');
            expect(body.fields.mnemonicIcon).to.deep.equal(['be.svg']);
            expect(body.fields.mnemonicAlt).to.deep.equal(['Card']);
        });

        it('never gives the icon of a regional variation the alt text of a card with baselines', async function () {
            const { body } = await processCard(icon('Card'), {
                regionalVariation: { mnemonicIcon: ['be.svg'] },
                baselines: templateBaseline,
            });
            expect(body.variationId).to.equal('be');
            expect(body.fields.mnemonicIcon).to.deep.equal(['be.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });
    });

    describe('of a mask', function () {
        it('keeps the card alt text on its icon when the card has no baselines', async function () {
            const { body } = await processCard(
                { ...icon('Card'), badge: 'Card badge' },
                { maskFragment: { id: 'mask', fields: { mnemonicIcon: ['mask.svg'] } } },
            );
            expect(body.fields.mnemonicIcon).to.deep.equal(['mask.svg']);
            expect(body.fields.mnemonicAlt).to.deep.equal(['Card']);
            expect(body.fields.badge).to.equal('Card badge');
        });

        it('never gives its icon the alt text of a card with baselines', async function () {
            const { body } = await processCard(
                { ...icon('Card'), badge: 'Card badge' },
                { maskFragment: { id: 'mask', fields: { mnemonicIcon: ['mask.svg'] } }, baselines: templateBaseline },
            );
            expect(body.fields.mnemonicIcon).to.deep.equal(['mask.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
            expect(body.fields.badge).to.equal('Card badge');
        });

        it('keeps the baseline ids over a variation and drops the card alt text', async function () {
            const { body } = await processCard(icon('Card'), {
                variation: { badge: 'PZN badge' },
                maskFragment: { id: 'mask', fields: { mnemonicIcon: ['mask.svg'] } },
                baselines: {
                    offerBaseline: baseline('offer', { cardTitle: 'Offer' }),
                    fragmentBaseline: baseline('template', { badge: 'Template badge' }),
                    fragmentSegmentBaseline: baseline('segment', { subtitle: 'Segment' }),
                },
            });
            expect(body).to.include({
                offerBaselineId: 'offer',
                fragmentBaselineId: 'template',
                fragmentSegmentBaselineId: 'segment',
                variationId: 'pzn',
                maskId: 'mask',
            });
            expect(body.fields.mnemonicIcon).to.deep.equal(['mask.svg']);
            expect(body.fields).to.not.have.property('mnemonicAlt');
        });
    });
});

describe('customize sources', function () {
    const CARD_PATH = '/content/dam/mas/sandbox/en_US/card';
    const baseline = (id, fields) => ({ id, path: `/content/dam/mas/sandbox/en_US/baselines/${id}`, fields });
    const processCard = (
        fields,
        { variation, locale = 'en_US', country = 'US', baselines, maskFragment, offer, offerId } = {},
    ) =>
        process({
            ...FAKE_CONTEXT,
            fragmentPath: 'card',
            locale,
            country,
            maskFragment,
            offer,
            offerId,
            baselines: baselines && { card: baselines },
            body: {
                id: 'card',
                path: CARD_PATH,
                model: { id: CARD_MODEL_ID },
                fields: variation ? { ...fields, variations: [variation.id] } : fields,
                references: variation ? { [variation.id]: { type: 'content-fragment', value: variation } } : {},
                referencesTree: variation ? [{ fieldName: 'variations', identifier: variation.id, referencesTree: [] }] : [],
            },
        });

    it('lists the content fields each layer provides, in layer order', async function () {
        const { body } = await processCard(
            { osi: 'card-osi', tags: ['mas:product/cc'], subtitle: 'Card', badge: '', variations: [] },
            {
                baselines: {
                    offerBaseline: baseline('offer', { cardTitle: 'Offer', subtitle: 'Offer' }),
                    fragmentBaseline: baseline('template', { variant: 'plans', badge: 'Template' }),
                    fragmentSegmentBaseline: baseline('segment', { promoText: 'Segment' }),
                },
                maskFragment: { id: 'mask', fields: { promoText: 'Mask', tags: ['mas:mask'], callout: '' } },
            },
        );
        expect(body.sources).to.deep.equal([
            { source: 'product', id: 'offer', fields: ['cardTitle'] },
            { source: 'template', id: 'template', fields: ['variant', 'badge'] },
            { source: 'fragment', id: 'card', fields: ['subtitle'] },
            { source: 'mask', id: 'mask', fields: ['promoText'] },
        ]);
    });

    it('gives the fragment the baseline elements priced with its offer', async function () {
        const price = '<span is="inline-price" data-wcs-osi="card-osi"></span>';
        const { body } = await processCard(
            { osi: 'card-osi' },
            {
                baselines: {
                    fragmentBaseline: baseline('template', {
                        prices: { value: price },
                        description: { value: `<p>From ${price}</p>` },
                        cardTitle: 'Template',
                    }),
                },
            },
        );
        expect(body.sources).to.deep.equal([
            { source: 'template', id: 'template', fields: ['description', 'cardTitle'] },
            { source: 'fragment', id: 'card', fields: ['prices', 'description'] },
        ]);
    });

    describe('with the fragment offers', function () {
        const price = (osi) => ({ value: `<span is="inline-price" data-wcs-osi="${osi}"></span>` });
        const pricedBaselines = { fragmentBaseline: baseline('template', { prices: price('osi-b'), cardTitle: 'Template' }) };
        const priced = [
            { source: 'template', id: 'template', fields: ['cardTitle'] },
            { source: 'fragment', id: 'card', fields: ['prices'] },
        ];
        const unpriced = [{ source: 'template', id: 'template', fields: ['prices', 'cardTitle'] }];

        it('checks each of an osi list', async function () {
            const { body } = await processCard({ osi: ['osi-a', 'osi-b'] }, { baselines: pricedBaselines });
            expect(body.sources).to.deep.equal(priced);
        });

        it('checks each of comma separated osis', async function () {
            const { body } = await processCard({ osi: 'osi-a, osi-b' }, { baselines: pricedBaselines });
            expect(body.sources).to.deep.equal(priced);
        });

        it('checks the requested offer over the fragment osi', async function () {
            const { body } = await processCard({ osi: 'osi-a' }, { baselines: pricedBaselines, offer: 'osi-b' });
            expect(body.sources).to.deep.equal(priced);
        });

        it('keeps the fragment osi with an offer id', async function () {
            const { body } = await processCard(
                { osi: 'osi-a' },
                { baselines: pricedBaselines, offer: 'osi-b', offerId: 'aos' },
            );
            expect(body.sources).to.deep.equal(unpriced);
        });
    });

    it('lists features concatenated across layers under each of them', async function () {
        const { body } = await processCard(
            { variant: 'compare-chart-column', features: { value: ['own'] } },
            { baselines: { fragmentBaseline: baseline('template', { features: { value: ['base'] } }) } },
        );
        expect(body.sources).to.deep.equal([
            { source: 'template', id: 'template', fields: ['features'] },
            { source: 'fragment', id: 'card', fields: ['features', 'variant'] },
        ]);
    });

    it('only lists features under the layers each merge concatenates', async function () {
        const { body } = await processCard(
            { features: { value: ['own'] } },
            {
                locale: 'en_BE',
                country: 'BE',
                baselines: {
                    fragmentBaseline: baseline('template', {
                        variant: 'plans',
                        cardTitle: 'Template',
                        features: { value: ['base'] },
                    }),
                },
                variation: {
                    id: 'be',
                    path: '/content/dam/mas/sandbox/en_BE/card',
                    fields: { variant: 'compare-chart-column', features: { value: ['be'] } },
                },
            },
        );
        expect(body.fields.features.value).to.deep.equal(['own', 'be']);
        expect(body.sources).to.deep.equal([
            { source: 'template', id: 'template', fields: ['cardTitle'] },
            { source: 'fragment', id: 'card', fields: ['features'] },
            { source: 'variation', type: 'regional', id: 'be', fields: ['variant', 'features'] },
        ]);
    });

    it('keeps the role of a baseline served as main body, its baselines keeping their priced elements', async function () {
        const price = { value: '<span is="inline-price" data-wcs-osi="osi-b"></span>' };
        const { body } = await processCard(
            { cardTitle: 'Segment' },
            {
                offer: 'osi-b',
                baselines: {
                    offerBaseline: baseline('offer', { mnemonicIcon: ['icon.svg'] }),
                    fragmentBaseline: baseline('template', { variant: 'plans', prices: price, cardTitle: 'Template' }),
                    fragmentSegmentBaseline: baseline('card', { cardTitle: 'Segment' }),
                },
            },
        );
        expect(body.sources).to.deep.equal([
            { source: 'product', id: 'offer', fields: ['mnemonicIcon'] },
            { source: 'template', id: 'template', fields: ['variant', 'prices'] },
            { source: 'segment', id: 'card', fields: ['cardTitle'] },
        ]);
    });

    it('reports a regional variation over the fragment, but not the fields it clears', async function () {
        const { body } = await processCard(
            { cardTitle: 'Card', badge: 'Card', promoText: 'Card' },
            {
                locale: 'en_BE',
                country: 'BE',
                variation: {
                    id: 'be',
                    path: '/content/dam/mas/sandbox/en_BE/card',
                    fields: { badge: 'BE', promoText: EXPLICIT_EMPTY_SENTINEL },
                },
            },
        );
        expect(body.sources).to.deep.equal([
            { source: 'fragment', id: 'card', fields: ['cardTitle'] },
            { source: 'variation', type: 'regional', id: 'be', fields: ['badge'] },
        ]);
    });

    it('reports a grouped variation', async function () {
        const { body } = await processCard(
            { cardTitle: 'Card', badge: 'Card' },
            {
                country: 'AR',
                variation: {
                    id: 'pzn',
                    path: `${CARD_PATH}/pzn/ar`,
                    fields: { pznTags: ['mas:pzn/country/AR'], badge: 'AR' },
                },
            },
        );
        expect(body.sources).to.deep.equal([
            { source: 'fragment', id: 'card', fields: ['cardTitle'] },
            { source: 'variation', type: 'grouped', id: 'pzn', fields: ['badge'] },
        ]);
    });
});

async function process(context) {
    const phase1 = {
        status: 200,
        body: context.body,
        parsedLocale: context.parsedLocale,
        surface: context.surface,
        fragmentPath: context.fragmentPath,
    };
    const promises = {
        fetchFragment: Promise.resolve(phase1),
    };
    promises.defaultLanguage = defaultLanguage.init({ ...context, promises });
    context.promises = promises;
    return await customize.process(context);
}

function withPromoFlags(entry) {
    return {
        ...entry,
        project: { ...entry.project, seasonal: Boolean(entry.project.endDate) },
        // same provenance label the promotions transformer puts on each entry
        label: entry.project.title ?? entry.project.id,
        hasWildcard: Boolean(entry.promoMap?.['*']),
    };
}

async function processWithPromos(context, activeProject, promoMap) {
    const phase1 = {
        status: 200,
        body: context.body,
        parsedLocale: context.parsedLocale ?? 'en_US',
        surface: context.surface ?? 'sandbox',
        fragmentPath: context.fragmentPath,
    };
    const activeProjects = activeProject ? [activeProject] : [];
    const promises = {
        fetchFragment: Promise.resolve(phase1),
        promotions: Promise.resolve({ activeProjects }),
    };
    promises.defaultLanguage = defaultLanguage.init({ ...context, promises });
    context.promises = promises;
    if (activeProject) {
        // Mirror the real promotions process step: fragmentPaths come from the project itself.
        const fragmentPaths = new Set(activeProject.fragmentPaths ?? []);
        context.promoProjects = [withPromoFlags({ project: activeProject, promoMap: promoMap ?? {}, fragmentPaths })];
    }
    // customize records per-fragment promo scope; the wcs transformer applies the promo code and
    // OSI substitution. Run updateOffers here so these tests exercise the full effect end-to-end.
    const result = await customize.process(context);
    updateOffers(result);
    return result;
}

async function processWithPromoProjects(context, promoProjects) {
    const phase1 = {
        status: 200,
        body: context.body,
        parsedLocale: context.parsedLocale ?? 'en_US',
        surface: context.surface ?? 'sandbox',
        fragmentPath: context.fragmentPath,
    };
    const activeProjects = promoProjects.map(({ project }) => project);
    const promises = {
        fetchFragment: Promise.resolve(phase1),
        promotions: Promise.resolve({ activeProjects }),
    };
    promises.defaultLanguage = defaultLanguage.init({ ...context, promises });
    context.promises = promises;
    context.promoProjects = promoProjects.map(withPromoFlags);
    // customize records per-fragment promo scope; the wcs transformer applies the promo code and
    // OSI substitution. Run updateOffers here so these tests exercise the full effect end-to-end.
    const result = await customize.process(context);
    updateOffers(result);
    return result;
}

describe('customize active grouped references', function () {
    let body;

    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch').returns(createResponse(200, { resolvedOffers: [{ price: 100 }] }));
        const reference = (id, fields, path = id) => ({
            type: 'content-fragment',
            value: { id, path: `/content/dam/mas/sandbox/en_US/${path}`, fields },
        });
        const entry = (fieldName, identifier, referencesTree = []) => ({ fieldName, identifier, referencesTree });
        const price = (promo) => `<span data-wcs-osi="SHARED-OSI"${promo ? ` data-promotion-code="${promo}"` : ''}></span>`;
        body = {
            id: 'root',
            path: '/content/dam/mas/sandbox/en_US/root',
            fields: { collections: ['collection'] },
            references: {
                collection: reference('collection', { cards: ['card'], variations: ['inactive-collection'] }),
                'inactive-collection': reference(
                    'inactive-collection',
                    { pznTags: ['mas:pzn/country/GB'], cards: ['inactive-card', 'card'] },
                    'collection/pzn/gb',
                ),
                'inactive-card': reference('inactive-card', { prices: price('INACTIVE-CHILD') }),
                card: reference('card', {
                    osi: 'SHARED-OSI',
                    prices: price(),
                    variations: ['active', 'inactive'],
                    tags: ['tag'],
                }),
                active: reference('active', { pznTags: ['mas:pzn/country/AR'], prices: price('ACTIVE') }, 'card/pzn/ar'),
                inactive: reference('inactive', { pznTags: ['mas:pzn/country/GB'], prices: price('INACTIVE') }, 'card/pzn/gb'),
                tag: { type: 'tag', value: { id: 'tag', title: 'Card tag' } },
            },
            referencesTree: [
                entry('collections', 'collection', [
                    entry('cards', 'card', [
                        entry('variations', 'active'),
                        entry('variations', 'inactive'),
                        entry('tags', 'tag'),
                    ]),
                    entry('variations', 'inactive-collection', [entry('cards', 'inactive-card'), entry('cards', 'card')]),
                ]),
            ],
        };
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('removes variation ids from the delivered root and kept cards and collections without changing the source', async function () {
        body.fields.variations = ['inactive'];
        const source = structuredClone(body);
        const result = await process({ ...FAKE_CONTEXT, fragmentPath: 'root', locale: 'en_US', country: 'AR', body });

        expect(result.body.fields).not.to.have.property('variations');
        expect(result.body.references.collection.value.fields).not.to.have.property('variations');
        expect(result.body.references.card.value.fields).not.to.have.property('variations');
        expect(result.body.references.card.value.variationId).to.equal('active');
        expect(body).to.deep.equal(source);
    });

    it('preserves active dictionary subtrees while removing nested variation branches', async function () {
        const dictionary = structuredClone(DICTIONARY_RESPONSE);
        const [entry, nestedEntry] = dictionary.referencesTree;
        const references = dictionary.references;
        dictionary.fields.entries = [entry.identifier];
        references[entry.identifier].value.fields.entries = [nestedEntry.identifier];
        const activeTree = [{ ...entry, referencesTree: [{ fieldName: 'entries', identifier: nestedEntry.identifier }] }];
        dictionary.references = { ...references, inactive: body.references.inactive };
        dictionary.referencesTree = [
            {
                ...activeTree[0],
                referencesTree: [
                    ...activeTree[0].referencesTree,
                    { fieldName: 'variations', identifier: 'inactive', referencesTree: [] },
                ],
            },
        ];
        const result = await process({
            ...FAKE_CONTEXT,
            surface: 'acom',
            fragmentPath: 'dictionary/index',
            locale: 'en_US',
            body: dictionary,
        });

        expect(result.body.references).to.deep.equal(references);
        expect(result.body.referencesTree).to.deep.equal(activeTree);
    });

    for (const [country, promo] of [
        ['AR', 'ACTIVE'],
        ['CA', null],
    ]) {
        it(`only prices the effective card for ${country}, excluding inactive grouped branches`, async function () {
            const result = await process({
                ...FAKE_CONTEXT,
                debugLogs: false,
                fragmentPath: 'root',
                locale: 'en_US',
                country,
                body,
            });
            result.promises.wcs = Promise.resolve([]);
            result.wcsConfiguration = [{ env: 'prod', wcsURL: 'https://www.adobe.com/web_commerce_artifact' }];

            await wcs.process(result);

            expect(fetchStub.callCount).to.equal(1);
            const params = new URL(fetchStub.firstCall.args[0]).searchParams;
            expect(params.get('offer_selector_ids')).to.equal('SHARED-OSI');
            expect(params.get('promotion_code')).to.equal(promo);
            expect(result.body.wcs.prod).to.have.all.keys(`SHARED-OSI-${country.toLowerCase()}-mult${promo ? '-active' : ''}`);
            expect(result.body.references).to.have.all.keys('collection', 'card', 'tag');
            expect(result.body.references.card.value.variationId).to.equal(promo ? 'active' : undefined);
            const cardEntries = result.body.referencesTree[0].referencesTree;
            expect(cardEntries.map(({ identifier }) => identifier)).to.deep.equal(['card']);
            expect(cardEntries[0].referencesTree).to.deep.equal([{ fieldName: 'tags', identifier: 'tag', referencesTree: [] }]);
        });
    }

    it('keeps the selected promo price without pricing the unused grouped variations', async function () {
        const result = await processWithPromos(
            { ...FAKE_CONTEXT, debugLogs: false, fragmentPath: 'root', locale: 'en_US', country: 'AR', body },
            {
                id: 'sale',
                fragmentPaths: ['card'],
                defaultVariations: {
                    card: {
                        id: 'promo-card',
                        fields: {
                            prices: '<span data-wcs-osi="SHARED-OSI" data-promotion-code="PROJECT"></span>',
                        },
                    },
                },
                regionVariations: {},
            },
            { 'SHARED-OSI': 'PROJECT' },
        );
        result.promises.wcs = Promise.resolve([]);
        result.wcsConfiguration = [{ env: 'prod', wcsURL: 'https://www.adobe.com/web_commerce_artifact' }];

        await wcs.process(result);

        expect(fetchStub.callCount).to.equal(1);
        expect(new URL(fetchStub.firstCall.args[0]).searchParams.get('promotion_code')).to.equal('PROJECT');
        expect(result.body.references.card.value.variationId).to.equal('promo-card');
        expect(result.body.wcs.prod).to.have.all.keys('SHARED-OSI-ar-mult-project');
    });
});

describe('customize typical cases', function () {
    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('should return fr fragment (us fragment, fr locale)', async function () {
        // french fragment by id
        mockFrenchFragment();

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_FR',
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
        });
    });

    it('should return canadian fragment with override (us fragment, fr locale, ca country)', async function () {
        // french fragment by id
        mockFrenchFragment();

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_FR',
            country: 'CA',
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
        });
        expect(result.body.fields.badge.value).to.equal('canadian card');
        expect(result.body.fields.description.value).to.equal('<p>french default description</p>');
        //icons should have been overridden
        expect(result.body.fields.mnemonicIcon.length).to.equal(2);
    });

    it('should surface error when default locale fragment fetch fails', async function () {
        const fragmentPath = 'ccd-slice-wide-cc-all-app';
        const defaultLocaleId = 'some-fr-fr-fragment';
        fetchStub
            .withArgs(
                `https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/${fragmentPath}`,
            )
            .returns(createResponse(200, { id: defaultLocaleId }));
        fetchStub
            .withArgs(`https://odin.adobe.com/adobe/contentFragments/${defaultLocaleId}?references=all-hydrated`)
            .returns(createResponse(503, { detail: 'fetch error' }, 'Service Unavailable'));

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            fragmentPath,
            locale: 'fr_CA',
        });

        expect(result.status).to.equal(503);
        expect(result.message).to.equal('fetch error');
    });

    it('should return swiss fragment with override (us fragment, fr locale, ch country)', async function () {
        // french fragment by id
        mockFrenchFragment();

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_FR',
            country: 'CH',
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
        });
        expect(result.body.fields.badge.value).to.equal('swiss card');
        expect(result.body.fields.description.value).to.equal('<p>swiss description</p>');
        //icons should have been inherited
        expect(result.body.fields.mnemonicIcon.length).to.equal(1);
    });

    it('should return fr fragment (us fragment, fr_BE locale)', async function () {
        // french fragment by id
        mockFrenchFragment();
        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            locale: 'fr_BE',
            fragmentPath: 'ccd-slice-wide-cc-all-app',
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
        });
    });

    it('should return french fragment if country is not supported (us fragment, fr locale, zz country)', async function () {
        // french fragment by id
        mockFrenchFragment();

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_ZZ',
            country: 'ZZ',
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
        });
    });

    it('should return 400 if language is not supported', async function () {
        // french fragment by id
        mockFrenchFragment();

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'zz_CH',
            country: 'CH',
        });
        expect(result.status).to.equal(400);
        expect(result.message).to.equal("Default locale not found for requested locale 'zz_CH'");
    });

    it('should return en_US fragment (us fragment, en_KW locale)', async function () {
        const usFragment = structuredClone(FRAGMENT_RESPONSE_FR);
        usFragment.path = '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app';
        usFragment.fields.variations = [''];
        // french fragment by id
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/some-en-us-fragment?references=all-hydrated')
            .returns(createResponse(200, usFragment));
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/en_US/some-en-us-fragment',
            )
            .returns(createResponse(200, { id: 'some-en-us-fragment' }));

        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'en_KW',
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app',
        });
    });

    it('should return fr fragment (fr fragment, no locale)', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            body: {
                path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
                some: 'corps',
            },
        });
        expect(result.status).to.equal(200);
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
            some: 'corps',
        });
    });
});

describe('customize corner cases', function () {
    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
    });

    afterEach(function () {
        fetchStub.restore();
    });

    it('no path should return 400', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            body: {},
            surface: 'sandbox',
            locale: 'fr_FR',
        });
        expect(result).to.deep.include({
            message: 'Missing surface or fragmentPath',
            status: 400,
        });
    });

    it('no fragmentPath should return 400', async function () {
        expect(
            await process({
                status: 200,
                fragmentPath: 'bar',
                locale: 'fr_FR',
            }),
        ).to.deep.include({
            message: 'Missing surface or fragmentPath',
            status: 400,
        });
    });

    it('should return 503 when default locale fetch failed', async function () {
        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/someFragment')
            .returns(
                createResponse(
                    404,
                    {
                        message: 'Not found',
                    },
                    'Not Found',
                ),
            );

        const result = await process({
            ...FAKE_CONTEXT,
            body: { path: '/content/dam/mas/sandbox/en_US/someFragment' },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_FR',
        });
        expect(result).to.deep.include({
            status: 503,
            message: 'fetch error',
        });
    });

    it('should return 500 when default locale fetch by id failed', async function () {
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
            )
            .returns(createResponse(200, { id: 'some-fr-fr-fragment-server-error' }));

        fetchStub
            .withArgs('https://odin.adobe.com/adobe/contentFragments/byPath?path=/some-fr-fr-fragment-server-error')
            .returns(
                createResponse(
                    500,
                    {
                        message: 'Error',
                    },
                    'Internal Server Error',
                ),
            );

        const result = await process({
            ...FAKE_CONTEXT,
            body: { path: '/content/dam/mas/sandbox/en_US/someFragment' },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_FR',
        });
        expect(result).to.deep.include({
            status: 503,
            message: 'fetch error',
        });
    });

    it('should return 404 when default locale fragment is not found', async function () {
        fetchStub
            .withArgs(
                'https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
            )
            .returns(createResponse(404, {}));

        const result = await process({
            ...FAKE_CONTEXT,
            body: { path: '/content/dam/mas/sandbox/en_US/ccd-slice-wide-cc-all-app' },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            locale: 'fr_FR',
        });
        expect(result).to.deep.include({
            status: 404,
            message: 'Error fetching fragment id',
        });
    });

    it('same locale should return same body', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            body: {
                path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
                some: 'body',
            },
            fragmentPath: 'ccd-slice-wide-cc-all-app',
            parsedLocale: 'fr_FR',
            surface: 'sandbox',
            locale: 'fr_FR',
        });
        expect(result.body).to.deep.include({
            path: '/content/dam/mas/sandbox/fr_FR/ccd-slice-wide-cc-all-app',
            some: 'body',
        });
    });
});

describe('customize promo variation', function () {
    const PROMO_VARIATION = {
        id: 'promo-var-id',
        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card',
        fields: { title: 'Promo Title', badge: 'PROMO' },
    };
    const ACTIVE_PROJECT = {
        id: 'promo-proj-id',
        path: '/content/dam/mas/promotions/black-friday',
        fragmentPaths: ['my-card'],
        defaultVariations: { 'my-card': PROMO_VARIATION },
        regionVariations: {},
    };

    it('should merge promo variation when matching fragmentPath found in defaultVariations', async function () {
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            ACTIVE_PROJECT,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.status).to.equal(200);
        expect(result.body.id).to.equal('root-id');
        expect(result.body.path).to.equal('/content/dam/mas/sandbox/en_US/my-card');
        expect(result.body.variationId).to.equal('promo-var-id');
        expect(result.body.fields.title).to.equal('Promo Title');
        expect(result.body.fields.badge).to.equal('PROMO');
    });

    it("should NOT merge promo variation when the fragment is not in the project's fragmentPaths (offers)", async function () {
        // A variation fragment can exist under the promo project's variations folder for a card
        // the project was never actually authorized to target via its fragments/offers field —
        // e.g. leftover/stray content. Folder presence alone must not be sufficient authorization.
        const projectNotTargetingThisCard = {
            ...ACTIVE_PROJECT,
            fragmentPaths: ['some-other-card'],
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            projectNotTargetingThisCard,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.be.undefined;
        expect(result.body.fields.title).to.equal('Original Title');
        expect(result.body.fields.badge).to.equal('ORIGINAL');
    });

    it('should merge region variation over default when both exist', async function () {
        const regionVar = {
            id: 'promo-region-id',
            path: '/content/dam/mas/sandbox/fr_BE/promotions/black-friday/my-card',
            fields: { title: 'Region Promo Title' },
        };
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: { 'my-card': PROMO_VARIATION },
            regionVariations: { 'my-card': regionVar },
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('promo-var-id');
        expect(result.body.fields.title).to.equal('Region Promo Title');
        expect(result.body.fields.badge).to.equal('PROMO');
        const label = result.body.promoVariationProject;
        expect(result.body.sources).to.deep.equal([
            { source: 'variation', type: 'promo', id: 'promo-var-id', project: label, fields: ['badge'] },
            { source: 'variation', type: 'promo', id: 'promo-region-id', project: label, fields: ['title'] },
        ]);
    });

    it('should not report default promo features the region ones replace', async function () {
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: { 'my-card': { ...PROMO_VARIATION, fields: { features: { value: ['default'] } } } },
            regionVariations: {
                'my-card': {
                    id: 'promo-region-id',
                    path: '/content/dam/mas/sandbox/fr_BE/promotions/black-friday/my-card',
                    fields: { features: { value: ['region'] } },
                },
            },
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { variant: 'compare-chart-column', features: { value: ['root'] } },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.body.fields.features.value).to.deep.equal(['root', 'region']);
        expect(result.body.sources).to.deep.equal([
            { source: 'fragment', id: 'root-id', fields: ['variant', 'features'] },
            {
                source: 'variation',
                type: 'promo',
                id: 'promo-region-id',
                project: result.body.promoVariationProject,
                fields: ['features'],
            },
        ]);
    });

    it('should report both promo features when the pair concatenates them', async function () {
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: {
                'my-card': {
                    ...PROMO_VARIATION,
                    fields: { variant: 'compare-chart-column', features: { value: ['default'] } },
                },
            },
            regionVariations: {
                'my-card': {
                    id: 'promo-region-id',
                    path: '/content/dam/mas/sandbox/fr_BE/promotions/black-friday/my-card',
                    fields: { features: { value: ['region'] } },
                },
            },
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { variant: 'compare-chart-column', features: { value: ['root'] } },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        const label = result.body.promoVariationProject;
        expect(result.body.fields.features.value).to.deep.equal(['root', 'default', 'region']);
        expect(result.body.sources).to.deep.equal([
            { source: 'fragment', id: 'root-id', fields: ['features'] },
            { source: 'variation', type: 'promo', id: 'promo-var-id', project: label, fields: ['variant', 'features'] },
            { source: 'variation', type: 'promo', id: 'promo-region-id', project: label, fields: ['features'] },
        ]);
    });

    it('should skip promo variation when no activeProject', async function () {
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', osi: 'OSI-1' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            null,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.be.undefined;
        expect(result.body.fields.promoCode).to.be.undefined;
    });

    it('should skip promo variation when fragment has no path', async function () {
        const rootFragment = {
            id: 'root-id',
            fields: { title: 'Original Title' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            ACTIVE_PROJECT,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.be.undefined;
    });

    it('should skip promo variation when fragment path does not match expected pattern', async function () {
        const rootFragment = {
            id: 'root-id',
            path: '/unexpected/path/structure',
            fields: { title: 'Original Title' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            ACTIVE_PROJECT,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.be.undefined;
    });

    it('should skip promo variation when no matching fragmentPath in variations', async function () {
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/different-card',
            fields: { title: 'Original Title' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'different-card', parsedLocale: 'en_US', body: rootFragment },
            ACTIVE_PROJECT,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.be.undefined;
    });

    it('should apply region variation when only regionVariations has the entry (no defaultVar)', async function () {
        const regionVar = {
            id: 'region-only-id',
            path: '/content/dam/mas/sandbox/fr_BE/promotions/black-friday/my-card',
            fields: { title: 'Region Only Title', badge: 'REGION' },
        };
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: {},
            regionVariations: { 'my-card': regionVar },
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'my-card', parsedLocale: 'en_US', body: rootFragment },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('region-only-id');
        expect(result.body.fields.title).to.equal('Region Only Title');
        expect(result.body.fields.badge).to.equal('REGION');
    });

    it('should pick the geo-scoped sibling matching the request over an untagged (legacy) sibling', async function () {
        const legacyVariation = {
            id: 'legacy-var-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card',
            fields: { title: 'Legacy Title', badge: 'LEGACY' },
        };
        const geoVariation = {
            id: 'geo-var-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card-2',
            fields: { title: 'Greece Title', badge: 'GEO', pznTags: ['mas:locale/en_GR'] },
        };
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: { 'my-card': legacyVariation, 'my-card-2': geoVariation },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'my-card',
                parsedLocale: 'en_US',
                body: rootFragment,
                locale: 'en_US',
                country: 'GR',
            },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('geo-var-id');
        expect(result.body.fields.title).to.equal('Greece Title');
    });

    it('should fall back to the untagged (legacy) sibling when no geo-scoped sibling matches the request', async function () {
        const legacyVariation = {
            id: 'legacy-var-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card',
            fields: { title: 'Legacy Title', badge: 'LEGACY' },
        };
        const geoVariation = {
            id: 'geo-var-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card-2',
            fields: { title: 'Greece Title', badge: 'GEO', pznTags: ['mas:locale/en_GR'] },
        };
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: { 'my-card': legacyVariation, 'my-card-2': geoVariation },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'my-card',
                parsedLocale: 'en_US',
                body: rootFragment,
                locale: 'en_US',
                country: 'FR',
            },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('legacy-var-id');
        expect(result.body.fields.title).to.equal('Legacy Title');
    });

    for (const pzn of ['', 'pzn-smb', 'edu']) {
        it(`should retain the untagged promo fallback instead of a PZN-only EDU sibling for pzn=${JSON.stringify(pzn)}`, async function () {
            const project = {
                ...ACTIVE_PROJECT,
                defaultVariations: {
                    'my-card': {
                        id: 'edu-promo-id',
                        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card',
                        fields: { title: 'EDU Promo Title', pznTags: ['mas:pzn/pzn-edu'] },
                    },
                    'my-card-2': {
                        ...PROMO_VARIATION,
                        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card-2',
                    },
                },
            };
            const result = await processWithPromos(
                {
                    ...FAKE_CONTEXT,
                    fragmentPath: 'my-card',
                    parsedLocale: 'en_US',
                    locale: 'en_US',
                    country: 'US',
                    pzn,
                    body: {
                        id: 'root-id',
                        path: '/content/dam/mas/sandbox/en_US/my-card',
                        fields: { title: 'Original Title' },
                        references: {},
                        referencesTree: [],
                    },
                },
                project,
                { '*': 'WILDCARD-PROMO' },
            );

            expect(result.status).to.equal(200);
            expect(result.body.variationId).to.equal('promo-var-id');
            expect(result.body.fields.title).to.equal('Promo Title');
        });
    }

    for (const { pznTags, pzn, variations } of [
        { pznTags: ['mas:pzn/pzn-edu'], pzn: 'PZN-EDU', variations: 'defaultVariations' },
        { pznTags: ['mas:audiences/pzn/EDU'], pzn: ' smb, edu ', variations: 'defaultVariations' },
        { pznTags: ['/content/cq:tags/mas/pzn/pzn-edu'], pzn: 'pzn-edu', variations: 'regionVariations' },
        { pznTags: ['mas:pzn/country/US', 'mas:pzn/locale/en_US'], pzn: '', variations: 'defaultVariations' },
    ]) {
        it(`should select the eligible scoped promo with ${JSON.stringify(pznTags)} for pzn=${JSON.stringify(pzn)} from ${variations}`, async function () {
            const result = await processWithPromos(
                {
                    ...FAKE_CONTEXT,
                    fragmentPath: 'my-card',
                    parsedLocale: 'en_US',
                    locale: 'en_US',
                    country: 'US',
                    pzn,
                    body: {
                        id: 'root-id',
                        path: '/content/dam/mas/sandbox/en_US/my-card',
                        fields: { title: 'Original Title' },
                        references: {},
                        referencesTree: [],
                    },
                },
                {
                    ...ACTIVE_PROJECT,
                    defaultVariations: {},
                    [variations]: {
                        'my-card': {
                            id: 'scoped-promo-id',
                            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card',
                            fields: { title: 'Scoped Promo Title', pznTags },
                        },
                        'my-card-2': {
                            ...PROMO_VARIATION,
                            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card-2',
                        },
                    },
                },
                { '*': 'WILDCARD-PROMO' },
            );

            expect(result.status).to.equal(200);
            expect(result.body.variationId).to.equal('scoped-promo-id');
            expect(result.body.fields.title).to.equal('Scoped Promo Title');
        });
    }

    it('should prefer a region-locale match over a country-only match among geo-scoped siblings', async function () {
        const countryOnlyVariation = {
            id: 'country-only-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card',
            fields: { title: 'Country Only Title', pznTags: ['mas:country/GR'] },
        };
        const regionVariation = {
            id: 'region-match-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/my-card-2',
            fields: { title: 'Region Match Title', pznTags: ['mas:locale/en_GR'] },
        };
        const project = {
            ...ACTIVE_PROJECT,
            defaultVariations: { 'my-card': countryOnlyVariation, 'my-card-2': regionVariation },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'root-id',
            path: '/content/dam/mas/sandbox/en_US/my-card',
            fields: { title: 'Original Title', badge: 'ORIGINAL' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromos(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'my-card',
                parsedLocale: 'en_US',
                body: rootFragment,
                locale: 'en_US',
                country: 'GR',
            },
            project,
            { '*': 'WILDCARD-PROMO' },
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('region-match-id');
        expect(result.body.fields.title).to.equal('Region Match Title');
    });
});

describe('customize promo variation vs. PZN precedence', function () {
    const PZN_VARIATION_ID = 'pzn-var-edu';
    const PROMO_VARIATION = {
        id: 'promo-var-id',
        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/pzn-test-fragment',
        fields: { badge: 'PROMO badge' },
    };

    function buildBodyWithPromoAndPzn() {
        return {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                osi: 'OSI-TEST',
                variations: [PZN_VARIATION_ID],
            },
            references: {
                [PZN_VARIATION_ID]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment/pzn/edu',
                        id: PZN_VARIATION_ID,
                        title: 'EDU pricing',
                        fields: {
                            pznTags: ['mas:audiences/pzn/EDU'],
                            badge: 'EDU badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };
    }

    function buildPromoProjectsEntry() {
        const project = {
            id: 'promo-proj-id',
            path: '/content/dam/mas/promotions/black-friday',
            fragmentPaths: ['pzn-test-fragment'],
            defaultVariations: { 'pzn-test-fragment': PROMO_VARIATION },
            regionVariations: {},
        };
        return [{ project, promoMap: { '*': 'PROMO-CODE' }, fragmentPaths: new Set(project.fragmentPaths) }];
    }

    it('matches audience-prefixed EDU tags case-insensitively without inheriting the default promotion', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'edu',
                body: buildBodyWithPromoAndPzn(),
            },
            buildPromoProjectsEntry(),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(PZN_VARIATION_ID);
        expect(result.body.fields.badge).to.equal('EDU badge');
        expect(result.body.fields.promoCode).to.be.undefined;
        expect(result.body.promoProject).to.be.undefined;
        expect(result.body.promoVariationProject).to.be.undefined;
        expect(result.promoScopeById).to.deep.equal({});
    });

    it('renders the promo variation when no personalization variation matches', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                body: buildBodyWithPromoAndPzn(),
            },
            buildPromoProjectsEntry(),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('promo-var-id');
        expect(result.body.fields.badge).to.equal('PROMO badge');
        expect(result.body.fields.promoCode).to.equal('PROMO-CODE');
    });
});

describe('customize PZN-only promotion rules', function () {
    const cases = [
        {
            name: 'rule 1: excluded SMB keeps its content without promo mapping',
            pzn: 'SMB',
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: undefined,
            expectedOsi: 'OSI-TEST',
        },
        {
            name: 'rule 2: included SMB keeps its content instead of the default promo',
            pzn: 'SMB',
            groupedIncluded: true,
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
        },
        {
            name: 'rule 3: included SMB uses its own promo instead of the default promo',
            pzn: 'SMB',
            groupedIncluded: true,
            groupedPromo: true,
            expectedVariation: 'grouped-promo',
            expectedBadge: 'SMB promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'included SMB receives mapping even when the default is excluded',
            pzn: 'SMB',
            rootIncluded: false,
            groupedIncluded: true,
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
        },
        {
            name: 'a visitor without PZN keeps the default promo',
            expectedVariation: 'root-promo',
            expectedBadge: 'Default promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'a root without variations keeps the default promo',
            pzn: 'SMB',
            variations: [],
            expectedVariation: 'root-promo',
            expectedBadge: 'Default promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'an unmatched PZN token keeps the default promo',
            pzn: 'EDU',
            expectedVariation: 'root-promo',
            expectedBadge: 'Default promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'comma-separated case-insensitive PZN tokens still require explicit membership',
            pzn: 'EDU, smb',
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: undefined,
            expectedOsi: 'OSI-TEST',
        },
        {
            name: 'matching SMB with geo tags still requires explicit membership',
            pzn: 'SMB',
            country: 'GR',
            tags: ['mas:pzn/SMB', 'mas:locale/en_GR'],
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: undefined,
            expectedOsi: 'OSI-TEST',
        },
        {
            name: 'a geo-only match on a mixed-tag variation keeps the default promo',
            pzn: 'EDU',
            country: 'GR',
            tags: ['mas:pzn/SMB', 'mas:locale/en_GR'],
            expectedVariation: 'root-promo',
            expectedBadge: 'Default promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'geo-only grouped locale tags keep the default promo without explicit membership',
            locale: 'en_GR',
            tags: ['mas:locale/en_GR'],
            expectedVariation: 'root-promo',
            expectedBadge: 'Default promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'geo-only grouped country tags keep promo mapping from the default',
            country: 'GR',
            tags: ['mas:pzn/country/GR'],
            rootPromo: false,
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
        },
        {
            name: 'geo-only grouped variations retain their own included promo',
            country: 'GR',
            tags: ['mas:locale/en_GR'],
            groupedIncluded: true,
            groupedPromo: true,
            expectedVariation: 'grouped-promo',
            expectedBadge: 'SMB promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'geo-only grouped exclusion remains unchanged when another card and its grouped variation are included',
            country: 'GR',
            tags: ['mas:locale/en_GR'],
            rootPromo: false,
            otherGroupedIncluded: true,
            expectedBadge: 'Default badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
        },
        {
            name: 'an ordinary regional variation keeps mapping from the default despite excluded SMB',
            locale: 'en_KW',
            pzn: 'SMB',
            regional: true,
            rootPromo: false,
            expectedVariation: 'regional',
            expectedBadge: 'Regional badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
        },
        {
            name: 'an ordinary regional match does not let SMB suppress the default promo',
            locale: 'en_KW',
            pzn: 'SMB',
            regional: true,
            expectedVariation: 'root-promo',
            expectedBadge: 'Default promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'an ordinary regional match cannot use a project containing only unrendered SMB',
            locale: 'en_KW',
            pzn: 'SMB',
            regional: true,
            rootIncluded: false,
            groupedIncluded: true,
            rootPromo: false,
            expectedVariation: 'regional',
            expectedBadge: 'Regional badge',
            expectedCode: undefined,
            expectedOsi: 'OSI-TEST',
        },
        {
            name: 'an included PZN-specific promo retains precedence over an ordinary regional match',
            locale: 'en_KW',
            pzn: 'SMB',
            regional: true,
            groupedIncluded: true,
            groupedPromo: true,
            expectedVariation: 'grouped-promo',
            expectedBadge: 'SMB promo badge',
            expectedCode: 'PROMO-CODE',
            expectedOsi: 'OSI-PROMO',
            expectedVariationProject: 'promo-project',
        },
        {
            name: 'a regional locale without a regional variation still requires SMB membership',
            locale: 'en_KW',
            pzn: 'SMB',
            expectedVariation: 'grouped',
            expectedBadge: 'SMB badge',
            expectedCode: undefined,
            expectedOsi: 'OSI-TEST',
        },
    ];

    function buildScenarioProject(scenario) {
        const { locale = 'en_US', tags = ['mas:pzn/SMB'], rootIncluded = true, rootPromo = true } = scenario;
        const grouped = {
            id: 'grouped',
            path: '/content/dam/mas/sandbox/en_US/card/pzn/grouped',
            fields: { pznTags: tags, badge: 'SMB badge' },
        };
        const body = {
            id: 'card',
            path: '/content/dam/mas/sandbox/en_US/card',
            fields: { badge: 'Default badge', osi: 'OSI-TEST', variations: scenario.variations ?? ['grouped'] },
            references: { grouped: { type: 'content-fragment', value: grouped } },
            referencesTree: [],
        };
        if (scenario.regional) {
            body.fields.variations.push('regional');
            body.references.regional = {
                type: 'content-fragment',
                value: {
                    id: 'regional',
                    path: `/content/dam/mas/sandbox/${locale}/card`,
                    fields: { badge: 'Regional badge' },
                },
            };
        }
        const groupedPaths = [
            ...(scenario.groupedIncluded ? ['card/pzn/grouped'] : []),
            ...(scenario.otherGroupedIncluded ? ['other/pzn/grouped'] : []),
        ];
        const fragmentPaths = [
            ...(rootIncluded ? ['card'] : []),
            ...(scenario.otherGroupedIncluded ? ['other'] : []),
            ...groupedPaths,
        ];
        const groupedVariationReferences = new Map(scenario.groupedIncluded ? [['card/pzn/grouped', grouped]] : []);
        if (scenario.otherGroupedIncluded) {
            groupedVariationReferences.set('other/pzn/grouped', {
                id: 'other-grouped',
                path: '/content/dam/mas/sandbox/en_US/other/pzn/grouped',
                fields: { pznTags: ['mas:locale/en_GR'] },
            });
        }
        const defaultVariations = {};
        if (rootPromo) {
            defaultVariations.card = {
                id: 'root-promo',
                path: '/content/dam/mas/sandbox/en_US/promotions/bf/card',
                fields: { badge: 'Default promo badge' },
            };
        }
        if (scenario.groupedPromo) {
            defaultVariations['card/pzn/grouped'] = {
                id: 'grouped-promo',
                path: '/content/dam/mas/sandbox/en_US/promotions/bf/card/pzn/grouped',
                fields: { badge: 'SMB promo badge' },
            };
        }
        return {
            context: {
                ...FAKE_CONTEXT,
                fragmentPath: 'card',
                locale,
                parsedLocale: 'en_US',
                country: scenario.country,
                pzn: scenario.pzn,
                body,
            },
            promoProjects: [
                {
                    project: { id: 'promo-project', fragmentPaths, defaultVariations, regionVariations: {} },
                    fragmentPaths: new Set(fragmentPaths),
                    groupedVariationPaths: new Set(groupedPaths),
                    groupedVariationReferences,
                    promoMap: { '*': 'PROMO-CODE' },
                    substituteMap: { 'OSI-TEST': 'OSI-PROMO' },
                },
            ],
        };
    }

    for (const scenario of cases) {
        it(scenario.name, async function () {
            const { context, promoProjects } = buildScenarioProject(scenario);
            const result = await processWithPromoProjects(context, promoProjects);
            expect(result.status).to.equal(200);
            expect(result.body.variationId).to.equal(scenario.expectedVariation);
            expect(result.body.fields.badge).to.equal(scenario.expectedBadge);
            expect(result.body.fields.promoCode).to.equal(scenario.expectedCode);
            expect(result.body.fields.osi).to.equal(scenario.expectedOsi);
            expect(result.body.promoProject).to.equal(scenario.expectedCode ? 'promo-project' : undefined);
            expect(result.body.promoVariationProject).to.equal(scenario.expectedVariationProject);
            expect(result.promoScopeById).to.deep.equal(
                scenario.expectedCode
                    ? {
                          card: {
                              promoMap: { '*': 'PROMO-CODE' },
                              substituteMap: { 'OSI-TEST': 'OSI-PROMO' },
                          },
                      }
                    : {},
            );
        });
    }
});

describe('customize country-scoped PZN variations', function () {
    function buildContext(country, pzn = 'pzn-smb', countries = ['US', 'MX']) {
        const variations = countries.map((geo) => ({
            id: `${geo.toLowerCase()}-smb`,
            path: `/content/dam/mas/sandbox/en_US/geo-audience-card/pzn/${geo.toLowerCase()}-smb`,
            fields: { cardTitle: `${geo} SMB`, pznTags: [`mas:pzn/country/${geo}`, 'mas:pzn/pzn-smb'] },
        }));
        return {
            ...FAKE_CONTEXT,
            fragmentPath: 'geo-audience-card',
            locale: 'en_US',
            parsedLocale: 'en_US',
            country,
            pzn,
            body: {
                id: 'geo-audience-card',
                path: '/content/dam/mas/sandbox/en_US/geo-audience-card',
                fields: { cardTitle: 'Default', variations: variations.map(({ id }) => id) },
                references: Object.fromEntries(
                    variations.map((variation) => [variation.id, { type: 'content-fragment', value: variation }]),
                ),
                referencesTree: [],
            },
        };
    }

    function buildPromoProject(context) {
        const grouped = Object.values(context.body.references).map(({ value }) => value);
        const groupedPaths = grouped.map(({ id }) => `geo-audience-card/pzn/${id}`);
        const fragmentPaths = ['geo-audience-card', ...groupedPaths];
        return [
            {
                project: {
                    id: 'geo-audience-promo',
                    fragmentPaths,
                    defaultVariations: {
                        'geo-audience-card': {
                            id: 'ordinary-promo',
                            path: '/content/dam/mas/sandbox/en_US/promotions/bf/geo-audience-card',
                            fields: { cardTitle: 'Ordinary promo' },
                        },
                        ...Object.fromEntries(
                            grouped.map((variation, index) => [
                                groupedPaths[index],
                                {
                                    id: `${variation.id}-promo`,
                                    path: `/content/dam/mas/sandbox/en_US/promotions/bf/${groupedPaths[index]}`,
                                    fields: {
                                        cardTitle: `${variation.fields.cardTitle} promo`,
                                        pznTags: [...variation.fields.pznTags],
                                    },
                                },
                            ]),
                        ),
                    },
                    regionVariations: {},
                },
                fragmentPaths: new Set(fragmentPaths),
                groupedVariationPaths: new Set(groupedPaths),
                groupedVariationReferences: new Map(grouped.map((variation, index) => [groupedPaths[index], variation])),
                promoMap: { '*': 'BF' },
            },
        ];
    }

    for (const [country, variationId] of [
        ['US', 'us-smb'],
        ['MX', 'mx-smb'],
    ]) {
        it(`selects the ${country} SMB grouped variation when both country and audience match`, async function () {
            const result = await process(buildContext(country));
            expect(result.body.variationId).to.equal(variationId);
            expect(result.body.fields.cardTitle).to.equal(`${country} SMB`);
        });

        it(`selects the ${country} SMB promo from its enrolled grouped variation`, async function () {
            const context = buildContext(country);
            const result = await processWithPromoProjects(context, buildPromoProject(context));
            expect(result.body.variationId).to.equal(`${variationId}-promo`);
            expect(result.body.fields.cardTitle).to.equal(`${country} SMB promo`);
            expect(result.body.promoVariationProject).to.equal('geo-audience-promo');
        });
    }

    for (const { country, pzn, countries = ['US', 'MX'] } of [
        { country: 'CA', pzn: 'pzn-smb' },
        { country: 'US', pzn: '' },
        { country: 'MX', pzn: '' },
        { country: 'US', pzn: 'pzn-edu' },
        { country: 'US', pzn: 'pzn-smb', countries: ['MX'] },
        { country: 'MX', pzn: 'pzn-smb', countries: ['US'] },
    ]) {
        it(`retains default content for ${country}/${JSON.stringify(pzn)} outside ${countries.join(',')} SMB scope`, async function () {
            const result = await process(buildContext(country, pzn, countries));
            expect(result.body.variationId).to.be.undefined;
            expect(result.body.fields.cardTitle).to.equal('Default');
        });
    }

    it('does not let an out-of-country SMB group suppress the ordinary promo', async function () {
        const context = buildContext('CA');
        const result = await processWithPromoProjects(context, buildPromoProject(context));
        expect(result.body.variationId).to.equal('ordinary-promo');
        expect(result.body.fields.cardTitle).to.equal('Ordinary promo');
    });

    it('allows either intended country on a multi-country SMB grouped variation', async function () {
        const context = buildContext('BR', 'pzn-smb', ['MX']);
        context.body.references['mx-smb'].value.fields.pznTags.push('mas:pzn/country/BR');
        const result = await process(context);
        expect(result.body.variationId).to.equal('mx-smb');
    });
});

describe('customize grouped variation scoped to a promo project (no promo variation present)', function () {
    const PZN_VARIATION_ID = 'pzn-var-edu';

    function buildBodyWithPzn() {
        return {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                osi: 'OSI-TEST',
                variations: [PZN_VARIATION_ID],
            },
            references: {
                [PZN_VARIATION_ID]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/edu',
                        id: PZN_VARIATION_ID,
                        title: 'EDU pricing',
                        fields: {
                            pznTags: ['mas:audiences/pzn/EDU'],
                            badge: 'EDU badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };
    }

    function buildPromoProjectsEntry(groupedVariationPaths) {
        const project = {
            id: 'promo-proj-id',
            path: '/content/dam/mas/promotions/black-friday',
            fragmentPaths: ['pzn-test-fragment'],
            defaultVariations: {},
            regionVariations: {},
        };
        return [
            {
                project,
                promoMap: { '*': 'PROMO-CODE' },
                fragmentPaths: new Set([...project.fragmentPaths, ...groupedVariationPaths]),
                groupedVariationPaths: new Set(groupedVariationPaths),
            },
        ];
    }

    it('renders the curated grouped variation and still applies promo code/OSI', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry(['PA-123/pzn/edu']),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(PZN_VARIATION_ID);
        expect(result.body.fields.badge).to.equal('EDU badge');
        expect(result.body.fields.promoCode).to.equal('PROMO-CODE');
        expect(result.body.promoProject).to.equal('promo-proj-id');
    });

    it('renders the matching PZN without promotion when only unrelated grouped variations are included', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry(['some-other-product/pzn/other']),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(PZN_VARIATION_ID);
        expect(result.body.fields.badge).to.equal('EDU badge');
        expect(result.body.fields.promoCode).to.be.undefined;
        expect(result.body.promoProject).to.be.undefined;
    });

    it('does not stamp promoVariationProject when the pzn variation is not curated (no content was actually merged)', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry(['some-other-product/pzn/other']),
        );

        expect(result.status).to.equal(200);
        expect(result.body.promoVariationProject).to.be.undefined;
    });

    it('falls back to unscoped personalization when the project has curated no grouped variations', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry([]),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(PZN_VARIATION_ID);
        expect(result.body.fields.badge).to.equal('EDU badge');
        expect(result.body.fields.promoCode).to.be.undefined;
        expect(result.body.promoProject).to.be.undefined;
    });
});

describe('customize grouped variation scoped to a promo project (promo variation present for the grouped variation)', function () {
    const PZN_VARIATION_ID = 'pzn-var-edu';
    const GROUPED_PROMO_VARIATION = {
        id: 'grouped-promo-var-id',
        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/PA-123/pzn/edu',
        fields: { badge: 'GROUPED PROMO badge', pznTags: ['mas:pzn/edu'] },
    };
    const ROOT_PROMO_VARIATION = {
        id: 'root-promo-var-id',
        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/pzn-test-fragment',
        fields: { badge: 'ROOT PROMO badge' },
    };

    function buildBodyWithPzn() {
        return {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                osi: 'OSI-TEST',
                variations: [PZN_VARIATION_ID],
            },
            references: {
                [PZN_VARIATION_ID]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/edu',
                        id: PZN_VARIATION_ID,
                        title: 'EDU pricing',
                        fields: {
                            pznTags: ['mas:audiences/pzn/EDU'],
                            badge: 'EDU badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };
    }

    function buildPromoProjectsEntry(groupedVariationPaths, defaultVariations) {
        const project = {
            id: 'promo-proj-id',
            path: '/content/dam/mas/promotions/black-friday',
            fragmentPaths: ['pzn-test-fragment'],
            defaultVariations,
            regionVariations: {},
        };
        const groupedVariationReferences = new Map(
            groupedVariationPaths.map((path) => [
                path,
                { id: `grouped-${path}`, path: `/content/dam/mas/sandbox/en_US/${path}`, fields: { pznTags: ['mas:pzn/edu'] } },
            ]),
        );
        return [
            {
                project,
                promoMap: { '*': 'PROMO-CODE' },
                fragmentPaths: new Set([...project.fragmentPaths, ...groupedVariationPaths]),
                groupedVariationPaths: new Set(groupedVariationPaths),
                groupedVariationReferences,
            },
        ];
    }

    it('renders the promo variation created from the grouped variation, same as a promo variation created from the default fragment', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry(['PA-123/pzn/edu'], { 'PA-123/pzn/edu': GROUPED_PROMO_VARIATION }),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('grouped-promo-var-id');
        expect(result.body.fields.badge).to.equal('GROUPED PROMO badge');
        expect(result.body.fields.promoCode).to.equal('PROMO-CODE');
        expect(result.body.promoProject).to.equal('promo-proj-id');
    });

    it('prefers the grouped-variation-specific promo variation over the root-level one when both exist and pzn matches', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry(['PA-123/pzn/edu'], {
                'pzn-test-fragment': ROOT_PROMO_VARIATION,
                'PA-123/pzn/edu': GROUPED_PROMO_VARIATION,
            }),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('grouped-promo-var-id');
        expect(result.body.fields.badge).to.equal('GROUPED PROMO badge');
    });

    it('falls back to the root-level promo variation when pzn does not match the grouped variation', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'OTHER',
                body: buildBodyWithPzn(),
            },
            buildPromoProjectsEntry(['PA-123/pzn/edu'], {
                'pzn-test-fragment': ROOT_PROMO_VARIATION,
                'PA-123/pzn/edu': GROUPED_PROMO_VARIATION,
            }),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('root-promo-var-id');
        expect(result.body.fields.badge).to.equal('ROOT PROMO badge');
    });

    it('prefers the grouped-variation promo over a matching regional-locale variation when both match', async function () {
        const regionalVariationId = 'kw-regional-variation';
        const bodyWithRegionalAndPzn = {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                osi: 'OSI-TEST',
                variations: [regionalVariationId, PZN_VARIATION_ID],
            },
            references: {
                [regionalVariationId]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_KW/pzn-test-fragment',
                        id: regionalVariationId,
                        title: 'Kuwait regional',
                        fields: {
                            badge: 'Kuwait regional badge',
                        },
                    },
                },
                [PZN_VARIATION_ID]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/edu',
                        id: PZN_VARIATION_ID,
                        title: 'EDU pricing',
                        fields: {
                            pznTags: ['mas:audiences/pzn/EDU'],
                            badge: 'EDU badge',
                        },
                    },
                },
            },
            referencesTree: [],
        };

        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_KW',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: bodyWithRegionalAndPzn,
            },
            buildPromoProjectsEntry(['PA-123/pzn/edu'], { 'PA-123/pzn/edu': GROUPED_PROMO_VARIATION }),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('grouped-promo-var-id');
        expect(result.body.fields.badge).to.equal('GROUPED PROMO badge');
    });

    it('merges the grouped-variation region promo over the grouped-variation default promo when both exist', async function () {
        const groupedDefaultVar = {
            id: 'grouped-default-var-id',
            path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/PA-123/pzn/edu',
            fields: { badge: 'GROUPED DEFAULT badge', pznTags: ['mas:pzn/edu'] },
        };
        const groupedRegionVar = {
            id: 'grouped-region-var-id',
            path: '/content/dam/mas/sandbox/fr_BE/promotions/black-friday/PA-123/pzn/edu',
            fields: { badge: 'GROUPED REGION badge', pznTags: ['mas:pzn/edu'] },
        };
        const promoProjectsEntry = buildPromoProjectsEntry(['PA-123/pzn/edu'], { 'PA-123/pzn/edu': groupedDefaultVar });
        promoProjectsEntry[0].project.regionVariations = { 'PA-123/pzn/edu': groupedRegionVar };

        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBodyWithPzn(),
            },
            promoProjectsEntry,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('grouped-default-var-id');
        expect(result.body.fields.badge).to.equal('GROUPED REGION badge');
        expect(result.body.sources.filter(({ source }) => source === 'variation')).to.deep.equal([
            {
                source: 'variation',
                type: 'promo',
                id: 'grouped-region-var-id',
                project: result.body.promoVariationProject,
                fields: ['badge'],
            },
        ]);
    });

    it('uses the grouped variation matching the requested fragment, not a sibling with an identical pzn tag', async function () {
        const SIBLING_A_PATH = 'PA-999/pzn/edu-variant-a';
        const SIBLING_B_PATH = 'PA-999/pzn/edu-variant-b';
        const SIBLING_A_PROMO = {
            id: 'sibling-a-promo-var-id',
            path: `/content/dam/mas/sandbox/en_US/promotions/black-friday/${SIBLING_A_PATH}`,
            fields: { badge: 'SIBLING A PROMO badge' },
        };
        const SIBLING_B_PROMO = {
            id: 'sibling-b-promo-var-id',
            path: `/content/dam/mas/sandbox/en_US/promotions/black-friday/${SIBLING_B_PATH}`,
            fields: { badge: 'SIBLING B PROMO badge' },
        };
        // Map insertion order puts sibling A's entry first, so a project-wide score tie without
        // root-scoping would pick sibling A's promo variation even though root is sibling B's fragment.
        const groupedVariationReferences = new Map([
            [
                SIBLING_A_PATH,
                {
                    id: 'sibling-a-fragment',
                    path: `/content/dam/mas/sandbox/en_US/${SIBLING_A_PATH}`,
                    fields: { pznTags: ['mas:pzn/edu'] },
                },
            ],
            [
                SIBLING_B_PATH,
                {
                    id: 'sibling-b-fragment',
                    path: `/content/dam/mas/sandbox/en_US/${SIBLING_B_PATH}`,
                    fields: { pznTags: ['mas:pzn/edu'] },
                },
            ],
        ]);
        const project = {
            id: 'promo-proj-id',
            path: '/content/dam/mas/promotions/black-friday',
            defaultVariations: { [SIBLING_A_PATH]: SIBLING_A_PROMO, [SIBLING_B_PATH]: SIBLING_B_PROMO },
            regionVariations: {},
        };
        const promoProjectsEntry = [
            {
                project,
                promoMap: { '*': 'PROMO-CODE' },
                fragmentPaths: new Set([SIBLING_A_PATH, SIBLING_B_PATH]),
                groupedVariationPaths: new Set([SIBLING_A_PATH, SIBLING_B_PATH]),
                groupedVariationReferences,
            },
        ];
        const root = {
            id: 'sibling-b-fragment',
            path: `/content/dam/mas/sandbox/en_US/${SIBLING_B_PATH}`,
            fields: { osi: 'OSI-TEST', pznTags: ['mas:pzn/edu'] },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromoProjects(
            { ...FAKE_CONTEXT, fragmentPath: SIBLING_B_PATH, locale: 'en_US', parsedLocale: 'en_US', pzn: 'EDU', body: root },
            promoProjectsEntry,
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('sibling-b-promo-var-id');
        expect(result.body.fields.badge).to.equal('SIBLING B PROMO badge');
    });

    it("requesting a default fragment (Firefly) does not pick another card's (Photoshop) grouped variation with an identical pzn tag", async function () {
        const FIREFLY_PATH = 'firefly-default-fragment';
        const PHOTOSHOP_PATH = 'photoshop-default-fragment';
        const FIREFLY_GROUPED_PATH = 'PA-111/pzn/edu';
        const PHOTOSHOP_GROUPED_PATH = 'PA-222/pzn/edu';
        const PHOTOSHOP_PROMO = {
            id: 'photoshop-promo-var-id',
            path: `/content/dam/mas/sandbox/en_US/promotions/black-friday/${PHOTOSHOP_GROUPED_PATH}`,
            fields: { badge: 'PHOTOSHOP PROMO badge' },
        };
        // Photoshop's grouped variation is inserted first, so a project-wide score tie
        // (both tagged EDU) would be won by Photoshop's entry without parent scoping.
        const groupedVariationReferences = new Map([
            [
                PHOTOSHOP_GROUPED_PATH,
                {
                    id: 'photoshop-grouped-fragment',
                    path: `/content/dam/mas/sandbox/en_US/${PHOTOSHOP_GROUPED_PATH}`,
                    fields: { pznTags: ['mas:pzn/edu'] },
                },
            ],
            [
                FIREFLY_GROUPED_PATH,
                {
                    id: 'firefly-grouped-fragment',
                    path: `/content/dam/mas/sandbox/en_US/${FIREFLY_GROUPED_PATH}`,
                    fields: { pznTags: ['mas:pzn/edu'] },
                },
            ],
        ]);
        const project = {
            id: 'promo-proj-id',
            path: '/content/dam/mas/promotions/black-friday',
            defaultVariations: { [PHOTOSHOP_GROUPED_PATH]: PHOTOSHOP_PROMO },
            regionVariations: {},
        };
        const promoProjectsEntry = [
            {
                project,
                promoMap: { '*': 'PROMO-CODE' },
                fragmentPaths: new Set([FIREFLY_PATH, PHOTOSHOP_PATH]),
                groupedVariationPaths: new Set([FIREFLY_GROUPED_PATH, PHOTOSHOP_GROUPED_PATH]),
                groupedVariationReferences,
            },
        ];
        const firefly = {
            id: 'firefly-fragment',
            path: `/content/dam/mas/sandbox/en_US/${FIREFLY_PATH}`,
            fields: { osi: 'OSI-FIREFLY', badge: 'Firefly default badge' },
            references: {},
            referencesTree: [],
        };

        const result = await processWithPromoProjects(
            { ...FAKE_CONTEXT, fragmentPath: FIREFLY_PATH, locale: 'en_US', parsedLocale: 'en_US', pzn: 'EDU', body: firefly },
            promoProjectsEntry,
        );

        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('Firefly default badge');
    });
});

describe('customize ignore promo variations per offer & geo', function () {
    const PZN_VARIATION_ID = 'pzn-var-edu';
    const PROMO_VARIATION = {
        id: 'promo-var-id',
        path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/pzn-test-fragment',
        fields: { badge: 'PROMO badge' },
    };

    function buildBody() {
        return {
            path: '/content/dam/mas/sandbox/en_US/pzn-test-fragment',
            id: 'root-fragment',
            title: 'Root',
            fields: {
                badge: 'default badge',
                osi: 'OSI-IGNORE',
                variations: [PZN_VARIATION_ID],
            },
            references: {
                [PZN_VARIATION_ID]: {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/PA-123/pzn/edu',
                        id: PZN_VARIATION_ID,
                        title: 'EDU pricing',
                        fields: { pznTags: ['mas:audiences/pzn/EDU'], badge: 'EDU badge' },
                    },
                },
            },
            referencesTree: [],
        };
    }

    function buildEntry(ignoreVariationOsis) {
        const project = {
            id: 'promo-proj-id',
            path: '/content/dam/mas/promotions/black-friday',
            fragmentPaths: ['pzn-test-fragment', 'PA-123/pzn/edu'],
            defaultVariations: {
                'pzn-test-fragment': PROMO_VARIATION,
                'PA-123/pzn/edu': {
                    ...PROMO_VARIATION,
                    path: '/content/dam/mas/sandbox/en_US/promotions/black-friday/PA-123/pzn/edu',
                },
            },
            regionVariations: {},
        };
        return [
            {
                project,
                promoMap: { '*': 'PROMO-CODE' },
                fragmentPaths: new Set(project.fragmentPaths),
                groupedVariationPaths: new Set(['PA-123/pzn/edu']),
                groupedVariationReferences: new Map([['PA-123/pzn/edu', buildBody().references[PZN_VARIATION_ID].value]]),
                ignoreVariationOsis,
            },
        ];
    }

    it('skips the promo variation for a flagged offer while pzn variation and promo code still apply', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBody(),
            },
            buildEntry(new Set(['OSI-IGNORE'])),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(PZN_VARIATION_ID);
        expect(result.body.fields.badge).to.equal('EDU badge');
        expect(result.body.fields.promoCode).to.equal('PROMO-CODE');
        expect(result.body.promoProject).to.equal('promo-proj-id');
    });

    it('applies the promo variation when the offer is not flagged', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'pzn-test-fragment',
                locale: 'en_US',
                parsedLocale: 'en_US',
                pzn: 'EDU',
                body: buildBody(),
            },
            buildEntry(new Set(['OTHER-OSI'])),
        );

        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('promo-var-id');
        expect(result.body.fields.badge).to.equal('PROMO badge');
        expect(result.body.fields.promoCode).to.equal('PROMO-CODE');
    });
});

const CARD_MODEL = { id: CARD_MODEL_ID };
const COLLECTION_MODEL = { id: COLLECTION_MODEL_ID };
// `customize` receives the already-fetched mask fragment on `context.maskFragment` (set by the `mask`
// transformer). These tests cover the merge only; mask resolution/fetch lives in `mask.test.js`.
const MASK = { id: 'mask-001', fields: { badge: 'MASKED BADGE', mnemonicIcon: [] } };

describe('customize mask overlay', function () {
    it('should overlay the mask onto a card fragment (authored fields win, empty fields preserved)', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'promo-card',
            locale: 'en_US',
            parsedLocale: 'en_US',
            maskFragment: MASK,
            body: {
                path: '/content/dam/mas/sandbox/en_US/promo-card',
                id: 'card-root',
                model: CARD_MODEL,
                fields: { badge: 'ORIGINAL', subtitle: 'keep me', title: 'Card' },
                references: {},
                referencesTree: [],
            },
        });
        expect(result.status).to.equal(200);
        expect(result.body.id).to.equal('card-root');
        expect(result.body.fields.badge).to.equal('MASKED BADGE');
        expect(result.body.fields.subtitle).to.equal('keep me');
        expect(result.body.fields.title).to.equal('Card');
        expect(result.body.maskId).to.equal('mask-001');
    });

    it('lets the request offer override a mask-authored osi on the root card', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'promo-card',
            locale: 'en_US',
            parsedLocale: 'en_US',
            offer: 'offer-osi',
            maskFragment: { id: 'mask-001', fields: { osi: 'mask-osi' } },
            body: {
                path: '/content/dam/mas/sandbox/en_US/promo-card',
                id: 'card-root',
                model: CARD_MODEL,
                fields: { osi: 'card-osi' },
                references: {},
                referencesTree: [],
            },
        });
        expect(result.body.fields.osi).to.equal('offer-osi');
        expect(result.body.maskId).to.equal('mask-001');
    });

    const cardRef = (id, fields) => ({
        type: 'content-fragment',
        value: { path: `/content/dam/mas/sandbox/en_US/${id}`, id, model: CARD_MODEL, fields: { ...fields, variations: [] } },
    });
    const collectionContext = (body) => ({
        ...FAKE_CONTEXT,
        fragmentPath: 'promo-coll',
        locale: 'en_US',
        parsedLocale: 'en_US',
        maskFragment: MASK,
        body: { path: '/content/dam/mas/sandbox/en_US/promo-coll', id: 'coll-root', model: COLLECTION_MODEL, ...body },
    });

    it('overlays the mask on every card referenced by a collection root and leaves the collection untouched', async function () {
        const result = await process(
            collectionContext({
                fields: { cards: ['card-1', 'card-2'], collections: [] },
                references: {
                    'card-1': cardRef('card-1', { badge: 'ORIGINAL', subtitle: 'keep me' }),
                    'card-2': cardRef('card-2', { badge: 'ORIGINAL' }),
                },
                referencesTree: [
                    { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                    { fieldName: 'cards', identifier: 'card-2', referencesTree: [] },
                ],
            }),
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.be.undefined;
        expect(result.body.maskId).to.be.undefined;
        expect(result.body.references['card-1'].value.fields.badge).to.equal('MASKED BADGE');
        expect(result.body.references['card-1'].value.fields.subtitle).to.equal('keep me');
        expect(result.body.references['card-1'].value.maskId).to.equal('mask-001');
        expect(result.body.references['card-2'].value.maskId).to.equal('mask-001');
    });

    it('overlays the mask on cards of a nested collection', async function () {
        const result = await process(
            collectionContext({
                fields: { cards: [], collections: ['coll-2'] },
                references: {
                    'coll-2': {
                        type: 'content-fragment',
                        value: {
                            path: '/content/dam/mas/sandbox/en_US/coll-2',
                            id: 'coll-2',
                            model: COLLECTION_MODEL,
                            fields: { cards: ['card-3'], collections: [] },
                        },
                    },
                    'card-3': cardRef('card-3', { badge: 'ORIGINAL' }),
                },
                referencesTree: [
                    {
                        fieldName: 'collections',
                        identifier: 'coll-2',
                        referencesTree: [{ fieldName: 'cards', identifier: 'card-3', referencesTree: [] }],
                    },
                ],
            }),
        );
        expect(result.body.references['coll-2'].value.maskId).to.be.undefined;
        expect(result.body.references['card-3'].value.fields.badge).to.equal('MASKED BADGE');
        expect(result.body.references['card-3'].value.maskId).to.equal('mask-001');
    });

    it('skips a card listed in cards but missing from references and still masks its siblings', async function () {
        const result = await process(
            collectionContext({
                fields: { cards: ['missing', 'card-1'], collections: [] },
                references: { 'card-1': cardRef('card-1', { badge: 'ORIGINAL' }) },
                referencesTree: [
                    { fieldName: 'cards', identifier: 'missing', referencesTree: [] },
                    { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                ],
            }),
        );
        expect(result.status).to.equal(200);
        expect(result.body.references['card-1'].value.maskId).to.equal('mask-001');
    });

    it('should not overlay when the fragment has a non-card model', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'promo-coll',
            locale: 'en_US',
            parsedLocale: 'en_US',
            maskFragment: MASK,
            body: {
                path: '/content/dam/mas/sandbox/en_US/promo-coll',
                id: 'coll-root',
                model: COLLECTION_MODEL,
                fields: { badge: 'ORIGINAL', cards: [], collections: [] },
                references: {},
                referencesTree: [],
            },
        });
        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('ORIGINAL');
    });

    it('should be a no-op when no mask fragment was resolved', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'promo-card',
            locale: 'en_US',
            parsedLocale: 'en_US',
            body: {
                path: '/content/dam/mas/sandbox/en_US/promo-card',
                id: 'card-root',
                model: CARD_MODEL,
                fields: { badge: 'ORIGINAL' },
                references: {},
                referencesTree: [],
            },
        });
        expect(result.status).to.equal(200);
        expect(result.body.fields.badge).to.equal('ORIGINAL');
    });

    const cardContext = (maskFragment, cardFields, extra = {}) => ({
        ...FAKE_CONTEXT,
        fragmentPath: 'promo-card',
        locale: 'en_US',
        parsedLocale: 'en_US',
        maskFragment,
        body: {
            path: '/content/dam/mas/sandbox/en_US/promo-card',
            id: 'card-root',
            model: CARD_MODEL,
            fields: cardFields,
            references: {},
            referencesTree: [],
            ...extra,
        },
    });

    it('unions mask tags before card tags without duplicates', async function () {
        const maskFragment = { id: 'mask-001', fields: { tags: ['mas:product_code/phsp', 'mas:plan_type/abm'] } };
        const result = await process(cardContext(maskFragment, { tags: ['mas:plan_type/abm', 'mas:product_code/apcc'] }));
        expect(result.body.fields.tags).to.deep.equal(['mas:product_code/phsp', 'mas:plan_type/abm', 'mas:product_code/apcc']);
    });

    it('leaves card tags untouched when the mask has no tags', async function () {
        const result = await process(cardContext(MASK, { tags: ['mas:product_code/apcc'] }));
        expect(result.body.fields.tags).to.deep.equal(['mas:product_code/apcc']);
    });

    it('does not add a tags field when neither mask nor card has tags', async function () {
        const result = await process(cardContext(MASK, { badge: 'ORIGINAL' }));
        expect(result.body.fields.tags).to.be.undefined;
    });

    it('applies the union once for a card referenced by two collections in the same response', async function () {
        const result = await process({
            ...collectionContext({
                fields: { cards: [], collections: ['coll-a', 'coll-b'] },
                references: {
                    'coll-a': {
                        type: 'content-fragment',
                        value: {
                            path: '/content/dam/mas/sandbox/en_US/coll-a',
                            id: 'coll-a',
                            model: COLLECTION_MODEL,
                            fields: { cards: ['card-1'], collections: [] },
                        },
                    },
                    'coll-b': {
                        type: 'content-fragment',
                        value: {
                            path: '/content/dam/mas/sandbox/en_US/coll-b',
                            id: 'coll-b',
                            model: COLLECTION_MODEL,
                            fields: { cards: ['card-1'], collections: [] },
                        },
                    },
                    'card-1': cardRef('card-1', { tags: ['mas:plan_type/abm'] }),
                },
                referencesTree: [
                    {
                        fieldName: 'collections',
                        identifier: 'coll-a',
                        referencesTree: [{ fieldName: 'cards', identifier: 'card-1', referencesTree: [] }],
                    },
                    {
                        fieldName: 'collections',
                        identifier: 'coll-b',
                        referencesTree: [{ fieldName: 'cards', identifier: 'card-1', referencesTree: [] }],
                    },
                ],
            }),
            maskFragment: { id: 'mask-001', fields: { tags: ['mas:product_code/phsp'] } },
        });
        expect(result.body.references['card-1'].value.fields.tags).to.deep.equal([
            'mas:product_code/phsp',
            'mas:plan_type/abm',
        ]);
    });

    it('unions mask tags with a selected pzn variation tags', async function () {
        const pznVarId = 'pzn-edu-card';
        const result = await process({
            ...cardContext(
                { id: 'mask-001', fields: { tags: ['mas:product_code/phsp'] } },
                { tags: ['mas:product_code/apcc'], variations: [pznVarId] },
                {
                    references: {
                        [pznVarId]: {
                            type: 'content-fragment',
                            value: {
                                path: '/content/dam/mas/sandbox/en_US/phsp_direct_individual/pzn/phsp-edu',
                                id: pznVarId,
                                model: CARD_MODEL,
                                fields: { pznTags: ['mas:pzn/edu'], tags: ['mas:product_code/edu'] },
                            },
                        },
                    },
                },
            ),
            pzn: 'edu',
        });
        expect(result.body.variationId).to.equal(pznVarId);
        expect(result.body.fields.tags).to.deep.equal(['mas:product_code/phsp', 'mas:product_code/edu']);
    });

    it('should apply pzn then mask: mask fields win, pzn-only fields preserved, variationId and maskId both set, model.id preserved', async function () {
        const pznVarId = 'pzn-edu-card';
        const maskFragment = { id: 'mask-001', fields: { badge: 'MASK BADGE', cta: 'Buy now' } };
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'phsp-individual',
            locale: 'en_US',
            parsedLocale: 'en_US',
            pzn: 'edu',
            maskFragment,
            body: {
                path: '/content/dam/mas/sandbox/en_US/phsp-individual',
                id: 'root-card',
                model: CARD_MODEL,
                fields: {
                    badge: 'DEFAULT BADGE',
                    cta: 'Try free',
                    variations: [pznVarId],
                },
                references: {
                    [pznVarId]: {
                        type: 'content-fragment',
                        value: {
                            path: '/content/dam/mas/sandbox/en_US/phsp_direct_individual/pzn/phsp-edu',
                            id: pznVarId,
                            model: CARD_MODEL,
                            fields: {
                                pznTags: ['mas:pzn/edu'],
                                badge: 'EDU BADGE',
                                description: 'EDU description',
                            },
                        },
                    },
                },
                referencesTree: [],
            },
        });

        expect(result.status).to.equal(200);
        // pzn variation was selected
        expect(result.body.variationId).to.equal(pznVarId);
        // mask was applied on top
        expect(result.body.maskId).to.equal('mask-001');
        // mask badge wins over pzn badge
        expect(result.body.fields.badge).to.equal('MASK BADGE');
        // mask cta wins over root cta
        expect(result.body.fields.cta).to.equal('Buy now');
        // pzn-only field not touched by mask is preserved
        expect(result.body.fields.description).to.equal('EDU description');
        // root id preserved (DO_NOT_MERGE_KEYS at top level)
        expect(result.body.id).to.equal('root-card');
        // nested model.id preserved through both merges
        expect(result.body.model.id).to.equal(CARD_MODEL_ID);
    });
});

describe('customize promoCode application', function () {
    const MINIMAL_PROJECT = {
        id: 'promo-proj',
        path: '/content/dam/mas/promotions/test',
        fragmentPaths: ['test-card'],
        defaultVariations: {},
        regionVariations: {},
    };

    function makeBody(osiValue, extra = {}) {
        return {
            path: '/content/dam/mas/sandbox/en_US/test-card',
            id: 'test-card',
            fields: { osi: osiValue },
            references: {},
            referencesTree: [],
            ...extra,
        };
    }

    it('should apply promoCode from promoMap when OSI matches', async function () {
        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'test-card', body: makeBody('OSI-123') },
            MINIMAL_PROJECT,
            { 'OSI-123': 'SUMMER25' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('SUMMER25');
    });

    it('should apply promoCode for array OSI field', async function () {
        const result = await processWithPromos(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'test-card',
                body: makeBody(['OSI-001', 'OSI-002']),
            },
            MINIMAL_PROJECT,
            { 'OSI-002': 'MULTI10' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('MULTI10');
    });

    it('should apply wildcard promoCode when no specific OSI match', async function () {
        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'test-card', body: makeBody('OSI-UNKNOWN') },
            MINIMAL_PROJECT,
            { '*': 'UNIVERSAL' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('UNIVERSAL');
    });

    it('should prefer specific OSI match over wildcard', async function () {
        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'test-card', body: makeBody('OSI-1') },
            MINIMAL_PROJECT,
            { '*': 'WILDCARD', 'OSI-1': 'SPECIFIC' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('SPECIFIC');
    });

    it("should not set promoCode when fragment path is not in the project's fragmentPaths", async function () {
        const result = await processWithPromos(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'test-card',
                body: makeBody('OSI-123'),
            },
            { ...MINIMAL_PROJECT, fragmentPaths: ['other-path'] },
            { 'OSI-123': 'SUMMER25' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.be.undefined;
    });

    it('should not set promoCode when no active project', async function () {
        const result = await process({
            ...FAKE_CONTEXT,
            fragmentPath: 'test-card',
            body: makeBody('OSI-123'),
        });
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.be.undefined;
    });

    it('should not set promoCode when fragment has no osi field', async function () {
        const result = await processWithPromos(
            { ...FAKE_CONTEXT, fragmentPath: 'test-card', body: makeBody(undefined) },
            MINIMAL_PROJECT,
            { '*': 'UNIVERSAL' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.be.undefined;
    });

    it('should apply promoCode to child card fragments in collection', async function () {
        const result = await processWithPromos(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'test-collection',
                body: {
                    path: '/content/dam/mas/sandbox/en_US/test-collection',
                    id: 'test-collection',
                    fields: { cards: ['card-1'], collections: [] },
                    references: {
                        'card-1': {
                            type: 'content-fragment',
                            value: {
                                path: '/content/dam/mas/sandbox/en_US/card-1',
                                id: 'card-1',
                                fields: { osi: 'OSI-CARD', variations: [] },
                            },
                        },
                    },
                    referencesTree: [{ fieldName: 'cards', identifier: 'card-1', referencesTree: [] }],
                },
            },
            { ...MINIMAL_PROJECT, fragmentPaths: ['card-1'] },
            { 'OSI-CARD': 'CARD-PROMO' },
        );
        expect(result.status).to.equal(200);
        expect(result.body.references['card-1'].value.fields.promoCode).to.equal('CARD-PROMO');
    });
});

describe('customize with multiple active promotion projects', function () {
    const PROJECT_A = {
        id: 'proj-a',
        path: '/content/dam/mas/promotions/proj-a',
        defaultVariations: {
            'card-a': {
                id: 'var-a',
                path: '/content/dam/mas/sandbox/en_US/promotions/proj-a/card-a',
                fields: { title: 'Project A variation' },
            },
        },
        regionVariations: {},
    };
    const PROJECT_B = {
        id: 'proj-b',
        path: '/content/dam/mas/promotions/proj-b',
        defaultVariations: {
            'card-b': {
                id: 'var-b',
                path: '/content/dam/mas/sandbox/en_US/promotions/proj-b/card-b',
                fields: { title: 'Project B variation' },
            },
        },
        regionVariations: {},
    };

    function makeCollectionBody() {
        return {
            path: '/content/dam/mas/sandbox/en_US/collection',
            id: 'collection',
            fields: { cards: ['card-a', 'card-b'], collections: [] },
            references: {
                'card-a': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-a',
                        id: 'card-a',
                        fields: { osi: 'OSI-A', title: 'Original A', variations: [] },
                    },
                },
                'card-b': {
                    type: 'content-fragment',
                    value: {
                        path: '/content/dam/mas/sandbox/en_US/card-b',
                        id: 'card-b',
                        fields: { osi: 'OSI-B', title: 'Original B', variations: [] },
                    },
                },
            },
            referencesTree: [
                { fieldName: 'cards', identifier: 'card-a', referencesTree: [] },
                { fieldName: 'cards', identifier: 'card-b', referencesTree: [] },
            ],
        };
    }

    it('applies a different project to each fragment in a collection', async function () {
        const result = await processWithPromoProjects(
            { ...FAKE_CONTEXT, fragmentPath: 'collection', body: makeCollectionBody() },
            [
                { project: PROJECT_A, promoMap: { 'OSI-A': 'CODE-A' }, fragmentPaths: new Set(['card-a']) },
                { project: PROJECT_B, promoMap: { 'OSI-B': 'CODE-B' }, fragmentPaths: new Set(['card-b']) },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.references['card-a'].value.variationId).to.equal('var-a');
        expect(result.body.references['card-a'].value.fields.promoCode).to.equal('CODE-A');
        expect(result.body.references['card-b'].value.variationId).to.equal('var-b');
        expect(result.body.references['card-b'].value.fields.promoCode).to.equal('CODE-B');
    });

    it('first project wins when both projects target the same fragment', async function () {
        const projectAlt = {
            id: 'proj-alt',
            path: '/content/dam/mas/promotions/proj-alt',
            defaultVariations: {
                'card-a': {
                    id: 'var-alt',
                    path: '/content/dam/mas/sandbox/en_US/promotions/proj-alt/card-a',
                    fields: { title: 'Project Alt variation' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-a',
            path: '/content/dam/mas/sandbox/en_US/card-a',
            fields: { osi: 'OSI-A', title: 'Original A' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-a', body: rootFragment }, [
            { project: PROJECT_A, promoMap: { 'OSI-A': 'FIRST' }, fragmentPaths: new Set(['card-a']) },
            { project: projectAlt, promoMap: { 'OSI-A': 'SECOND' }, fragmentPaths: new Set(['card-a']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('var-a');
        expect(result.body.fields.promoCode).to.equal('FIRST');
    });

    it('projects with disjoint per-country entries coexist — the one with an explicit entry applies', async function () {
        // Both projects target the same fragment but each only carries an explicit entry for one
        // country; promoMap is already geo-resolved, so the non-matching project's map is empty.
        // For MY the second project must apply even though the first (BR) project is earlier in order.
        const projectBR = {
            id: 'proj-br',
            path: '/content/dam/mas/promotions/proj-br',
            defaultVariations: {},
            regionVariations: {},
        };
        const projectMY = {
            id: 'proj-my',
            path: '/content/dam/mas/promotions/proj-my',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectBR, promoMap: {}, fragmentPaths: new Set(['card-x']) },
            { project: projectMY, promoMap: { 'OSI-X': 'MY-PROMO' }, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('MY-PROMO');
        expect(result.body.promoProject).to.equal('proj-my');
    });

    it('stamps promoProject with the project title when available, else the id', async function () {
        const projectTitled = {
            id: 'proj-titled',
            title: 'Summer Sale 2026',
            path: '/content/dam/mas/promotions/proj-titled',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectTitled, promoMap: { 'OSI-X': 'CODE' }, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.promoProject).to.equal('Summer Sale 2026');
    });

    it('an explicit osi entry in a later project beats a wildcard in an earlier project', async function () {
        const projectWildcard = {
            id: 'proj-wild',
            path: '/content/dam/mas/promotions/proj-wild',
            defaultVariations: {},
            regionVariations: {},
        };
        const projectExplicit = {
            id: 'proj-explicit',
            path: '/content/dam/mas/promotions/proj-explicit',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectWildcard, promoMap: { '*': 'WILDCARD' }, fragmentPaths: new Set(['card-x']) },
            { project: projectExplicit, promoMap: { 'OSI-X': 'EXPLICIT' }, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('EXPLICIT');
        expect(result.body.promoProject).to.equal('proj-explicit');
    });

    it('an explicit mapping for either half of a comma-separated osi beats a wildcard', async function () {
        const projectWildcard = {
            id: 'proj-wild',
            path: '/content/dam/mas/promotions/proj-wild',
            defaultVariations: {},
            regionVariations: {},
        };
        const projectExplicit = {
            id: 'proj-explicit',
            path: '/content/dam/mas/promotions/proj-explicit',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: {
                osi: 'T78reFIvDF20AuB8vuzgdWrRpG8NTm3ZC903yyJLEfg,-lYm-YaTSZoUgv1gzqCgybgFotLqRsLwf8CgYdvdnsQ',
                title: 'Original X',
            },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectWildcard, promoMap: { '*': 'WILDCARD' }, fragmentPaths: new Set(['card-x']) },
            {
                project: projectExplicit,
                promoMap: { '-lYm-YaTSZoUgv1gzqCgybgFotLqRsLwf8CgYdvdnsQ': 'EXPLICIT' },
                fragmentPaths: new Set(['card-x']),
            },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.promoProject).to.equal('proj-explicit');
    });

    it('falls back to the first project wildcard when no project has an explicit osi entry', async function () {
        const projectWild = {
            id: 'proj-w1',
            path: '/content/dam/mas/promotions/proj-w1',
            defaultVariations: {},
            regionVariations: {},
        };
        const projectWild2 = {
            id: 'proj-w2',
            path: '/content/dam/mas/promotions/proj-w2',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectWild, promoMap: { '*': 'FIRST-WILD' }, fragmentPaths: new Set(['card-x']) },
            { project: projectWild2, promoMap: { '*': 'SECOND-WILD' }, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('FIRST-WILD');
        expect(result.body.promoProject).to.equal('proj-w1');
    });

    it('selects the explicit-mapping project over a variation-only project, suppressing its variation', async function () {
        // RPP ZA case: Regional project owns the osi mapping for the card & no variation,
        // Intro project has a variation but no mapping for this offer+geo. Regional
        // project must win, it has explicit mapping and unrelated variation is NOT applied
        const projectVariationOnly = {
            id: 'proj-var',
            path: '/content/dam/mas/promotions/proj-var',
            defaultVariations: {
                'card-x': {
                    id: 'var-x',
                    path: '/content/dam/mas/sandbox/en_US/promotions/proj-var/card-x',
                    fields: { title: 'Variation-only project' },
                },
            },
            regionVariations: {},
        };
        const projectPromoOnly = {
            id: 'proj-promo',
            path: '/content/dam/mas/promotions/proj-promo',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            // proj-var targets card-x and has a variation, but supplies no explicit mapping for OSI-X.
            { project: projectVariationOnly, promoMap: {}, fragmentPaths: new Set(['card-x']) },
            // proj-promo has an explicit OSI-X entry, so it is selected as the single winning project.
            { project: projectPromoOnly, promoMap: { 'OSI-X': 'FROM-PROMO-PROJECT' }, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        // proj-promo wins: its promoCode applies and, because it has no variation, none is merged.
        expect(result.body.fields.promoCode).to.equal('FROM-PROMO-PROJECT');
        expect(result.body.promoProject).to.equal('proj-promo');
        expect(result.body.variationId).to.equal(undefined);
        expect(result.body.promoVariationProject).to.equal(undefined);
    });

    it('selects a project by an explicit OSI substitution when it has no promoMap entry', async function () {
        // The winning project can qualify via an OSI substitution alone (no promoCode), which is the
        // real regional-pricing case. It wins over a variation-only project and, having no variation,
        // suppresses it.
        const projectSubstituteOnly = {
            id: 'proj-sub',
            path: '/content/dam/mas/promotions/proj-sub',
            defaultVariations: {},
            regionVariations: {},
        };
        const projectVariationOnly = {
            id: 'proj-var',
            path: '/content/dam/mas/promotions/proj-var',
            defaultVariations: {
                'card-x': {
                    id: 'var-x',
                    path: '/content/dam/mas/sandbox/en_US/promotions/proj-var/card-x',
                    fields: { title: 'Variation-only project' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectVariationOnly, promoMap: {}, fragmentPaths: new Set(['card-x']) },
            {
                project: projectSubstituteOnly,
                promoMap: {},
                substituteMap: { 'OSI-X': 'OSI-SUBSTITUTE' },
                fragmentPaths: new Set(['card-x']),
            },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(undefined);
        expect(result.body.promoVariationProject).to.equal(undefined);
        // OSI-substitution-only project still gets stamped so data-promotion-project is set.
        expect(result.body.promoProject).to.equal('proj-sub');
    });

    it('selects no promo project for a fragment with no osi and no explicit or wildcard mapping', async function () {
        // A fragment without an osi can never have an explicit mapping; with no wildcard either,
        // the targeting project does not qualify and no promo is applied.
        const projectVariationOnly = {
            id: 'proj-var',
            path: '/content/dam/mas/promotions/proj-var',
            defaultVariations: {
                'card-x': {
                    id: 'var-x',
                    path: '/content/dam/mas/sandbox/en_US/promotions/proj-var/card-x',
                    fields: { title: 'Variation-only project' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: projectVariationOnly, promoMap: {}, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(undefined);
        expect(result.body.promoProject).to.equal(undefined);
    });

    it('selects a wildcard-promo project over a mapping-less project when neither has an explicit entry', async function () {
        // Explicit > wildcard > nothing: with no explicit-mapping project, a blanket wildcard promo
        // should still be applied rather than dropped (mirrors promomweb winning over promomweb2).
        // The wildcard project has no variation, so the variation-only project's variation is suppressed.
        const projectVariationOnly = {
            id: 'proj-var',
            path: '/content/dam/mas/promotions/proj-var',
            defaultVariations: {
                'card-x': {
                    id: 'var-x',
                    path: '/content/dam/mas/sandbox/en_US/promotions/proj-var/card-x',
                    fields: { title: 'Variation-only project' },
                },
            },
            regionVariations: {},
        };
        const projectWildcard = {
            id: 'proj-blanket',
            path: '/content/dam/mas/promotions/proj-blanket',
            defaultVariations: {},
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            // proj-var sorts first and has a variation, but no promo mapping at all.
            { project: projectVariationOnly, promoMap: {}, fragmentPaths: new Set(['card-x']) },
            // proj-blanket only has a wildcard promo, which must win over the mapping-less project.
            { project: projectWildcard, promoMap: { '*': 'SUMMER25' }, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('SUMMER25');
        expect(result.body.promoProject).to.equal('proj-blanket');
        // The wildcard project has no variation, so the variation-only project's variation is not applied.
        expect(result.body.variationId).to.equal(undefined);
        expect(result.body.promoVariationProject).to.equal(undefined);
    });

    it('applies no promo project when the only candidate has neither an explicit mapping nor a wildcard', async function () {
        const projectVarOnly = {
            id: 'proj-var-only',
            path: '/content/dam/mas/promotions/proj-var-only',
            defaultVariations: {
                'card-y': {
                    id: 'var-y',
                    path: '/content/dam/mas/sandbox/en_US/promotions/proj-var-only/card-y',
                    fields: { title: 'Variation-only project' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-y',
            path: '/content/dam/mas/sandbox/en_US/card-y',
            fields: { osi: 'OSI-Y', title: 'Original Y' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-y', body: rootFragment }, [
            { project: projectVarOnly, promoMap: {}, fragmentPaths: new Set(['card-y']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal(undefined);
        expect(result.body.fields.promoCode).to.be.undefined;
        // No explicit mapping for OSI-Y and no wildcard, so the project does not qualify at all.
        expect(result.body.promoProject).to.equal(undefined);
        expect(result.body.promoVariationProject).to.equal(undefined);
    });

    it('falls back to a seasonal (time-boxed) project with no explicit mapping or wildcard', async function () {
        // MWPW-202583: falllback to a seasonal campaign without mapping
        const seasonalProject = {
            id: 'proj-seasonal',
            path: '/content/dam/mas/promotions/seasonal',
            endDate: '2026-09-01T00:00:00.000Z',
            defaultVariations: {
                'card-x': {
                    id: 'var-seasonal',
                    path: '/content/dam/mas/sandbox/en_US/promotions/seasonal/card-x',
                    fields: { title: 'Seasonal variation' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-x',
            path: '/content/dam/mas/sandbox/en_US/card-x',
            fields: { osi: 'OSI-X', title: 'Original X' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-x', body: rootFragment }, [
            { project: seasonalProject, promoMap: {}, fragmentPaths: new Set(['card-x']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('var-seasonal');
        expect(result.body.promoProject).to.equal('proj-seasonal');
        expect(result.body.fields.promoCode).to.be.undefined;
    });

    it('seasonal promo are over evergreen promo targeting the same fragment', async function () {
        const seasonalProject = {
            id: 'proj-seasonal',
            path: '/content/dam/mas/promotions/seasonal',
            defaultVariations: {
                'card-a': {
                    id: 'var-seasonal',
                    path: '/content/dam/mas/sandbox/en_US/promotions/seasonal/card-a',
                    fields: { title: 'Seasonal variation' },
                },
            },
            regionVariations: {},
        };
        const evergreenProject = {
            id: 'proj-evergreen',
            path: '/content/dam/mas/promotions/evergreen',
            defaultVariations: {
                'card-a': {
                    id: 'var-evergreen',
                    path: '/content/dam/mas/sandbox/en_US/promotions/evergreen/card-a',
                    fields: { title: 'Evergreen variation' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-a',
            path: '/content/dam/mas/sandbox/en_US/card-a',
            fields: { osi: 'OSI-A', title: 'Original A' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-a', body: rootFragment }, [
            { project: seasonalProject, promoMap: { 'OSI-A': 'SEASONAL-CODE' }, fragmentPaths: new Set(['card-a']) },
            { project: evergreenProject, promoMap: { 'OSI-A': 'EVERGREEN-CODE' }, fragmentPaths: new Set(['card-a']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('var-seasonal');
        expect(result.body.fields.promoCode).to.equal('SEASONAL-CODE');
    });

    it('seasonal promo wins over evergreen even with no mapping of its own (MWPW-203553)', async function () {
        // The seasonal project has no promoMap/wildcard entry for this OSI at all, while the
        // evergreen project targeting the same fragment does. Seasonal must still win.
        const seasonalProject = {
            id: 'proj-seasonal',
            path: '/content/dam/mas/promotions/seasonal',
            endDate: '2026-09-01T00:00:00.000Z',
            defaultVariations: {
                'card-b': {
                    id: 'var-seasonal',
                    path: '/content/dam/mas/sandbox/en_US/promotions/seasonal/card-b',
                    fields: { title: 'Seasonal variation' },
                },
            },
            regionVariations: {},
        };
        const evergreenProject = {
            id: 'proj-evergreen',
            path: '/content/dam/mas/promotions/evergreen',
            defaultVariations: {
                'card-b': {
                    id: 'var-evergreen',
                    path: '/content/dam/mas/sandbox/en_US/promotions/evergreen/card-b',
                    fields: { title: 'Evergreen variation' },
                },
            },
            regionVariations: {},
        };
        const rootFragment = {
            id: 'card-b',
            path: '/content/dam/mas/sandbox/en_US/card-b',
            fields: { osi: 'OSI-B', title: 'Original B' },
            references: {},
            referencesTree: [],
        };
        const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'card-b', body: rootFragment }, [
            { project: seasonalProject, promoMap: {}, fragmentPaths: new Set(['card-b']) },
            { project: evergreenProject, promoMap: { 'OSI-B': 'EVERGREEN-CODE' }, fragmentPaths: new Set(['card-b']) },
        ]);
        expect(result.status).to.equal(200);
        expect(result.body.variationId).to.equal('var-seasonal');
        expect(result.body.promoProject).to.equal('proj-seasonal');
        expect(result.body.fields.promoCode).to.be.undefined;
    });

    describe('collections (no offer attached)', function () {
        const collectionProject = (id, { endDate } = {}) => ({
            id,
            path: `/content/dam/mas/promotions/${id}`,
            ...(endDate && { endDate }),
            defaultVariations: {
                'coll-a': {
                    id: `var-${id}`,
                    path: `/content/dam/mas/sandbox/en_US/promotions/${id}/coll-a`,
                    fields: { cards: ['card-2', 'card-1'] },
                },
            },
            regionVariations: {},
        });
        const collectionRoot = () => ({
            id: 'coll-a',
            path: '/content/dam/mas/sandbox/en_US/coll-a',
            model: { id: COLLECTION_MODEL_ID },
            fields: { cards: ['card-1', 'card-2'], collections: [] },
            references: {},
            referencesTree: [],
        });
        const processCollection = (entries) =>
            processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'coll-a', body: collectionRoot() }, entries);

        it('applies an evergreen promo variation without any mapping or wildcard', async function () {
            const result = await processCollection([
                { project: collectionProject('proj-evergreen'), promoMap: {}, fragmentPaths: new Set(['coll-a']) },
            ]);
            expect(result.status).to.equal(200);
            expect(result.body.variationId).to.equal('var-proj-evergreen');
            expect(result.body.fields.cards).to.deep.equal(['card-2', 'card-1']);
            expect(result.body.promoProject).to.equal('proj-evergreen');
        });

        it('prefers a seasonal project over an evergreen one', async function () {
            const result = await processCollection([
                { project: collectionProject('proj-evergreen'), promoMap: { '*': 'CODE' }, fragmentPaths: new Set(['coll-a']) },
                {
                    project: collectionProject('proj-seasonal', { endDate: '2026-09-01T00:00:00.000Z' }),
                    promoMap: {},
                    fragmentPaths: new Set(['coll-a']),
                },
            ]);
            expect(result.status).to.equal(200);
            expect(result.body.variationId).to.equal('var-proj-seasonal');
            expect(result.body.promoProject).to.equal('proj-seasonal');
        });

        // promoProjects arrive sorted by the promotions transformer: seasonal first, newest startDate first.
        it('takes the first (most recently started) of several seasonal projects', async function () {
            const endDate = '2026-09-01T00:00:00.000Z';
            const result = await processCollection([
                {
                    project: collectionProject('proj-seasonal-new', { endDate }),
                    promoMap: {},
                    fragmentPaths: new Set(['coll-a']),
                },
                {
                    project: collectionProject('proj-seasonal-old', { endDate }),
                    promoMap: {},
                    fragmentPaths: new Set(['coll-a']),
                },
            ]);
            expect(result.status).to.equal(200);
            expect(result.body.variationId).to.equal('var-proj-seasonal-new');
            expect(result.body.promoProject).to.equal('proj-seasonal-new');
        });

        it('resolves and customizes cards and collections that only the promo variation references', async function () {
            const card = (id) => ({
                type: 'content-fragment',
                value: { id, path: `/content/dam/mas/sandbox/en_US/${id}`, model: { id: CARD_MODEL_ID }, fields: {} },
            });
            const collection = (id) => ({
                type: 'content-fragment',
                value: { id, path: `/content/dam/mas/sandbox/en_US/${id}`, model: { id: COLLECTION_MODEL_ID }, fields: {} },
            });
            const cardEntry = (id) => ({ fieldName: 'cards', identifier: id, referencesTree: [] });
            const project = {
                id: 'proj-evergreen',
                path: '/content/dam/mas/promotions/proj-evergreen',
                defaultVariations: {
                    'coll-a': {
                        id: 'var-coll-a',
                        path: '/content/dam/mas/sandbox/en_US/promotions/proj-evergreen/coll-a',
                        model: { id: COLLECTION_MODEL_ID },
                        fields: { cards: ['card-1', 'card-2'], collections: ['coll-b'] },
                        references: {
                            'card-1': card('card-1'),
                            'card-2': card('card-2'),
                            'coll-b': collection('coll-b'),
                        },
                        referencesTree: [
                            cardEntry('card-1'),
                            cardEntry('card-2'),
                            { fieldName: 'collections', identifier: 'coll-b', referencesTree: [] },
                        ],
                    },
                },
                regionVariations: {},
            };
            const body = {
                ...collectionRoot(),
                fields: { cards: ['card-1'], collections: [] },
                references: { 'card-1': card('card-1') },
                referencesTree: [cardEntry('card-1')],
            };
            const result = await processWithPromoProjects({ ...FAKE_CONTEXT, fragmentPath: 'coll-a', body }, [
                { project, promoMap: { '*': 'CODE' }, fragmentPaths: new Set(['coll-a', 'card-2']) },
            ]);
            expect(result.status).to.equal(200);
            expect(result.body.fields.cards).to.deep.equal(['card-1', 'card-2']);
            expect(result.body.referencesTree.map(({ identifier }) => identifier)).to.deep.equal([
                'card-1',
                'card-2',
                'coll-b',
            ]);
            expect(result.body.references['card-2'].value.id).to.equal('card-2');
            // the added card is customized recursively, like any other card of the collection
            expect(result.body.references['card-2'].value.promoProject).to.equal('proj-evergreen');
            expect(result.body.fields.collections).to.deep.equal(['coll-b']);
            expect(result.body.references['coll-b'].value.id).to.equal('coll-b');
        });
    });
});

describe('customize OSI substitution', function () {
    const MINIMAL_PROJECT = {
        id: 'sub-proj',
        path: '/content/dam/mas/promotions/test',
        defaultVariations: {},
        regionVariations: {},
    };

    it('should apply promoCode via substituteMap for scalar OSI', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'test-card',
                body: {
                    path: '/content/dam/mas/sandbox/en_US/test-card',
                    id: 'test-card',
                    fields: { osi: 'BASE-OSI' },
                    references: {},
                    referencesTree: [],
                },
            },
            [
                {
                    project: MINIMAL_PROJECT,
                    promoMap: { 'SUB-OSI': 'PROMO-FOR-SUB' },
                    substituteMap: { 'BASE-OSI': 'SUB-OSI' },
                    fragmentPaths: new Set(['test-card']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        // fields.osi is substituted (BASE-OSI -> SUB-OSI) by the wcs application step.
        expect(result.body.fields.osi).to.equal('SUB-OSI');
        expect(result.body.fields.promoCode).to.equal('PROMO-FOR-SUB');
    });

    it('should apply promoCode when promoMap is keyed by original (base) OSI — real AEM pattern', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'test-card',
                body: {
                    path: '/content/dam/mas/sandbox/en_US/test-card',
                    id: 'test-card',
                    fields: { osi: 'r_BASE-OSI' },
                    references: {},
                    referencesTree: [],
                },
            },
            [
                {
                    project: MINIMAL_PROJECT,
                    promoMap: { '*': 'NICOPROMO', 'r_BASE-OSI': 'IPCCSN55P12MINA' },
                    substituteMap: { 'r_BASE-OSI': 'PW3K57bKr9oyfdtwhnFN' },
                    fragmentPaths: new Set(['test-card']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('IPCCSN55P12MINA');
    });

    it('should apply promoCode via substituteMap for array OSI', async function () {
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'test-card',
                body: {
                    path: '/content/dam/mas/sandbox/en_US/test-card',
                    id: 'test-card',
                    fields: { osi: ['OSI-A', 'OSI-B'] },
                    references: {},
                    referencesTree: [],
                },
            },
            [
                {
                    project: MINIMAL_PROJECT,
                    promoMap: { 'OSI-B-SUB': 'ARRAY-PROMO' },
                    substituteMap: { 'OSI-B': 'OSI-B-SUB' },
                    fragmentPaths: new Set(['test-card']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.fields.promoCode).to.equal('ARRAY-PROMO');
    });

    // Regression for the original bug shape (MWPW-201862): two cards share one base OSI, but only
    // one card is in the project's fragmentPaths. Exercised through the real customize.process gating
    // (selectPromoProjectForFragment) + updateOffers — not a hand-built promoScopeById.
    it('scopes substitution + promo code to the in-project card when two cards share an OSI', async function () {
        const makeCard = (id) => ({
            type: 'content-fragment',
            value: {
                path: `/content/dam/mas/sandbox/en_US/${id}`,
                id,
                fields: { osi: 'SHARED-OSI', prices: '<span data-wcs-osi="SHARED-OSI"></span>', variations: [] },
            },
        });
        const result = await processWithPromoProjects(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'collection',
                body: {
                    path: '/content/dam/mas/sandbox/en_US/collection',
                    id: 'collection',
                    fields: { cards: ['card-1', 'card-2'], collections: [] },
                    references: { 'card-1': makeCard('card-1'), 'card-2': makeCard('card-2') },
                    referencesTree: [
                        { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-2', referencesTree: [] },
                    ],
                },
            },
            [
                {
                    project: {
                        id: 'proj',
                        path: '/content/dam/mas/promotions/proj',
                        defaultVariations: {},
                        regionVariations: {},
                    },
                    promoMap: { 'SUB-OSI': 'SHARED-PROMO' },
                    substituteMap: { 'SHARED-OSI': 'SUB-OSI' },
                    fragmentPaths: new Set(['card-1']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        // card-1 is in the project: OSI substituted in fields and rich text, promo code applied.
        const cardOne = result.body.references['card-1'].value.fields;
        expect(cardOne.osi).to.equal('SUB-OSI');
        expect(cardOne.prices).to.include('data-wcs-osi="SUB-OSI"');
        expect(cardOne.promoCode).to.equal('SHARED-PROMO');
        // card-2 shares the same base OSI but is NOT in the project: it must stay untouched.
        const cardTwo = result.body.references['card-2'].value.fields;
        expect(cardTwo.osi).to.equal('SHARED-OSI');
        expect(cardTwo.prices).to.include('data-wcs-osi="SHARED-OSI"');
        expect(cardTwo.promoCode).to.be.undefined;
    });
});

// Countdown dates are resolved by `corrector` (last transformer, after `replace`) but rely on the
// promo provenance `customize` puts on each fragment: these cases run both steps in order.
async function processCountdownTimer(context, promoProjects) {
    const result = await processWithPromoProjects(context, promoProjects);
    resolveCountdownTimer(result);
    return result;
}

describe('countdown timer dates', function () {
    beforeEach(function () {
        fetchStub = sinon.stub(globalThis, 'fetch');
    });

    afterEach(function () {
        fetchStub.restore();
    });

    const CDT_START = '2026-11-20T00:00:00Z';
    const CDT_END = '2026-11-30T23:59:59Z';
    // Served without a zone so each browser reads them in its own time zone.
    const CDT_START_LOCAL = '2026-11-20T00:00:00';
    const CDT_END_LOCAL = '2026-11-30T23:59:59';
    const CDT_LINK = '<p>Ends in <a href="https://www.adobe.com/promo">countdown-timer</a></p>';

    function makeProject(overrides = {}) {
        return {
            id: 'proj-cdt',
            path: '/content/dam/mas/promotions/proj-cdt',
            cdtStart: CDT_START,
            cdtEnd: CDT_END,
            defaultVariations: {},
            regionVariations: {},
            ...overrides,
        };
    }

    function makeCard(id, fields) {
        return {
            type: 'content-fragment',
            value: { id, path: `/content/dam/mas/sandbox/en_US/${id}`, fields },
        };
    }

    it('adds cdtStart/cdtEnd when the promo-scoped fragment renders a countdown-timer link', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-cdt',
                body: {
                    id: 'card-cdt',
                    path: '/content/dam/mas/sandbox/en_US/card-cdt',
                    fields: { osi: 'OSI-C', description: { mimeType: 'text/html', value: CDT_LINK } },
                    references: {},
                    referencesTree: [],
                },
            },
            [{ project: makeProject(), promoMap: { 'OSI-C': 'CODE' }, fragmentPaths: new Set(['card-cdt']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
        expect(result.body.cdtEnd).to.equal(CDT_END_LOCAL);
    });

    it('ignores fragments without a countdown-timer link', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-plain',
                body: {
                    id: 'card-plain',
                    path: '/content/dam/mas/sandbox/en_US/card-plain',
                    fields: { osi: 'OSI-C', description: '<p><a href="/other">other-link</a></p>' },
                    references: {},
                    referencesTree: [],
                },
            },
            [{ project: makeProject(), promoMap: { 'OSI-C': 'CODE' }, fragmentPaths: new Set(['card-plain']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.be.undefined;
        expect(result.body.cdtEnd).to.be.undefined;
    });

    it('ignores a fragment with no fields at all', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-empty',
                body: {
                    id: 'card-empty',
                    path: '/content/dam/mas/sandbox/en_US/card-empty',
                    references: {},
                    referencesTree: [],
                },
            },
            [{ project: makeProject(), promoMap: { '*': 'CODE' }, fragmentPaths: new Set(['card-empty']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.be.undefined;
    });

    it('ignores projects that carry no countdown dates', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-cdt',
                body: {
                    id: 'card-cdt',
                    path: '/content/dam/mas/sandbox/en_US/card-cdt',
                    fields: { osi: 'OSI-C', description: CDT_LINK },
                    references: {},
                    referencesTree: [],
                },
            },
            [
                {
                    project: makeProject({ cdtStart: null, cdtEnd: null }),
                    promoMap: { 'OSI-C': 'CODE' },
                    fragmentPaths: new Set(['card-cdt']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.be.undefined;
        expect(result.body.cdtEnd).to.be.undefined;
    });

    it('ignores a project that defines only one of the two dates', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-cdt',
                body: {
                    id: 'card-cdt',
                    path: '/content/dam/mas/sandbox/en_US/card-cdt',
                    fields: { osi: 'OSI-C', description: CDT_LINK },
                    references: {},
                    referencesTree: [],
                },
            },
            [
                {
                    project: makeProject({ cdtStart: null }),
                    promoMap: { 'OSI-C': 'CODE' },
                    fragmentPaths: new Set(['card-cdt']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.be.undefined;
        expect(result.body.cdtEnd).to.be.undefined;
    });

    it('takes the dates of the first card carrying the link in a collection', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'collection-cdt',
                body: {
                    id: 'collection-cdt',
                    path: '/content/dam/mas/sandbox/en_US/collection-cdt',
                    fields: { cards: ['card-1', 'card-2'], collections: [] },
                    references: {
                        // in a project, but no link
                        'card-1': makeCard('card-1', { osi: 'OSI-1', description: '<p>no timer</p>' }),
                        // first card with the link → wins
                        'card-2': makeCard('card-2', { osi: 'OSI-2', description: CDT_LINK }),
                    },
                    referencesTree: [
                        { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-2', referencesTree: [] },
                    ],
                },
            },
            [
                {
                    project: makeProject({ id: 'proj-1', cdtStart: '2026-01-01T00:00:00Z', cdtEnd: null }),
                    promoMap: { '*': 'CODE1' },
                    fragmentPaths: new Set(['card-1']),
                },
                {
                    project: makeProject({ id: 'proj-2' }),
                    promoMap: { '*': 'CODE2' },
                    fragmentPaths: new Set(['card-2']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
        expect(result.body.cdtEnd).to.equal(CDT_END_LOCAL);
    });

    it('stops at the first card carrying the link, even when it has no promo project', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'collection-cdt',
                body: {
                    id: 'collection-cdt',
                    path: '/content/dam/mas/sandbox/en_US/collection-cdt',
                    fields: { cards: ['card-1', 'card-2'], collections: [] },
                    references: {
                        // not in any project, even though it has the link
                        'card-1': makeCard('card-1', { osi: 'OSI-1', description: CDT_LINK }),
                        'card-2': makeCard('card-2', { osi: 'OSI-2', description: CDT_LINK }),
                    },
                    referencesTree: [
                        { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-2', referencesTree: [] },
                    ],
                },
            },
            [{ project: makeProject({ id: 'proj-2' }), promoMap: { '*': 'CODE2' }, fragmentPaths: new Set(['card-2']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.be.undefined;
        expect(result.body.cdtEnd).to.be.undefined;
    });

    it('stamps each timed card with its own promo project dates, nested collections included', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'collection-cdt',
                body: {
                    id: 'collection-cdt',
                    path: '/content/dam/mas/sandbox/en_US/collection-cdt',
                    fields: { cards: ['card-1', 'card-2', 'card-plain'], collections: ['sub'] },
                    references: {
                        'card-1': makeCard('card-1', { osi: 'OSI-1', description: CDT_LINK }),
                        'card-2': makeCard('card-2', { osi: 'OSI-2', description: CDT_LINK }),
                        'card-plain': makeCard('card-plain', { osi: 'OSI-P', description: '<p>no timer</p>' }),
                        sub: makeCard('sub', { cards: ['card-3', 'card-4'] }),
                        'card-3': makeCard('card-3', { osi: 'OSI-3', description: CDT_LINK }),
                        'card-4': makeCard('card-4', { osi: 'OSI-4', description: CDT_LINK }),
                    },
                    referencesTree: [
                        { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-2', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-plain', referencesTree: [] },
                        {
                            fieldName: 'collections',
                            identifier: 'sub',
                            referencesTree: [
                                { fieldName: 'cards', identifier: 'card-3', referencesTree: [] },
                                { fieldName: 'cards', identifier: 'card-4', referencesTree: [] },
                            ],
                        },
                    ],
                },
            },
            [
                {
                    project: makeProject({ id: 'proj-1', cdtStart: '2026-01-01T00:00:00Z', cdtEnd: '2026-01-10T00:00:00Z' }),
                    promoMap: { '*': 'CODE1' },
                    fragmentPaths: new Set(['card-1', 'card-plain']),
                },
                {
                    project: makeProject({ id: 'proj-2', cdtStart: '2026-02-01T00:00:00Z', cdtEnd: '2026-02-10T00:00:00Z' }),
                    promoMap: { '*': 'CODE2' },
                    fragmentPaths: new Set(['card-2']),
                },
                {
                    project: makeProject({ id: 'proj-3', cdtStart: '2026-03-01T00:00:00Z', cdtEnd: '2026-03-10T00:00:00Z' }),
                    promoMap: { '*': 'CODE3' },
                    fragmentPaths: new Set(['card-3']),
                },
                {
                    // lone start: no usable dates
                    project: makeProject({ id: 'proj-4', cdtEnd: null }),
                    promoMap: { '*': 'CODE4' },
                    fragmentPaths: new Set(['card-4']),
                },
            ],
        );
        const { body } = result;
        expect(result.status).to.equal(200);
        // root keeps the first timed card's dates
        expect(body.cdtStart).to.equal('2026-01-01T00:00:00');
        expect(body.cdtEnd).to.equal('2026-01-10T00:00:00');
        const dates = (id) => [body.references[id].value.cdtStart, body.references[id].value.cdtEnd];
        expect(dates('card-1')).to.deep.equal(['2026-01-01T00:00:00', '2026-01-10T00:00:00']);
        expect(dates('card-2')).to.deep.equal(['2026-02-01T00:00:00', '2026-02-10T00:00:00']);
        expect(dates('card-3')).to.deep.equal(['2026-03-01T00:00:00', '2026-03-10T00:00:00']);
        // no usable project dates, no sentinel, or a container without a sentinel: nothing stamped
        expect(dates('card-4')).to.deep.equal([undefined, undefined]);
        expect(dates('card-plain')).to.deep.equal([undefined, undefined]);
        expect(dates('sub')).to.deep.equal([undefined, undefined]);
    });

    it('does not stamp the root dates onto cards without a promo project', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'collection-cdt',
                body: {
                    id: 'collection-cdt',
                    path: '/content/dam/mas/sandbox/en_US/collection-cdt',
                    fields: { cards: ['card-1', 'card-2'], collections: [] },
                    references: {
                        'card-1': makeCard('card-1', { osi: 'OSI-1', description: CDT_LINK }),
                        'card-2': makeCard('card-2', { osi: 'OSI-2', description: CDT_LINK }),
                    },
                    referencesTree: [
                        { fieldName: 'cards', identifier: 'card-1', referencesTree: [] },
                        { fieldName: 'cards', identifier: 'card-2', referencesTree: [] },
                    ],
                },
            },
            [{ project: makeProject(), promoMap: { '*': 'CODE' }, fragmentPaths: new Set(['card-1']) }],
        );
        expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
        expect(result.body.references['card-1'].value.cdtStart).to.equal(CDT_START_LOCAL);
        expect(result.body.references['card-2'].value.cdtStart).to.be.undefined;
        expect(result.body.references['card-2'].value.cdtEnd).to.be.undefined;
    });

    it('takes the main body over its references', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'collection-cdt',
                body: {
                    id: 'collection-cdt',
                    path: '/content/dam/mas/sandbox/en_US/collection-cdt',
                    fields: { osi: 'OSI-R', description: CDT_LINK, cards: ['card-1'], collections: [] },
                    references: {
                        'card-1': makeCard('card-1', { osi: 'OSI-1', description: CDT_LINK }),
                    },
                    referencesTree: [{ fieldName: 'cards', identifier: 'card-1', referencesTree: [] }],
                },
            },
            [
                {
                    project: makeProject({ id: 'proj-root', cdtStart: '2026-01-01T00:00:00Z', cdtEnd: '2026-01-10T00:00:00Z' }),
                    promoMap: { '*': 'CODE-R' },
                    fragmentPaths: new Set(['collection-cdt']),
                },
                {
                    project: makeProject({ id: 'proj-1' }),
                    promoMap: { '*': 'CODE1' },
                    fragmentPaths: new Set(['card-1']),
                },
            ],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.equal('2026-01-01T00:00:00');
        expect(result.body.cdtEnd).to.equal('2026-01-10T00:00:00');
    });

    it('detects a countdown-timer link whose text is formatted', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-cdt',
                body: {
                    id: 'card-cdt',
                    path: '/content/dam/mas/sandbox/en_US/card-cdt',
                    fields: {
                        osi: 'OSI-C',
                        description: {
                            mimeType: 'text/html',
                            // Milo matches on textContent: inner formatting must not hide the link.
                            value: '<p>Ends in <a href="#"><strong>countdown-timer</strong></a></p>',
                        },
                    },
                    references: {},
                    referencesTree: [],
                },
            },
            [{ project: makeProject(), promoMap: { 'OSI-C': 'CODE' }, fragmentPaths: new Set(['card-cdt']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
        expect(result.body.cdtEnd).to.equal(CDT_END_LOCAL);
    });

    it('ignores a link whose text merely contains countdown-timer', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-cdt',
                body: {
                    id: 'card-cdt',
                    path: '/content/dam/mas/sandbox/en_US/card-cdt',
                    fields: {
                        osi: 'OSI-C',
                        description: '<p><a href="#">see the countdown-timer below</a></p>',
                    },
                    references: {},
                    referencesTree: [],
                },
            },
            [{ project: makeProject(), promoMap: { 'OSI-C': 'CODE' }, fragmentPaths: new Set(['card-cdt']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.be.undefined;
        expect(result.body.cdtEnd).to.be.undefined;
    });

    it('detects a countdown-timer link brought in by the mask fragment', async function () {
        const result = await processCountdownTimer(
            {
                ...FAKE_CONTEXT,
                fragmentPath: 'card-cdt',
                maskFragment: { id: 'mask-cdt', fields: { promoText: { mimeType: 'text/html', value: CDT_LINK } } },
                body: {
                    id: 'card-cdt',
                    path: '/content/dam/mas/sandbox/en_US/card-cdt',
                    model: { id: CARD_MODEL_ID },
                    fields: { osi: 'OSI-C', description: '<p>no timer</p>' },
                    references: {},
                    referencesTree: [],
                },
            },
            [{ project: makeProject(), promoMap: { 'OSI-C': 'CODE' }, fragmentPaths: new Set(['card-cdt']) }],
        );
        expect(result.status).to.equal(200);
        expect(result.body.cdtStart).to.equal(CDT_START_LOCAL);
        expect(result.body.cdtEnd).to.equal(CDT_END_LOCAL);
    });
});
