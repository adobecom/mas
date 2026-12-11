import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { getFragmentMapping } from '../../src/utils.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { buildBaselineParent } from '../../src/baselines/baseline-model.js';

const layer = (id, fields) => ({
    id,
    fields: Object.entries(fields).map(([name, value]) => ({ name, values: [value] })),
});

const CLEARED_ICON = { name: 'mnemonicIcon', multiple: true, values: [''] };
const BASELINE = { cardTitle: 'Base title', mnemonicIcon: 'icon.svg' };

describe('merch-card-editor section edit', () => {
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
                id: 'section-edit-card',
                path: '/content/dam/mas/nala/en_US/section-edit-card',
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
    const edit = (editor, title = 'Card header') => section(editor, title)?.querySelector('.section-edit');
    const click = async (editor, selector, title = 'Card header') => {
        section(editor, title).querySelector(selector).click();
        await editor.updateComplete;
    };
    const resetAll = (editor, title = 'Card header') => section(editor, title)?.querySelector('.section-reset-all');
    const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim();

    const OWN_TITLE = { name: 'cardTitle', values: ['Own title'] };
    const readonlyTexts = (editor, title = 'Card header') =>
        [...section(editor, title).querySelectorAll('.section-readonly-value')].map(text);

    it('shows Edit only while the section still inherits a field', async () => {
        const inherited = await mount([]);
        expect(edit(inherited)).to.exist;
        expect(resetAll(inherited)).to.not.exist;

        const partly = await mount([OWN_TITLE]);
        expect(edit(partly)).to.exist;
        const actions = [...section(partly, 'Card header').querySelector('.section-header-actions').children];
        expect(actions.map((el) => el.className.split(' ')[0])).to.deep.equal(['section-reset-all', 'section-edit']);

        const all = await mount([OWN_TITLE, CLEARED_ICON]);
        expect(Boolean(edit(all))).to.be.false;
        expect(Boolean(resetAll(all))).to.be.true;
        expect(all.isSectionReadOnly('Card header')).to.be.false;
    });

    it('keeps sections with nothing to inherit editable', async () => {
        const editor = await mount([]);
        for (const title of ['Price and Promo', 'Meta data']) {
            expect(edit(editor, title), title).to.not.exist;
            expect(editor.canEditSection(title), title).to.be.false;
        }
        expect(editor.querySelector('#promo-code').closest('[hidden]')).to.be.null;
        const none = await mount([], { baseline: null });
        expect(edit(none)).to.not.exist;
    });

    it('renders inherited values as text with "-" for empty ones', async () => {
        const editor = await mount([], { baseline: { ...BASELINE, description: 'Base description' } });
        expect(readonlyTexts(editor)).to.include('Base title');
        expect(text(section(editor, 'Card header').querySelector('.image-row-name'))).to.equal('icon.svg');
        expect(readonlyTexts(editor, 'Product description')).to.include('-');
        expect(editor.querySelector('#card-title').closest('[hidden]')).to.exist;
    });

    it('keeps the override display of an overridden field in a read-only section', async () => {
        const editor = await mount([OWN_TITLE]);
        const card = section(editor, 'Card header');
        expect(card.querySelector('.field-status-reset')).to.exist;
        expect(text(card)).to.contain('Baseline: "Base title"');
        expect(editor.querySelector('#card-title').closest('[hidden]')).to.be.null;
        expect(card.querySelector('.image-row-name')).to.exist;
    });

    it('edit mode shows only Cancel and Save and edits only that section', async () => {
        const editor = await mount([OWN_TITLE], { baseline: { ...BASELINE, description: 'Base description' } });
        await click(editor, '.section-edit');
        const card = section(editor, 'Card header');
        expect(card.querySelector('.section-edit')).to.not.exist;
        expect(resetAll(editor)).to.not.exist;
        expect(card.querySelector('.section-cancel')).to.exist;
        expect(card.querySelector('.section-save')).to.exist;
        expect(card.querySelector('.field-status-reset')).to.exist;
        expect(editor.querySelector('#card-title').closest('[hidden]')).to.be.null;
        expect(editor.querySelector('#card-subtitle').closest('[hidden]')).to.exist;
    });

    it('Save keeps changes as an override without writing to AEM', async () => {
        const editor = await mount([]);
        const fetchStub = window.fetch;
        let calls = 0;
        window.fetch = (...args) => {
            calls += 1;
            return fetchStub(...args);
        };
        try {
            await click(editor, '.section-edit');
            editor.fragment.updateField('cardTitle', ['Changed']);
            editor.fragmentStore.set(editor.fragment);
            await click(editor, '.section-save');
        } finally {
            window.fetch = fetchStub;
        }
        expect(calls).to.equal(0);
        expect(editor.editingSections.size).to.equal(0);
        expect(editor.getFieldState('cardTitle')).to.equal('overridden');
        expect(text(badge(editor))).to.equal('1 of 2 fields overridden');
        expect(editor.fragmentStore.get().getFieldValue('cardTitle')).to.equal('Changed');
        expect(editor.fragmentStore.get().hasChanges).to.be.true;
    });

    it('Cancel reverts changes and resets made since Edit', async () => {
        const editor = await mount([OWN_TITLE]);
        const before = structuredClone(
            editor.fragment.fields.filter(({ name }) => ['cardTitle', 'mnemonicIcon'].includes(name)),
        );
        const badgeBefore = text(badge(editor));
        await click(editor, '.section-edit');
        editor.fragmentStore.resetFieldToParent('cardTitle');
        editor.requestUpdate();
        await editor.updateComplete;
        expect(text(badge(editor))).to.not.equal(badgeBefore);
        await click(editor, '.section-cancel');
        const after = editor.fragment.fields.filter(({ name }) => ['cardTitle', 'mnemonicIcon'].includes(name));
        expect(after).to.have.deep.members(before);
        expect(editor.editingSections.size).to.equal(0);
        expect(text(badge(editor))).to.equal(badgeBefore);
        expect(edit(editor)).to.exist;
    });

    it('unlocks the callout field through its own Callout text section', async () => {
        const editor = await mount([], { baseline: { ...BASELINE, callout: '<p>Base callout</p>' } });
        editor.currentVariantMapping = { callout: { tag: 'div', slot: 'callout-content' } };
        await editor.updateComplete;
        expect(Boolean(section(editor, 'Callout text'))).to.be.true;
        const input = () => editor.querySelector('[data-section="Callout text"] [data-field="callout"]');
        expect(input().closest('[hidden]')).to.exist;
        editor.editSection('Callout text');
        await editor.updateComplete;
        expect(input().closest('[hidden]')).to.be.null;
    });
});
