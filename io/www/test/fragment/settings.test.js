import { expect } from 'chai';
import sinon from 'sinon';
import { COLLECTION_MODEL_ID } from '../../src/fragment/utils/common.js';
import {
    transformer as settings,
    getSettings,
    collectSettingEntries,
    clearSettingsCache,
    applyCollectionSettings,
    parsePlaceholderRemap,
    applyPlaceholderRemaps,
    resolveSettingEntry,
    PLACEHOLDER_REMAP_SETTING,
} from '../../src/fragment/transformers/settings.js';
import SETTINGS_RESPONSE from './mocks/settings-sandbox.json' with { type: 'json' };
import { createResponse } from './mocks/MockFetch.js';
import { transformer as replace } from '../../src/fragment/transformers/replace.js';

const DEFAULT_SURFACE = 'sandbox';
const DEFAULT_LOCALE = 'fr_FR';

const settingsIndexUrl = (surface = DEFAULT_SURFACE) =>
    `https://odin.adobe.com/adobe/contentFragments/byPath?path=/content/dam/mas/${surface}/settings/index`;

const settingsContentUrl = (id) => `https://odin.adobe.com/adobe/contentFragments/${id}?references=all-hydrated`;

let fetchStub;

function mockSettingsFetch(
    surface = DEFAULT_SURFACE,
    settingsId = 'settings-id',
    referencesBody = { body: { references: {} } },
    stub = fetchStub,
) {
    stub.withArgs(settingsIndexUrl(surface)).returns(createResponse(200, { id: settingsId }));
    stub.withArgs(settingsContentUrl(settingsId)).returns(createResponse(200, referencesBody));
}

function createContext(overrides = {}) {
    return {
        surface: DEFAULT_SURFACE,
        locale: DEFAULT_LOCALE,
        networkConfig: { retries: 1, retryDelay: 1 },
        ...overrides,
    };
}
describe('settings', () => {
    describe('collectSettingEntries', () => {
        it('groups default & overrides', () => {
            const result = collectSettingEntries(SETTINGS_RESPONSE);
            expect(result.secureLabel.default).to.exist;
            expect(result.secureLabel.default.name).to.equal('secureLabel');
            expect(result.secureLabel.override).to.have.length(1);
            expect(result.secureLabel.override[0].locales).to.include('fr_FR');
        });

        it('groups a geo override that precedes the default', () => {
            const fragment = {
                references: {
                    ref1: {
                        value: {
                            fields: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: true,
                                geos: ['mas:pzn/country/KR'],
                            },
                        },
                    },
                    ref2: {
                        value: {
                            fields: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: false,
                            },
                        },
                    },
                },
            };
            const result = collectSettingEntries(fragment);
            expect(result.hideTrialCTAs.default).to.exist;
            expect(result.hideTrialCTAs.default.booleanValue).to.be.false;
            expect(result.hideTrialCTAs.override).to.have.length(1);
            expect(result.hideTrialCTAs.override[0].booleanValue).to.be.true;
            expect(result.hideTrialCTAs.override[0].geos).to.include('mas:pzn/country/KR');
        });

        it('groups a template-scoped entry as the default', () => {
            const fragment = {
                references: {
                    ref1: {
                        value: {
                            fields: {
                                name: 'displayPlanType',
                                valuetype: 'boolean',
                                booleanValue: true,
                                templates: ['plans'],
                            },
                        },
                    },
                },
            };
            const result = collectSettingEntries(fragment);
            expect(result.displayPlanType.default.templates).to.deep.equal(['plans']);
            expect(result.displayPlanType.override).to.be.empty;
        });

        for (const defaultPosition of ['first', 'last']) {
            const variants = ['ah-try-buy-widget', 'ah-promoted-plans', 'ccd-suggested', 'plans', 'mini'];
            const base = { name: 'displayPlanType', valuetype: 'boolean' };
            const entries = [
                { ...base, booleanValue: false, templates: [] },
                { ...base, booleanValue: true, templates: variants, locales: ['en_US', 'en_AU'] },
                { ...base, booleanValue: true, templates: ['product-pricing'] },
            ];
            const orderedEntries = defaultPosition === 'first' ? entries : entries.toReversed();
            const references = Object.fromEntries(orderedEntries.map((fields, index) => [index, { value: { fields } }]));

            for (const [variant, locale, expected, showPlanType] of [
                ...variants.map((variant) => [variant, 'en_US', true]),
                ['product-pricing', 'en_US', true],
                ['ah-try-buy-widget', 'de_DE', false],
                ['product-c2', 'en_US', false],
                ['ah-try-buy-widget', 'en_US', false, false],
                ['ah-try-buy-widget', 'de_DE', true, true],
            ]) {
                it(`resolves Plan Type ${expected} for ${variant}/${locale}, authored ${showPlanType ?? 'unset'}, default ${defaultPosition}`, async () => {
                    const grouped = collectSettingEntries({ references });
                    const result = await settings.process({
                        locale,
                        country: 'US',
                        body: { fields: { variant, showPlanType } },
                        promises: { settings: Promise.resolve(grouped) },
                    });
                    expect(result.body.settings?.displayPlanType).to.equal(expected);
                });
            }
        }

        it('uses the last unscoped entry as the default', () => {
            const fragment = {
                references: {
                    ref1: { value: { fields: { name: 'hideTrialCTAs', valuetype: 'boolean', booleanValue: false } } },
                    ref2: { value: { fields: { name: 'hideTrialCTAs', valuetype: 'boolean', booleanValue: true } } },
                },
            };
            const result = collectSettingEntries(fragment);
            expect(result.hideTrialCTAs.default.booleanValue).to.equal(true);
            expect(result.hideTrialCTAs.override).to.be.empty;
        });

        it('returns empty object when references is null', () => {
            expect(collectSettingEntries({})).to.deep.equal({});
            expect(collectSettingEntries({ references: null })).to.deep.equal({});
        });

        it('skips refs without value or name', () => {
            const fragment = {
                references: {
                    ref1: { value: {} },
                    ref2: { value: { fields: null } },
                    ref3: { value: { fields: { type: 'text' } } },
                },
            };
            expect(collectSettingEntries(fragment)).to.deep.equal({});
        });

        it('reads geos directly from geos field', () => {
            const fragment = {
                references: {
                    ref1: { value: { fields: { name: 'hideTrialCTAs', valuetype: 'boolean', booleanValue: false } } },
                    ref2: {
                        value: {
                            fields: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: true,
                                geos: ['mas:pzn/country/KR', 'mas:pzn/country/JP'],
                            },
                        },
                    },
                },
            };
            const result = collectSettingEntries(fragment);
            expect(result.hideTrialCTAs.override).to.have.length(1);
            expect(result.hideTrialCTAs.override[0].geos).to.deep.equal(['mas:pzn/country/KR', 'mas:pzn/country/JP']);
            expect(result.hideTrialCTAs.override[0].locales).to.deep.equal([]);
        });
    });

    describe('resolveSettingEntry', () => {
        const makeSetting = (overrides = []) => ({
            default: { name: 'hideTrialCTAs', valuetype: 'boolean', booleanValue: false, locales: [], geos: [] },
            override: overrides,
        });

        it('matches country override when country codes are uppercase', () => {
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    locales: [],
                    geos: ['mas:pzn/country/KR'],
                },
            ]);
            const entry = resolveSettingEntry({}, 'en_US', setting, 'KR');
            expect(entry.booleanValue).to.equal(true);
        });

        it('matches country override case-insensitively', () => {
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    locales: [],
                    geos: ['mas:pzn/country/kr'],
                },
            ]);
            const entry = resolveSettingEntry({}, 'en_US', setting, 'KR');
            expect(entry.booleanValue).to.equal(true);
        });

        it('returns default when country does not match', () => {
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    locales: [],
                    geos: ['mas:pzn/country/KR'],
                },
            ]);
            const entry = resolveSettingEntry({}, 'en_US', setting, 'JP');
            expect(entry.booleanValue).to.equal(false);
        });

        it('ignores override with no scope', () => {
            const setting = makeSetting([
                { name: 'hideTrialCTAs', valuetype: 'boolean', booleanValue: true, locales: [], geos: [] },
            ]);
            const entry = resolveSettingEntry({}, 'en_US', setting, undefined);
            expect(entry.booleanValue).to.equal(false);
        });

        it('matches template-only override when country is undefined', () => {
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    templates: ['plans'],
                    locales: [],
                    geos: [],
                },
            ]);
            const entry = resolveSettingEntry({ fields: { variant: 'plans' } }, 'en_US', setting, undefined);
            expect(entry.booleanValue).to.equal(true);
        });

        it('country-specific override wins over tag-only override when both match', () => {
            const fragment = { fields: { tags: ['catalog'] } };
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    locales: [],
                    geos: ['mas:pzn/country/KR'],
                    tags: [],
                },
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: false,
                    locales: [],
                    geos: [],
                    tags: ['catalog'],
                },
            ]);
            const entry = resolveSettingEntry(fragment, 'en_US', setting, 'KR');
            expect(entry.booleanValue).to.equal(true);
        });

        it('locale-specific override wins over tag-only override when both match', () => {
            const fragment = { fields: { tags: ['catalog'] } };
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    locales: ['fr_FR'],
                    geos: [],
                    tags: [],
                },
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: false,
                    locales: [],
                    geos: [],
                    tags: ['catalog'],
                },
            ]);
            const entry = resolveSettingEntry(fragment, 'fr_FR', setting, undefined);
            expect(entry.booleanValue).to.equal(true);
        });

        it('prefers geos over legacy locales when both are present', () => {
            const setting = makeSetting([
                {
                    name: 'hideTrialCTAs',
                    valuetype: 'boolean',
                    booleanValue: true,
                    locales: ['en_US'],
                    geos: ['mas:pzn/country/JP'],
                },
            ]);
            const entry = resolveSettingEntry({}, 'en_US', setting, 'KR');
            expect(entry.booleanValue).to.equal(false);
        });
    });

    describe('getSettings', () => {
        beforeEach(() => {
            fetchStub = sinon.stub(globalThis, 'fetch');
        });

        afterEach(() => {
            fetchStub.restore();
            clearSettingsCache();
        });

        it('returns context.settings when hasExternalSettings', async () => {
            const external = {
                secureLabel: {
                    default: { name: 'secureLabel', type: 'optional-text', booleanValue: true, textValue: '{{secure-label}}' },
                    override: [],
                },
            };
            const result = await getSettings(createContext({ hasExternalSettings: true, settings: external }));
            expect(result).to.equal(external);
            expect(fetchStub.called).to.be.false;
        });

        it('returns null without fetching when surface is undefined', async () => {
            const context = createContext();
            delete context.surface;
            const result = await getSettings(context);
            expect(result).to.be.null;
            expect(fetchStub.called).to.be.false;
        });

        it('returns null when settings index has no items', async () => {
            fetchStub.withArgs(settingsIndexUrl()).returns(createResponse(200, {}));
            const result = await getSettings(createContext());
            expect(result).to.be.null;
        });

        it('returns null when fetch references fails', async () => {
            fetchStub.withArgs(settingsIndexUrl()).returns(createResponse(200, { id: 'sid' }));
            fetchStub.withArgs(settingsContentUrl('sid')).returns(createResponse(500, null, 'Internal Server Error'));
            const result = await getSettings(createContext());
            expect(result).to.be.null;
        });

        it('degrades the response on a transient failure, but not when the surface has no settings', async () => {
            fetchStub.withArgs(settingsIndexUrl('none')).returns(createResponse(404, {}));
            fetchStub.withArgs(settingsIndexUrl()).returns(createResponse(200, { id: 'sid' }));
            fetchStub.withArgs(settingsContentUrl('sid')).returns(createResponse(429, null, 'Too Many Requests'));
            const missing = createContext({ surface: 'none', degraded: new Set() });
            expect(await getSettings(missing)).to.be.null;
            expect([...missing.degraded]).to.be.empty;
            const failing = createContext({ degraded: new Set() });
            expect(await getSettings(failing)).to.be.null;
            expect([...failing.degraded]).to.deep.equal(['settings']);
        });

        it('serves the expired settings on a transient failure', async () => {
            const clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
            try {
                mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', SETTINGS_RESPONSE);
                const settings = await getSettings(createContext());
                clock.tick(5 * 60 * 1000 + 1);
                fetchStub.withArgs(settingsContentUrl('settings-id')).returns(createResponse(503, null, 'Unavailable'));
                const context = createContext({ degraded: new Set() });
                expect(await getSettings(context)).to.deep.equal(settings);
                expect([...context.degraded]).to.be.empty;
            } finally {
                clock.restore();
            }
        });

        it('returns grouped settings on success', async () => {
            const referencesBody = {
                references: {
                    ref1: {
                        value: {
                            fields: {
                                name: 'secureLabel',
                                type: 'optional-text',
                                booleanValue: true,
                                textValue: '{{secure-label}}',
                            },
                        },
                    },
                },
            };
            mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', referencesBody);
            const result = await getSettings(createContext());
            expect(result).to.deep.equal({
                secureLabel: {
                    default: {
                        name: 'secureLabel',
                        type: 'optional-text',
                        booleanValue: true,
                        textValue: '{{secure-label}}',
                        locales: [],
                        geos: [],
                    },
                    override: [],
                },
            });
        });
    });

    describe('settings transformer init', () => {
        beforeEach(() => {
            fetchStub = sinon.stub(globalThis, 'fetch');
        });

        afterEach(() => {
            fetchStub.restore();
            clearSettingsCache();
        });

        it('returns null when surface is missing', async () => {
            fetchStub.withArgs(settingsIndexUrl(undefined)).returns(createResponse(200, { items: [] }));
            const context = createContext();
            delete context.surface;
            const result = await settings.init(context);
            expect(result).to.be.null;
        });

        it('returns null when fragment not found', async () => {
            fetchStub.withArgs(settingsIndexUrl()).returns(createResponse(200, { items: [] }));
            const result = await settings.init(createContext());
            expect(result).to.be.null;
        });

        it('returns null when fetch references fails', async () => {
            fetchStub.withArgs(settingsIndexUrl()).returns(createResponse(200, { id: 'sid' }));
            fetchStub.withArgs(settingsContentUrl('sid')).returns(createResponse(500, null, 'Internal Server Error'));
            const result = await settings.init(createContext());
            expect(result).to.be.null;
        });

        it('returns grouped settings on success', async () => {
            mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', SETTINGS_RESPONSE);
            const result = await settings.init(createContext());
            expect(result.secureLabel).to.exist;
            expect(result.secureLabel.default.name).to.equal('secureLabel');
            expect(result.secureLabel.default.booleanValue).to.be.false;
            expect(result.secureLabel.default.textValue).to.equal('{{secure-label}}');
            expect(result.secureLabel.override).to.have.length(1);
            expect(result.secureLabel.override[0].locales).to.include('fr_FR');
            expect(result.secureLabel.override[0].booleanValue).to.be.true;
            expect(result.displayPlanType).to.exist;
            expect(result.displayAnnual).to.exist;
        });
    });

    describe('settings caching', () => {
        const referencesBody = {
            references: {
                ref1: {
                    value: {
                        fields: {
                            name: 'secureLabel',
                            valuetype: 'boolean',
                            booleanValue: true,
                        },
                    },
                },
            },
        };

        beforeEach(() => {
            fetchStub = sinon.stub(globalThis, 'fetch');
        });

        afterEach(() => {
            fetchStub.restore();
            clearSettingsCache();
        });

        const contentFetchCalls = () => fetchStub.getCalls().filter((c) => c.args[0]?.includes('references=all-hydrated'));

        it('uses cached settings on second request (no extra content fetch)', async () => {
            clearSettingsCache();
            mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', referencesBody);

            const ctx1 = createContext();
            ctx1.promises = {};
            ctx1.promises.settings = settings.init(ctx1);
            await ctx1.promises.settings;

            const ctx2 = createContext();
            ctx2.promises = {};
            ctx2.promises.settings = settings.init(ctx2);
            await ctx2.promises.settings;

            expect(contentFetchCalls()).to.have.length(1);
        });

        it('caches settings with 200 and reuses within TTL', async () => {
            clearSettingsCache();
            mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', referencesBody);

            const result1 = await getSettings(createContext());
            expect(result1.secureLabel.default.booleanValue).to.be.true;
            expect(contentFetchCalls()).to.have.length(1);

            const result2 = await getSettings(createContext());
            expect(result2.secureLabel.default.booleanValue).to.be.true;
            expect(contentFetchCalls()).to.have.length(1);
        });

        it('clearSettingsCache() clears in-memory cache', async () => {
            clearSettingsCache();
            mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', referencesBody);
            await getSettings(createContext());
            expect(contentFetchCalls()).to.have.length(1);

            clearSettingsCache();
            await getSettings(createContext());
            expect(contentFetchCalls()).to.have.length(2);
        });

        it('different surface/locale use different cache entries', async () => {
            clearSettingsCache();
            const bodyA = {
                references: {
                    ref1: { value: { fields: { name: 'x', valuetype: 'text', textValue: 'A' } } },
                },
            };
            const bodyB = {
                references: {
                    ref1: { value: { fields: { name: 'x', valuetype: 'text', textValue: 'B' } } },
                },
            };
            mockSettingsFetch('surfaceA', 'id-a', bodyA);
            mockSettingsFetch('surfaceB', 'id-b', bodyB);

            const resultA = await getSettings(createContext({ surface: 'surfaceA', locale: 'en_US' }));
            const resultB = await getSettings(createContext({ surface: 'surfaceB', locale: 'fr_FR' }));
            expect(resultA.x.default.textValue).to.equal('A');
            expect(resultB.x.default.textValue).to.equal('B');
        });

        it('shares cache across locales for same surface (settings URL has no locale)', async () => {
            clearSettingsCache();
            const referencesBody = {
                references: {
                    ref1: {
                        value: { fields: { name: 'x', valuetype: 'text', textValue: 'shared' } },
                    },
                },
            };
            mockSettingsFetch(DEFAULT_SURFACE, 'settings-id', referencesBody);
            const contentCalls = () => fetchStub.getCalls().filter((c) => c.args[0]?.includes('references=all-hydrated'));

            await getSettings(createContext({ surface: DEFAULT_SURFACE, locale: 'en_US' }));
            await getSettings(createContext({ surface: DEFAULT_SURFACE, locale: 'fr_FR' }));
            expect(contentCalls()).to.have.length(1);
        });
    });

    describe('settings transformer process', () => {
        it('applies settings from context.promises.settings (grouped format)', async () => {
            const context = {
                locale: 'fr_FR',
                body: {
                    fields: { variant: 'plans' },
                },
                promises: {
                    settings: Promise.resolve({
                        secureLabel: {
                            default: {
                                name: 'secureLabel',
                                templates: ['plans', 'plans-students'],
                                locales: [],
                                tags: [],
                                valuetype: 'optional-text',
                                textValue: '{{secure-label}}',
                                richTextValue: { mimeType: 'text/html' },
                                booleanValue: true,
                            },
                            override: [],
                        },
                        checkoutWorkflow: {
                            default: {
                                name: 'checkoutWorkflow',
                                valuetype: 'text',
                                textValue: 'UCv3',
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.secureLabel).to.equal('{{secure-label}}');
            expect(result.body.settings.checkoutWorkflow).to.equal('UCv3');
        });

        it('always applies priceLiterals', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: {} },
                promises: { settings: Promise.resolve({}) },
            };
            const result = await settings.process(context);
            expect(result.body.priceLiterals).to.be.an('object');
            expect(result.body.priceLiterals.recurrenceLabel).to.equal('{{price-literal-recurrence-label}}');
            expect(result.body.priceLiterals.priceUnavailableLabel).to.equal('{{price-literal-price-unavailable-label}}');
        });

        it('supports cancellation policy without a global settings entry', async () => {
            const result = await settings.process({
                locale: 'en_US',
                dictionary: {
                    'price-literal-cancellation-policy-abm-teams-trial': 'Trial team terms',
                    'price-literal-cancellation-policy-m2m': 'Monthly terms',
                },
                body: { fields: { variant: 'plans', showCancellationPolicy: 'true', showPlanType: 'false' } },
            });
            expect(result.body.settings.displayCancellationPolicy).to.be.true;
            expect(result.body.fields.showPlanType).to.equal('false');
            expect(result.body.priceLiterals['cancellationPolicy-abm-teams-trial']).to.equal(
                '{{price-literal-cancellation-policy-abm-teams-trial}}',
            );
            expect(result.body.priceLiterals['cancellationPolicy-m2m']).to.equal('{{price-literal-cancellation-policy-m2m}}');
        });

        it('discovers authored cancellation policy keys without limiting plan types or suffixes', async () => {
            const policy =
                '<em>Cancellation terms</em><span class=\\"icon-button\\" data-tooltip=\\"Cancellation details\\"></span>';
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'plans', showCancellationPolicy: true } },
                promises: {
                    replace: Promise.resolve({
                        'price-literal-cancellation-policy-perpetual': policy,
                        'price-literal-cancellation-policy-p3y-enterprise-promotion': policy,
                        'unrelated-placeholder': 'Unrelated',
                    }),
                },
            };
            const result = await replace.process(await settings.process(context));
            const expected = policy.replaceAll('\\"', '"');
            expect(result.body.priceLiterals['cancellationPolicy-perpetual']).to.equal(expected);
            expect(result.body.priceLiterals['cancellationPolicy-p3y-enterprise-promotion']).to.equal(expected);
            expect(result.body.priceLiterals).to.not.have.property('unrelated-placeholder');
            expect(result.body.priceLiterals).to.not.have.property('cancellationPolicy-abm');
        });

        it('includes cancellation policy keys supplied by the preview dictionary', async () => {
            const result = await settings.process({
                locale: 'en_US',
                hasExternalDictionary: true,
                dictionary: { 'price-literal-cancellation-policy-p3y': 'Preview terms' },
                promises: { replace: Promise.resolve(null) },
                body: { fields: { showCancellationPolicy: true } },
            });
            expect(result.body.priceLiterals['cancellationPolicy-p3y']).to.equal('{{price-literal-cancellation-policy-p3y}}');
        });

        it('leaves cancellation policy disabled for existing cards', async () => {
            const result = await settings.process({ locale: 'en_US', body: { fields: { variant: 'plans' } } });
            expect(result.body.settings?.displayCancellationPolicy).to.not.equal(true);
            expect(result.body.priceLiterals).to.not.have.property('cancellationPolicy-abm');
        });

        for (const stringValues of [false, true]) {
            it(`resets cancellation policy after OFF -> ON -> OFF with ${stringValues ? 'string' : 'boolean'} values`, async () => {
                const context = { locale: 'en_US', body: { fields: { variant: 'mini-compare-chart' } } };
                for (const enabled of [false, true, false]) {
                    context.body.fields.showCancellationPolicy = stringValues ? String(enabled) : enabled;
                    await settings.process(context);
                }
                expect(context.body.settings.displayCancellationPolicy).to.be.false;
                expect(context.body.priceLiterals).to.not.have.property('cancellationPolicy-abm');
            });
        }

        it('preserves inherited cancellation policy when the authored setting is absent', async () => {
            const result = await settings.process({
                locale: 'en_US',
                dictionary: { 'price-literal-cancellation-policy-abm': 'Annual terms' },
                body: { fields: { variant: 'plans' }, settings: { displayCancellationPolicy: true } },
            });
            expect(result.body.settings.displayCancellationPolicy).to.be.true;
            expect(result.body.priceLiterals).to.have.property('cancellationPolicy-abm');
        });

        it('resolves cancellation policy independently for collection cards', async () => {
            const result = await settings.process({
                locale: 'en_US',
                dictionary: { 'price-literal-cancellation-policy-puf-teams': 'Prepaid team terms' },
                body: {
                    model: { id: COLLECTION_MODEL_ID },
                    references: {
                        enabled: { type: 'content-fragment', value: { fields: { showCancellationPolicy: true } } },
                        disabled: {
                            type: 'content-fragment',
                            value: { fields: { showCancellationPolicy: false }, settings: { displayCancellationPolicy: true } },
                        },
                    },
                },
            });
            const { enabled, disabled } = result.body.references;
            expect(enabled.value.settings.displayCancellationPolicy).to.be.true;
            expect(enabled.value.priceLiterals['cancellationPolicy-puf-teams']).to.equal(
                '{{price-literal-cancellation-policy-puf-teams}}',
            );
            expect(disabled.value.settings?.displayCancellationPolicy).to.not.equal(true);
        });

        it('applies settings to collection model references', async () => {
            const context = {
                locale: 'fr_FR',
                body: {
                    model: { id: COLLECTION_MODEL_ID },
                    references: {
                        ref1: {
                            type: 'content-fragment',
                            value: { fields: { variant: 'plans' } },
                        },
                    },
                },
                promises: {
                    settings: Promise.resolve({
                        secureLabel: {
                            default: {
                                name: 'secureLabel',
                                valuetype: 'optional-text',
                                booleanValue: true,
                                textValue: '{{secure-label}}',
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.references.ref1.value.settings.secureLabel).to.equal('{{secure-label}}');
            expect(result.body.placeholders).to.exist;
            expect(result.body.settings?.tagLabels).to.exist;
        });

        it('applies country override to child fragments in a collection body', async () => {
            const context = {
                locale: 'en_US',
                country: 'KR',
                body: {
                    model: { id: COLLECTION_MODEL_ID },
                    references: {
                        ref1: {
                            type: 'content-fragment',
                            value: { fields: { variant: 'plans' } },
                        },
                    },
                },
                promises: {
                    settings: Promise.resolve({
                        hideTrialCTAs: {
                            default: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: false,
                            },
                            override: [
                                {
                                    name: 'hideTrialCTAs',
                                    valuetype: 'boolean',
                                    booleanValue: true,
                                    geos: ['mas:pzn/country/KR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.references.ref1.value.settings.hideTrialCTAs).to.be.true;
        });

        it('applyCollectionSettings uses empty tagLabels when Object.fromEntries is falsy', function () {
            const fromEntriesStub = sinon.stub(Object, 'fromEntries').returns(null);
            const context = {
                body: {
                    references: null,
                },
                dictionary: {},
            };
            try {
                applyCollectionSettings(context, 'fr_FR', {});
                expect(context.body.settings.tagLabels).to.deep.equal({});
            } finally {
                fromEntriesStub.restore();
            }
        });

        it('derives tagLabels from each namespace and leaf in tagFilters, skipping malformed tags', function () {
            const context = {
                body: {
                    references: null,
                    fields: {
                        tagFilters: [
                            'mas:market_segments/edu',
                            'mas:market_segments/com',
                            'mas:types/desktop',
                            'mas:malformed',
                        ],
                    },
                },
                dictionary: {},
            };
            applyCollectionSettings(context, 'fr_FR', {});
            expect(context.body.settings.tagLabels).to.deep.equal({
                market_segments: '{{coll-tag-filter-marketsegments}}',
                edu: '{{coll-tag-filter-edu}}',
                com: '{{coll-tag-filter-com}}',
                types: '{{coll-tag-filter-types}}',
                desktop: '{{coll-tag-filter-desktop}}',
            });
        });

        it('skips null entry (no default and no override)', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: {} },
                promises: {
                    settings: Promise.resolve({
                        optional: { default: null, override: [] },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings).to.be.undefined;
        });

        it('falls back to default quantitySelect when enabled in card fragment', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'plans', tags: [] } },
                promises: {
                    settings: Promise.resolve({
                        addon: {
                            default: {
                                name: 'quantitySelect',
                                templates: ['plans'],
                                locales: [],
                                tags: [],
                                valuetype: 'optional-text',
                                textValue:
                                    '<merch-quantity-select title="Select quantity" min="2" default-value="3" max="10" step="1"></merch-quantity-select>',
                                booleanValue: true,
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.quantitySelect).to.equal(
                '<merch-quantity-select title="Select quantity" min="2" default-value="3" max="10" step="1"></merch-quantity-select>',
            );
        });

        it('falls back to default additionalModalTriggers when enabled in card fragment', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'plans', tags: [] } },
                promises: {
                    settings: Promise.resolve({
                        addon: {
                            default: {
                                name: 'additionalModalTriggers',
                                templates: ['plans'],
                                locales: [],
                                tags: [],
                                valuetype: 'boolean',
                                booleanValue: true,
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.additionalModalTriggers).to.be.true;
        });

        it('publishes and resolves full-sentence countdown copy for Plans, Pro and collections', async () => {
            const copy = 'Fin dans <day>{n} jour|{n} jours</day>';
            for (const body of [
                { fields: { variant: 'pro' } },
                { fields: { variant: 'bizpro' } },
                { fields: { variant: 'plans-students' } },
                { model: { id: COLLECTION_MODEL_ID }, fields: {} },
            ]) {
                const context = {
                    locale: 'fr_FR',
                    body,
                    promises: {
                        settings: Promise.resolve({}),
                        replace: Promise.resolve({ 'countdown-timer-text': copy }),
                    },
                };
                await settings.process(context);
                expect(context.body.placeholders.countdownTimerText).to.equal('{{countdown-timer-text}}');
                const resolved = await replace.process(context);
                expect(resolved.body.placeholders.countdownTimerText).to.equal(copy);
            }
        });

        it('publishes and resolves countdown copy on Plans and Pro cards referenced by a collection', async () => {
            const copy = 'Fin dans <day>{n} jour|{n} jours</day>';
            const ref = (variant) => ({ type: 'content-fragment', value: { fields: { variant } } });
            const context = {
                locale: 'fr_FR',
                body: {
                    model: { id: COLLECTION_MODEL_ID },
                    fields: {},
                    references: { plans: ref('plans'), pro: ref('pro'), mini: ref('mini'), missing: null },
                },
                promises: {
                    settings: Promise.resolve({}),
                    replace: Promise.resolve({ 'countdown-timer-text': copy }),
                },
            };
            const { references } = (await replace.process(await settings.process(context))).body;
            expect(references.plans.value.placeholders.countdownTimerText).to.equal(copy);
            expect(references.pro.value.placeholders.countdownTimerText).to.equal(copy);
            expect(references.mini.value.placeholders).to.be.undefined;
        });

        it('publishes and resolves the license label for Pro cards and Pro cards in a collection', async () => {
            const dictionary = { 'license-label': 'Lizenz', 'licenses-label': 'Lizenzen' };
            const ref = (variant) => ({ type: 'content-fragment', value: { fields: { variant } } });
            for (const body of [
                { fields: { variant: 'pro' } },
                { fields: { variant: 'bizpro' } },
                {
                    model: { id: COLLECTION_MODEL_ID },
                    fields: {},
                    references: { pro: ref('pro'), mini: ref('mini') },
                },
            ]) {
                const context = {
                    locale: 'de_DE',
                    body,
                    promises: { settings: Promise.resolve({}), replace: Promise.resolve(dictionary) },
                };
                const { body: resolved } = await replace.process(await settings.process(context));
                const card = resolved.references?.pro.value ?? resolved;
                expect(card.placeholders.licenseLabel).to.equal('Lizenz|Lizenzen');
                expect(resolved.references?.mini.value.placeholders).to.be.undefined;
            }
        });

        it('does not publish the license label for other variants', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'plans' } },
                promises: { settings: Promise.resolve({}) },
            };
            const result = await settings.process(context);
            expect(result.body.placeholders.licenseLabel).to.be.undefined;
        });

        it('does not publish countdown copy for other variants', async () => {
            const context = { locale: 'en_US', body: { fields: { variant: 'mini' } } };
            await settings.process(context);
            expect(context.body.placeholders).to.be.undefined;
        });

        it('publishes edu whats-included placeholders for pro/edu cards', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'pro', size: 'edu' } },
                promises: { settings: Promise.resolve({}) },
            };
            const result = await settings.process(context);
            expect(result.body.placeholders.whatsIncludedLabel).to.equal('{{whats-included}}');
            expect(result.body.placeholders.eduDisclaimer).to.equal('{{edu-disclaimer}}');
        });

        it('omits the edu disclaimer placeholder when hideEduDisclaimer setting is on', async () => {
            const context = {
                locale: 'en_US',
                body: {
                    fields: { variant: 'pro', size: 'edu' },
                    settings: { hideEduDisclaimer: true },
                },
                promises: { settings: Promise.resolve({}) },
            };
            const result = await settings.process(context);
            expect(result.body.placeholders.whatsIncludedLabel).to.equal('{{whats-included}}');
            expect(result.body.placeholders.eduDisclaimer).to.be.undefined;
        });

        it('does not add edu whats-included placeholders for non-edu pro cards', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'pro', size: 'wide' } },
                promises: { settings: Promise.resolve({}) },
            };
            const result = await settings.process(context);
            expect(result.body.placeholders.whatsIncludedLabel).to.be.undefined;
            expect(result.body.placeholders.eduDisclaimer).to.be.undefined;
        });

        describe('edu placeholders in collections', () => {
            const ref = (fields, cardSettings) => ({
                type: 'content-fragment',
                value: { fields, ...(cardSettings && { settings: cardSettings }) },
            });
            const run = async (body) => {
                const context = { locale: 'en_US', body, promises: { settings: Promise.resolve({}) } };
                return (await settings.process(context)).body;
            };

            it('gives a pro/edu card reference whatsIncludedLabel and eduDisclaimer', async () => {
                const body = await run({
                    model: { id: COLLECTION_MODEL_ID },
                    fields: {},
                    references: {
                        edu: ref({ variant: 'pro', size: 'edu' }),
                        wide: ref({ variant: 'pro', size: 'wide' }),
                        mini: ref({ variant: 'mini' }),
                    },
                });
                const { edu, wide, mini } = body.references;
                expect(edu.value.placeholders.whatsIncludedLabel).to.equal('{{whats-included}}');
                expect(edu.value.placeholders.eduDisclaimer).to.equal('{{edu-disclaimer}}');
                expect(body.placeholders.whatsIncludedLabel).to.equal('{{whats-included}}');
                expect(body.placeholders.eduDisclaimer).to.equal('{{edu-disclaimer}}');
                expect(wide.value.placeholders.whatsIncludedLabel).to.be.undefined;
                expect(wide.value.placeholders.eduDisclaimer).to.be.undefined;
                expect(wide.value.placeholders.whatsIncludedToggleLabel).to.equal('{{see-whats-included}}');
                expect(mini.value.placeholders).to.be.undefined;
            });

            it('adds no edu placeholders to a collection without an edu card', async () => {
                const body = await run({
                    model: { id: COLLECTION_MODEL_ID },
                    fields: {},
                    references: {
                        pro: ref({ variant: 'pro', size: 'wide' }),
                        plans: ref({ variant: 'plans' }),
                    },
                });
                for (const target of [body, body.references.pro.value, body.references.plans.value]) {
                    expect(target.placeholders.whatsIncludedLabel).to.be.undefined;
                    expect(target.placeholders.eduDisclaimer).to.be.undefined;
                }
                expect(body.placeholders.countdownTimerText).to.equal('{{countdown-timer-text}}');
                expect(body.references.pro.value.placeholders.licenseLabel).to.exist;
            });

            it('omits eduDisclaimer when hideEduDisclaimer is on for the card or the collection', async () => {
                const eduFields = { variant: 'pro', size: 'edu' };
                const onCard = await run({
                    model: { id: COLLECTION_MODEL_ID },
                    fields: {},
                    references: { edu: ref(eduFields, { hideEduDisclaimer: true }) },
                });
                const onCollection = await run({
                    model: { id: COLLECTION_MODEL_ID },
                    fields: {},
                    settings: { hideEduDisclaimer: true },
                    references: { edu: ref(eduFields) },
                });
                for (const body of [onCard, onCollection]) {
                    const { placeholders } = body.references.edu.value;
                    expect(placeholders.whatsIncludedLabel).to.equal('{{whats-included}}');
                    expect(placeholders.eduDisclaimer).to.be.undefined;
                }
            });
        });

        it('publishes the whats-included toggle placeholder for pro cards only', async () => {
            const run = async (variant) => {
                const context = {
                    locale: 'en_US',
                    body: { fields: { variant, size: 'wide' } },
                    promises: { settings: Promise.resolve({}) },
                };
                return (await settings.process(context)).body.placeholders?.whatsIncludedToggleLabel;
            };
            expect(await run('pro')).to.equal('{{see-whats-included}}');
            expect(await run('mini')).to.be.undefined;
        });

        it('handles missing body', async () => {
            const context = { locale: 'en_US', promises: { settings: Promise.resolve({}) } };
            const result = await settings.process(context);
            expect(result.settings).to.be.undefined;
        });

        it('handles missing context.promises.settings', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: {} },
            };
            const result = await settings.process(context);
            expect(result).to.deep.equal(context);
        });

        it('falls back to default addon when override tags do not match fragment tags', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'plans', tags: [] } },
                promises: {
                    settings: Promise.resolve({
                        addon: {
                            default: {
                                name: 'addon',
                                templates: ['plans'],
                                locales: [],
                                tags: [],
                                valuetype: 'optional-text',
                                textValue: '{{addon-stock-ai-studio-trial}}',
                                booleanValue: true,
                            },
                            override: [
                                {
                                    name: 'addon',
                                    templates: ['plans'],
                                    locales: [],
                                    tags: ['mas:product_code/ffpo', 'mas:product_code/arch'],
                                    valuetype: 'optional-text',
                                    textValue: '{{addon-stock-ai-studio-trial}}',
                                    booleanValue: false,
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.addon).to.equal('{{addon-stock-ai-studio-trial}}');
        });

        it('handles override without tags field when scoring tag matches', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: { variant: 'plans', tags: ['premium'] } },
                promises: {
                    settings: Promise.resolve({
                        badgeLabel: {
                            default: {
                                name: 'badgeLabel',
                                valuetype: 'text',
                                textValue: 'Default badge',
                            },
                            override: [
                                {
                                    name: 'badgeLabel',
                                    valuetype: 'text',
                                    textValue: 'Locale-only badge',
                                    locales: ['fr_FR'],
                                },
                                {
                                    name: 'badgeLabel',
                                    valuetype: 'text',
                                    textValue: 'Premium badge',
                                    locales: ['fr_FR'],
                                    tags: ['premium'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.badgeLabel).to.equal('Premium badge');
        });

        it('picks override with most tag matches when multiple overrides match locale', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: { variant: 'plans', tags: ['premium', 'b2b'] } },
                promises: {
                    settings: Promise.resolve({
                        badgeLabel: {
                            default: {
                                name: 'badgeLabel',
                                valuetype: 'text',
                                textValue: 'Default badge',
                            },
                            override: [
                                {
                                    name: 'badgeLabel',
                                    valuetype: 'text',
                                    textValue: 'Premium badge',
                                    locales: ['fr_FR'],
                                    tags: ['premium'],
                                },
                                {
                                    name: 'badgeLabel',
                                    valuetype: 'text',
                                    textValue: 'Premium B2B badge',
                                    locales: ['fr_FR'],
                                    tags: ['premium', 'b2b'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.badgeLabel).to.equal('Premium B2B badge');
        });

        it('uses single matching override when exactly one override matches locale', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: { variant: 'plans' } },
                promises: {
                    settings: Promise.resolve({
                        checkoutWorkflow: {
                            default: {
                                name: 'checkoutWorkflow',
                                valuetype: 'text',
                                templates: ['plans', 'other-variant'],
                                textValue: 'UCv3',
                            },
                            override: [
                                {
                                    name: 'checkoutWorkflow',
                                    valuetype: 'text',
                                    textValue: 'UCv3-FR',
                                    locales: ['fr_FR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings).to.exist;
            expect(result.body.settings.checkoutWorkflow).to.exist;
            expect(result.body.settings.checkoutWorkflow).to.equal('UCv3-FR');
        });

        it('applies secureLabel locale override when fragment locale matches', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: { variant: 'plans' } },
                promises: {
                    settings: Promise.resolve({
                        secureLabel: {
                            default: {
                                name: 'secureLabel',
                                valuetype: 'optional-text',
                                templates: ['plans', 'plans-students'],
                                booleanValue: false,
                                textValue: '{{secure-label}}',
                            },
                            override: [
                                {
                                    name: 'secureLabel',
                                    valuetype: 'optional-text',
                                    booleanValue: true,
                                    textValue: '{{secure-label-fr}}',
                                    locales: ['fr_FR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.secureLabel).to.equal('{{secure-label-fr}}');
        });

        it('does not apply settings when template is not in settings', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: { variant: 'weird-plans' } },
                promises: {
                    settings: Promise.resolve({
                        checkoutWorkflow: {
                            default: {
                                name: 'checkoutWorkflow',
                                valuetype: 'text',
                                templates: ['plans', 'other-variant'],
                                textValue: 'UCv3',
                            },
                            override: [
                                {
                                    name: 'checkoutWorkflow',
                                    valuetype: 'text',
                                    textValue: 'UCv3-FR',
                                    locales: ['fr_FR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result).to.deep.equal(context);
        });

        it('applies setting when templates are not configured (no template filter)', async () => {
            const context = {
                locale: 'fr_FR',
                body: { fields: { variant: 'any-variant' } },
                promises: {
                    settings: Promise.resolve({
                        checkoutWorkflow: {
                            default: {
                                name: 'checkoutWorkflow',
                                valuetype: 'text',
                                textValue: 'UCv3',
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings).to.exist;
            expect(result.body.settings.checkoutWorkflow).to.equal('UCv3');
        });

        it('applies hideTrialCTAs country override when context country matches', async () => {
            const context = {
                locale: 'en_US',
                country: 'KR',
                body: { fields: { variant: 'plans' } },
                promises: {
                    settings: Promise.resolve({
                        hideTrialCTAs: {
                            default: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: false,
                            },
                            override: [
                                {
                                    name: 'hideTrialCTAs',
                                    valuetype: 'boolean',
                                    booleanValue: true,
                                    geos: ['mas:pzn/country/KR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.hideTrialCTAs).to.be.true;
        });

        it('uses default when country does not match override', async () => {
            const context = {
                locale: 'en_US',
                country: 'US',
                body: { fields: { variant: 'plans' } },
                promises: {
                    settings: Promise.resolve({
                        hideTrialCTAs: {
                            default: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: false,
                            },
                            override: [
                                {
                                    name: 'hideTrialCTAs',
                                    valuetype: 'boolean',
                                    booleanValue: true,
                                    geos: ['mas:pzn/country/KR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.hideTrialCTAs).to.be.false;
        });

        it('prefers region-locale geo override over country override when both match', async () => {
            const context = {
                locale: 'en_US',
                country: 'KR',
                body: { fields: { variant: 'plans' } },
                promises: {
                    settings: Promise.resolve({
                        hideTrialCTAs: {
                            default: {
                                name: 'hideTrialCTAs',
                                valuetype: 'boolean',
                                booleanValue: false,
                            },
                            override: [
                                {
                                    name: 'hideTrialCTAs',
                                    valuetype: 'boolean',
                                    booleanValue: false,
                                    geos: ['mas:locale/US/en_US'],
                                },
                                {
                                    name: 'hideTrialCTAs',
                                    valuetype: 'boolean',
                                    booleanValue: true,
                                    geos: ['mas:pzn/country/KR'],
                                },
                            ],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.hideTrialCTAs).to.be.false;
        });

        it('applies setting when templates is empty array (no template filter)', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: { variant: 'plans' } },
                promises: {
                    settings: Promise.resolve({
                        secureLabel: {
                            default: {
                                name: 'secureLabel',
                                valuetype: 'optional-text',
                                templates: [],
                                booleanValue: true,
                                textValue: '{{secure-label}}',
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings).to.exist;
            expect(result.body.settings.secureLabel).to.equal('{{secure-label}}');
        });

        it('applies richText setting from richTextValue', async () => {
            const richText = { mimeType: 'text/html', html: '<p>Trust badge copy</p>' };
            const context = {
                locale: 'en_US',
                body: { fields: {} },
                promises: {
                    settings: Promise.resolve({
                        trustCopy: {
                            default: {
                                name: 'trustCopy',
                                valuetype: 'richText',
                                richTextValue: richText,
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.trustCopy).to.deep.equal(richText);
        });

        it('applies entry with no type using booleanValue (default branch)', async () => {
            const context = {
                locale: 'en_US',
                body: { fields: {} },
                promises: {
                    settings: Promise.resolve({
                        legacyFlag: {
                            default: {
                                name: 'legacyFlag',
                                booleanValue: true,
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.legacyFlag).to.be.true;
        });

        it('uses perUnitLabel from fragment fields when present', async () => {
            const customPerUnitLabel = '/per-unit-custom';
            const context = {
                locale: 'en_US',
                body: {
                    fields: { perUnitLabel: customPerUnitLabel, variant: 'plans' },
                },
                promises: {
                    settings: Promise.resolve({
                        secureLabel: {
                            default: {
                                name: 'secureLabel',
                                booleanValue: false,
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.priceLiterals).to.exist;
            expect(result.body.priceLiterals.perUnitLabel).to.equal(customPerUnitLabel);
        });

        it('uses displayPlanType (showPlanType) from fragment settings when present', async () => {
            const context = {
                locale: 'fr_FR',
                body: {
                    fields: { variant: 'plans', showPlanType: false },
                },
                promises: {
                    settings: Promise.resolve({
                        displayPlanType: {
                            default: {
                                name: 'displayPlanType',
                                valuetype: 'boolean',
                                booleanValue: true,
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.displayPlanType).to.be.false;
        });

        it('returns empty string for optional-text when fragment sets secureLabel to false', async () => {
            const context = {
                locale: 'en_US',
                body: {
                    fields: { variant: 'plans', showSecureLabel: false },
                },
                promises: {
                    settings: Promise.resolve({
                        secureLabel: {
                            default: {
                                name: 'secureLabel',
                                valuetype: 'optional-text',
                                templates: ['plans'],
                                booleanValue: true,
                                textValue: '{{secure-label}}',
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.secureLabel).to.equal('');
        });

        it('uses fragment value for text-type setting when fragment provides one', async () => {
            const context = {
                locale: 'en_US',
                body: {
                    fields: { customLabel: 'fragment-override' },
                },
                promises: {
                    settings: Promise.resolve({
                        customLabel: {
                            default: {
                                name: 'customLabel',
                                valuetype: 'text',
                                textValue: '{{default-label}}',
                            },
                            override: [],
                        },
                    }),
                },
            };
            const result = await settings.process(context);
            expect(result.body.settings.customLabel).to.equal('fragment-override');
        });

        describe('booleanValue from entry or fragment.fields (true, false, "true", "false")', () => {
            it('normalizes entry booleanValue string "true" to boolean true for boolean type', async () => {
                const context = {
                    locale: 'en_US',
                    body: { fields: {} },
                    promises: {
                        settings: Promise.resolve({
                            displayAnnual: {
                                default: {
                                    name: 'displayAnnual',
                                    valuetype: 'boolean',
                                    booleanValue: 'true',
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.displayAnnual).to.equal(true);
            });

            it('normalizes entry booleanValue string "false" to boolean false for boolean type', async () => {
                const context = {
                    locale: 'en_US',
                    body: { fields: {} },
                    promises: {
                        settings: Promise.resolve({
                            displayAnnual: {
                                default: {
                                    name: 'displayAnnual',
                                    valuetype: 'boolean',
                                    booleanValue: 'false',
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.displayAnnual).to.equal(false);
            });

            it('normalizes fragment.fields boolean string "true" for boolean type (e.g. showPlanType)', async () => {
                const context = {
                    locale: 'en_US',
                    body: {
                        fields: { variant: 'plans', showPlanType: 'true' },
                    },
                    promises: {
                        settings: Promise.resolve({
                            displayPlanType: {
                                default: {
                                    name: 'displayPlanType',
                                    valuetype: 'boolean',
                                    booleanValue: false,
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.displayPlanType).to.equal(true);
            });

            it('normalizes fragment.fields boolean string "false" for boolean type (e.g. showPlanType)', async () => {
                const context = {
                    locale: 'en_US',
                    body: {
                        fields: { variant: 'plans', showPlanType: 'false' },
                    },
                    promises: {
                        settings: Promise.resolve({
                            displayPlanType: {
                                default: {
                                    name: 'displayPlanType',
                                    valuetype: 'boolean',
                                    booleanValue: true,
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.displayPlanType).to.equal(false);
            });

            it('optional-text returns empty string when entry booleanValue is string "false"', async () => {
                const context = {
                    locale: 'en_US',
                    body: { fields: { variant: 'plans' } },
                    promises: {
                        settings: Promise.resolve({
                            secureLabel: {
                                default: {
                                    name: 'secureLabel',
                                    valuetype: 'optional-text',
                                    booleanValue: 'false',
                                    textValue: '{{secure-label}}',
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.secureLabel).to.equal('');
            });

            it('optional-text returns textValue when entry booleanValue is string "true"', async () => {
                const context = {
                    locale: 'en_US',
                    body: { fields: { variant: 'plans' } },
                    promises: {
                        settings: Promise.resolve({
                            secureLabel: {
                                default: {
                                    name: 'secureLabel',
                                    valuetype: 'optional-text',
                                    booleanValue: 'true',
                                    textValue: '{{secure-label}}',
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.secureLabel).to.equal('{{secure-label}}');
            });

            it('optional-text returns empty string when fragment.fields showSecureLabel is string "false"', async () => {
                const context = {
                    locale: 'en_US',
                    body: {
                        fields: { variant: 'plans', showSecureLabel: 'false' },
                    },
                    promises: {
                        settings: Promise.resolve({
                            secureLabel: {
                                default: {
                                    name: 'secureLabel',
                                    valuetype: 'optional-text',
                                    booleanValue: true,
                                    textValue: '{{secure-label}}',
                                },
                                override: [],
                            },
                        }),
                    },
                };
                const result = await settings.process(context);
                expect(result.body.settings.secureLabel).to.equal('');
            });
        });
    });

    describe('placeholder remap', () => {
        const teamRemap = () => ({
            [PLACEHOLDER_REMAP_SETTING]: {
                default: { name: PLACEHOLDER_REMAP_SETTING, valuetype: 'text', textValue: '' },
                override: [
                    {
                        name: PLACEHOLDER_REMAP_SETTING,
                        valuetype: 'text',
                        textValue: 'annual-billed-monthly:annual-billed-monthly-teams',
                        locales: ['en_IL', 'he_IL'],
                        tags: ['mas:customer_segment/team'],
                    },
                ],
            },
        });

        describe('parsePlaceholderRemap', () => {
            it('parses a single from:to pair', () => {
                expect(parsePlaceholderRemap('annual-billed-monthly:annual-billed-monthly-teams')).to.deep.equal({
                    'annual-billed-monthly': 'annual-billed-monthly-teams',
                });
            });

            it('parses multiple newline-separated pairs', () => {
                expect(parsePlaceholderRemap('a:b\nc:d')).to.deep.equal({ a: 'b', c: 'd' });
            });

            it('trims whitespace around keys and values', () => {
                expect(parsePlaceholderRemap(' a : b \n c : d ')).to.deep.equal({ a: 'b', c: 'd' });
            });

            it('returns empty object for a blank string', () => {
                expect(parsePlaceholderRemap('')).to.deep.equal({});
            });

            it('returns empty object for undefined input', () => {
                expect(parsePlaceholderRemap(undefined)).to.deep.equal({});
            });

            it('ignores malformed lines (missing side or no colon)', () => {
                expect(parsePlaceholderRemap('no-colon\n:only\nfrom:\nvalid:ok')).to.deep.equal({ valid: 'ok' });
            });
        });

        describe('applyPlaceholderRemaps', () => {
            it('rewrites a matching placeholder in a field value', () => {
                const fragment = { fields: { callout: '{{annual-billed-monthly}}<p>terms</p>' } };
                applyPlaceholderRemaps(fragment, { 'annual-billed-monthly': 'annual-billed-monthly-teams' });
                expect(fragment.fields.callout).to.equal('{{annual-billed-monthly-teams}}<p>terms</p>');
            });

            it('matches placeholders with surrounding whitespace', () => {
                const fragment = { fields: { callout: '{{ annual-billed-monthly }}' } };
                applyPlaceholderRemaps(fragment, { 'annual-billed-monthly': 'annual-billed-monthly-teams' });
                expect(fragment.fields.callout).to.equal('{{annual-billed-monthly-teams}}');
            });

            it('leaves non-matching placeholders untouched', () => {
                const fragment = { fields: { callout: '{{annual-billed-monthly-teams}} {{other}}' } };
                applyPlaceholderRemaps(fragment, { 'annual-billed-monthly': 'annual-billed-monthly-teams' });
                expect(fragment.fields.callout).to.equal('{{annual-billed-monthly-teams}} {{other}}');
            });

            it('is a no-op when fragment has no fields', () => {
                const fragment = { id: 'x' };
                applyPlaceholderRemaps(fragment, { 'annual-billed-monthly': 'annual-billed-monthly-teams' });
                expect(fragment).to.deep.equal({ id: 'x' });
            });

            it('is a no-op when the remap map is empty', () => {
                const fragment = { fields: { callout: '{{annual-billed-monthly}}' } };
                applyPlaceholderRemaps(fragment, {});
                expect(fragment.fields.callout).to.equal('{{annual-billed-monthly}}');
            });

            it('does not chain rules across a single pass', () => {
                const fragment = { fields: { callout: '{{a}} {{b}}' } };
                applyPlaceholderRemaps(fragment, { a: 'b', b: 'c' });
                expect(fragment.fields.callout).to.equal('{{b}} {{c}}');
            });

            it('treats replacement special patterns in the target as literal', () => {
                const fragment = { fields: { callout: '{{x}}' } };
                applyPlaceholderRemaps(fragment, { x: 'a$&b' });
                expect(fragment.fields.callout).to.equal('{{a$&b}}');
            });

            it('logs and leaves fields unchanged when the rewrite produces invalid JSON', () => {
                const logStub = sinon.stub(console, 'log');
                const fragment = { id: 'f1', fields: { callout: '{{x}}' } };
                applyPlaceholderRemaps(fragment, { x: 'a"b' }, { debugLogs: false });
                logStub.restore();
                expect(fragment.fields.callout).to.equal('{{x}}');
                expect(logStub.calledOnce).to.be.true;
            });
        });

        describe('applySettings integration', () => {
            it('rewrites the field for an IL team fragment and does not emit the remap as a setting', async () => {
                const context = {
                    locale: 'en_IL',
                    body: {
                        fields: { variant: 'plans', tags: ['mas:customer_segment/team'], callout: '{{annual-billed-monthly}}' },
                    },
                    promises: { settings: Promise.resolve(teamRemap()) },
                };
                const result = await settings.process(context);
                expect(result.body.fields.callout).to.equal('{{annual-billed-monthly-teams}}');
                expect(result.body.settings?.[PLACEHOLDER_REMAP_SETTING]).to.be.undefined;
            });

            it('leaves the field unchanged for a non-team fragment (empty default applies)', async () => {
                const context = {
                    locale: 'en_IL',
                    body: { fields: { variant: 'plans', tags: [], callout: '{{annual-billed-monthly}}' } },
                    promises: { settings: Promise.resolve(teamRemap()) },
                };
                const result = await settings.process(context);
                expect(result.body.fields.callout).to.equal('{{annual-billed-monthly}}');
            });

            it('remaps content-fragment references in a collection body', async () => {
                const context = {
                    locale: 'en_IL',
                    body: {
                        model: { id: COLLECTION_MODEL_ID },
                        references: {
                            ref1: {
                                type: 'content-fragment',
                                value: {
                                    fields: {
                                        variant: 'plans',
                                        tags: ['mas:customer_segment/team'],
                                        callout: '{{annual-billed-monthly}}',
                                    },
                                },
                            },
                        },
                    },
                    promises: { settings: Promise.resolve(teamRemap()) },
                };
                const result = await settings.process(context);
                expect(result.body.references.ref1.value.fields.callout).to.equal('{{annual-billed-monthly-teams}}');
            });
        });
    });
});
