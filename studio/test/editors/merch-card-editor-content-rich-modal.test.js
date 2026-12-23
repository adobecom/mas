import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import '../../../web-components/src/merch-card.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { CARD_MODEL_PATH } from '../../src/constants.js';

const EMPTY_FIELDS = [
    'addon',
    'addonConfirmation',
    'additionalProductInformation',
    'backgroundColor',
    'backgroundImage',
    'backgroundImageAltText',
    'backgrounds',
    'borderColor',
    'callout',
    'cardName',
    'cardTitle',
    'ctas',
    'description',
    'enableBaselines',
    'image',
    'marketingValues',
    'osi',
    'perUnitLabel',
    'prices',
    'promoCode',
    'promoText',
    'recommendedUsage',
    'shortDescription',
    'size',
    'subtitle',
].map((name) => ({ name, values: [] }));

describe('merch-card-editor content-rich-modal fields', () => {
    let editor;

    beforeEach(async () => {
        const MerchCardEditor = customElements.get('merch-card-editor');
        editor = new MerchCardEditor();
        editor.fragmentStore = generateFragmentStore(
            new Fragment({
                path: '/content/dam/mas/sandbox/en_US/card',
                fields: [{ name: 'variant', values: ['content-rich-modal'] }, ...EMPTY_FIELDS],
                model: { path: CARD_MODEL_PATH },
                tags: [],
                title: '',
                description: '',
            }),
        );
        document.body.append(editor);
        await editor.updateComplete;
        editor.fieldsReady = true;
        await editor.updateComplete;
    });

    afterEach(() => {
        editor.remove();
    });

    ['recommendedUsage', 'marketingValues'].forEach((id) => {
        it(`renders ${id} as a multifield of included fields`, async () => {
            const group = editor.querySelector(`sp-field-group#${id}`);
            const multifield = group.querySelector('mas-multifield');
            expect(multifield).to.exist;
            // multifield consumes its template on first update and renders a clone per item in its shadow root
            multifield.value = [{ icon: '', alt: 'Item', link: '' }];
            await multifield.updateComplete;
            expect(multifield.shadowRoot.querySelector('mas-included-field')).to.exist;
            expect(group.querySelector('rte-field')).to.be.null;
        });
    });

    it('keeps additionalProductInformation as an rte-field', () => {
        expect(editor.querySelector('sp-field-group#additionalProductInformation rte-field')).to.exist;
    });

    it('shows the addon field group for the variant', async () => {
        await editor.toggleFields();
        expect(editor.querySelector('sp-field-group#addon').style.display).to.equal('block');
    });

    it('writes merch-whats-included markup when the multifield changes', async () => {
        const multifield = editor.querySelector('sp-field-group#recommendedUsage mas-multifield');
        multifield.value = [{ icon: '', alt: 'Item', link: '' }];
        multifield.dispatchEvent(new CustomEvent('change'));
        const value = editor.fragmentStore.get().getFieldValue('recommendedUsage');
        expect(value).to.contain('<merch-whats-included');
        expect(value).to.contain('Item');
    });
});
