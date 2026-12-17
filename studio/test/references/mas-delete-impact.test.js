import { fixture, html, expect } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import '../../src/swc.js';
import '../../src/references/mas-delete-impact.js';
import { BASELINE_VARIATION, CARD_MODEL_PATH, COLLECTION_MODEL_PATH } from '../../src/constants.js';
import { __tagCacheStores } from '../../src/aem/tag-cache.js';

const ROOT = '/content/dam/mas/acom';
const card = { id: 'card-id', path: `${ROOT}/en_US/my-card`, references: [] };
const EN_CA_PATH = `${ROOT}/en_CA/my-card`;
const PZN_PATH = `${ROOT}/en_US/pzn/my-card-ua`;
const PROMO_PATH = `${ROOT}/en_US/promotions/black-friday/my-card`;

const row = (title, extra = {}) => ({ title, path: `${ROOT}/en_US/${title}`, link: null, via: [], ...extra });
const impact = (buckets = [], extra = {}) => ({ buckets, checked: 1, total: 1, failedTargets: [], ...extra });

describe('mas-delete-impact', () => {
    const mount = ({ fragment = card, variationsToDelete = [], value = impact(), loading = false, isVariation = false } = {}) =>
        fixture(
            html`<mas-delete-impact
                .fragment=${fragment}
                .variationsToDelete=${variationsToDelete}
                .impact=${value}
                .loading=${loading}
                .isVariation=${isVariation}
            ></mas-delete-impact>`,
        );
    const text = (el, selector = ':host') =>
        (selector === ':host' ? el.shadowRoot : el.shadowRoot.querySelector(selector))?.textContent.replace(/\s+/g, ' ').trim();
    const tabs = (el) => [...el.shadowRoot.querySelectorAll('sp-tab')];
    const enabledTabs = (el) =>
        tabs(el)
            .filter((tab) => !tab.disabled)
            .map((tab) => tab.value);
    const selectedTab = (el) => el.shadowRoot.querySelector('sp-tabs').selected;
    const rowTexts = (el) =>
        [...el.shadowRoot.querySelectorAll('.impact-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim());
    const selectTab = async (el, key) => {
        el.shadowRoot.querySelector(`sp-tab[value="${key}"]`).click();
        await el.updateComplete;
    };

    beforeEach(() => {
        __tagCacheStores.data.set(
            '/content/cq:tags/mas',
            new Map(
                [
                    { path: '/content/cq:tags/mas/pzn/country/ua', title: 'Ukraine' },
                    { path: '/content/cq:tags/mas/pzn/country/pl', title: 'Poland' },
                    { path: '/content/cq:tags/mas/pzn/edu', title: 'Students' },
                ].map((tag) => [tag.path, tag]),
            ),
        );
    });

    afterEach(() => {
        __tagCacheStores.data.clear();
    });

    describe('Other entry details', () => {
        it('shows the full path, model and link for an existing fragment', async () => {
            const entry = row('Custom fragment', {
                availability: 'available',
                modelPath: '/conf/mas/settings/dam/cfm/models/custom',
                link: 'https://author.example.com/assetdetails.html/content/dam/mas/acom/en_US/custom',
            });
            const el = await mount({ value: impact([{ key: 'other', label: 'Other', rows: [entry] }]) });

            expect(text(el, '.impact-row-path')).to.equal(entry.path);
            expect(text(el, '.impact-row-model')).to.equal(`Model: ${entry.modelPath}`);
            expect(el.shadowRoot.querySelector('.impact-row-link').href).to.equal(entry.link);
        });

        for (const [availability, label] of [
            ['not-found', 'Not found - may have been deleted.'],
            ['unverified', 'Could not verify fragment availability.'],
        ]) {
            it(`explains ${availability} without linking to a missing fragment`, async () => {
                const entry = row('Unknown fragment', { availability });
                const el = await mount({ value: impact([{ key: 'other', label: 'Other', rows: [entry] }]) });

                expect(text(el, '.impact-row-path')).to.equal(entry.path);
                expect(text(el, '.impact-row-availability')).to.equal(label);
                expect(el.shadowRoot.querySelector('.impact-row-link')).to.be.null;
            });
        }
    });

    describe('summary', () => {
        it('says nothing else uses a card without impact, and renders no sections', async () => {
            const el = await mount();

            expect(text(el, '.impact-summary')).to.equal("Nothing else uses this card. This can't be undone.");
            expect(enabledTabs(el)).to.deep.equal(['livePages']);
        });

        it('names a collection by its model', async () => {
            const el = await mount({ fragment: { ...card, model: { path: COLLECTION_MODEL_PATH } } });

            expect(text(el, '.impact-summary')).to.equal("Nothing else uses this collection. This can't be undone.");
        });

        for (const variationsToDelete of [[], [EN_CA_PATH]]) {
            it(`names a compare chart in the summary with ${variationsToDelete.length} variations`, async () => {
                const el = await mount({
                    fragment: {
                        ...card,
                        model: { path: COLLECTION_MODEL_PATH },
                        fields: [{ name: 'compareChart', values: ['<table></table>'] }],
                    },
                    variationsToDelete,
                });

                expect(text(el, '.impact-summary')).to.equal(
                    variationsToDelete.length
                        ? "This deletes the compare chart and 1 variation. This can't be undone."
                        : "Nothing else uses this compare chart. This can't be undone.",
                );
            });
        }

        it('names a compare chart while checking usages', async () => {
            const el = await mount({
                fragment: {
                    ...card,
                    model: { path: COLLECTION_MODEL_PATH },
                    fields: [{ name: 'compareChart', values: ['<table></table>'] }],
                },
                loading: true,
            });

            expect(text(el, '.impact-loading')).to.include('Checking usages of the compare chart');
        });

        it('counts the variations and the Studio items by type', async () => {
            const el = await mount({
                variationsToDelete: [EN_CA_PATH],
                value: impact([{ key: 'collections', label: 'Collections', rows: [row('a'), row('b')] }]),
            });

            expect(text(el, '.impact-summary')).to.equal(
                "This deletes the card and 1 variation. Used in 2 collections. This can't be undone.",
            );
            const counts = [...el.shadowRoot.querySelectorAll('.impact-summary strong')].map((s) => s.textContent.trim());
            expect(counts).to.deep.equal(['1 variation', '2 collections']);
            expect(enabledTabs(el)).to.deep.equal(['variations', 'collections', 'livePages']);
        });

        it('uses neutral copy for a compare chart referenced only through a cascaded variation', async () => {
            const el = await mount({
                fragment: {
                    ...card,
                    model: { path: COLLECTION_MODEL_PATH },
                    fields: [{ name: 'compareChart', values: ['<table></table>'] }],
                },
                variationsToDelete: [EN_CA_PATH],
                value: impact([{ key: 'collections', label: 'Collections', rows: [row('a', { via: [EN_CA_PATH] })] }]),
            });

            expect(text(el, '.impact-summary')).to.equal(
                "This deletes the compare chart and 1 variation. Used in 1 collection. This can't be undone.",
            );
        });

        it('lists only the variations when no Studio item uses them', async () => {
            const el = await mount({ variationsToDelete: [EN_CA_PATH, PZN_PATH] });

            expect(text(el, '.impact-summary')).to.equal("This deletes the card and 2 variations. This can't be undone.");
            expect(enabledTabs(el)).to.deep.equal(['variations', 'livePages']);
        });

        it('lists only the Studio items when nothing is deleted with the card', async () => {
            const el = await mount({ value: impact([{ key: 'collections', label: 'Collections', rows: [row('a')] }]) });

            expect(text(el, '.impact-summary')).to.equal("This deletes the card. Used in 1 collection. This can't be undone.");
            expect(enabledTabs(el)).to.deep.equal(['collections', 'livePages']);
        });

        it('lists each type of Studio item in tab order', async () => {
            const el = await mount({
                value: impact([
                    { key: 'localizationProjects', label: 'Translation Project', rows: [row('q4')] },
                    { key: 'collections', label: 'Collections', rows: [row('a'), row('b')] },
                    { key: 'promoProjects', label: 'Promo Project', rows: [row('bf')] },
                ]),
            });

            expect(text(el, '.impact-summary')).to.equal(
                "This deletes the card. Used in 2 collections, 1 promo project, and 1 translation project. This can't be undone.",
            );
            const counts = [...el.shadowRoot.querySelectorAll('.impact-summary strong')].map((s) => s.textContent.trim());
            expect(counts).to.deep.equal(['2 collections', '1 promo project', '1 translation project']);
        });

        it('does not claim nothing uses the card when a lookup failed', async () => {
            const el = await mount({ value: impact([], { failedTargets: [card.path] }) });

            expect(text(el, '.impact-summary')).to.equal("This deletes the card. This can't be undone.");
        });

        it('summarizes deleting an unused variation', async () => {
            const el = await mount({ fragment: { ...card, path: EN_CA_PATH }, isVariation: true });

            expect(text(el, '.impact-summary')).to.equal(
                "Nothing else uses this variation, and no live page requested it directly. Pages that request its parent can still show it. This can't be undone.",
            );
        });
    });

    it('lists the variations in the Variations tab with their name and type', async () => {
        const el = await mount({
            fragment: {
                ...card,
                model: { path: CARD_MODEL_PATH },
                references: [
                    { id: 'locale-id', path: EN_CA_PATH, title: 'My card' },
                    {
                        id: 'grouped-id',
                        path: PZN_PATH,
                        title: 'My card',
                        fields: [{ name: 'pznTags', values: ['mas:pzn/country/ua'] }],
                    },
                    { id: 'promo-id', path: PROMO_PATH, title: 'My card', fields: [] },
                ],
            },
            variationsToDelete: [PROMO_PATH, EN_CA_PATH, PZN_PATH],
        });

        expect(selectedTab(el)).to.equal('variations');
        const headers = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].map((cell) => cell.textContent.trim());
        expect(headers).to.deep.equal(['Variation', 'Type', 'Geos variation tags']);
        const rows = [...el.shadowRoot.querySelectorAll('.impact-row')];
        expect(rows.map((row) => row.querySelector('.impact-row-name').textContent.trim())).to.deep.equal([
            'My card',
            'My card',
            'My card',
        ]);
        expect(rows.map((row) => row.querySelector('.impact-row-type').textContent.trim())).to.deep.equal([
            'Locale',
            'Grouped',
            'Promo',
        ]);
        expect(rows[0].querySelector('.impact-row-geos sp-tag').textContent.trim()).to.equal('en_CA');
        expect(
            rows.map((row) =>
                new URLSearchParams(new URL(row.querySelector('.impact-row-link').href).hash.slice(1)).get('query'),
            ),
        ).to.deep.equal(['locale-id', 'grouped-id', 'promo-id']);
    });

    it('uses matching 14px text for impact rows and their tags', async () => {
        const el = await mount({
            fragment: {
                ...card,
                references: [{ path: PZN_PATH, fields: [{ name: 'pznTags', values: ['mas:pzn/country/ua'] }] }],
            },
            variationsToDelete: [EN_CA_PATH, PZN_PATH],
        });
        const localeTag = el.shadowRoot.querySelector('.impact-row-geos sp-tag');
        const picker = el.shadowRoot.querySelector('aem-tag-picker-field');
        await picker.loadTags();
        await picker.updateComplete;
        const geoTag = picker.shadowRoot.querySelector('sp-tag');
        await Promise.all([localeTag.updateComplete, geoTag.updateComplete]);

        const localeStyle = getComputedStyle(localeTag);
        const geoStyle = getComputedStyle(geoTag);
        expect(localeStyle.fontSize).to.equal('14px');
        for (const cell of el.shadowRoot.querySelectorAll('.impact-row sp-table-cell')) {
            expect(getComputedStyle(cell).fontSize).to.equal('14px');
        }
        for (const property of ['background-color', 'border-color', 'border-radius', 'font-size', 'height', 'padding']) {
            expect(localeStyle.getPropertyValue(property), property).to.equal(geoStyle.getPropertyValue(property));
        }
    });

    it('distinguishes identical promo titles by geo tags while keeping names and links unchanged', async () => {
        const secondPath = `${PROMO_PATH}-2`;
        const el = await mount({
            fragment: { ...card, model: { path: CARD_MODEL_PATH } },
            variationsToDelete: [PROMO_PATH, secondPath],
            value: impact(
                [{ key: 'collections', label: 'Collections', rows: [row('plans', { via: [PROMO_PATH, secondPath] })] }],
                {
                    variationsByPath: new Map(
                        [PROMO_PATH, secondPath].map((path, index) => [
                            path,
                            {
                                id: `promo-${index}`,
                                title: 'Holiday offer',
                                fields: [{ name: 'pznTags', values: [`mas:pzn/country/${index === 0 ? 'ua' : 'pl'}`] }],
                            },
                        ]),
                    ),
                },
            ),
        });

        const links = [...el.shadowRoot.querySelectorAll('.impact-row-name a')];
        expect(links.map((link) => link.textContent.trim())).to.deep.equal(['Holiday offer', 'Holiday offer']);
        expect(links.map((link) => new URLSearchParams(new URL(link.href).hash.slice(1)).get('query'))).to.deep.equal([
            'promo-0',
            'promo-1',
        ]);
        const pickers = [...el.shadowRoot.querySelectorAll('.impact-row-geos aem-tag-picker-field')];
        expect(pickers.map((picker) => picker.getAttribute('value'))).to.deep.equal([
            'mas:pzn/country/ua',
            'mas:pzn/country/pl',
        ]);
        expect(pickers.every((picker) => picker.hasAttribute('readonly') && picker.hasAttribute('display-value'))).to.be.true;
        await Promise.all(
            pickers.map(async (picker) => {
                await picker.loadTags();
                await picker.updateComplete;
            }),
        );
        expect(pickers.map((picker) => picker.shadowRoot.querySelector('sp-tag').textContent.trim())).to.deep.equal([
            'Ukraine',
            'Poland',
        ]);
        await selectTab(el, 'collections');
        expect(text(el, '.impact-row-via')).to.equal('via Holiday offer variations');
    });

    it('shows all geo tags for a promo variation', async () => {
        const el = await mount({
            fragment: {
                ...card,
                references: [
                    { path: PROMO_PATH, fields: [{ name: 'pznTags', values: ['mas:pzn/country/ua', 'mas:pzn/country/pl'] }] },
                ],
            },
            variationsToDelete: [PROMO_PATH],
        });

        const picker = el.shadowRoot.querySelector('.impact-row-geos aem-tag-picker-field');
        expect(picker.getAttribute('value')).to.equal('mas:pzn/country/ua,mas:pzn/country/pl');
        await picker.loadTags();
        await picker.updateComplete;
        expect([...picker.shadowRoot.querySelectorAll('sp-tag')].map((tag) => tag.textContent.trim())).to.deep.equal([
            'Ukraine',
            'Poland',
        ]);
        expect(el.shadowRoot.querySelector('.text-with-tooltip')).to.be.null;
    });

    it('shows the shared baseline notice and info tooltip for a promo variation without geo tags', async () => {
        const el = await mount({
            fragment: { ...card, references: [{ path: PROMO_PATH, fields: [{ name: 'pznTags', values: [] }] }] },
            variationsToDelete: [PROMO_PATH],
        });

        const cell = el.shadowRoot.querySelector('.impact-row-geos');
        expect(cell.querySelector('.text-with-tooltip').textContent).to.include(BASELINE_VARIATION.TEXT);
        expect(cell.querySelector('sp-icon-info')).to.exist;
        expect(cell.querySelector('sp-tooltip').textContent).to.equal(BASELINE_VARIATION.TOOLTIP_TEXT);
        expect(cell.querySelector('aem-tag-picker-field')).to.be.null;
    });

    it('shows unique promo fragment titles without qualifiers and preserves their links', async () => {
        const secondPath = `${ROOT}/en_US/promotions/black-friday/second-card`;
        const el = await mount({
            fragment: {
                ...card,
                model: { path: CARD_MODEL_PATH },
                references: [
                    { id: 'first-id', path: PROMO_PATH, title: 'First offer' },
                    { id: 'second-id', path: secondPath, title: 'Second offer' },
                ],
            },
            variationsToDelete: [PROMO_PATH, secondPath],
        });

        const links = [...el.shadowRoot.querySelectorAll('.impact-row-name a')];
        expect(links.map((link) => link.textContent.trim())).to.deep.equal(['First offer', 'Second offer']);
        expect(links.map((link) => new URLSearchParams(new URL(link.href).hash.slice(1)).get('query'))).to.deep.equal([
            'first-id',
            'second-id',
        ]);
    });

    it('links each variation name to the variation in Studio when its id is known', async () => {
        const el = await mount({
            fragment: { ...card, model: { path: CARD_MODEL_PATH }, references: [{ id: 'en-ca-id', path: EN_CA_PATH }] },
            variationsToDelete: [EN_CA_PATH, PZN_PATH],
        });

        const links = [...el.shadowRoot.querySelectorAll('.impact-row-name a.impact-row-link')];
        expect(links).to.have.length(1);
        expect(links[0].textContent.trim()).to.equal('en_CA');
        const params = new URLSearchParams(new URL(links[0].href).hash.slice(1));
        expect(params.get('query')).to.equal('en-ca-id');
        expect(params.get('path')).to.equal('acom');
    });

    it('updates variation links, titles, and grouped tags from resolved impact details', async () => {
        const el = await mount({
            fragment: { ...card, model: { path: CARD_MODEL_PATH } },
            variationsToDelete: [PZN_PATH, PROMO_PATH],
        });
        el.impact = impact([], {
            variationsByPath: new Map([
                [PZN_PATH, { id: 'pzn-id', title: 'Student offer', fields: [{ name: 'pznTags', values: ['mas:pzn/edu'] }] }],
                [PROMO_PATH, { id: 'promo-id', title: 'Black Friday', fields: [] }],
            ]),
        });
        await el.updateComplete;

        const links = [...el.shadowRoot.querySelectorAll('.impact-row-name a.impact-row-link')];
        expect(links.map((link) => link.textContent.trim())).to.deep.equal(['Student offer', 'Black Friday']);
        expect(links.map((link) => new URLSearchParams(new URL(link.href).hash.slice(1)).get('query'))).to.deep.equal([
            'pzn-id',
            'promo-id',
        ]);
        const picker = el.shadowRoot.querySelector('.impact-row-geos aem-tag-picker-field');
        await picker.loadTags();
        await picker.updateComplete;
        expect(picker.shadowRoot.querySelector('sp-tag').textContent.trim()).to.equal('Students');
    });

    for (const metadata of ['missing', 'populated', 'inherited']) {
        it(`links compare chart variations with ${metadata} variation fields`, async () => {
            const fields = [{ name: 'compareChart', values: ['<table></table>'] }];
            const el = await mount({
                fragment: {
                    ...card,
                    model: { path: COLLECTION_MODEL_PATH },
                    fields: metadata === 'populated' ? [] : fields,
                    references: [
                        {
                            id: 'chart-ca',
                            path: EN_CA_PATH,
                            ...(metadata === 'missing'
                                ? {}
                                : { fields: metadata === 'populated' ? fields : [{ name: 'compareChart', values: [''] }] }),
                        },
                    ],
                },
                variationsToDelete: [EN_CA_PATH],
            });
            const link = el.shadowRoot.querySelector('.impact-row-name a.impact-row-link');
            const params = new URLSearchParams(new URL(link.href).hash.slice(1));

            expect(params.get('content-type')).to.equal('mas-compare-chart');
            expect(params.get('query')).to.equal('chart-ca');
            expect(params.get('path')).to.equal('acom');
        });
    }

    it('shows a grouped variation title in one link and its tags in the geo column', async () => {
        const el = await mount({
            fragment: {
                ...card,
                model: { path: CARD_MODEL_PATH },
                references: [
                    {
                        id: 'pzn-id',
                        path: PZN_PATH,
                        title: 'Student offer',
                        fields: [{ name: 'pznTags', values: ['mas:pzn/country/ua', 'mas:pzn/edu', 'mas:pzn/team'] }],
                    },
                ],
            },
            variationsToDelete: [PZN_PATH],
        });
        const link = el.shadowRoot.querySelector('.impact-row-name a.impact-row-link');

        expect(link.querySelector('sp-tags')).to.be.null;
        expect(link.textContent.trim()).to.equal('Student offer');
        expect(link.getAttribute('aria-label')).to.equal('Student offer (opens in new tab)');
        const picker = el.shadowRoot.querySelector('.impact-row-geos aem-tag-picker-field');
        expect(picker.hasAttribute('readonly')).to.be.true;
        await picker.loadTags();
        await picker.updateComplete;
        expect([...picker.shadowRoot.querySelectorAll('sp-tag')].map((tag) => tag.textContent.trim())).to.deep.equal([
            'Ukraine',
            'Students',
            'team',
        ]);
    });

    it('shows the baseline notice for a grouped variation with confirmed empty tags', async () => {
        const el = await mount({
            fragment: { ...card, references: [{ path: PZN_PATH, title: 'Students', fields: [] }] },
            variationsToDelete: [PZN_PATH],
        });

        expect(text(el, '.impact-row-name')).to.equal('Students');
        expect(text(el, '.text-with-tooltip')).to.contain(BASELINE_VARIATION.TEXT);
        expect(text(el, 'sp-tooltip')).to.equal(BASELINE_VARIATION.TOOLTIP_TEXT);
    });

    it('uses unresolved grouped metadata without claiming it is Baseline, including via labels', async () => {
        const el = await mount({
            variationsToDelete: [PZN_PATH],
            value: impact([{ key: 'collections', label: 'Collections', rows: [row('plans', { via: [PZN_PATH] })] }], {
                variationsByPath: new Map([[PZN_PATH, { title: 'Students' }]]),
            }),
        });

        expect(text(el, '.impact-row')).to.equal('Students Grouped —');
        await selectTab(el, 'collections');
        expect(text(el, '.impact-row-via')).to.equal('via Students variation');
    });

    it('lists every variation of no known type as Other', async () => {
        const others = Array.from({ length: 7 }, (_, i) => `${ROOT}/en_US/other-card-${i}`);
        const el = await mount({ variationsToDelete: others });

        expect(text(el, '.impact-row')).to.equal('other-card-0 Other —');
        expect(el.shadowRoot.querySelectorAll('.impact-row')).to.have.length(7);
    });

    for (const title of ['Related card', '', '  ']) {
        it(`names Other variations by ${title ? `reference title "${title}"` : 'slug'} in rows and via labels`, async () => {
            const path = `${ROOT}/en_US/other-card`;
            const el = await mount({
                fragment: { ...card, references: [{ path, title }] },
                variationsToDelete: [path],
                value: impact([{ key: 'collections', label: 'Collections', rows: [row('plans', { via: [path] })] }]),
            });

            const name = title.trim() || 'other-card';
            expect(text(el, '.impact-row')).to.equal(`${name} Other —`);
            await selectTab(el, 'collections');
            expect(text(el, '.impact-row-via')).to.equal(`via ${name} variation`);
        });
    }

    it('lets the keyboard reach the scrollable impact box when it holds no focusable rows', async () => {
        const el = await mount({ variationsToDelete: [EN_CA_PATH] });

        await sendKeys({ press: 'Tab' });

        const box = el.shadowRoot.querySelector('.impact-box');
        expect(el.shadowRoot.activeElement).to.equal(box);
    });

    it('labels the scrollable impact box as a deletion impact region', async () => {
        const el = await mount({ variationsToDelete: [EN_CA_PATH] });

        const box = el.shadowRoot.querySelector('.impact-box');
        expect(box.getAttribute('role')).to.equal('region');
        expect(box.getAttribute('aria-label')).to.equal('Deletion impact');
    });

    it('names each variation a Studio item was reached through once, pluralized', async () => {
        const otherPznPath = `${ROOT}/en_US/pzn/my-card-ua-2`;
        const el = await mount({
            fragment: {
                ...card,
                references: [
                    { path: PZN_PATH, title: 'Students', fields: [] },
                    { path: otherPznPath, title: 'Students', fields: [] },
                ],
            },
            value: impact([
                {
                    key: 'collections',
                    label: 'Collections',
                    rows: [row('plans', { via: [EN_CA_PATH, PZN_PATH, otherPznPath] })],
                },
            ]),
        });

        expect(text(el, '.impact-row-via')).to.equal('via en_CA, Students variations');
    });

    describe('Studio items of the selected type', () => {
        let el;
        const column = (selector) => [...el.shadowRoot.querySelectorAll(selector)].map((cell) => cell.textContent.trim());

        beforeEach(async () => {
            el = await mount({
                variationsToDelete: [EN_CA_PATH],
                value: impact([
                    {
                        key: 'collections',
                        label: 'Collections',
                        rows: [
                            row('plans', { link: 'https://mas.adobe.com/x', locales: ['en_US', 'en_CA'], via: [EN_CA_PATH] }),
                        ],
                    },
                    { key: 'promoProjects', label: 'Promo Project', rows: [row('black-friday')] },
                ]),
            });

            await selectTab(el, 'collections');
        });

        it('lists only the Studio items of the selected type', () => {
            expect(el.shadowRoot.querySelectorAll('.impact-row')).to.have.lengthOf(1);
            expect(column('.impact-row-name .impact-row-link')).to.deep.equal(['plans']);
        });

        it('links to the Studio item with an accessible new-tab label', () => {
            const link = el.shadowRoot.querySelector('a.impact-row-link');
            expect(link.href).to.equal('https://mas.adobe.com/x');
            expect(link.target).to.equal('_blank');
            expect(link.getAttribute('aria-label')).to.equal('plans (opens in new tab)');
            expect(link.querySelector('sp-icon-open-in')).to.be.null;
        });

        it('lists the locales as readonly tags in a Locales column', () => {
            expect(column('sp-table-head-cell')).to.deep.equal(['Used in', 'Locales']);
            expect(column('.impact-row-meta sp-tag')).to.deep.equal(['en_US', 'en_CA']);
            expect([...el.shadowRoot.querySelectorAll('.impact-row-meta sp-tag')].every((tag) => tag.readonly)).to.be.true;
        });

        it('names the variation through which the Studio item was reached', () => {
            expect(text(el, '.impact-row-via')).to.equal('via en_CA variation');
        });
    });

    for (const title of ['', '  ']) {
        it(`names a Studio item with title "${title}" by its slug in the link and its label`, async () => {
            const el = await mount({
                value: impact([{ key: 'collections', label: 'Collections', rows: [row('plans', { title, link: '#plans' })] }]),
            });

            const link = el.shadowRoot.querySelector('a.impact-row-link');
            expect(link.textContent.trim()).to.equal('plans');
            expect(link.getAttribute('aria-label')).to.equal('plans (opens in new tab)');
        });
    }

    it('drops the Locales column for project types, which are not localized', async () => {
        const el = await mount({
            value: impact([{ key: 'promoProjects', label: 'Promo Project', rows: [row('black-friday')] }]),
        });

        const headings = [...el.shadowRoot.querySelectorAll('sp-table-head-cell')].map((cell) => cell.textContent.trim());
        expect(headings).to.deep.equal(['Used in']);
        expect(el.shadowRoot.querySelector('.impact-row-meta')).to.be.null;
    });

    it('preserves row elements by path when impact rows change order', async () => {
        const first = row('first');
        const second = row('second');
        const el = await mount({
            value: impact([{ key: 'collections', label: 'Collections', rows: [first, second] }]),
        });
        const originalRows = [...el.shadowRoot.querySelectorAll('.impact-row')];

        el.impact = impact([{ key: 'collections', label: 'Collections', rows: [second, first] }]);
        await el.updateComplete;

        const reorderedRows = [...el.shadowRoot.querySelectorAll('.impact-row')];
        expect(reorderedRows[0]).to.equal(originalRows[1]);
        expect(reorderedRows[1]).to.equal(originalRows[0]);
        expect(rowTexts(el)).to.deep.equal(['second', 'first']);
    });

    it('shows a Variations tab and one tab per Studio item type with its count, disabling the empty ones and opening on the first with items', async () => {
        const el = await mount({
            value: impact([
                { key: 'promoProjects', label: 'Promo Project', rows: [row('black-friday')] },
                { key: 'localizationProjects', label: 'Translation Project', rows: [row('q4-rollout')] },
            ]),
        });

        expect(tabs(el).map((tab) => [tab.textContent.trim(), tab.disabled])).to.deep.equal([
            ['Variations', true],
            ['Collections', true],
            ['Bulk Publish Projects', true],
            ['Promo Projects - 1', false],
            ['Translation Projects - 1', false],
            ['Live pages', false],
        ]);
        expect(selectedTab(el)).to.equal('promoProjects');
        expect(text(el, '.impact-row-name')).to.equal('black-friday');

        await selectTab(el, 'localizationProjects');

        expect(text(el, '.impact-row-name')).to.equal('q4-rollout');
    });

    it('selects tabs with the keyboard and renders the table in the panel labelled by the selected tab', async () => {
        const el = await mount({
            value: impact([
                { key: 'promoProjects', label: 'Promo Project', rows: [row('black-friday')] },
                { key: 'localizationProjects', label: 'Translation Project', rows: [row('q4-rollout')] },
            ]),
        });
        el.shadowRoot.querySelector('sp-tab[value="promoProjects"]').focus();

        await sendKeys({ press: 'ArrowRight' });
        await sendKeys({ press: 'Enter' });
        await el.updateComplete;
        await el.shadowRoot.querySelector('sp-tabs').updateComplete;

        const tab = el.shadowRoot.querySelector('sp-tab[value="localizationProjects"]');
        const panel = el.shadowRoot.querySelector('sp-tab-panel[value="localizationProjects"]');
        expect(selectedTab(el)).to.equal('localizationProjects');
        expect(el.shadowRoot.querySelector('sp-tabs').getAttribute('label')).to.equal('Impact categories');
        expect(tab.getAttribute('aria-controls')).to.equal(panel.id);
        expect(panel.getAttribute('aria-labelledby')).to.equal(tab.id);
        expect(panel.getAttribute('role')).to.equal('tabpanel');
        expect(panel.querySelector('.impact-row-name').textContent.trim()).to.equal('q4-rollout');
        expect(el.shadowRoot.querySelectorAll('sp-table')).to.have.length(1);
    });

    it('adds a tab for Studio item types outside the artifact types only when they have items', async () => {
        const el = await mount({ value: impact([{ key: 'cards', label: 'Cards', rows: [row('card-a')] }]) });

        expect(tabs(el).map((tab) => tab.textContent.trim())).to.deep.equal([
            'Variations',
            'Collections',
            'Bulk Publish Projects',
            'Promo Projects',
            'Translation Projects',
            'Cards - 1',
            'Live pages',
        ]);
        expect(selectedTab(el)).to.equal('cards');
    });

    describe('loading', () => {
        it('defers deriving impact rows until loading ends, even without a final impact update', async () => {
            let bucketReads = 0;
            const progress = (checked) => ({
                checked,
                total: 2,
                get buckets() {
                    bucketReads += 1;
                    return [{ key: 'collections', label: 'Collections', rows: [row('plans')] }];
                },
            });
            const el = await mount({ variationsToDelete: [PZN_PATH], value: progress(0), loading: true });
            el.impact = progress(1);
            await el.updateComplete;

            expect(bucketReads).to.equal(0);
            el.loading = false;
            await el.updateComplete;

            expect(enabledTabs(el)).to.deep.equal(['variations', 'collections', 'livePages']);
            await selectTab(el, 'collections');
            expect(rowTexts(el)).to.deep.equal(['plans']);
        });

        it('shows the progress and hides the summary and the impact', async () => {
            const el = await mount({
                variationsToDelete: [EN_CA_PATH, PZN_PATH, PROMO_PATH],
                value: { checked: 2, total: 4 },
                loading: true,
            });

            expect(text(el)).to.equal('Checking usages of the card and 3 variations… (2 of 4)');
            expect(el.shadowRoot.querySelector('sp-progress-circle')).to.exist;
            expect(el.shadowRoot.querySelector('.irreversible')).to.be.null;
        });

        it('ends the summary with the irreversible warning once loaded', async () => {
            const el = await mount();

            expect(text(el, '.irreversible')).to.equal("This can't be undone.");
        });

        it('keeps the status region mounted so the result is announced', async () => {
            const el = await mount({ value: { checked: 0, total: 1 }, loading: true });
            const status = el.shadowRoot.querySelector('[role="status"]');

            el.impact = impact();
            el.loading = false;
            await el.updateComplete;

            expect(el.shadowRoot.querySelector('[role="status"]')).to.equal(status);
            expect(status.querySelector('.impact-summary')).to.exist;
        });
    });

    it('warns that the list may be incomplete when some lookups failed', async () => {
        const el = await mount({
            variationsToDelete: [EN_CA_PATH],
            value: impact([], {
                total: 2,
                failedTargets: [EN_CA_PATH],
                promotionLookupFailed: true,
                parentLookupFailed: true,
            }),
        });

        const messages = [...el.shadowRoot.querySelectorAll('.impact-warning p')].map((p) => p.textContent);
        expect(messages).to.deep.equal([
            "Couldn't check 1 of 2 items. The impact list may be incomplete.",
            'Promo project lookup unavailable.',
            'Parent lookup unavailable. The impact list may be incomplete.',
        ]);
    });

    it('requests a retry from the button next to the failed-checks warning', async () => {
        const el = await mount({
            variationsToDelete: [EN_CA_PATH],
            value: impact([], { total: 2, failedTargets: [EN_CA_PATH] }),
        });
        let retries = 0;
        el.addEventListener('retry-failed-references', () => retries++);
        const retry = el.shadowRoot.querySelector('.impact-warning-retry sp-button');

        retry.click();

        expect(retry.textContent.trim()).to.equal('Retry');
        expect(retries).to.equal(1);
    });

    it('shows Retrying… and ignores clicks while the retry runs', async () => {
        const el = await mount({
            variationsToDelete: [EN_CA_PATH],
            value: impact([], { total: 2, failedTargets: [EN_CA_PATH] }),
        });
        let retries = 0;
        el.addEventListener('retry-failed-references', () => retries++);
        el.retrying = true;
        await el.updateComplete;
        const retry = el.shadowRoot.querySelector('.impact-warning-retry sp-button');

        retry.click();

        expect(retry.textContent.trim()).to.equal('Retrying…');
        expect(retry.pending).to.be.true;
        expect(retries).to.equal(0);
    });

    describe('live pages', () => {
        const page = (path, requests, extra = {}) => ({
            url: `https://www.adobe.com/${path}`,
            locale: 'en_US',
            requests,
            countries: ['us'],
            region: 'LATAM/Americas',
            via: [],
            ...extra,
        });
        const usage = (pages, updatedAt = '2026-12-01T10:00:00.000Z') => ({ available: true, updatedAt, pages });

        it('lists each page in a Live pages tab with its locale, region, requests and the variation it came through', async () => {
            const el = await mount({
                variationsToDelete: [EN_CA_PATH],
                value: impact([], { usage: usage([page('plans', 1200), page('ca/plans', 7, { via: [EN_CA_PATH] })]) }),
            });

            expect(enabledTabs(el)).to.deep.equal(['variations', 'livePages']);
            await selectTab(el, 'livePages');
            const link = el.shadowRoot.querySelector('a.impact-row-link');
            expect(link.getAttribute('href')).to.equal('https://www.adobe.com/plans');
            expect(link.target).to.equal('_blank');
            expect(link.relList.contains('noopener')).to.be.true;
            expect(link.relList.contains('noreferrer')).to.be.true;
            expect(link.textContent.trim()).to.equal('www.adobe.com/plans');
            expect(rowTexts(el)).to.deep.equal([
                `www.adobe.com/plans en_US LATAM/Americas ${(1200).toLocaleString()}`,
                'www.adobe.com/ca/plans via en_CA variation en_US LATAM/Americas 7',
            ]);
            expect(text(el, 'sp-tab-panel[value="livePages"] .impact-footnote')).to.equal(
                `From CDN traffic. Updated ${new Date('2026-12-01T10:00:00.000Z').toLocaleString()}.`,
            );
        });

        it('names same-URL page links apart by locale', async () => {
            const el = await mount({
                value: impact([], { usage: usage([page('plans', 5), page('plans', 3, { locale: 'fr_FR' })]) }),
            });

            const labels = [...el.shadowRoot.querySelectorAll('a.impact-row-link')].map((a) => a.getAttribute('aria-label'));
            expect(labels).to.deep.equal([
                'www.adobe.com/plans, en_US (opens in new tab)',
                'www.adobe.com/plans, fr_FR (opens in new tab)',
            ]);
        });

        it('counts the live pages in the summary', async () => {
            const el = await mount({ value: impact([], { usage: usage([page('a', 3), page('b', 1)]) }) });

            expect(text(el, '.impact-summary')).to.equal(
                "This deletes the card. 2 live pages showed it in the last 7 days. This can't be undone.",
            );
        });

        it('notes that pages requesting the parent can still show a variation with live pages', async () => {
            const el = await mount({
                fragment: { ...card, path: EN_CA_PATH },
                isVariation: true,
                value: impact([], { usage: usage([page('a', 3)]) }),
            });

            expect(text(el, '.impact-summary')).to.equal(
                "This deletes the variation. 1 live page showed it in the last 7 days. Pages that request its parent can still show it. This can't be undone.",
            );
        });

        it('disables the Live pages tab when no live page showed the card', async () => {
            const el = await mount({ value: impact([], { usage: usage([]) }) });

            expect(text(el, '.impact-summary')).to.equal("Nothing else uses this card. This can't be undone.");
            expect(tabs(el).at(-1).value).to.equal('livePages');
            expect(enabledTabs(el)).to.deep.equal([]);
            expect(el.shadowRoot.querySelector('.impact-tab-message')).to.be.null;
        });

        it('keeps the disabled Live pages tab last next to other impact', async () => {
            const el = await mount({ variationsToDelete: [EN_CA_PATH], value: impact([], { usage: usage([]) }) });

            expect(tabs(el).at(-1).value).to.equal('livePages');
            expect(enabledTabs(el)).to.deep.equal(['variations']);
            expect(selectedTab(el)).to.equal('variations');
        });

        it('disables the Live pages tab for a fragment no page ever requested', async () => {
            const el = await mount({ value: impact([], { usage: usage([], null) }) });

            expect(text(el, '.impact-summary')).to.equal("Nothing else uses this card. This can't be undone.");
            expect(enabledTabs(el)).to.deep.equal([]);
        });

        it('says when live pages may be missing because some variations could not be checked', async () => {
            const el = await mount({ value: impact([], { usage: { ...usage([]), incomplete: true } }) });

            expect(text(el, '.impact-tab-message')).to.equal(
                "No live pages showed this card in the last 7 days. Some variations couldn't be checked, so pages may be missing.",
            );
        });

        for (const [reason, message] of [
            ['timeout', "Couldn't check live pages: the fragment usage service took too long to answer."],
            ['network', "Couldn't check live pages: the fragment usage service couldn't be reached. Check your connection."],
            ['auth', "Couldn't check live pages: you're not authorized to read fragment usage. Try signing in again."],
            ['notFound', "Couldn't check live pages: the fragment usage service isn't deployed in this environment."],
            ['server', "Couldn't check live pages: the fragment usage service returned an error."],
            [undefined, "Couldn't check live pages."],
        ]) {
            it(`explains a ${reason ?? 'failed'} live page request`, async () => {
                const el = await mount({ value: impact([], { usage: { available: false, reason } }) });

                expect(selectedTab(el)).to.equal('livePages');
                expect(text(el, '.impact-tab-message')).to.equal(message);
            });
        }

        it('explains that live pages cannot be checked without the usage service', async () => {
            const el = await mount({ value: impact([], { usage: null }) });

            expect(text(el, '.impact-tab-message')).to.equal(
                "Couldn't check live pages: Studio has no connection to the fragment usage service here, or you're signed out.",
            );
        });

        it('warns when live page data is unavailable', async () => {
            const el = await mount({ value: impact([], { usage: { available: false } }) });

            expect(text(el, '.impact-warning')).to.equal('Live page data unavailable.');
            expect(text(el, '.impact-summary')).to.not.include('Nothing else uses');
        });

        it('warns when live page data is incomplete', async () => {
            const el = await mount({ value: impact([], { usage: { ...usage([]), incomplete: true } }) });

            expect(text(el, '.impact-warning')).to.equal('Live page data may be incomplete.');
            expect(text(el, '.impact-summary')).to.not.include('Nothing else uses');
        });
    });
});
