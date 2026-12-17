import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { render } from 'lit';
import Store from '../src/store.js';
import Events from '../src/events.js';
import { CARD_MODEL_PATH, COLLECTION_MODEL_PATH, PAGE_NAMES } from '../src/constants.js';
import '../src/mas-side-nav.js';

function mockFragment(fields = [], overrides = {}) {
    const fragment = {
        id: 'frag-123',
        model: { path: CARD_MODEL_PATH },
        title: 'Test Card',
        ...overrides,
    };
    fragment.fields = overrides.fields ?? fields;
    fragment.isValueEmpty = (val) => !val || val.length === 0 || val.every((v) => !v);
    fragment.getField = (name) => fragment.fields.find((f) => f.name === name) || null;
    fragment.getFieldValue = (name) => fragment.fields.find((f) => f.name === name)?.values[0] || null;
    fragment.getTagTitle = () => null;
    return fragment;
}

function mockEditor(fragment = null, previewFragment = null, options = {}) {
    const { isVariation = false, localeDefaultFragment = null } = options;
    return {
        fragment,
        fragmentStore: previewFragment ? { previewStore: { value: previewFragment } } : null,
        localeDefaultFragment,
        editorContextStore: { isVariation: () => isVariation },
    };
}

describe('MasSideNav – Copy Field', () => {
    let sandbox;
    let el;
    let editorStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        editorStub = sandbox.stub(document, 'querySelector');
        editorStub.callThrough();
        el = document.createElement('mas-side-nav');
    });

    afterEach(() => {
        sandbox.restore();
    });

    describe('copyableFields', () => {
        it('should return empty array when no fragment editor exists', () => {
            editorStub.withArgs('mas-fragment-editor').returns(null);
            expect(el.copyableFields).to.deep.equal([]);
        });

        it('should return empty array when fragment has no fields', () => {
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(mockFragment()));
            expect(el.copyableFields).to.deep.equal([]);
        });

        it('should include empty-value fields so authors can copy empty placeholders', () => {
            const fragment = mockFragment([
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'description', values: [] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const fields = el.copyableFields;
            const names = fields.map((f) => f.name);
            expect(names).to.include('cardTitle');
            expect(names).to.include('description');
            // Non-empty fields carry a preview (emphasized in the popover); empty ones do not.
            expect(fields.find((f) => f.name === 'cardTitle').preview).to.be.ok;
            expect(fields.find((f) => f.name === 'description').preview).to.not.be.ok;
        });

        it('should include only allowlisted copy fields', () => {
            const fragment = mockFragment([
                { name: 'prices', values: ['US$9.99/mo'] },
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'title', values: ['Creative Cloud Collection'] },
                { name: 'description', values: ['Create anything'] },
                { name: 'shortDescription', values: ['Short summary'] },
                { name: 'promoText', values: ['Save 50%'] },
                { name: 'callout', values: ['Limited time'] },
                { name: 'badge', values: ['Special offer'] },
                { name: 'subtitle', values: ['For teams'] },
                { name: 'ctas', values: ['<a>Buy</a>'] },
                { name: 'cta', values: ['Buy now'] },
                { name: 'quantitySelect', values: ['true'] },
                { name: 'perUnitLabel', values: ['{perUnit, select, LICENSE {per lic} other {}}'] },
                { name: 'variant', values: ['plans'] },
                { name: 'osi', values: ['K79yhO4'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const names = el.copyableFields.map((f) => f.name);
            expect(names).to.include('prices');
            expect(names).to.include('cardTitle');
            expect(names).to.include('title');
            expect(names).to.include('description');
            expect(names).to.include('shortDescription');
            expect(names).to.include('promoText');
            expect(names).to.include('callout');
            expect(names).to.include('badge');
            expect(names).to.include('subtitle');
            expect(names).to.include('ctas');
            expect(names).to.not.include('cta');
            expect(names).to.not.include('quantitySelect');
            expect(names).to.not.include('perUnitLabel');
            expect(names).to.not.include('variant');
            expect(names).to.not.include('osi');
        });

        it('includes compare chart badges with a text preview or an empty placeholder', () => {
            for (const value of [
                '<merch-badge background-color="spectrum-yellow-300-plans" border-color="spectrum-gray-700-plans" variant="compare-chart-column">Special offer</merch-badge>',
                '',
            ]) {
                const fragment = mockFragment([
                    { name: 'variant', values: ['compare-chart-column'] },
                    { name: 'badge', values: [value] },
                ]);
                editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
                const badge = el.copyableFields.find((field) => field.name === 'badge');
                expect(badge).to.exist;
                expect(badge.displayName).to.equal('Badge');
                expect(badge.preview).to.equal(value ? 'Special offer' : '');
                expect(badge.sourceFragment).to.equal(fragment);
            }
        });

        it('includes the image field with the source URL as preview', () => {
            const url = 'https://main--mas-test--adobecom.aem.page/test-fragments/media_1.png';
            const picture =
                `<source type="image/webp" srcset="${url}?width=2000&format=webply&optimize=medium" media="(min-width: 600px)">` +
                `<img loading="lazy" alt="" src="${url}?width=750&format=png&optimize=medium">`;
            const fragment = mockFragment([{ name: 'image', values: [picture] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const image = el.copyableFields.find((f) => f.name === 'image');
            expect(image).to.exist;
            expect(image.displayName).to.equal('Image');
            expect(image.preview).to.equal(url);
        });

        it('includes the backgroundImage field with the URL as preview', () => {
            const url = 'https://www.adobe.com/media/bg.png';
            const fragment = mockFragment([{ name: 'backgroundImage', values: [url] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const bg = el.copyableFields.find((f) => f.name === 'backgroundImage');
            expect(bg).to.exist;
            expect(bg.displayName).to.equal('Background Image');
            expect(bg.preview).to.equal(url);
        });

        it('splits the backgrounds field into three separate copyable rows, one per breakpoint', () => {
            const desktop = 'https://main--mas-test--adobecom.aem.page/media_desktop.png';
            const tablet = 'https://main--mas-test--adobecom.aem.page/media_tablet.png';
            const mobile = 'https://main--mas-test--adobecom.aem.page/media_mobile.png';
            const html =
                `<source srcset="${desktop}" media="(min-width: 1200px)">` +
                `<source srcset="${tablet}" media="(min-width: 600px)">` +
                `<img loading="lazy" alt="" data-mobile-set="true" src="${mobile}">`;
            const fragment = mockFragment([{ name: 'backgrounds', values: [html] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const rows = el.copyableFields.filter((f) => f.name.startsWith('backgrounds'));

            expect(rows).to.have.lengthOf(3);
            expect(rows[0]).to.deep.include({
                name: 'backgrounds[desktop]',
                displayName: 'Background Desktop',
                preview: desktop,
            });
            expect(rows[1]).to.deep.include({
                name: 'backgrounds[tablet]',
                displayName: 'Background Tablet',
                preview: tablet,
            });
            expect(rows[2]).to.deep.include({
                name: 'backgrounds[mobile]',
                displayName: 'Background Mobile',
                preview: mobile,
            });
        });

        it('leaves the preview empty for a breakpoint row that is not filled', () => {
            const mobile = 'https://main--mas-test--adobecom.aem.page/media_mobile.png';
            const html = `<img loading="lazy" alt="" data-mobile-set="true" src="${mobile}">`;
            const fragment = mockFragment([{ name: 'backgrounds', values: [html] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const rows = el.copyableFields.filter((f) => f.name.startsWith('backgrounds'));

            expect(rows.find((r) => r.name === 'backgrounds[desktop]').preview).to.equal('');
            expect(rows.find((r) => r.name === 'backgrounds[mobile]').preview).to.equal(mobile);
        });

        it('should not include mapped fields that are not allowlisted', () => {
            const fragment = mockFragment([
                { name: 'variant', values: ['plans'] },
                { name: 'osi', values: ['K79yhO4'] },
                { name: 'ctas', values: ['<a>Buy</a>'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const map = Object.fromEntries(el.copyableFields.map((f) => [f.name, f.displayName]));
            expect(map.ctas).to.equal('CTAs');
            expect(map.variant).to.be.undefined;
            expect(map.osi).to.be.undefined;
        });

        it('should use the explicit display name for cardTitle', () => {
            const fragment = mockFragment([
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'borderColor', values: ['#fff'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const map = Object.fromEntries(el.copyableFields.map((f) => [f.name, f.displayName]));
            expect(map.cardTitle).to.equal('Title');
            expect(map.borderColor).to.be.undefined;
        });

        it('should fall back to camelToTitle for unmapped fields', () => {
            const fragment = mockFragment([{ name: 'subtitle', values: ['Save big'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const map = Object.fromEntries(el.copyableFields.map((f) => [f.name, f.displayName]));
            expect(map.subtitle).to.equal('Subtitle');
        });

        it("should use the variant's editorLabel override when present", () => {
            sandbox
                .stub(customElements, 'get')
                .callThrough()
                .withArgs('merch-card')
                .returns({
                    getFragmentMapping: (variant) =>
                        variant === 'faq' ? { description: { editorLabel: 'FAQ answer 1' } } : null,
                });
            const fragment = mockFragment([
                { name: 'variant', values: ['faq'] },
                { name: 'description', values: ['Answer text'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.displayName).to.equal('FAQ answer 1');
        });

        it("should reorder fields to match the variant mapping's key order regardless of raw fragment field order", () => {
            sandbox
                .stub(customElements, 'get')
                .callThrough()
                .withArgs('merch-card')
                .returns({
                    getFragmentMapping: (variant) =>
                        variant === 'faq'
                            ? {
                                  prices: {},
                                  description: { editorLabel: 'FAQ answer 1' },
                                  shortDescription: { editorLabel: 'FAQ answer 2' },
                                  callout: { editorLabel: 'FAQ answer 3' },
                              }
                            : null,
                });
            // Fragment fields arrive out of the mapping's intended order (e.g. alphabetical).
            const fragment = mockFragment([
                { name: 'variant', values: ['faq'] },
                { name: 'callout', values: ['Answer 3 text'] },
                { name: 'description', values: ['Answer 1 text'] },
                { name: 'prices', values: ['$10/mo'] },
                { name: 'shortDescription', values: ['Answer 2 text'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const names = el.copyableFields.map((f) => f.name);
            expect(names).to.deep.equal(['prices', 'description', 'shortDescription', 'callout']);
        });

        it('should use previewValue pipeline for prices like other fields', () => {
            const fragment = mockFragment([{ name: 'prices', values: ['<span is="inline-price">placeholder</span>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const priceField = el.copyableFields.find((f) => f.name === 'prices');
            expect(priceField.preview).to.equal('placeholder');
        });

        it('should use resolved preview-store value for placeholder-backed fields', () => {
            const sourceFragment = mockFragment([{ name: 'description', values: ['{{checkout-now}}'] }]);
            const previewFragment = mockFragment([{ name: 'description', values: ['Buy now'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(sourceFragment, previewFragment));

            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.preview).to.equal('Buy now');
        });

        it('should fall back to source values when preview-store field is missing', () => {
            const sourceFragment = mockFragment([{ name: 'description', values: ['{{checkout-now}}'] }]);
            const previewFragment = mockFragment([{ name: 'ctas', values: ['<a>Buy now</a>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(sourceFragment, previewFragment));

            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.preview).to.equal('{{checkout-now}}');
        });

        it('should use preview-store values for prices like other fields', () => {
            const sourceFragment = mockFragment([{ name: 'prices', values: ['<span is="inline-price">raw</span>'] }]);
            const previewFragment = mockFragment([{ name: 'prices', values: ['<span is="inline-price">US$39.99/mo</span>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(sourceFragment, previewFragment));

            const priceField = el.copyableFields.find((f) => f.name === 'prices');
            expect(priceField.preview).to.equal('US$39.99/mo');
        });

        it('should fall back to previewValue for prices when no resolved text', () => {
            const fragment = mockFragment([{ name: 'prices', values: ['<span>$9.99/mo</span>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            el.resolvedPriceText = '';
            const priceField = el.copyableFields.find((f) => f.name === 'prices');
            expect(priceField.preview).to.equal('$9.99/mo');
        });

        it('should preserve locale-driven tax label rendered on the price (e.g. FR_fr "TTC")', () => {
            // Reproduces MWPW-193548: the source span has no data-display-tax,
            // but the rendered preview shows the locale-default tax label.
            // The Copy Field popover preview must mirror the rendered output.
            const sourceFragment = mockFragment([
                {
                    name: 'prices',
                    values: ['<p><span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>'],
                },
            ]);
            const previewFragment = mockFragment([
                {
                    name: 'prices',
                    values: ['<p><span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>'],
                },
            ]);
            const editor = mockEditor(sourceFragment, previewFragment);
            const card = document.createElement('merch-card');
            const resolvedPrice = document.createElement('span');
            resolvedPrice.setAttribute('is', 'inline-price');
            resolvedPrice.setAttribute('data-template', 'price');
            resolvedPrice.setAttribute('data-wcs-osi', 'abc');
            const priceInner = document.createElement('span');
            priceInner.className = 'price';
            priceInner.append(document.createTextNode('26,21 €/mois'));
            const taxLabel = document.createElement('span');
            taxLabel.className = 'price-tax-inclusivity';
            taxLabel.textContent = 'TTC';
            priceInner.append(taxLabel);
            resolvedPrice.append(priceInner);
            card.append(resolvedPrice);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const priceField = el.copyableFields.find((f) => f.name === 'prices');
            expect(priceField.preview).to.include('TTC');
            expect(priceField.preview).to.include('26,21');
        });

        it('should resolve inline-price tokens inside description from rendered preview card', () => {
            const sourceFragment = mockFragment([
                {
                    name: 'description',
                    values: ['<p>Save <span is="inline-price" data-template="price" data-wcs-osi="abc"></span>/mo</p>'],
                },
            ]);
            const previewFragment = mockFragment([
                {
                    name: 'description',
                    values: ['<p>Save <span is="inline-price" data-template="price" data-wcs-osi="abc"></span>/mo</p>'],
                },
            ]);
            const editor = mockEditor(sourceFragment, previewFragment);
            const card = document.createElement('merch-card');
            const resolvedPrice = document.createElement('span');
            resolvedPrice.setAttribute('is', 'inline-price');
            resolvedPrice.setAttribute('data-template', 'price');
            resolvedPrice.setAttribute('data-wcs-osi', 'abc');
            resolvedPrice.textContent = 'US$99.99';
            card.append(resolvedPrice);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.preview).to.equal('Save US$99.99/mo');
        });

        it('should resolve multiple inline-price tokens by attributes, not DOM order', () => {
            const sourceFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> then <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const previewFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> then <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const editor = mockEditor(sourceFragment, previewFragment);
            const card = document.createElement('merch-card');

            // Intentionally reverse order to ensure matching is attribute-based.
            const currentPrice = document.createElement('span');
            currentPrice.setAttribute('is', 'inline-price');
            currentPrice.setAttribute('data-template', 'price');
            currentPrice.setAttribute('data-wcs-osi', 'abc');
            const currentInner = document.createElement('span');
            currentInner.className = 'price price-alternative';
            currentInner.textContent = 'US$99.99';
            currentPrice.append(currentInner);

            const oldPrice = document.createElement('span');
            oldPrice.setAttribute('is', 'inline-price');
            oldPrice.setAttribute('data-template', 'strikethrough');
            oldPrice.setAttribute('data-wcs-osi', 'abc');
            const oldInner = document.createElement('span');
            oldInner.className = 'price price-strikethrough';
            oldInner.textContent = 'US$199.99';
            oldPrice.append(oldInner);

            card.append(currentPrice, oldPrice);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.preview).to.equal('<s>US$199.99</s> then US$99.99');
        });

        it('should preserve strikethrough preview segments when old price is resolved', () => {
            const sourceFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> and <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const previewFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> and <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const editor = mockEditor(sourceFragment, previewFragment);
            const card = document.createElement('merch-card');

            const oldPrice = document.createElement('span');
            oldPrice.setAttribute('is', 'inline-price');
            oldPrice.setAttribute('data-template', 'strikethrough');
            oldPrice.setAttribute('data-wcs-osi', 'abc');
            const oldInner = document.createElement('span');
            oldInner.className = 'price price-strikethrough';
            oldInner.textContent = 'US$199.99';
            oldPrice.append(oldInner);

            const currentPrice = document.createElement('span');
            currentPrice.setAttribute('is', 'inline-price');
            currentPrice.setAttribute('data-template', 'price');
            currentPrice.setAttribute('data-wcs-osi', 'abc');
            const currentInner = document.createElement('span');
            currentInner.className = 'price';
            currentInner.textContent = 'US$99.99';
            currentPrice.append(currentInner);

            card.append(oldPrice, currentPrice);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.preview).to.equal('<s>US$199.99</s> and US$99.99');
        });

        it('should not include accessibility aria labels from inline-price in description preview', () => {
            const sourceFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> then <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const previewFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> then <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const editor = mockEditor(sourceFragment, previewFragment);
            const card = document.createElement('merch-card');

            const oldPrice = document.createElement('span');
            oldPrice.setAttribute('is', 'inline-price');
            oldPrice.setAttribute('data-template', 'strikethrough');
            oldPrice.setAttribute('data-wcs-osi', 'abc');
            const oldPriceAria = document.createElement('sr-only');
            oldPriceAria.className = 'strikethrough-aria-label';
            oldPriceAria.textContent = 'Regularly at ';
            const oldPriceVisible = document.createElement('span');
            oldPriceVisible.className = 'price price-strikethrough';
            oldPriceVisible.textContent = 'US$199.99';
            oldPrice.append(oldPriceAria, oldPriceVisible);

            const currentPrice = document.createElement('span');
            currentPrice.setAttribute('is', 'inline-price');
            currentPrice.setAttribute('data-template', 'price');
            currentPrice.setAttribute('data-wcs-osi', 'abc');
            const currentPriceVisible = document.createElement('span');
            currentPriceVisible.className = 'price';
            currentPriceVisible.textContent = 'US$99.99';
            currentPrice.append(currentPriceVisible);

            card.append(oldPrice, currentPrice);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const descriptionField = el.copyableFields.find((f) => f.name === 'description');
            expect(descriptionField.preview).to.equal('<s>US$199.99</s> then US$99.99');
            expect(descriptionField.preview).to.not.include('Regularly at');
        });
    });

    describe('copyableCtas', () => {
        it('should return empty array when no fragment editor', () => {
            editorStub.withArgs('mas-fragment-editor').returns(null);
            expect(el.copyableCtas).to.deep.equal([]);
        });

        it('should return CTAs for the fragment', () => {
            const fragment = mockFragment([{ name: 'ctas', values: ['<a href="/buy">Buy now</a>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const ctas = el.copyableCtas;
            expect(ctas).to.have.length(1);
            expect(ctas[0].text).to.equal('Buy now');
            expect(ctas[0].href).to.equal('/buy');
            expect(ctas[0].index).to.equal(1);
        });

        it('should return empty array when fragment has no ctas field', () => {
            const fragment = mockFragment([{ name: 'cardTitle', values: ['Title'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            expect(el.copyableCtas).to.have.length(0);
        });

        it('should return empty array when ctas field has empty values', () => {
            const fragment = mockFragment([{ name: 'ctas', values: [] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            expect(el.copyableCtas).to.have.length(0);
        });

        it('should include href-only CTAs when text is empty', () => {
            const fragment = mockFragment([{ name: 'ctas', values: ['<a href="/buy"></a>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const ctas = el.copyableCtas;
            expect(ctas).to.have.length(1);
            expect(ctas[0].href).to.equal('/buy');
        });
    });

    describe('copyableCustomFields', () => {
        it("should read the resolved price straight from the custom field's own hydrated slot", () => {
            const fragment = mockFragment([
                {
                    name: 'customFields',
                    values: ['<span is="inline-price" data-template="price" data-wcs-osi="abc"></span>'],
                },
                { name: 'customFieldLabels', values: ['Custom 1'] },
            ]);
            const card = document.createElement('merch-card');
            // Mirrors hydrate.js#processCustomFields: each customFields[i] value is hydrated
            // into its own `[slot="custom-field-i"]` light-DOM child.
            const slot = document.createElement('div');
            slot.setAttribute('slot', 'custom-field-0');
            const resolvedPrice = document.createElement('span');
            resolvedPrice.setAttribute('is', 'inline-price');
            resolvedPrice.setAttribute('data-template', 'price');
            resolvedPrice.setAttribute('data-wcs-osi', 'abc');
            resolvedPrice.textContent = 'US$69.99/mo';
            slot.append(resolvedPrice);
            card.append(slot);

            const editor = mockEditor(fragment);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const customFields = el.copyableCustomFields;
            expect(customFields).to.have.length(1);
            expect(customFields[0].value).to.include('US$69.99/mo');
        });

        it('should decode &nbsp; and preserve strikethrough when rendering the custom field row', () => {
            const fragment = mockFragment([
                { name: 'customFields', values: ['<s>US$69.99/mo</s>&nbsp;US$34.99/mo'] },
                { name: 'customFieldLabels', values: ['Custom 1'] },
            ]);
            const card = document.createElement('merch-card');
            const slot = document.createElement('div');
            slot.setAttribute('slot', 'custom-field-0');
            slot.innerHTML = '<s>US$69.99/mo</s>&nbsp;US$34.99/mo';
            card.append(slot);

            const editor = mockEditor(fragment);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const fieldValue = container.querySelector('.field-value:not(.field-value-empty)');
            expect(fieldValue.textContent).to.not.include('&nbsp;');
            expect(fieldValue.querySelector('s').textContent).to.equal('US$69.99/mo');
        });

        it('should strip sr-only aria labels (e.g. "Regularly at ") from the custom field preview', () => {
            // Reproduces the bug: the live inline-price element's strikethrough/promo price
            // carries a visually-hidden sr-only label for accessibility (see the "Prices" field
            // tests above), which isn't part of what the rendered card actually shows and must
            // not leak into the Copy Field popover preview.
            const fragment = mockFragment([
                { name: 'customFields', values: ['<span is="inline-price" data-template="strikethrough"></span> then price'] },
                { name: 'customFieldLabels', values: ['Custom 1'] },
            ]);
            const card = document.createElement('merch-card');
            const slot = document.createElement('div');
            slot.setAttribute('slot', 'custom-field-0');

            const oldPrice = document.createElement('span');
            oldPrice.setAttribute('is', 'inline-price');
            oldPrice.setAttribute('data-template', 'strikethrough');
            const oldPriceAria = document.createElement('sr-only');
            oldPriceAria.textContent = 'Regularly at ';
            const oldPriceVisible = document.createElement('span');
            oldPriceVisible.className = 'price price-strikethrough';
            oldPriceVisible.textContent = 'US$69.99/mo';
            oldPrice.append(oldPriceAria, oldPriceVisible);
            slot.append(oldPrice, document.createTextNode(' US$34.99/mo'));
            card.append(slot);

            const editor = mockEditor(fragment);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const customFields = el.copyableCustomFields;
            expect(customFields[0].value).to.not.include('Regularly at');
            expect(customFields[0].value).to.include('US$69.99/mo');
            expect(customFields[0].value).to.include('US$34.99/mo');
        });

        it('should not leak resolved text from an unrelated inline-price element on the card', () => {
            // Reproduces the regression: matching by attribute-subset against every inline-price
            // element on the card could pick up the main "Prices" field's own resolved text
            // (with a per-unit label like "per license") instead of the custom field's own,
            // differently-configured price element, which legitimately renders without it.
            const fragment = mockFragment([
                {
                    name: 'customFields',
                    values: ['<span is="inline-price" data-template="price" data-wcs-osi="abc"></span>'],
                },
                { name: 'customFieldLabels', values: ['Custom 1'] },
            ]);
            const card = document.createElement('merch-card');

            const pricesFieldResolved = document.createElement('span');
            pricesFieldResolved.setAttribute('is', 'inline-price');
            pricesFieldResolved.setAttribute('data-template', 'price');
            pricesFieldResolved.setAttribute('data-wcs-osi', 'abc');
            pricesFieldResolved.textContent = 'US$69.99/mo per license';
            card.append(pricesFieldResolved);

            const slot = document.createElement('div');
            slot.setAttribute('slot', 'custom-field-0');
            const customFieldResolved = document.createElement('span');
            customFieldResolved.setAttribute('is', 'inline-price');
            customFieldResolved.setAttribute('data-template', 'price');
            customFieldResolved.setAttribute('data-wcs-osi', 'abc');
            customFieldResolved.textContent = 'US$69.99/mo';
            slot.append(customFieldResolved);
            card.append(slot);

            const editor = mockEditor(fragment);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const customFields = el.copyableCustomFields;
            expect(customFields[0].value).to.include('US$69.99/mo');
            expect(customFields[0].value).to.not.include('per license');
        });

        it('should return empty array when no fragment editor', () => {
            editorStub.withArgs('mas-fragment-editor').returns(null);
            expect(el.copyableCustomFields).to.deep.equal([]);
        });
    });

    describe('copyCustomFieldItem', () => {
        let clipboardStub;
        let toastStub;
        let clipboardItem;

        beforeEach(() => {
            clipboardStub = { write: sandbox.stub().resolves() };
            Object.defineProperty(navigator, 'clipboard', { value: clipboardStub, configurable: true });
            toastStub = sandbox.stub(Events.toast, 'emit');
            sandbox.stub(Store.search, 'get').returns({ path: '/acom' });
            clipboardItem = globalThis.ClipboardItem;
            globalThis.ClipboardItem = class ClipboardItemMock {
                constructor(data) {
                    this.data = data;
                }

                async getType(type) {
                    return this.data[type];
                }
            };
        });

        afterEach(() => {
            globalThis.ClipboardItem = clipboardItem;
        });

        it('should copy custom field link to clipboard and show positive toast', async () => {
            const fragment = mockFragment([{ name: 'customFields', values: ['<p>US$69.99/mo</p>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyCustomFieldItem('Custom 1', 1, fragment);
            expect(clipboardStub.write.calledOnce).to.be.true;
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('positive');
            expect(toastStub.firstCall.args[0].content).to.include('Custom 1');
        });

        it('should show negative toast on clipboard failure', async () => {
            clipboardStub.write.rejects(new Error('denied'));
            const fragment = mockFragment([{ name: 'customFields', values: ['<p>US$69.99/mo</p>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyCustomFieldItem('Custom 1', 1, fragment);
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('negative');
        });

        it('should do nothing when sourceFragment is null', async () => {
            await el.copyCustomFieldItem('Custom 1', 1, null);
            expect(clipboardStub.write.called).to.be.false;
            expect(toastStub.called).to.be.false;
        });

        it('should fall back to index in the field name when label is empty', async () => {
            const fragment = mockFragment([{ name: 'customFields', values: ['<p>US$69.99/mo</p>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyCustomFieldItem('', 2, fragment);
            expect(clipboardStub.write.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].content).to.include('2');
        });
    });

    describe('copyField', () => {
        let clipboardStub;
        let toastStub;
        let clipboardItem;

        beforeEach(() => {
            clipboardStub = { write: sandbox.stub().resolves() };
            Object.defineProperty(navigator, 'clipboard', { value: clipboardStub, configurable: true });
            toastStub = sandbox.stub(Events.toast, 'emit');
            sandbox.stub(Store.search, 'get').returns({ path: '/acom' });
            clipboardItem = globalThis.ClipboardItem;
            globalThis.ClipboardItem = class ClipboardItemMock {
                constructor(data) {
                    this.data = data;
                }

                async getType(type) {
                    return this.data[type];
                }
            };
        });

        afterEach(() => {
            globalThis.ClipboardItem = clipboardItem;
        });

        it('should copy rich link to clipboard and show positive toast', async () => {
            const fragment = mockFragment([
                { name: 'prices', values: ['$10/mo'] },
                { name: 'name', values: ['card-name'] },
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'variant', values: ['plans'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyField('prices');
            expect(clipboardStub.write.calledOnce).to.be.true;
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('positive');
        });

        it('copies a badge field link from the compare chart Copy Field menu', async () => {
            const fragment = mockFragment([
                { name: 'variant', values: ['compare-chart-column'] },
                {
                    name: 'badge',
                    values: ['<merch-badge background-color="spectrum-yellow-300-plans">Special offer</merch-badge>'],
                },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const container = document.createElement('div');
            render(el.copyFieldButton, container);
            const badgeLabel = [...container.querySelectorAll('.field-label')].find((label) => label.textContent === 'Badge');
            expect(badgeLabel).to.exist;
            expect(badgeLabel.closest('sp-menu-item').querySelector('.field-value').textContent).to.equal('Special offer');
            badgeLabel.closest('sp-menu-item').click();
            await Promise.resolve();

            expect(clipboardStub.write.calledOnce).to.be.true;
            const [item] = clipboardStub.write.firstCall.args[0];
            const text = await (await item.getType('text/plain')).text();
            const html = await (await item.getType('text/html')).text();
            expect(text).to.include('→ Badge');
            expect(html).to.include('field=badge');
            expect(html).to.include('query=frag-123');
            expect(toastStub.firstCall.args[0]).to.deep.equal({
                variant: 'positive',
                content: 'Copied Badge field link',
            });
        });

        it("should use the variant's editorLabel in the copied text and toast for FAQ", async () => {
            sandbox
                .stub(customElements, 'get')
                .callThrough()
                .withArgs('merch-card')
                .returns({
                    getFragmentMapping: (variant) => (variant === 'faq' ? { callout: { editorLabel: 'FAQ answer 3' } } : null),
                });
            const fragment = mockFragment([
                { name: 'callout', values: ['Some answer'] },
                { name: 'name', values: ['card-name'] },
                { name: 'variant', values: ['faq'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyField('callout');
            const [clipboardItem] = clipboardStub.write.firstCall.args[0];
            const text = await (await clipboardItem.getType('text/plain')).text();
            expect(text).to.include('FAQ answer 3');
            expect(text).to.not.include('callout');
            expect(toastStub.firstCall.args[0].content).to.include('FAQ answer 3');
        });

        it('should show negative toast on clipboard failure', async () => {
            clipboardStub.write.rejects(new Error('denied'));
            const fragment = mockFragment([
                { name: 'prices', values: ['$10/mo'] },
                { name: 'name', values: ['card-name'] },
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'variant', values: ['plans'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyField('prices');
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('negative');
        });

        it('should do nothing when no fragment editor', async () => {
            editorStub.withArgs('mas-fragment-editor').returns(null);
            await el.copyField('prices');
            expect(clipboardStub.write.called).to.be.false;
            expect(toastStub.called).to.be.false;
        });

        it('should copy inherited field links using the base fragment id', async () => {
            const currentFragment = mockFragment([{ name: 'subtitle', values: ['Variation subtitle'] }], {
                id: 'variation-123',
            });
            const baseFragment = mockFragment([{ name: 'subtitle', values: ['Base subtitle'] }], { id: 'base-123' });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(currentFragment));

            await el.copyField('subtitle', baseFragment);
            expect(clipboardStub.write.calledOnce).to.be.true;
            const item = clipboardStub.write.firstCall.args[0][0];
            const htmlText = await (await item.getType('text/html')).text();
            expect(htmlText).to.include('query=base-123');
            expect(htmlText).to.not.include('query=variation-123');
        });

        it('should keep current row copy links targeting the current fragment id', async () => {
            const currentFragment = mockFragment([{ name: 'subtitle', values: ['Variation subtitle'] }], {
                id: 'variation-123',
            });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(currentFragment));

            await el.copyField('subtitle', currentFragment);
            expect(clipboardStub.write.calledOnce).to.be.true;
            const item = clipboardStub.write.firstCall.args[0][0];
            const htmlText = await (await item.getType('text/html')).text();
            expect(htmlText).to.include('query=variation-123');
        });
    });

    describe('copyCtaItem', () => {
        let clipboardStub;
        let toastStub;
        let clipboardItem;

        beforeEach(() => {
            clipboardStub = { write: sandbox.stub().resolves() };
            Object.defineProperty(navigator, 'clipboard', { value: clipboardStub, configurable: true });
            toastStub = sandbox.stub(Events.toast, 'emit');
            sandbox.stub(Store.search, 'get').returns({ path: '/acom' });
            clipboardItem = globalThis.ClipboardItem;
            globalThis.ClipboardItem = class ClipboardItemMock {
                constructor(data) {
                    this.data = data;
                }

                async getType(type) {
                    return this.data[type];
                }
            };
        });

        afterEach(() => {
            globalThis.ClipboardItem = clipboardItem;
        });

        it('should copy CTA link to clipboard and show positive toast with text', async () => {
            const fragment = mockFragment([
                { name: 'ctas', values: ['<a>Buy</a>'] },
                { name: 'name', values: ['card-name'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyCtaItem('Buy now', 1);
            expect(clipboardStub.write.calledOnce).to.be.true;
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('positive');
            expect(toastStub.firstCall.args[0].content).to.include('Buy now');
        });

        it('copies a reference that inherits Studio without changing the reference key or plain text', async () => {
            const fragment = mockFragment([
                { name: 'ctas', values: ['<strong><a class="primary" data-key="buy" href="/buy">Buy now</a></strong>'] },
                { name: 'name', values: ['card-name'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const container = document.createElement('div');
            render(el.copyFieldButton, container);
            const menuItem = [...container.querySelectorAll('.field-label')]
                .find((label) => label.textContent.startsWith('CTA '))
                .closest('sp-menu-item');
            menuItem.click();
            const item = clipboardStub.write.firstCall.args[0][0];
            const template = document.createElement('template');
            template.innerHTML = await (await item.getType('text/html')).text();
            expect(template.content.querySelector('strong, em')).to.not.exist;
            const anchor = template.content.querySelector('a');
            expect(anchor.textContent).to.include('ctas[Buy now]');
            expect(new URLSearchParams(new URL(anchor.href).hash.slice(1)).get('field')).to.equal('ctas[buy]');
            expect(await (await item.getType('text/plain')).text()).to.include('ctas[Buy now]');
            expect(await (await item.getType('text/plain')).text()).to.not.include('<strong>');
        });

        for (const markup of [
            '<a class="secondary" data-key="trial" href="/trial">Free trial</a>',
            '<em><a class="primary" data-key="trial" href="/trial">Free trial</a></em>',
            '<strong><a data-key="trial" href="/trial">Free trial</a></strong>',
            '<em><a data-key="trial" href="/trial">Free trial</a></em>',
            '<strong><a class="secondary-link" data-key="trial" href="/trial">Free trial</a></strong>',
        ]) {
            it(`copies ${markup} without creating a page presentation override`, async () => {
                const fragment = mockFragment([{ name: 'ctas', values: [markup] }]);
                editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
                const container = document.createElement('div');
                render(el.copyFieldButton, container);
                const menuItem = [...container.querySelectorAll('.field-label')]
                    .find((label) => label.textContent.startsWith('CTA '))
                    .closest('sp-menu-item');
                menuItem.click();
                const item = clipboardStub.write.firstCall.args[0][0];
                const template = document.createElement('template');
                template.innerHTML = await (await item.getType('text/html')).text();
                expect(template.content.querySelector('strong, em')).to.not.exist;
                expect(template.content.querySelector('a').textContent).to.include('ctas[Free trial]');
            });
        }

        it('escapes literal CTA label markup without changing the plain-text clipboard value', async () => {
            const fragment = mockFragment([
                { name: 'ctas', values: ['<a class="secondary" data-key="trial" href="/trial">Trial</a>'] },
                { name: 'name', values: ['card-name'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyCtaItem('Trial <now> & save', 1);
            const item = clipboardStub.write.firstCall.args[0][0];
            const template = document.createElement('template');
            template.innerHTML = await (await item.getType('text/html')).text();
            expect(template.content.querySelector('now')).to.not.exist;
            expect(template.content.querySelector('a').textContent).to.include('ctas[Trial <now> & save]');
            expect(await (await item.getType('text/plain')).text()).to.include('ctas[Trial <now> & save]');
        });

        it('escapes CTA labels and workflow descriptions without adding presentation formatting', async () => {
            const fragment = mockFragment([
                {
                    name: 'ctas',
                    values: ['<a class="secondary" data-key="trial" href="/trial">Trial &lt;now&gt; &amp; save</a>'],
                },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            sandbox.stub(el, 'getCtaInfo').returns('segmentation <modal> & terms');
            const container = document.createElement('div');
            render(el.copyFieldButton, container);
            const menuItem = [...container.querySelectorAll('.field-label')]
                .find((label) => label.textContent.startsWith('CTA '))
                .closest('sp-menu-item');
            menuItem.click();
            const item = clipboardStub.write.firstCall.args[0][0];
            const template = document.createElement('template');
            template.innerHTML = await (await item.getType('text/html')).text();
            expect(template.content.querySelector('now, modal')).to.not.exist;
            expect(template.content.querySelector('strong, em')).to.not.exist;
            expect(template.content.querySelector('a').textContent).to.include(
                'ctas[Trial <now> & save - segmentation <modal> & terms]',
            );
            expect(await (await item.getType('text/plain')).text()).to.include(
                'ctas[Trial <now> & save - segmentation <modal> & terms]',
            );
        });

        it('should show negative toast on clipboard failure', async () => {
            clipboardStub.write.rejects(new Error('denied'));
            const fragment = mockFragment([{ name: 'name', values: ['card-name'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            await el.copyCtaItem('Buy now', 1);
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('negative');
        });

        it('should do nothing when sourceFragment is null', async () => {
            await el.copyCtaItem('Buy now', 1, null);
            expect(clipboardStub.write.called).to.be.false;
            expect(toastStub.called).to.be.false;
        });
    });

    describe('copyFieldButton', () => {
        it('should disable the trigger while variation data is loading', () => {
            el.variationDataLoading = true;
            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const trigger = container.querySelector('mas-side-nav-item[label="Copy Field"]');
            expect(trigger).to.exist;
            expect(trigger.hasAttribute('disabled')).to.be.true;
        });

        it('should render one menu item per copyable field plus the whole-CTAs row and the JSON-LD Schema item', () => {
            const fragment = mockFragment([
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'description', values: ['Great plan'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            // 2 fields + the empty whole-CTAs field row + JSON-LD Schema.
            const items = container.querySelectorAll('sp-menu-item');
            expect(items.length).to.equal(4);
        });

        it('should render the whole CTAs field as an empty copyable row when there are no CTAs', () => {
            const fragment = mockFragment([{ name: 'cardTitle', values: ['Creative Cloud'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const ctasRow = [...container.querySelectorAll('sp-menu-item')].find((item) => item.textContent.includes('CTAs'));
            expect(ctasRow).to.exist;
            expect(ctasRow.querySelector('.field-value-empty')).to.exist;
        });

        it('should render copy field menu inside a scroll container', () => {
            const fragment = mockFragment([{ name: 'cardTitle', values: ['Creative Cloud'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const scrollContainer = container.querySelector('.copy-field-scroll');
            expect(scrollContainer).to.exist;
            expect(scrollContainer.querySelector('sp-menu')).to.exist;
        });

        it('should disable Copy Field with an explanatory tooltip for variations', () => {
            const sourceFragment = mockFragment([{ name: 'cardTitle', values: ['Creative Cloud ARG'] }], {
                id: 'variation-123',
            });
            const baseFragment = mockFragment([{ name: 'description', values: ['creativity and design'] }], {
                id: 'base-123',
            });
            editorStub
                .withArgs('mas-fragment-editor')
                .returns(mockEditor(sourceFragment, null, { isVariation: true, localeDefaultFragment: baseFragment }));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const trigger = container.querySelector('mas-side-nav-item[label="Copy Field"]');
            expect(trigger).to.exist;
            expect(trigger.hasAttribute('disabled')).to.be.true;
            // No copyable field menu is rendered for variations — direct references are not allowed.
            expect(container.querySelector('sp-menu')).to.not.exist;
            const tooltip = container.querySelector('sp-tooltip');
            expect(tooltip).to.exist;
            expect(tooltip.textContent).to.include('base');
        });

        it('should render strikethrough text in overlay previews for old-price content', () => {
            const sourceFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> then <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const previewFragment = mockFragment([
                {
                    name: 'description',
                    values: [
                        '<p><span is="inline-price" data-template="strikethrough" data-wcs-osi="abc"></span> then <span is="inline-price" data-template="price" data-wcs-osi="abc"></span></p>',
                    ],
                },
            ]);
            const editor = mockEditor(sourceFragment, previewFragment);
            const card = document.createElement('merch-card');

            const currentPrice = document.createElement('span');
            currentPrice.setAttribute('is', 'inline-price');
            currentPrice.setAttribute('data-template', 'price');
            currentPrice.setAttribute('data-wcs-osi', 'abc');
            const currentInner = document.createElement('span');
            currentInner.className = 'price';
            currentInner.textContent = 'US$99.99';
            currentPrice.append(currentInner);

            const oldPrice = document.createElement('span');
            oldPrice.setAttribute('is', 'inline-price');
            oldPrice.setAttribute('data-template', 'strikethrough');
            oldPrice.setAttribute('data-wcs-osi', 'abc');
            const oldInner = document.createElement('span');
            oldInner.className = 'price price-strikethrough';
            oldInner.textContent = 'US$199.99';
            oldPrice.append(oldInner);

            card.append(currentPrice, oldPrice);
            editor.querySelector = sandbox.stub().withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const strike = container.querySelector('s');
            expect(strike).to.exist;
            expect(strike.textContent).to.equal('US$199.99');
        });

        it('should clear default focused menu item when opened by pointer', async () => {
            const fragment = mockFragment([
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'description', values: ['creativity and design'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const trigger = container.querySelector('mas-side-nav-item[label="Copy Field"]');
            const overlay = container.querySelector('overlay-trigger');
            const focusedItem = container.querySelector('sp-menu-item:not([disabled])');
            focusedItem.setAttribute('focused', '');
            focusedItem.blur = sandbox.stub();

            trigger.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
            overlay.dispatchEvent(new Event('sp-opened'));
            await Promise.resolve();
            await Promise.resolve();

            expect(focusedItem.hasAttribute('focused')).to.be.false;
            expect(focusedItem.blur.calledOnce).to.be.true;
        });

        it('should keep focused menu item when opened without pointer interaction', async () => {
            const fragment = mockFragment([
                { name: 'cardTitle', values: ['Creative Cloud'] },
                { name: 'description', values: ['creativity and design'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const overlay = container.querySelector('overlay-trigger');
            const focusedItem = container.querySelector('sp-menu-item:not([disabled])');
            focusedItem.setAttribute('focused', '');
            focusedItem.blur = sandbox.stub();

            overlay.dispatchEvent(new Event('sp-opened'));
            await Promise.resolve();
            await Promise.resolve();

            expect(focusedItem.hasAttribute('focused')).to.be.true;
            expect(focusedItem.blur.called).to.be.false;
        });

        it('should render CTAs section for non-variation fragment with ctas', () => {
            const fragment = mockFragment([{ name: 'ctas', values: ['<a href="/buy">Buy now</a>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const ctaLabel = [...container.querySelectorAll('.copy-section-label')].find((el) => el.textContent === 'CTAs');
            expect(ctaLabel).to.exist;
            const ctaValueLabels = [...container.querySelectorAll('.field-label')].filter((el) =>
                el.textContent.startsWith('CTA '),
            );
            expect(ctaValueLabels).to.have.length(1);
            expect(ctaValueLabels[0].textContent).to.equal('CTA - 1');

            // The combined 'ctas' field row must NOT appear — CTAs are shown as individual items only
            const fieldLabels = [...container.querySelectorAll('.field-label')].filter((el) => el.textContent === 'CTAs');
            expect(fieldLabels).to.have.length(0);
        });

        it('should render multiple CTAs with correct index labels and dividers', () => {
            const fragment = mockFragment([
                { name: 'ctas', values: ['<a href="/buy">Buy now</a><a href="/trial">Free trial</a>'] },
            ]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const ctaLabels = [...container.querySelectorAll('.field-label')].filter((el) => el.textContent.startsWith('CTA '));
            expect(ctaLabels).to.have.length(2);
            expect(ctaLabels[0].textContent).to.equal('CTA - 1');
            expect(ctaLabels[1].textContent).to.equal('CTA - 2');
        });

        it('should call copyCtaItem with the CTA details when a current CTA menu item is clicked', () => {
            const fragment = mockFragment([{ name: 'ctas', values: ['<a href="/buy">Buy now</a>'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));
            const copyCtaItemStub = sandbox.stub(el, 'copyCtaItem');

            const container = document.createElement('div');
            render(el.copyFieldButton, container);
            const ctaMenuItem = [...container.querySelectorAll('.field-label')]
                .find((label) => label.textContent.startsWith('CTA '))
                .closest('sp-menu-item');
            ctaMenuItem.click();

            expect(copyCtaItemStub.calledOnceWithExactly('Buy now', 1, fragment)).to.be.true;
        });

        it('should not render CTAs section when no ctas in fragment', () => {
            const fragment = mockFragment([{ name: 'cardTitle', values: ['Creative Cloud'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const ctaLabel = [...container.querySelectorAll('.copy-section-label')].find((el) => el.textContent === 'CTAs');
            expect(ctaLabel).to.not.exist;
        });
    });

    describe('copyJsonLd', () => {
        let clipboardStub;
        let toastStub;
        let clipboardItem;

        beforeEach(() => {
            clipboardStub = { write: sandbox.stub().resolves() };
            Object.defineProperty(navigator, 'clipboard', { value: clipboardStub, configurable: true });
            toastStub = sandbox.stub(Events.toast, 'emit');
            sandbox.stub(Store.search, 'get').returns({ path: 'sandbox' });
            clipboardItem = globalThis.ClipboardItem;
            globalThis.ClipboardItem = class ClipboardItemMock {
                constructor(data) {
                    this.data = data;
                }

                async getType(type) {
                    return this.data[type];
                }
            };
        });

        afterEach(() => {
            globalThis.ClipboardItem = clipboardItem;
        });

        it('should render JSON-LD Schema item in the Copy Field popover', () => {
            const fragment = mockFragment([{ name: 'cardTitle', values: ['Photoshop'] }]);
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            const container = document.createElement('div');
            render(el.copyFieldButton, container);

            const items = [...container.querySelectorAll('sp-menu-item')];
            const jsonLdItem = items.find((item) => item.textContent.trim() === 'JSON-LD Schema');
            expect(jsonLdItem).to.exist;
        });

        it('should copy a rich link with jsonld=on to clipboard', async () => {
            const fragment = mockFragment([], { id: 'frag-abc' });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            await el.copyJsonLd();

            expect(clipboardStub.write.calledOnce).to.be.true;
            const item = clipboardStub.write.firstCall.args[0][0];
            const htmlBlob = await item.getType('text/html');
            const htmlText = await htmlBlob.text();
            expect(htmlText).to.include('jsonld=on');
            expect(htmlText).to.include('jsonLdSchema');
        });

        it('should include fragment id in the link href', async () => {
            const fragment = mockFragment([], { id: 'frag-abc' });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            await el.copyJsonLd();

            const item = clipboardStub.write.firstCall.args[0][0];
            const htmlBlob = await item.getType('text/html');
            const htmlText = await htmlBlob.text();
            expect(htmlText).to.include('frag-abc');
        });

        it('should emit positive toast on success', async () => {
            const fragment = mockFragment([], { id: 'frag-abc' });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            await el.copyJsonLd();

            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('positive');
            expect(toastStub.firstCall.args[0].content).to.equal('Copied JSON-LD Schema link');
        });

        it('should emit negative toast on clipboard failure', async () => {
            clipboardStub.write.rejects(new Error('denied'));
            const fragment = mockFragment([], { id: 'frag-abc' });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            await el.copyJsonLd();

            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('negative');
            expect(toastStub.firstCall.args[0].content).to.equal('Failed to copy JSON-LD Schema link');
        });

        it('should emit negative toast when fragment model is unknown', async () => {
            const fragment = mockFragment([], { id: 'frag-abc', model: { path: '/unknown/model' } });
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(fragment));

            await el.copyJsonLd();

            expect(clipboardStub.write.called).to.be.false;
            expect(toastStub.calledOnce).to.be.true;
            expect(toastStub.firstCall.args[0].variant).to.equal('negative');
        });

        it('should do nothing when fragment is missing', async () => {
            editorStub.withArgs('mas-fragment-editor').returns(mockEditor(null));

            await el.copyJsonLd();

            expect(clipboardStub.write.called).to.be.false;
            expect(toastStub.called).to.be.false;
        });
    });

    describe('updateVariationLoadingState', () => {
        let contextStore;
        let contextIsVariationStub;

        beforeEach(() => {
            contextStore = Store.fragmentEditor.editorContext;
            contextIsVariationStub = sandbox.stub(contextStore, 'isVariation').returns(false);
            contextStore.parentFetchPromise = null;
        });

        afterEach(() => {
            contextStore.parentFetchPromise = null;
            contextIsVariationStub.restore();
        });

        it('should resolve and cache price preview when merch-card dispatches mas:ready', async () => {
            const editor = document.createElement('div');
            editor.fragment = { id: 'frag-123' };
            const card = document.createElement('merch-card');
            editor.append(card);
            document.body.append(el, editor);

            const price = document.createElement('span');
            price.setAttribute('is', 'inline-price');
            price.setAttribute('data-template', 'price');
            price.textContent = ' US$54.99/mo ';
            card.append(price);
            sandbox.stub(editor, 'querySelector').withArgs('merch-card').returns(card);

            editorStub.withArgs('mas-fragment-editor').returns(editor);
            const updateStub = sandbox.stub(el, 'requestUpdate');

            card.dispatchEvent(new CustomEvent('mas:ready', { bubbles: true, composed: true }));
            await Promise.resolve();

            expect(el.resolvedPriceText).to.equal('US$54.99/mo');
            expect(updateStub.called).to.be.true;
            el.remove();
            editor.remove();
        });

        it('should resolve and cache price preview when merch-card dispatches mas:error', async () => {
            const editor = document.createElement('div');
            editor.fragment = { id: 'frag-123' };
            const card = document.createElement('merch-card');
            editor.append(card);
            document.body.append(el, editor);

            const price = document.createElement('span');
            price.setAttribute('is', 'inline-price');
            price.setAttribute('data-template', 'price');
            price.textContent = ' US$54.99/mo ';
            card.append(price);
            sandbox.stub(editor, 'querySelector').withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            card.dispatchEvent(new CustomEvent('mas:error', { bubbles: true, composed: true }));
            await Promise.resolve();

            expect(el.resolvedPriceText).to.equal('US$54.99/mo');
            el.remove();
            editor.remove();
        });

        it('should use the first non-empty resolved inline-price text on mas:ready', async () => {
            const editor = document.createElement('div');
            editor.fragment = { id: 'frag-123' };
            const card = document.createElement('merch-card');
            editor.append(card);
            document.body.append(el, editor);

            const unresolved = document.createElement('span');
            unresolved.setAttribute('is', 'inline-price');
            unresolved.setAttribute('data-template', 'price');
            unresolved.textContent = '';
            const resolved = document.createElement('span');
            resolved.setAttribute('is', 'inline-price');
            resolved.textContent = ' US$9.99/mo ';
            card.append(unresolved, resolved);
            sandbox.stub(editor, 'querySelector').withArgs('merch-card').returns(card);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            card.dispatchEvent(new CustomEvent('mas:ready', { bubbles: true, composed: true }));
            await Promise.resolve();

            expect(el.resolvedPriceText).to.equal('US$9.99/mo');
            el.remove();
            editor.remove();
        });

        it('should update price preview when current preview merch-card dispatches mas:ready', async () => {
            const editor = document.createElement('div');
            editor.fragment = { id: 'frag-123' };
            document.body.append(el, editor);

            let currentCard = null;
            sandbox.stub(editor, 'querySelector').callsFake((selector) => (selector === 'merch-card' ? currentCard : null));
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            const card = document.createElement('merch-card');
            const price = document.createElement('span');
            price.setAttribute('is', 'inline-price');
            price.setAttribute('data-template', 'price');
            price.textContent = ' US$9.99/mo ';
            card.append(price);
            currentCard = card;
            editor.append(card);

            card.dispatchEvent(new CustomEvent('mas:ready', { bubbles: true, composed: true }));
            await Promise.resolve();

            expect(el.resolvedPriceText).to.equal('US$9.99/mo');
            el.remove();
            editor.remove();
        });

        it('should wait for parent fetch when current fragment is a variation', async () => {
            let resolveParent;
            contextIsVariationStub.returns(true);
            contextStore.parentFetchPromise = new Promise((resolve) => {
                resolveParent = resolve;
            });

            const editor = document.createElement('div');
            editor.fragment = { id: 'frag-123' };
            editor.updateComplete = Promise.resolve();
            sandbox.stub(editor, 'querySelector').withArgs('merch-card').returns(null);
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            el.variationDataLoading = true;
            const loadingPromise = el.updateVariationLoadingState();
            await Promise.resolve();
            expect(el.variationDataLoading).to.be.true;

            resolveParent();
            await loadingPromise;
            expect(el.variationDataLoading).to.be.false;
        });

        it('should disable loading when fragment id is missing', async () => {
            const editor = document.createElement('div');
            editor.fragment = {};
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            el.variationDataLoading = true;
            await el.updateVariationLoadingState();

            expect(el.variationDataLoading).to.be.false;
        });

        it('should force loading state off when parent fetch times out', async () => {
            const warnStub = sandbox.stub(console, 'warn');
            contextIsVariationStub.returns(true);
            contextStore.parentFetchPromise = new Promise(() => {});

            const editor = document.createElement('div');
            editor.fragment = { id: 'frag-123' };
            editorStub.withArgs('mas-fragment-editor').returns(editor);

            sandbox.stub(window, 'setTimeout').callsFake((cb) => {
                cb();
                return 999;
            });

            el.variationDataLoading = true;
            await el.updateVariationLoadingState();

            expect(warnStub.calledOnce).to.be.true;
            expect(el.variationDataLoading).to.be.false;
        });
    });

    describe('lifecycle', () => {
        afterEach(() => {
            Store.fragments.inEdit.set(null);
            el.disconnectedCallback();
        });

        it('should unsubscribe from inEdit store on disconnect', () => {
            const unsubscribeStub = sandbox.stub(Store.fragments.inEdit, 'unsubscribe');
            el.disconnectedCallback();
            expect(unsubscribeStub.calledOnce).to.be.true;
        });

        it('should disable loading when inEdit store is reset', () => {
            const updateStoresStub = sandbox.stub(el.reactiveController, 'updateStores');

            el.variationDataLoading = true;
            el.connectedCallback();

            expect(el.variationDataLoading).to.be.false;
            expect(updateStoresStub.called).to.be.true;
            expect(updateStoresStub.firstCall.args[0]).to.have.length(8);
        });

        it('should subscribe to previewStore updates when fragment enters edit', () => {
            const updateStoresStub = sandbox.stub(el.reactiveController, 'updateStores');
            const previewStore = { value: { id: 'frag-123', fields: [] } };
            const fragmentStore = { previewStore };

            el.connectedCallback();
            Store.fragments.inEdit.set(fragmentStore);

            const updatedStores = updateStoresStub.lastCall.args[0];
            expect(updatedStores).to.include(previewStore);
        });
    });

    describe('handleStoreChanges', () => {
        it('should call updateVariationLoadingState', () => {
            sandbox.stub(el, 'updateVariationLoadingState');

            el.handleStoreChanges();

            expect(el.updateVariationLoadingState.calledOnce).to.be.true;
        });
    });
});

describe('MasSideNav - Promotions nav item', () => {
    let originalProfile;
    let originalUsers;
    let originalViewMode;
    let originalPage;
    let el;

    beforeEach(() => {
        originalProfile = structuredClone(Store.profile.get());
        originalUsers = structuredClone(Store.users.get());
        originalViewMode = Store.viewMode.value;
        originalPage = Store.page.value;
        Store.viewMode.set('default');
        Store.page.set(PAGE_NAMES.CONTENT);
        el = document.createElement('mas-side-nav');
        document.body.appendChild(el);
    });

    afterEach(() => {
        el.remove();
        Store.profile.set(originalProfile);
        Store.users.set(originalUsers);
        Store.viewMode.set(originalViewMode);
        Store.page.set(originalPage);
    });

    it('shows Promotions for non-admin users (editing is gated downstream)', async () => {
        Store.profile.set({ email: 'user@adobe.com' });
        Store.users.set([{ userPrincipalName: 'user@adobe.com', groups: ['GRP-ODIN-MAS-ACOM-POWERUSERS'] }]);
        await el.updateComplete;
        const items = el.shadowRoot.querySelectorAll('mas-side-nav-item');
        const promotions = [...items].find((n) => n.label === 'Promotions');
        expect(promotions).to.exist;
        expect(promotions.hasAttribute('disabled')).to.be.false;
    });

    it('shows Promotions for MAS admin users', async () => {
        Store.profile.set({ email: 'admin@adobe.com' });
        Store.users.set([{ userPrincipalName: 'admin@adobe.com', groups: ['GRP-ODIN-MAS-ADMINS'] }]);
        await el.updateComplete;
        const items = el.shadowRoot.querySelectorAll('mas-side-nav-item');
        const promotions = [...items].find((n) => n.label === 'Promotions');
        expect(promotions).to.exist;
        expect(promotions.hasAttribute('disabled')).to.be.false;
    });
});

describe('MasSideNav – default navigation', () => {
    let originalProfile;
    let originalUsers;
    let originalViewMode;
    let originalPage;
    let originalSearch;
    let el;

    const items = () => [...el.shadowRoot.querySelectorAll('mas-side-nav-item')];
    const labels = (nodes) => nodes.map((n) => n.label);
    const setUser = (groups) => {
        Store.profile.set({ email: 'user@adobe.com' });
        Store.users.set([{ userPrincipalName: 'user@adobe.com', groups }]);
    };
    const mount = async () => {
        el = document.createElement('mas-side-nav');
        document.body.appendChild(el);
        await el.updateComplete;
    };

    beforeEach(() => {
        originalProfile = structuredClone(Store.profile.get());
        originalUsers = structuredClone(Store.users.get());
        originalViewMode = Store.viewMode.value;
        originalPage = Store.page.value;
        originalSearch = structuredClone(Store.search.get());
        Store.viewMode.set('default');
        Store.page.set(PAGE_NAMES.CONTENT);
        Store.search.set((prev) => ({ ...prev, path: 'acom' }));
    });

    afterEach(() => {
        el.remove();
        document.head.querySelector('meta[name="mas-offers-enabled"]')?.remove();
        Store.profile.set(originalProfile);
        Store.users.set(originalUsers);
        Store.viewMode.set(originalViewMode);
        Store.page.set(originalPage);
        Store.search.set(originalSearch);
    });

    it('lists surface items, a divider, then Promotions and Products', async () => {
        setUser(['GRP-ODIN-MAS-ADMINS']);
        await mount();
        const nodes = [...el.shadowRoot.querySelector('.nav-items').children].filter((n) => n.tagName !== 'BUTTON');
        const dividerIndex = nodes.findIndex((n) => n.classList.contains('nav-divider'));
        expect(labels(nodes.slice(0, dividerIndex))).to.deep.equal([
            'Home',
            'Fragments',
            'Collections',
            'Translations',
            'Placeholders',
            'Masks',
            'Surface baselines',
        ]);
        expect(labels(nodes.slice(dividerIndex + 1, dividerIndex + 3))).to.deep.equal(['Promotions', 'Products']);
    });

    it('renders Products instead of Offers in the default navigation', async () => {
        await mount();
        expect(items().some((n) => n.label === 'Offers')).to.be.false;
        expect(
            items()
                .find((n) => n.label === 'Products')
                .hasAttribute('disabled'),
        ).to.be.true;
        el.remove();

        const meta = document.createElement('meta');
        meta.name = 'mas-offers-enabled';
        meta.content = 'true';
        document.head.appendChild(meta);
        await mount();
        expect(items().some((n) => n.label === 'Offers')).to.be.false;
        expect(
            items()
                .find((n) => n.label === 'Products')
                .hasAttribute('disabled'),
        ).to.be.false;
    });

    it('is collapsed by default (icons only) and toggles expanded/collapsed on toggle click', async () => {
        await mount();
        const navItems = () => items().filter((n) => n.hasAttribute('rail'));
        expect(el.hasAttribute('expanded')).to.be.false;
        for (const item of navItems()) {
            await item.updateComplete;
            expect(item.hasAttribute('expanded')).to.be.false;
            expect(getComputedStyle(item.shadowRoot.querySelector('.label')).display).to.equal('none');
            expect(item.shadowRoot.querySelector('.chevron')).to.not.exist;
        }

        el.shadowRoot.querySelector('.nav-toggle').click();
        await el.updateComplete;
        expect(el.hasAttribute('expanded')).to.be.true;
        for (const item of navItems()) {
            await item.updateComplete;
            expect(item.hasAttribute('expanded')).to.be.true;
            expect(getComputedStyle(item.shadowRoot.querySelector('.label')).display).to.not.equal('none');
        }

        el.shadowRoot.querySelector('.nav-toggle').click();
        await el.updateComplete;
        expect(el.hasAttribute('expanded')).to.be.false;
    });

    it('keeps Advanced Tools at the bottom with existing permission rules', async () => {
        for (const groups of [[], ['GRP-ODIN-MAS-ADMINS']]) {
            setUser(groups);
            await mount();
            const last = items().at(-1);
            expect(last.label).to.equal('Advanced tools');
            expect(last.classList.contains('bottom')).to.be.true;
            expect(last.hasAttribute('disabled')).to.be.false;
            el.remove();
        }
    });

    it('renders Masks only for users who can access it', async () => {
        setUser(['GRP-ODIN-MAS-ADMINS']);
        await mount();
        expect(items().some((n) => n.label === 'Masks')).to.be.true;
        el.remove();

        setUser([]);
        await mount();
        expect(items().some((n) => n.label === 'Masks')).to.be.false;
    });
});

describe('MasSideNav – editNavigation', () => {
    let sandbox;
    let el;
    let editorStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        editorStub = sandbox.stub(document, 'querySelector');
        editorStub.callThrough();
        el = document.createElement('mas-side-nav');
    });

    afterEach(() => {
        sandbox.restore();
    });

    const collection = () => mockFragment([], { model: { path: COLLECTION_MODEL_PATH } });

    it('shows the main navigation for collections, which use the floating quick actions bar', () => {
        editorStub.withArgs('mas-fragment-editor').returns({ ...mockEditor(collection()), isCompareChart: false });
        expect(el.editNavigation.strings).to.equal(el.defaultNavigation.strings);
    });

    it('keeps the editor toolbar for compare charts, which have no quick actions bar', () => {
        editorStub.withArgs('mas-fragment-editor').returns({ ...mockEditor(collection()), isCompareChart: true });
        expect(el.editNavigation.strings).to.not.equal(el.defaultNavigation.strings);
    });

    it('disables deletion when the fragment editor denies promo variation deletion', () => {
        editorStub.withArgs('mas-fragment-editor').returns({
            ...mockEditor(mockFragment()),
            canDeleteFragment: false,
        });
        const container = document.createElement('div');
        render(el.editNavigation, container);
        expect(container.querySelector('mas-side-nav-item[label="Delete"]').hasAttribute('disabled')).to.be.true;
    });

    it('disables publishing when the fragment editor denies promo variation publishing', () => {
        editorStub.withArgs('mas-fragment-editor').returns({
            ...mockEditor(mockFragment()),
            canPublishFragment: false,
        });
        const container = document.createElement('div');
        render(el.editNavigation, container);
        expect(container.querySelector('mas-side-nav-item[label="Publish"]').hasAttribute('disabled')).to.be.true;
    });

    for (const allowed of [true, false]) {
        it(`allows duplication according to the fragment editor permission: ${allowed}`, () => {
            editorStub.withArgs('mas-fragment-editor').returns({
                ...mockEditor(mockFragment()),
                canDuplicateFragment: allowed,
            });
            const container = document.createElement('div');
            render(el.editNavigation, container);
            expect(container.querySelector('mas-side-nav-item[label="Duplicate"]').hasAttribute('disabled')).to.equal(!allowed);
        });
    }

    describe('Delete impact prefetch', () => {
        let prefetchDeleteImpact;

        const deleteItem = () => {
            const container = document.createElement('div');
            render(el.editNavigation, container, { host: el });
            return container.querySelector('mas-side-nav-item[label="Delete"]');
        };

        beforeEach(() => {
            prefetchDeleteImpact = sandbox.spy();
            editorStub.withArgs('mas-fragment-editor').returns({ ...mockEditor(mockFragment()), prefetchDeleteImpact });
        });

        it('prefetches the delete impact when Delete is hovered', () => {
            deleteItem().dispatchEvent(new PointerEvent('pointerenter'));
            expect(prefetchDeleteImpact.calledOnce).to.be.true;
        });

        it('prefetches the delete impact when Delete receives focus', () => {
            deleteItem().dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            expect(prefetchDeleteImpact.calledOnce).to.be.true;
        });

        it('does not prefetch while the fragment editor is loading', () => {
            sandbox.stub(Store.fragmentEditor.loading, 'get').returns(true);
            const item = deleteItem();
            item.dispatchEvent(new PointerEvent('pointerenter'));
            item.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            expect(prefetchDeleteImpact.called).to.be.false;
        });
    });
});
