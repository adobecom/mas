import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { VARIANT_NAMES } from '../../src/editors/variant-picker.js';
import { createIncludedElement } from '../../src/utils/whats-included-items.js';

const PRO_HTML =
    '<p class="whats-included-label">See what’s included:</p>' +
    '<div class="section"><h4><sp-icon-star class="sp-icon"></sp-icon-star>70+ PDF tools</h4>' +
    '<ul><li>Get all the PDF tools</li></ul></div>';
const LIST_HTML = createIncludedElement(
    'Included',
    [{ icon: 'https://example.com/a.svg', alt: 'App A', link: '' }],
    [{ icon: 'sp-icon-all', alt: 'Bullet', link: '' }],
    '',
).outerHTML;
const MINI_HTML = createIncludedElement(
    '',
    Array.from({ length: 8 }, (_, index) => ({
        icon: `https://example.com/${index}.svg`,
        alt: `<p>Logo ${index}</p>`,
        link: '',
    })),
    [],
    '',
).outerHTML;

const EMPTY_FIELDS = [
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

describe('merch-card-editor What’s included', () => {
    function makeEditor(variant, whatsIncluded) {
        const fragment = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [
                { name: 'variant', values: [variant] },
                { name: 'whatsIncluded', values: [whatsIncluded] },
                ...EMPTY_FIELDS.map((name) => ({ name, values: [] })),
            ],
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

    async function changeTemplate(editor, variant) {
        const picker = editor.querySelector('#card-variant');
        picker.value = variant;
        picker.dispatchEvent(new Event('change'));
        await editor.updateComplete;
    }

    const multifield = (editor, label) => editor.querySelector(`#whatsIncluded mas-multifield[button-label="${label}"]`);

    afterEach(() => {
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    describe('fields per template', () => {
        for (const variant of [
            VARIANT_NAMES.PLANS,
            VARIANT_NAMES.PLANS_V2,
            VARIANT_NAMES.PRODUCT,
            VARIANT_NAMES.FRIES,
            VARIANT_NAMES.HEADLESS,
        ]) {
            it(`shows the title, icon items and logo items for ${variant}`, async () => {
                const { editor } = makeEditor(variant, LIST_HTML);
                await finishRendering(editor);
                expect(editor.querySelector('#whatsIncluded #whatsIncludedLabel')).to.exist;
                expect(multifield(editor, 'Add bullet')).to.exist;
                expect(multifield(editor, 'Add application')).to.exist;
            });
        }

        it('shows the title and sections with bullet points for pro, without logo items', async () => {
            const { editor } = makeEditor(VARIANT_NAMES.PRO, PRO_HTML);
            await finishRendering(editor);
            expect(editor.querySelector('#whatsIncluded #whatsIncludedLabel')).to.exist;
            expect(multifield(editor, 'Add section')).to.exist;
            expect(multifield(editor, 'Add application')).to.be.null;
        });

        it('shows only the icon picker for mini compare chart, without a title', async () => {
            const { editor } = makeEditor(VARIANT_NAMES.MINI_COMPARE_CHART, MINI_HTML);
            await finishRendering(editor);
            expect(editor.querySelector('#whatsIncluded #whatsIncludedLabel')).to.be.null;
            expect(multifield(editor, 'Add bullet')).to.be.null;
            expect(editor.querySelector('#whatsIncludedIconPicker mas-multifield[button-label="Add application"]')).to.exist;
        });
    });

    describe('open and save without changes', () => {
        for (const [variant, html] of [
            [VARIANT_NAMES.PLANS, LIST_HTML],
            [VARIANT_NAMES.MINI_COMPARE_CHART, MINI_HTML],
            [VARIANT_NAMES.PRO, PRO_HTML],
        ]) {
            it(`keeps the stored content for ${variant}`, async () => {
                const { editor, store } = makeEditor(variant, html);
                await finishRendering(editor);
                editor.toggleFields();
                await editor.updateComplete;
                expect(store.get().getFieldValue('whatsIncluded')).to.equal(html);
                expect(store.get().hasChanges).to.be.false;
            });
        }
    });

    describe('content the template cannot edit', () => {
        it('shows List content on a pro card read-only, with a note and no way to add or replace items', async () => {
            const { editor, store } = makeEditor(VARIANT_NAMES.PRO, MINI_HTML);
            await finishRendering(editor);
            expect(editor.querySelectorAll('#whatsIncluded mas-included-field[readonly]')).to.have.lengthOf(8);
            expect(editor.querySelector('#whatsIncludedReadOnlyNote')).to.exist;
            expect(editor.querySelector('#whatsIncluded mas-multifield')).to.be.null;
            expect(store.get().getFieldValue('whatsIncluded')).to.equal(MINI_HTML);
            expect(store.get().hasChanges).to.be.false;
        });

        it('shows unknown content read-only with a note', async () => {
            const { editor, store } = makeEditor(VARIANT_NAMES.PLANS, '<p>something else</p>');
            await finishRendering(editor);
            expect(editor.querySelector('#whatsIncludedReadOnlyNote')).to.exist;
            expect(editor.querySelector('#whatsIncluded mas-multifield')).to.be.null;
            expect(store.get().getFieldValue('whatsIncluded')).to.equal('<p>something else</p>');
        });
    });

    describe('Template change', () => {
        it('converts to the new format, lists what was removed, and restores the original when switching back', async () => {
            const { editor, store } = makeEditor(VARIANT_NAMES.PRO, PRO_HTML);
            await finishRendering(editor);

            await changeTemplate(editor, VARIANT_NAMES.PLANS);
            const converted = store.get().getFieldValue('whatsIncluded');
            expect(converted).to.include('<merch-whats-included');
            expect(converted).to.include('70+ PDF tools');
            expect(converted).to.not.include('Get all the PDF tools');
            expect(editor.whatsIncludedRemovedNotice).to.equal('Removed when changing the Template: 1 bullet point.');
            expect(editor.querySelector('#whatsIncludedRemovedNotice').textContent).to.include('1 bullet point');

            await changeTemplate(editor, VARIANT_NAMES.PRO);
            expect(store.get().getFieldValue('whatsIncluded')).to.equal(PRO_HTML);
            expect(editor.whatsIncludedRemovedNotice).to.equal('');
            expect(editor.querySelector('#whatsIncludedRemovedNotice')).to.be.null;
        });

        it('keeps the content as is between templates with the same declaration', async () => {
            const { editor, store } = makeEditor(VARIANT_NAMES.PLANS, LIST_HTML);
            await finishRendering(editor);
            await changeTemplate(editor, VARIANT_NAMES.PRODUCT);
            expect(store.get().getFieldValue('whatsIncluded')).to.equal(LIST_HTML);
            expect(editor.whatsIncludedRemovedNotice).to.equal('');
        });

        it('removes the title and icon items when changing to mini compare chart', async () => {
            const { editor, store } = makeEditor(VARIANT_NAMES.PLANS, LIST_HTML);
            await finishRendering(editor);
            await changeTemplate(editor, VARIANT_NAMES.MINI_COMPARE_CHART);
            expect(store.get().getFieldValue('whatsIncluded')).to.not.include('sp-icon-all');
            expect(editor.whatsIncludedRemovedNotice).to.equal(
                'Removed when changing the Template: the section title, 1 icon item.',
            );
        });

        it('does not write content it cannot read', async () => {
            const { editor, store } = makeEditor(VARIANT_NAMES.PLANS, '<p>something else</p>');
            await finishRendering(editor);
            await changeTemplate(editor, VARIANT_NAMES.PRO);
            expect(store.get().getFieldValue('whatsIncluded')).to.equal('<p>something else</p>');
            expect(editor.whatsIncludedRemovedNotice).to.equal('');
        });
    });
});
