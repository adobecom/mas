import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { VARIANT_NAMES } from '../../src/editors/variant-picker.js';
import '../../../web-components/src/merch-card.js';
import { getFragmentMapping } from '../../src/utils.js';

describe('merch-card-editor Card size visibility', () => {
    const plansSizes = getFragmentMapping(VARIANT_NAMES.PLANS).size;

    function makeEditor(variant, size) {
        const emptyFields = [
            'cardName',
            'osi',
            'cardTitle',
            'subtitle',
            'backgroundImage',
            'backgroundImageAltText',
            'description',
            'prices',
            'ctas',
            'backgroundColor',
        ];
        const fragment = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [
                { name: 'variant', values: [variant] },
                { name: 'size', values: size ? [size] : [] },
                ...emptyFields.map((name) => ({ name, values: [] })),
            ],
            tags: [],
            title: '',
            description: '',
        });
        const store = generateFragmentStore(fragment);
        const MerchCardEditor = customElements.get('merch-card-editor');
        const editor = new MerchCardEditor();
        editor.fragmentStore = store;
        editor.updateFragment = ({ target }) => {
            store.updateField(target.dataset.field, [target.value]);
        };
        document.body.append(editor);
        return { editor, store };
    }

    async function finishRendering(editor) {
        await editor.updateComplete;
        editor.fieldsReady = true;
        await editor.updateComplete;
    }

    async function switchTemplate(editor, variant) {
        const picker = editor.querySelector('#card-variant');
        picker.value = variant;
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        await editor.updateComplete;
    }

    afterEach(() => {
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    it('shows Card size only when the selected template has at least one size', async () => {
        expect(plansSizes.length).to.be.greaterThan(0);
        expect(getFragmentMapping(VARIANT_NAMES.PRODUCT).size?.length ?? 0).to.equal(0);

        const plans = makeEditor(VARIANT_NAMES.PLANS);
        await finishRendering(plans.editor);
        expect(plans.editor.querySelector('sp-field-group#size')).to.exist;

        const product = makeEditor(VARIANT_NAMES.PRODUCT);
        await finishRendering(product.editor);
        expect(product.editor.querySelector('sp-field-group#size')).to.be.null;
    });

    it('keeps the Card size picker and its options on Plans', async () => {
        const { editor, store } = makeEditor(VARIANT_NAMES.PLANS);
        await finishRendering(editor);

        const group = editor.querySelector('sp-field-group#size');
        const picker = group.querySelector('sp-picker');
        expect(group.querySelector('sp-field-label').textContent.trim()).to.equal('Card Size');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.deep.equal([
            'Default',
            ...plansSizes,
        ]);

        picker.value = plansSizes[0];
        picker.dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('size')).to.equal(plansSizes[0]);
    });

    it('shows or hides Card size right away when the Template changes', async () => {
        const { editor, store } = makeEditor(VARIANT_NAMES.PLANS, plansSizes[0]);
        await finishRendering(editor);
        expect(editor.querySelector('sp-field-group#size')).to.exist;

        await switchTemplate(editor, VARIANT_NAMES.PRODUCT);
        expect(editor.querySelector('sp-field-group#size')).to.be.null;

        await switchTemplate(editor, VARIANT_NAMES.PLANS);
        expect(editor.querySelector('sp-field-group#size')).to.exist;
        expect(store.get().getFieldValue('size')).to.equal(plansSizes[0]);
    });

    it('keeps a stored size on a template without sizes when the field is hidden', async () => {
        const { editor, store } = makeEditor(VARIANT_NAMES.PRODUCT, plansSizes[0]);
        await finishRendering(editor);
        editor.toggleFields();
        await editor.updateComplete;

        expect(editor.querySelector('sp-field-group#size')).to.be.null;
        expect(store.get().getFieldValue('size')).to.equal(plansSizes[0]);

        await switchTemplate(editor, VARIANT_NAMES.PLANS);
        expect(editor.querySelector('sp-field-group#size sp-picker').value).to.equal(plansSizes[0]);
    });

    it('renders without Card size for an unknown template', async () => {
        const { editor } = makeEditor('not-a-template');
        await finishRendering(editor);
        expect(editor.querySelector('sp-field-group#size')).to.be.null;
    });
});
