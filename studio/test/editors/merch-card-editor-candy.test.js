import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { VARIANT_NAMES } from '../../src/editors/variant-picker.js';
import '../../../web-components/src/merch-card.js';
import { getFragmentMapping } from '../../src/utils.js';

describe('merch-card-editor candy', () => {
    const mapping = getFragmentMapping(VARIANT_NAMES.CANDY);
    const FIELD_NAMES = [
        'cardName',
        'osi',
        'cardTitle',
        'subtitle',
        'size',
        'backgroundImage',
        'backgroundImageAltText',
        'description',
        'prices',
        'ctas',
        'backgroundColor',
    ];

    function makeEditor(fields = FIELD_NAMES.map((name) => ({ name, values: [] })), variant = VARIANT_NAMES.CANDY) {
        const fragment = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [{ name: 'variant', values: [variant] }, ...fields],
            tags: [],
            title: '',
            description: '',
        });
        const store = generateFragmentStore(fragment);
        const editor = new (customElements.get('merch-card-editor'))();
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

    afterEach(() => {
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    it('registers a candy fragment mapping', () => {
        expect(mapping).to.exist;
    });

    it('shows the mapped field groups and hides the others', async () => {
        const { editor } = makeEditor();
        await finishRendering(editor);
        await editor.toggleFields();
        const display = (id) => editor.querySelector(`sp-field-group.toggle#${id}`).style.display;

        for (const id of ['title', 'subtitle', 'prices', 'description', 'ctas', 'planType', 'border-color']) {
            expect(display(id), id).to.equal('block');
        }
        for (const id of ['size', 'backgroundImage', 'whatsIncluded']) {
            expect(display(id), id).to.equal('none');
        }
    });

    it('reopens a serialized candy fragment with its values intact', async () => {
        const { editor, store } = makeEditor();
        await finishRendering(editor);
        store.updateField('cardTitle', ['Acrobat Studio for teams']);
        store.updateField('prices', ['<p><span is="inline-price" data-wcs-osi="abc"></span></p>']);
        store.updateField('ctas', ['<a is="checkout-link" data-wcs-osi="abc">Free trial</a>']);

        const saved = JSON.parse(JSON.stringify(store.get().fields));
        const reopened = makeEditor(saved.filter((field) => field.name !== 'variant'));
        await finishRendering(reopened.editor);

        expect(reopened.editor.getEffectiveFieldValue('variant')).to.equal(VARIANT_NAMES.CANDY);
        expect(reopened.editor.querySelector('variant-picker#card-variant').value).to.equal(VARIANT_NAMES.CANDY);
        const fragment = reopened.store.get();
        expect(fragment.getFieldValue('cardTitle')).to.equal('Acrobat Studio for teams');
        expect(fragment.getFieldValue('prices')).to.contain('data-wcs-osi="abc"');
        expect(fragment.getFieldValue('ctas')).to.contain('Free trial');
    });

    it('switches the current mapping to candy through the variant picker', async () => {
        const { editor } = makeEditor(undefined, VARIANT_NAMES.PLANS);
        await finishRendering(editor);
        await editor.toggleFields();
        expect(editor.currentVariantMapping).to.equal(getFragmentMapping(VARIANT_NAMES.PLANS));

        const picker = editor.querySelector('variant-picker#card-variant');
        picker.value = VARIANT_NAMES.CANDY;
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        await editor.updateComplete;

        expect(editor.currentVariantMapping).to.equal(mapping);
    });
});
