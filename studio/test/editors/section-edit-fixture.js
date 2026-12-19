import sinon from 'sinon';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import Store from '../../src/store.js';

export const PARENT = {
    cardTitle: 'Parent title',
    description: '<p>Parent description</p>',
    subtitle: 'Parent subtitle',
    mnemonicIcon: 'icon.svg',
};

export const parentFragment = (fields) =>
    new Fragment({ tags: [], fields: Object.entries(fields).map(([name, value]) => ({ name, values: [value] })) });

export const section = (editor, title) => editor.querySelector(`.editor-section[data-section="${title}"]`);

export const click = async (editor, title, selector) => {
    section(editor, title).querySelector(selector).click();
    await editor.updateComplete;
};

export const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim();

/** Registers the mock and cleanup hooks in the calling `describe` and returns its `mount`. */
export function useEditorFixture() {
    let baseMockData;
    const editors = [];
    const stores = [];

    before(async () => {
        baseMockData = await fetch('/test/mocks/adobe/sites/cf/fragments/cc-all-apps').then((res) => res.json());
    });

    afterEach(() => {
        editors.splice(0).forEach((editor) => editor.remove());
        stores.splice(0).forEach((store) => store.dispose?.());
        Store.fragments.inEdit.set(null);
        sinon.restore();
    });

    return async ({ id = 'section-edit-card', own = [], parent = PARENT, variation = true, baseline } = {}) => {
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
        if (variation) editor.localeDefaultFragment = parentFragment(parent);
        Store.fragments.inEdit.set(store);
        document.body.appendChild(editor);
        editors.push(editor);
        await editor.updateComplete;
        return editor;
    };
}
