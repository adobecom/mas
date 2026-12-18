import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { buildBaselineParent } from '../../src/baselines/baseline-model.js';
import Events from '../../src/events.js';
import Store from '../../src/store.js';

const PARENT = {
    cardTitle: 'Parent title',
    description: '<p>Parent description</p>',
    subtitle: 'Parent subtitle',
    mnemonicIcon: 'icon.svg',
};
const DESCRIPTION = 'Product description';

describe('merch-card-editor overrides', () => {
    let baseMockData;
    before(async () => {
        baseMockData = await fetch('/test/mocks/adobe/sites/cf/fragments/cc-all-apps').then((res) => res.json());
    });

    const editors = [];
    const stores = [];

    const toFragmentFields = (own) => [
        ...baseMockData.fields
            .filter(({ name }) => name !== 'variant' && !own.some((field) => field.name === name))
            .map((field) => ({ ...field, values: [] })),
        { name: 'variant', values: ['catalog'] },
        ...own,
    ];

    const parentFragment = (parent = PARENT) =>
        new Fragment({
            tags: [],
            fields: Object.entries(parent).map(([name, value]) => ({ name, values: [value] })),
        });

    const mountFields = async (fields, { parent = PARENT, baseline = false } = {}) => {
        const editor = document.createElement('merch-card-editor');
        editor.isVariation = !baseline;
        const store = generateFragmentStore(
            new Fragment({
                ...structuredClone(baseMockData),
                id: 'overrides-card',
                path: '/content/dam/mas/nala/en_US/overrides-card',
                fields,
            }),
            null,
            { lazy: true },
        );
        stores.push(store);
        editor.fragmentStore = store;
        editor.baselinesController.hostUpdate = () => {};
        if (baseline) {
            const { fragment, sources } = buildBaselineParent(
                {
                    fragmentBaseline: {
                        id: 't',
                        fields: Object.entries(parent).map(([name, value]) => ({ name, values: [value] })),
                    },
                },
                editor.fragment,
            );
            editor.baselinesController.parent = fragment;
            editor.baselinesController.mnemonicsParent = fragment;
            editor.baselinesController.sources = sources;
        } else {
            editor.localeDefaultFragment = parentFragment(parent);
        }
        Store.fragments.inEdit.set(store);
        document.body.appendChild(editor);
        editors.push(editor);
        await editor.updateComplete;
        return editor;
    };

    const mount = (own = [], options) => mountFields(toFragmentFields(own), options);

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
    const badge = (editor, title = DESCRIPTION) => {
        const el = section(editor, title).querySelector('.section-badge');
        return { state: el?.dataset.state, text: text(el) };
    };
    const sourceOf = (editor) => editor.localeDefaultFragment?.fields ?? editor.baselinesController.parent.fields;

    describe('sidebar Save closes edit mode', () => {
        it('keeps the changed field overridden with its value', async () => {
            const editor = await mount();
            await click(editor, DESCRIPTION, '.section-edit');
            editor.fragmentStore.updateField('subtitle', ['Changed']);
            Events.fragmentSaved.emit(editor.fragment.id);
            await editor.updateComplete;
            const description = section(editor, DESCRIPTION);
            expect(Boolean(description.querySelector('.section-save'))).to.be.false;
            expect(Boolean(description.querySelector('.section-cancel'))).to.be.false;
            expect(editor.sectionEdits.size).to.equal(0);
            expect(editor.getFieldState('subtitle')).to.equal('overridden');
            expect(editor.fragment.getFieldValue('subtitle', 0)).to.equal('Changed');
        });

        it('resets edit mode only for the id of the open card', async () => {
            const editor = await mount();
            await click(editor, DESCRIPTION, '.section-edit');
            Events.fragmentSaved.emit('other-id');
            await editor.updateComplete;
            const description = section(editor, DESCRIPTION);
            expect(Boolean(description.querySelector('.section-save'))).to.be.true;
            expect(Boolean(description.querySelector('.section-cancel'))).to.be.true;
            expect(editor.sectionEdits.has(DESCRIPTION)).to.be.true;
            Events.fragmentSaved.emit(editor.fragment.id);
            await editor.updateComplete;
            expect(Boolean(description.querySelector('.section-save'))).to.be.false;
            expect(Boolean(description.querySelector('.section-cancel'))).to.be.false;
        });

        it('ignores a save after the editor is disconnected', async () => {
            const editor = await mount();
            const id = editor.fragment.id;
            editor.disconnectedCallback();
            const edits = new Map([[DESCRIPTION, {}]]);
            editor.sectionEdits = edits;
            Events.fragmentSaved.emit(id);
            expect(editor.sectionEdits).to.equal(edits);
            expect(editor.sectionEdits.size).to.equal(1);
        });
    });

    describe('save and reopen a variation', () => {
        const OWN = [
            { name: 'subtitle', values: ['Own subtitle'] },
            { name: 'description', values: [PARENT.description] },
        ];

        it('keeps overrides and stores a value set back to the parent as []', async () => {
            const editor = await mount(OWN);
            expect(editor.getFieldState('description')).to.equal('same-as-parent');
            const before = badge(editor);
            const saved = editor.fragment.prepareVariationForSave(editor.localeDefaultFragment);
            expect(saved.getField('description').values).to.deep.equal([]);
            expect(saved.getField('subtitle').values).to.deep.equal(['Own subtitle']);

            const reopened = await mountFields(saved.fields);
            expect(reopened.getFieldState('subtitle')).to.equal('overridden');
            expect(reopened.fragment.getFieldValue('subtitle', 0)).to.equal('Own subtitle');
            expect(reopened.getFieldState('description')).to.equal('inherited');
            const description = section(reopened, DESCRIPTION);
            expect(Boolean(description.querySelector('sp-textfield#card-subtitle'))).to.be.true;
            expect(text(description.querySelector('#description .section-readonly-value'))).to.equal('Parent description');
            expect(badge(reopened)).to.deep.equal(before);
        });

        it('shows a new default fragment value for the inherited field only', async () => {
            const editor = await mount(OWN);
            const saved = editor.fragment.prepareVariationForSave(editor.localeDefaultFragment);
            const newDescription = '<p>New parent description</p>';
            const reopened = await mountFields(saved.fields, { parent: { ...PARENT, description: newDescription } });
            const description = section(reopened, DESCRIPTION);
            expect(text(description.querySelector('#description .section-readonly-value'))).to.equal('New parent description');
            expect(reopened.getEffectiveFieldValue('description')).to.equal(newDescription);
            expect(reopened.getFieldState('subtitle')).to.equal('overridden');
            expect(reopened.getEffectiveFieldValue('subtitle')).to.equal('Own subtitle');
        });
    });

    describe('source never changes', () => {
        const run = async (editor) => {
            const before = structuredClone(sourceOf(editor));
            const unchanged = () => expect(sourceOf(editor)).to.deep.equal(before);

            await click(editor, DESCRIPTION, '.section-edit');
            unchanged();
            editor.fragmentStore.updateField('subtitle', ['Changed']);
            editor.fragmentStore.updateField('description', ['<p>Changed</p>']);
            unchanged();
            await click(editor, DESCRIPTION, '.section-save');
            unchanged();
            await editor.resetFieldToParent('subtitle');
            unchanged();
            editor.fragmentStore.updateField('subtitle', ['Own again']);
            editor.fragmentStore.updateField('description', ['<p>Own again</p>']);
            await editor.updateComplete;
            await click(editor, DESCRIPTION, '.section-reset-all');
            expect(editor.getFieldState('subtitle')).to.equal('inherited');
            unchanged();
            await click(editor, DESCRIPTION, '.section-edit');
            editor.fragmentStore.updateField('subtitle', ['Changed']);
            await click(editor, DESCRIPTION, '.section-cancel');
            unchanged();
        };

        it('holds for a variation and its default fragment', async () => {
            await run(await mount());
        });

        it('holds for a fragment connected to a baseline', async () => {
            const editor = await mount([], { baseline: true });
            expect(editor.baselinesController.parent).to.exist;
            await run(editor);
        });
    });

    describe('existing stored data opens without a data change', () => {
        const open = async (own, options) => {
            const input = structuredClone(own);
            const editor = await mount(own, options);
            expect(editor.fragment.hasChanges).to.be.false;
            for (const field of input) {
                expect(editor.fragment.getField(field.name), field.name).to.deep.include(field);
            }
            return editor;
        };

        it('treats [] as inherited and read-only', async () => {
            const editor = await open([{ name: 'subtitle', values: [] }]);
            expect(editor.getFieldState('subtitle')).to.equal('inherited');
            expect(Boolean(section(editor, DESCRIPTION).querySelector('#subtitle .section-readonly-value'))).to.be.true;
            expect(badge(editor)).to.deep.equal({ state: 'inherited', text: 'Inherited from default fragment' });
        });

        it("treats [''] on a single-value field as inherited and read-only", async () => {
            const editor = await open([{ name: 'subtitle', values: [''] }]);
            expect(editor.getFieldState('subtitle')).to.equal('inherited');
            expect(Boolean(section(editor, DESCRIPTION).querySelector('#subtitle .section-readonly-value'))).to.be.true;
            expect(badge(editor).state).to.equal('inherited');
        });

        it('treats an explicit empty value on a multi-value field as overridden and editable', async () => {
            const editor = await open([{ name: 'mnemonicIcon', multiple: true, values: [''] }]);
            expect(editor.getFieldState('mnemonicIcon')).to.equal('overridden');
            expect(Boolean(section(editor, 'Card header').querySelector('mas-multifield'))).to.be.true;
            expect(badge(editor, 'Card header').text).to.equal('1 of 2 fields overridden');
        });

        it('counts a value equal to the parent as inherited', async () => {
            const editor = await open([{ name: 'subtitle', values: [PARENT.subtitle] }]);
            expect(editor.getFieldState('subtitle')).to.equal('same-as-parent');
            expect(Boolean(section(editor, DESCRIPTION).querySelector('#subtitle .section-readonly-value'))).to.be.true;
            expect(badge(editor).state).to.equal('inherited');
        });

        it('keeps an own mnemonicIcon with mnemonicAlt editable and counted', async () => {
            const editor = await open([
                { name: 'mnemonicIcon', multiple: true, values: ['own.svg'] },
                { name: 'mnemonicAlt', multiple: true, values: ['Own alt'] },
            ]);
            expect(editor.getMnemonicsFieldState()).to.equal('overridden');
            expect(Boolean(section(editor, 'Card header').querySelector('mas-multifield'))).to.be.true;
            expect(badge(editor, 'Card header').text).to.equal('1 of 2 fields overridden');
        });
    });
});
