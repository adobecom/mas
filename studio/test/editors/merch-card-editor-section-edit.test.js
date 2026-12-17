import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { SECTION_FIELD_NAMES } from '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import Store from '../../src/store.js';

const PARENT = {
    cardTitle: 'Parent title',
    description: '<p>Parent description</p>',
    subtitle: 'Parent subtitle',
    mnemonicIcon: 'icon.svg',
};

describe('merch-card-editor section edit', () => {
    let baseMockData;
    before(async () => {
        baseMockData = await fetch('/test/mocks/adobe/sites/cf/fragments/cc-all-apps').then((res) => res.json());
    });

    const editors = [];
    const stores = [];

    const mount = async (own = [], parent = PARENT) => {
        const editor = document.createElement('merch-card-editor');
        editor.isVariation = true;
        const store = generateFragmentStore(
            new Fragment({
                ...structuredClone(baseMockData),
                id: 'section-edit-card',
                path: '/content/dam/mas/nala/en_US/section-edit-card',
                fields: [
                    ...baseMockData.fields
                        .filter(({ name }) => name !== 'variant' && !own.some((field) => field.name === name))
                        .map((field) => ({ ...field, values: [] })),
                    { name: 'variant', values: ['catalog'] },
                    ...own,
                ],
            }),
            null,
            { lazy: true },
        );
        stores.push(store);
        editor.fragmentStore = store;
        editor.baselinesController.hostUpdate = () => {};
        editor.localeDefaultFragment = new Fragment({
            tags: [],
            fields: Object.entries(parent).map(([name, value]) => ({ name, values: [value] })),
        });
        Store.fragments.inEdit.set(store);
        document.body.appendChild(editor);
        editors.push(editor);
        await editor.updateComplete;
        return editor;
    };

    afterEach(() => {
        editors.splice(0).forEach((editor) => editor.remove());
        stores.splice(0).forEach((store) => store.dispose?.());
        Store.fragments.inEdit.set(null);
        sinon.restore();
    });

    const section = (editor, title) => editor.querySelector(`.editor-section[data-section="${title}"]`);
    const click = async (editor, title, selector) => {
        section(editor, title).querySelector(selector).click();
        await editor.updateComplete;
    };
    const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim();

    it('shows inherited fields as read-only text, with "-" for an empty value', async () => {
        const editor = await mount([], { ...PARENT, subtitle: '' });
        const description = section(editor, 'Product description');
        expect(description.querySelector('rte-field')).to.not.exist;
        expect(description.querySelector('sp-textfield')).to.not.exist;
        expect(text(description.querySelector('#description .section-readonly-value'))).to.equal('Parent description');
        expect(text(description.querySelector('#subtitle .section-readonly-value'))).to.equal('-');
        expect(description.querySelector('.section-edit')).to.exist;
        expect(description.hasAttribute('inert')).to.be.false;
    });

    it('shows the Card header icon as label, thumbnail and file name without menu or Add visual', async () => {
        const editor = await mount();
        const header = section(editor, 'Card header');
        expect(header.querySelector('mas-multifield')).to.not.exist;
        expect(text(header.querySelector('#mnemonics sp-field-label'))).to.equal('Icon');
        expect(text(header.querySelector('#mnemonics .section-readonly-row'))).to.equal('icon.svg');
        expect(header.querySelector('#mnemonics img')).to.exist;
        expect(header.textContent).to.not.contain('Add visual');
    });

    it('keeps overridden fields editable without Edit', async () => {
        const editor = await mount([{ name: 'subtitle', values: ['Own subtitle'] }]);
        const description = section(editor, 'Product description');
        expect(description.querySelector('sp-textfield#card-subtitle')).to.exist;
        expect(description.querySelector('#subtitle .field-status-reset, #subtitle [data-field-state="overridden"]')).to.exist;
        expect(description.querySelector('rte-field#description')).to.not.exist;
    });

    it('places Edit after Reset all and keeps Reset all clickable', async () => {
        const editor = await mount([{ name: 'subtitle', values: ['Own subtitle'] }]);
        const actions = section(editor, 'Product description').querySelector('.section-header-actions');
        const [first, second] = [...actions.children].map((el) => el.className);
        expect(first).to.contain('section-reset-all');
        expect(second).to.contain('section-edit');
        const edit = actions.querySelector('.section-edit');
        expect(edit.getAttribute('variant')).to.equal('secondary');
        expect(edit.getAttribute('treatment')).to.equal('outline');
        expect(edit.getAttribute('size')).to.equal('m');
        expect(edit.querySelector('sp-icon-edit')).to.exist;
    });

    it('shows Reset all and no Edit when every field is overridden', async () => {
        const own = [
            { name: 'description', values: ['<p>Own</p>'] },
            { name: 'subtitle', values: ['Own subtitle'] },
        ];
        const editor = await mount(own);
        const description = section(editor, 'Product description');
        expect(description.querySelector('.section-reset-all')).to.exist;
        expect(description.querySelector('.section-edit')).to.not.exist;
    });

    it('Edit makes the section editable and shows Cancel then Save without Reset all', async () => {
        const editor = await mount([{ name: 'subtitle', values: ['Own subtitle'] }]);
        await click(editor, 'Product description', '.section-edit');
        const description = section(editor, 'Product description');
        expect(description.querySelector('rte-field#description')).to.exist;
        expect(description.querySelector('.section-reset-all')).to.not.exist;
        expect(description.querySelector('.section-edit')).to.not.exist;
        const actions = description.querySelector('.section-header-actions');
        const classes = [...actions.children].map((el) => el.className);
        expect(classes[0]).to.contain('section-cancel');
        expect(classes[1]).to.contain('section-save');
        expect(actions.querySelector('.section-cancel').getAttribute('treatment')).to.equal('outline');
        expect(actions.querySelector('.section-cancel').getAttribute('variant')).to.equal('secondary');
        expect(actions.querySelector('.section-save').getAttribute('treatment')).to.equal('fill');
        expect(actions.querySelector('.section-save').getAttribute('variant')).to.equal('primary');
        expect(section(editor, 'Card header').querySelector('rte-field')).to.not.exist;
    });

    it('Save keeps the change as an override without writing to AEM', async () => {
        const editor = await mount();
        const fetchSpy = sinon.spy(window, 'fetch');
        await click(editor, 'Product description', '.section-edit');
        editor.fragmentStore.updateField('subtitle', ['Changed']);
        await editor.updateComplete;
        await click(editor, 'Product description', '.section-save');
        const description = section(editor, 'Product description');
        expect(description.querySelector('.section-save')).to.not.exist;
        expect(editor.fragment.getFieldValue('subtitle', 0)).to.equal('Changed');
        expect(editor.getFieldState('subtitle')).to.equal('overridden');
        expect(description.querySelector('sp-textfield#card-subtitle')).to.exist;
        expect(fetchSpy.called).to.be.false;
    });

    it('Cancel restores the fields and hasChanges and rebuilds the preview', async () => {
        const editor = await mount();
        Store.editor.resetChanges();
        await click(editor, 'Product description', '.section-edit');
        editor.fragmentStore.updateField('subtitle', ['Changed']);
        editor.fragmentStore.updateField('description', ['<p>Changed</p>']);
        expect(Store.editor.hasChanges).to.be.true;
        const setSpy = sinon.spy(editor.fragmentStore, 'set');
        const discard = sinon.spy(editor.fragment, 'discardChanges');
        const refresh = sinon.spy(editor.fragment, 'refreshFrom');
        await click(editor, 'Product description', '.section-cancel');
        expect(editor.getFieldState('subtitle')).to.equal('inherited');
        expect(editor.getFieldState('description')).to.equal('inherited');
        expect(Store.editor.hasChanges).to.be.false;
        expect(setSpy.calledOnce).to.be.true;
        expect(discard.called).to.be.false;
        expect(refresh.called).to.be.false;
        const description = section(editor, 'Product description');
        expect(description.querySelector('.section-edit')).to.exist;
        expect(description.querySelector('rte-field')).to.not.exist;
    });

    it('Cancel keeps hasChanges true when the card had changes before Edit', async () => {
        const editor = await mount();
        editor.fragmentStore.updateField('cardTitle', ['Own title']);
        expect(Store.editor.hasChanges).to.be.true;
        await click(editor, 'Product description', '.section-edit');
        editor.fragmentStore.updateField('subtitle', ['Changed']);
        await click(editor, 'Product description', '.section-cancel');
        expect(Store.editor.hasChanges).to.be.true;
        expect(editor.fragment.getFieldValue('cardTitle', 0)).to.equal('Own title');
    });

    it('Cancel keeps a change made to an overridden Card header field during Edit', async () => {
        const editor = await mount([{ name: 'cardTitle', values: ['Own title'] }]);
        Store.editor.resetChanges();
        editor.fragment.hasChanges = false;
        await click(editor, 'Product description', '.section-edit');
        editor.fragmentStore.updateField('cardTitle', ['Edited header title']);
        await click(editor, 'Product description', '.section-cancel');
        expect(editor.fragment.getFieldValue('cardTitle', 0)).to.equal('Edited header title');
        expect(Store.editor.hasChanges).to.be.true;
    });

    it('Cancel keeps hasChanges true while another section in edit mode has changes', async () => {
        const editor = await mount();
        Store.editor.resetChanges();
        await click(editor, 'Product description', '.section-edit');
        await click(editor, 'Card header', '.section-edit');
        editor.fragmentStore.updateField('cardTitle', ['Changed title']);
        editor.fragmentStore.updateField('subtitle', ['Changed']);
        await click(editor, 'Product description', '.section-cancel');
        expect(Store.editor.hasChanges).to.be.true;
        await click(editor, 'Card header', '.section-cancel');
        expect(Store.editor.hasChanges).to.be.false;
    });

    it('Cancel leaves the referenced fragments flag alone', async () => {
        const editor = await mount();
        Store.editor.resetChanges();
        await click(editor, 'Product description', '.section-edit');
        Store.editor.referencedFragmentStoresHaveChanges.set(true);
        await click(editor, 'Product description', '.section-cancel');
        expect(Store.editor.referencedFragmentStoresHaveChanges.get()).to.be.true;
        Store.editor.referencedFragmentStoresHaveChanges.set(false);
    });

    it('keeps Price and Promo and Meta data editable with no badge and no Edit', async () => {
        const editor = await mount();
        for (const title of ['Price and Promo', 'Meta data']) {
            expect(section(editor, title).querySelector('.section-edit'), title).to.not.exist;
            expect(section(editor, title).querySelector('.section-badge'), title).to.not.exist;
        }
        expect(section(editor, 'Price and Promo').querySelector('sp-textfield#promo-code')).to.exist;
    });

    it('puts Edit right of the Staged switch in Card framework and shows Fragment title as a text grid', async () => {
        const editor = await mount([], {});
        editor.fragment.title = 'MERCH card default';
        editor.localeDefaultFragment.title = 'MERCH card default';
        editor.localeDefaultFragment.fields.push({ name: 'variant', values: ['catalog'] });
        editor.requestUpdate();
        await editor.updateComplete;
        const framework = section(editor, 'Card framework');
        const staged = framework.querySelector('.section-staged-status');
        const edit = framework.querySelector('.section-edit');
        expect(staged.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).to.be.ok;
        expect(staged.parentElement).to.equal(edit.parentElement);
        expect(text(framework.querySelector('.section-readonly-subheading'))).to.equal('Fragment title');
        expect(framework.querySelectorAll('#fragment-title-group .two-column-grid .section-readonly-value').length).to.equal(2);
        expect(framework.querySelector('sp-textfield')).to.not.exist;
    });

    it('lists the real fields behind each section from the title, with Org and State in Card framework', () => {
        expect(SECTION_FIELD_NAMES['Card framework']).to.include.members(['org', 'state']);
        expect(SECTION_FIELD_NAMES['Card header']).to.include('mnemonicIcon');
    });
});
