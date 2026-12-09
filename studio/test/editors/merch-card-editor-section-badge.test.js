import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { SECTION_FIELD_NAMES } from '../../src/editors/merch-card-editor.js';
import { getFragmentMapping } from '../../src/utils.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import Store from '../../src/store.js';
import { buildBaselineParent } from '../../src/baselines/baseline-model.js';

const layer = (id, fields) => ({
    id,
    fields: Object.entries(fields).map(([name, value]) => ({ name, values: [value] })),
});

const CLEARED_ICON = { name: 'mnemonicIcon', multiple: true, values: [''] };
const BASELINE = { cardTitle: 'Base title', mnemonicIcon: 'icon.svg' };

describe('merch-card-editor section badge', () => {
    let baseMockData;
    before(async () => {
        baseMockData = await fetch('/test/mocks/adobe/sites/cf/fragments/cc-all-apps').then((res) => res.json());
    });

    const editors = [];
    const stores = [];

    const mount = async (
        fields,
        { isVariation = false, baseline = BASELINE, source = 'template', sources = {}, variant = 'catalog' } = {},
    ) => {
        const editor = document.createElement('merch-card-editor');
        editor.isVariation = isVariation;
        const store = generateFragmentStore(
            new Fragment({
                ...structuredClone(baseMockData),
                id: 'section-badge-card',
                path: '/content/dam/mas/nala/en_US/section-badge-card',
                fields: [
                    ...baseMockData.fields
                        .filter(({ name }) => name !== 'variant' && !fields.some((field) => field.name === name))
                        .map((field) => ({ ...field, values: [] })),
                    { name: 'variant', values: [variant] },
                    ...fields,
                ],
            }),
            null,
            { lazy: true },
        );
        stores.push(store);
        editor.fragmentStore = store;
        editor.baselinesController.hostUpdate = () => {};
        if (baseline) {
            const { fragment, sources: baselineSources } = buildBaselineParent(
                { fragmentBaseline: layer('t', baseline) },
                editor.fragment,
            );
            editor.baselinesController.parent = fragment;
            editor.baselinesController.mnemonicsParent = fragment;
            editor.baselinesController.sources = Object.fromEntries(
                Object.keys(baselineSources).map((name) => [name, sources[name] ?? source]),
            );
            store.setBaselineParent?.(fragment);
        }
        if (isVariation) {
            editor.localeDefaultFragment = new Fragment({
                tags: [],
                fields: Object.entries(baseline ?? BASELINE).map(([name, value]) => ({ name, values: [value] })),
            });
        }
        document.body.appendChild(editor);
        editors.push(editor);
        await editor.updateComplete;
        return editor;
    };

    afterEach(() => {
        editors.splice(0).forEach((editor) => editor.remove());
        stores.splice(0).forEach((store) => store.dispose?.());
    });

    const section = (editor, title) => editor.querySelector(`.editor-section[data-section="${title}"]`);
    const badge = (editor, title = 'Card header') => section(editor, title)?.querySelector('.section-badge');
    const resetAll = (editor, title = 'Card header') => section(editor, title)?.querySelector('.section-reset-all');
    const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim();

    const INHERITED = [
        { name: 'cardTitle', values: ['Base title'] },
        { name: 'mnemonicIcon', values: ['icon.svg'] },
    ];

    it('renders each badge text for every state and source', async () => {
        const sources = [
            ['offer', 'Inherited from product baseline'],
            ['template', 'Inherited from template baseline'],
            ['segment', 'Inherited from market segment baseline'],
        ];
        for (const [source, expected] of sources) {
            const editor = await mount([], { source });
            expect(text(badge(editor)), source).to.equal(expected);
            expect(badge(editor).classList.contains('section-badge--inherited')).to.be.true;
            expect(badge(editor).querySelector('sp-icon-link')).to.exist;
        }

        const variation = await mount([], { isVariation: true });
        expect(text(badge(variation))).to.equal('Inherited from default fragment');

        const partly = await mount([{ name: 'cardTitle', values: ['Own title'] }]);
        expect(text(badge(partly))).to.equal('1 of 2 fields overridden');
        expect(badge(partly).classList.contains('section-badge--overridden')).to.be.true;

        const all = await mount([{ name: 'cardTitle', values: ['Own title'] }, CLEARED_ICON]);
        expect(text(badge(all))).to.equal('All fields overridden');
        expect(badge(all).classList.contains('section-badge--overridden')).to.be.true;
    });

    it('renders no badge when section state is none', async () => {
        const editor = await mount([], { baseline: null });
        expect(editor.sectionState('Card header').state).to.equal('none');
        expect(badge(editor)).to.not.exist;
    });

    it('variation badge always names default fragment', async () => {
        const editor = await mount([{ name: 'cardTitle', values: ['Own title'] }], { isVariation: true, source: 'template' });
        expect(text(badge(editor))).to.equal('1 of 2 fields overridden');
        const inherited = await mount([], { isVariation: true, source: 'template' });
        expect(text(badge(inherited))).to.equal('Inherited from default fragment');
        const mixed = await mount([], { isVariation: true, sources: { cardTitle: 'offer', mnemonicIcon: 'segment' } });
        expect(text(badge(mixed))).to.equal('Inherited from default fragment');
    });

    it('names every baseline layer of the counted fields', async () => {
        const two = await mount([], { sources: { cardTitle: 'offer', mnemonicIcon: 'template' } });
        expect(text(badge(two))).to.equal('Inherited from product and template baselines');

        const baseline = { description: 'D', shortDescription: 'S', callout: 'C' };
        const three = await mount([], {
            variant: 'faq',
            baseline,
            sources: { description: 'offer', shortDescription: 'template', callout: 'segment' },
        });
        expect(text(badge(three, 'FAQs'))).to.equal('Inherited from product, template and market segment baselines');
    });

    it('renders no badge or Reset all for Price and Promo and Meta data', async () => {
        const baseline = { ...BASELINE, promoCode: 'PARENT', cardName: 'parent-name', variant: 'catalog' };
        const fields = [
            { name: 'promoCode', values: ['OWN'] },
            { name: 'cardName', values: ['own-name'] },
            { name: 'variant', values: ['plans'] },
        ];
        for (const isVariation of [false, true]) {
            const editor = await mount(fields, { isVariation, baseline, variant: 'plans' });
            for (const title of ['Price and Promo', 'Meta data']) {
                expect(section(editor, title), title).to.exist;
                expect(badge(editor, title), title).to.not.exist;
                expect(resetAll(editor, title), title).to.not.exist;
            }
            expect(section(editor, 'Price and Promo').querySelector('.field-reset-button')).to.exist;
        }
    });

    it('leaves settings out of the badge and Reset all but still restores them on their own', async () => {
        const editor = await mount([{ name: 'showSecureLabel', values: ['false'] }], {
            baseline: { ...BASELINE, ctas: '<a>cta</a>', showSecureLabel: 'true' },
        });
        expect(editor.getFieldState('showSecureLabel')).to.equal('overridden');
        expect(editor.sectionState('Call to action').count.overridden).to.equal(0);
        editor.resetSectionToParent(SECTION_FIELD_NAMES['Call to action']);
        expect(editor.fragment.getField('showSecureLabel')).to.exist;
        editor.resetSettingToDefault('showSecureLabel');
        expect(editor.getFieldState('showSecureLabel')).to.not.equal('overridden');
    });

    it('Reset all on Card framework applies the template change', async () => {
        const editor = await mount([], {
            baseline: { ...BASELINE, variant: 'catalog' },
            isVariation: true,
            variant: 'plans',
        });
        expect(editor.getEffectiveFieldValue('variant')).to.equal('plans');
        resetAll(editor, 'Card framework').click();
        await editor.updateComplete;
        expect(editor.getEffectiveFieldValue('variant')).to.equal('catalog');
        expect(editor.currentVariantMapping).to.deep.equal(getFragmentMapping('catalog'));
    });

    it('shows Reset all only when count.overridden > 0', async () => {
        const inherited = await mount([]);
        expect(resetAll(inherited)).to.not.exist;
        const overridden = await mount([{ name: 'cardTitle', values: ['Own title'] }]);
        const button = resetAll(overridden);
        expect(button).to.exist;
        expect(button.querySelector('sp-icon-undo')).to.exist;
        expect(button.closest('.section-header-row .section-header-actions')).to.exist;
        expect(text(button)).to.equal('Reset all');
    });

    it('Reset all restores every section field including coupled mnemonics and updates badge and field styling immediately', async () => {
        const editor = await mount([
            { name: 'cardTitle', values: ['Own title'] },
            CLEARED_ICON,
            { name: 'mnemonicAlt', multiple: true, values: ['Own alt'] },
            { name: 'mnemonicLink', multiple: true, values: ['https://example.com'] },
            { name: 'mnemonicTooltipText', multiple: true, values: ['Own tooltip'] },
        ]);
        expect(text(badge(editor))).to.equal('All fields overridden');
        resetAll(editor).click();
        await editor.updateComplete;
        for (const name of ['cardTitle', ...editor.constructor.MNEMONIC_FIELDS]) {
            expect(editor.fragment.getField(name), name).to.be.undefined;
        }
        expect(text(badge(editor))).to.equal('Inherited from template baseline');
        expect(editor.sectionState('Card header').count.overridden).to.equal(0);
        expect(resetAll(editor)).to.not.exist;
        expect(editor.querySelector('rte-field#card-title').getAttribute('data-field-state')).to.not.equal('overridden');
    });

    it('section-level Overridden links are replaced while field-level reset icons still work', async () => {
        const editor = await mount([
            { name: 'cardTitle', values: ['Base title'] },
            CLEARED_ICON,
            { name: 'subtitle', values: ['Own subtitle'] },
        ]);
        editor.baselinesController.parent = new Fragment({
            fields: [...INHERITED, { name: 'subtitle', values: ['Base subtitle'] }],
        });
        editor.baselinesController.mnemonicsParent = editor.baselinesController.parent;
        editor.requestUpdate();
        await editor.updateComplete;
        expect(editor.querySelector('#mnemonics .field-reset-button')).to.not.exist;
        expect(editor.querySelector('#whatsIncluded .field-reset-button')).to.not.exist;
        expect(badge(editor)).to.exist;
        expect(resetAll(editor)).to.exist;

        expect(editor.getFieldState('subtitle')).to.equal('overridden');
        const link = editor.querySelector('sp-field-group#subtitle .field-reset-button');
        expect(link).to.exist;
        expect(editor.querySelector('rte-field#card-title').getAttribute('data-field-state')).to.not.equal('overridden');
        link.click();
        await editor.updateComplete;
        expect(editor.fragment.getField('subtitle')).to.be.undefined;
        expect(editor.getFieldState('subtitle')).to.equal('inherited');
        expect(editor.fragment.getField('mnemonicIcon')).to.exist;
    });

    it('shows the inherited value under an overridden field, labelled Baseline on a fragment and Default on a variation', async () => {
        const fields = [{ name: 'cardTitle', values: ['Own title'] }];
        const fragment = await mount(fields);
        const variation = await mount(fields, { isVariation: true });
        const line = (editor) => text(editor.querySelector('sp-field-group#title .field-inherited-text'));
        expect(line(fragment)).to.equal('Baseline: "Base title"');
        expect(line(variation)).to.equal('Default: "Base title"');
        expect(fragment.querySelector('sp-field-group#title .field-inherited-line sp-icon-unlink')).to.exist;
    });

    it('shows no label under inherited fields', async () => {
        const editor = await mount([]);
        expect(editor.querySelector('.field-inherited-line')).to.not.exist;
        expect(editor.textContent).to.not.include('From baseline');
    });

    it('keeps the per-field reset icon visible in edit mode', async () => {
        const previous = Store.viewMode.get();
        Store.viewMode.set('editing');
        try {
            const editor = await mount([{ name: 'subtitle', values: ['Own subtitle'] }], {
                baseline: { ...BASELINE, subtitle: 'Base subtitle' },
            });
            expect(editor.querySelector('sp-field-group#subtitle .field-reset-button')).to.exist;
        } finally {
            Store.viewMode.set(previous);
        }
    });

    it('Reset all keeps fields that have no parent value', async () => {
        const editor = await mount([{ name: 'size', values: ['wide'] }]);
        const variant = editor.fragment.getField('variant').values[0];
        expect(editor.getFieldState('size')).to.equal('no-parent');
        editor.resetSectionToParent(SECTION_FIELD_NAMES['Card framework']);
        expect(editor.fragment.getField('size').values[0]).to.equal('wide');
        expect(editor.fragment.getField('variant').values[0]).to.equal(variant);
    });

    it('counts a field the default fragment leaves empty but the variation fills, and Reset all restores it', async () => {
        const editor = await mount([{ name: 'subtitle', values: ['Own subtitle'] }], {
            isVariation: true,
            baseline: { ...BASELINE, subtitle: '' },
        });
        expect(editor.getFieldState('subtitle')).to.equal('overridden');
        expect(editor.sectionState('Product description').count).to.deep.equal({ overridden: 1, total: 2 });
        expect(text(badge(editor, 'Product description'))).to.equal('1 of 2 fields overridden');
        resetAll(editor, 'Product description').click();
        await editor.updateComplete;
        expect(editor.fragment.getField('subtitle')).to.be.undefined;
        expect(editor.getEffectiveFieldValue('subtitle')).to.be.empty;
        expect(editor.sectionState('Product description').count.overridden).to.equal(0);
    });

    it('counts an empty Subtitle in Product description', async () => {
        const editor = await mount([{ name: 'description', values: ['Own description'] }], {
            baseline: { ...BASELINE, description: 'Base description' },
        });
        expect(editor.getFieldState('subtitle')).to.equal('no-parent');
        expect(text(badge(editor, 'Product description'))).to.equal('1 of 2 fields overridden');
        expect(resetAll(editor, 'Product description')).to.exist;
    });
});
