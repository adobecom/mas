import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import Events from '../../src/events.js';
import Store from '../../src/store.js';

const PARENT = {
    cardTitle: 'Parent title',
    description: '<p>Parent description</p>',
    subtitle: 'Parent subtitle',
    mnemonicIcon: 'icon.svg',
};

describe('merch-card-editor overrides and persistence', () => {
    let baseMockData;
    before(async () => {
        baseMockData = await fetch('/test/mocks/adobe/sites/cf/fragments/cc-all-apps').then((res) => res.json());
    });

    const editors = [];
    const stores = [];

    const mount = async ({ id = 'overrides-card', own = [], parent = PARENT, variation = true, baseline } = {}) => {
        const editor = document.createElement('merch-card-editor');
        editor.isVariation = variation;
        const store = generateFragmentStore(
            new Fragment({
                ...structuredClone(baseMockData),
                id,
                path: `/content/dam/mas/nala/en_US/${id}`,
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
        if (baseline) editor.baselinesController.parent = baseline;
        if (variation) {
            editor.localeDefaultFragment = new Fragment({
                tags: [],
                fields: Object.entries(parent).map(([name, value]) => ({ name, values: [value] })),
            });
        }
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
    const savedFields = (editor) => editor.fragment.prepareVariationForSave(editor.localeDefaultFragment).fields;
    const simulateSidebarSave = async (editor) => {
        editor.fragmentStore.refreshFrom(editor.fragment.prepareVariationForSave(editor.localeDefaultFragment));
        Events.fragmentSaved.emit(editor.fragment.id);
        await editor.updateComplete;
    };
    const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim();

    describe('sidebar Save', () => {
        it('closes edit mode so Cancel cannot restore values from before the save', async () => {
            const editor = await mount();
            await click(editor, 'Product description', '.section-edit');
            editor.fragmentStore.updateField('subtitle', ['Changed']);
            await editor.updateComplete;
            await simulateSidebarSave(editor);
            section(editor, 'Product description').querySelector('.section-cancel')?.click();
            await editor.updateComplete;
            const description = section(editor, 'Product description');
            expect(editor.fragment.getFieldValue('subtitle', 0)).to.equal('Changed');
            expect(editor.getFieldState('subtitle')).to.equal('overridden');
            expect(description.querySelector('.section-cancel')).to.not.exist;
            expect(description.querySelector('.section-save')).to.not.exist;
            expect(description.querySelector('.section-edit')).to.exist;
            expect(editor.fragment.fields).to.deep.equal(editor.fragment.initialValue.fields);
        });

        it('closes every open section for the same id', async () => {
            const editor = await mount();
            await click(editor, 'Product description', '.section-edit');
            await click(editor, 'Card header', '.section-edit');
            Events.fragmentSaved.emit(editor.fragment.id);
            await editor.updateComplete;
            for (const title of ['Product description', 'Card header']) {
                expect(section(editor, title).querySelector('.section-cancel'), title).to.not.exist;
                expect(section(editor, title).querySelector('.section-save'), title).to.not.exist;
            }
        });

        it('leaves sections open for a different id and Cancel still restores', async () => {
            const editor = await mount();
            await click(editor, 'Product description', '.section-edit');
            await click(editor, 'Card header', '.section-edit');
            editor.fragmentStore.updateField('subtitle', ['Changed']);
            Events.fragmentSaved.emit('another-id');
            await editor.updateComplete;
            for (const title of ['Product description', 'Card header']) {
                expect(section(editor, title).querySelector('.section-cancel'), title).to.exist;
                expect(section(editor, title).querySelector('.section-save'), title).to.exist;
            }
            await click(editor, 'Product description', '.section-cancel');
            expect(editor.getFieldState('subtitle')).to.equal('inherited');
        });

        it('does not throw without a fragment store', async () => {
            const editor = await mount();
            const { fragmentStore } = editor;
            editor.fragmentStore = null;
            expect(() => Events.fragmentSaved.emit('overrides-card')).to.not.throw();
            editor.fragmentStore = fragmentStore;
        });

        it('stops listening once the editor is removed', async () => {
            const editor = await mount();
            await click(editor, 'Product description', '.section-edit');
            const edits = editor.sectionEdits;
            await editor.updateComplete;
            editor.remove();
            Events.fragmentSaved.emit(editor.fragment.id);
            expect(editor.sectionEdits).to.equal(edits);
            expect(edits.size).to.equal(1);
        });
    });

    describe('save and reopen', () => {
        const own = [{ name: 'subtitle', values: ['Own subtitle'] }];

        it('keeps overrides and stores inherited fields as empty', async () => {
            const editor = await mount({ own });
            editor.fragmentStore.updateField('description', [PARENT.description]);
            editor.fragmentStore.updateField('cardTitle', ['']);
            const fields = savedFields(editor).filter(({ name }) => ['subtitle', 'description', 'cardTitle'].includes(name));
            await editor.updateComplete;
            editor.remove();
            const reopened = await mount({ own: fields.map(({ name, values }) => ({ name, values })) });
            expect(reopened.fragment.getFieldValue('subtitle', 0)).to.equal('Own subtitle');
            expect(reopened.getFieldState('subtitle')).to.equal('overridden');
            for (const name of ['cardTitle', 'description']) {
                const stored = reopened.fragment.fields.find((field) => field.name === name).values;
                expect(
                    stored.every((value) => value === ''),
                    name,
                ).to.be.true;
                expect(reopened.getFieldState(name), name).to.not.equal('overridden');
            }
            expect(
                text(section(reopened, 'Product description').querySelector('#description .section-readonly-value')),
            ).to.equal('Parent description');
            expect(reopened.fragment.hasChanges).to.be.false;
        });

        it('shows the new value of a changed default fragment', async () => {
            const editor = await mount({ parent: { ...PARENT, cardTitle: 'New parent title' }, own });
            expect(editor.fragment.getFieldValue('subtitle', 0)).to.equal('Own subtitle');
            expect(editor.getFieldState('cardTitle')).to.equal('inherited');
            expect(text(section(editor, 'Card header').querySelector('#title .section-readonly-value'))).to.equal(
                'New parent title',
            );
        });
    });

    describe('never writes to the default fragment or baselines', () => {
        const baseline = () =>
            new Fragment({
                tags: [],
                fields: [
                    { name: 'subtitle', values: ['Baseline subtitle'] },
                    { name: 'description', values: ['<p>Baseline description</p>'] },
                ],
            });

        for (const variation of [true, false]) {
            it(`keeps both untouched for a ${variation ? 'variation' : 'top-level card'}`, async () => {
                const editor = await mount({
                    variation,
                    baseline: baseline(),
                    own: [{ name: 'subtitle', values: ['Own subtitle'] }],
                });
                const parentCopy = structuredClone(editor.localeDefaultFragment?.fields ?? null);
                const baselineCopy = structuredClone(editor.baselinesController.parent.fields);
                const expectUntouched = () => {
                    expect(editor.localeDefaultFragment?.fields ?? null).to.deep.equal(parentCopy);
                    expect(editor.baselinesController.parent.fields).to.deep.equal(baselineCopy);
                };

                await click(editor, 'Product description', '.section-edit');
                editor.fragmentStore.updateField('subtitle', ['Changed']);
                await click(editor, 'Product description', '.section-save');
                expectUntouched();

                editor.fragmentStore.resetFieldToParent(
                    'subtitle',
                    editor.inheritanceParent?.getFieldValues?.('subtitle') ?? [],
                );
                await editor.updateComplete;
                expectUntouched();

                editor.fragmentStore.updateField('subtitle', ['Again']);
                await editor.updateComplete;
                await click(editor, 'Product description', '.section-reset-all');
                expectUntouched();

                await click(editor, 'Product description', '.section-edit');
                editor.fragmentStore.updateField('description', ['<p>Changed</p>']);
                await click(editor, 'Product description', '.section-cancel');
                expectUntouched();
            });
        }
    });

    describe('existing stored shapes', () => {
        it('opens empty and single-value explicit empty subtitles as inherited', async () => {
            for (const values of [[], ['']]) {
                const editor = await mount({ own: [{ name: 'subtitle', values }] });
                expect(editor.getFieldState('subtitle')).to.equal('inherited');
                expect(section(editor, 'Product description').querySelector('rte-field')).to.not.exist;
                expect(editor.fragment.hasChanges).to.be.false;
                await editor.updateComplete;
                editor.remove();
            }
        });

        it('opens an explicit empty multi-value field as overridden', async () => {
            const editor = await mount({ own: [{ name: 'mnemonicIcon', multiple: true, values: [''] }] });
            expect(editor.getMnemonicsFieldState()).to.equal('overridden');
            expect(section(editor, 'Card header').querySelector('#mnemonics img')).to.not.exist;
            expect(editor.fragment.hasChanges).to.be.false;
        });

        it('counts a value equal to the parent as not overridden', async () => {
            const editor = await mount({ own: [{ name: 'subtitle', values: [PARENT.subtitle] }] });
            expect(editor.getFieldState('subtitle')).to.equal('same-as-parent');
            expect(editor.sectionState('Product description').count.overridden).to.equal(0);
            expect(section(editor, 'Product description').querySelector('.section-badge')?.getAttribute('data-state')).to.equal(
                'inherited',
            );
            expect(editor.fragment.hasChanges).to.be.false;
        });

        it('opens an own mnemonic icon with its own alt text', async () => {
            const editor = await mount({
                own: [
                    { name: 'mnemonicIcon', multiple: true, values: ['own.svg'] },
                    { name: 'mnemonicAlt', multiple: true, values: ['Own alt'] },
                ],
            });
            expect(editor.getMnemonicsFieldState()).to.equal('overridden');
            expect(editor.mnemonics.map(({ icon, alt }) => ({ icon, alt }))).to.deep.equal([
                { icon: 'own.svg', alt: 'Own alt' },
            ]);
            expect(editor.fragment.hasChanges).to.be.false;
        });
    });
});
