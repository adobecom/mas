import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { VARIANT_NAMES } from '../../src/editors/variant-picker.js';
import '../../../web-components/src/merch-card.js';
import '../../../web-components/src/variants/variants.js';
import { getFragmentMapping } from '../../src/utils.js';

/**
 * Verifies the variant gating: pro routes "What's included" through
 * the section parser/serializer, while every other variant keeps the shared
 * merch-whats-included path untouched.
 */
describe('merch-card-editor whats-included variant routing', () => {
    function makeEditor(variant, whatsIncludedHtml) {
        const MerchCardEditor = customElements.get('merch-card-editor');
        const editor = new MerchCardEditor();
        editor.fragmentStore = generateFragmentStore(
            new Fragment({
                fields: [
                    { name: 'variant', values: [variant] },
                    { name: 'whatsIncluded', values: [whatsIncludedHtml] },
                ],
            }),
        );
        return editor;
    }

    const SECTIONS =
        '<div class="section"><h4><sp-icon-star class="sp-icon"></sp-icon-star>PDF</h4>' +
        '<ul><li>row a</li><li>row b</li></ul></div>';

    it('parses section markup into bullets for pro', () => {
        const editor = makeEditor(VARIANT_NAMES.PRO, SECTIONS);
        const { bullets } = editor.whatsIncluded;
        expect(bullets).to.have.lengthOf(1);
        expect(bullets[0].icon).to.equal('sp-icon-star');
        expect(bullets[0].alt).to.equal('<p>PDF</p><p>row a</p><p>row b</p>');
    });

    it('parses the toggle label for pro and exposes it to the label input', () => {
        const editor = makeEditor(VARIANT_NAMES.PRO, `<p class="whats-included-label">Voir le contenu :</p>${SECTIONS}`);
        const wi = editor.whatsIncluded;
        expect(wi.label).to.equal('Voir le contenu :');
        expect(wi.bullets).to.have.lengthOf(1);
    });

    it('keeps an empty label for pre-label pro markup', () => {
        const editor = makeEditor(VARIANT_NAMES.PRO, SECTIONS);
        expect(editor.whatsIncluded.label).to.equal('');
    });

    it('opens a stored bizpro fragment with pro-gated behavior', () => {
        const editor = makeEditor('bizpro', SECTIONS);

        expect(editor.getEffectiveFieldValue('variant')).to.equal(VARIANT_NAMES.PRO);
        expect(editor.whatsIncluded.bullets).to.have.lengthOf(1);
    });

    it('ignores section markup for the shared (plans) path', () => {
        // The standard parser looks for <merch-whats-included>; given section
        // markup it finds none, so the model is empty — proving pro
        // logic does not leak into other variants.
        const editor = makeEditor(VARIANT_NAMES.PLANS, SECTIONS);
        const wi = editor.whatsIncluded;
        expect(wi.label).to.equal('');
        expect(wi.bullets).to.have.lengthOf(0);
    });
});

describe('merch-card-editor pro appearance mapping', () => {
    const mapping = getFragmentMapping(VARIANT_NAMES.PRO);

    function makeAppearanceEditor(variant = VARIANT_NAMES.PRO) {
        const emptyFields = [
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
        const fragment = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [{ name: 'variant', values: [variant] }, ...emptyFields.map((name) => ({ name, values: [] }))],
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

    afterEach(() => {
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    it('exposes light and dark through the existing background color field', () => {
        expect(mapping.backgroundColor).to.deep.equal({
            attribute: 'background-color',
            editorLabel: 'Theme',
            specialValues: {
                Light: 'light',
                Dark: 'dark',
            },
        });
    });

    it('exposes wide and edu through the existing size field', () => {
        expect(mapping.size).to.deep.equal(['wide', 'edu']);
    });

    it('renders only Light and Dark for Theme and Default, Wide, and Edu for Size', async () => {
        const { editor } = makeAppearanceEditor();
        await finishRendering(editor);

        const themeGroup = editor.querySelector('sp-field-group#backgroundColor');
        const themePicker = themeGroup.querySelector('sp-picker');
        const sizePicker = editor.querySelector('sp-field-group#size sp-picker');

        expect(themeGroup.querySelector('sp-field-label').textContent.trim()).to.equal('Theme');
        expect(themePicker.value).to.equal('Light');
        expect([...themePicker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.deep.equal(['Light', 'Dark']);
        expect([...sizePicker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.deep.equal([
            'Default',
            'wide',
            'edu',
        ]);
        expect([...sizePicker.querySelectorAll('sp-menu-item')].map((item) => item.textContent.trim())).to.deep.equal([
            'Default',
            'Wide',
            'Edu',
        ]);
    });

    it('persists Theme and Size changes through the fragment store', async () => {
        const { editor, store } = makeAppearanceEditor();
        await finishRendering(editor);
        const themePicker = editor.querySelector('sp-field-group#backgroundColor sp-picker');

        themePicker.value = 'Dark';
        themePicker.dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('backgroundColor')).to.equal('dark');

        themePicker.value = 'Light';
        themePicker.dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('backgroundColor')).to.equal('light');

        await editor.updateComplete;
        const sizePicker = editor.querySelector('sp-field-group#size sp-picker');
        sizePicker.value = 'edu';
        sizePicker.dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('size')).to.equal('edu');
    });

    it('displays an unknown stored theme value without masking it as Light', async () => {
        const { editor, store } = makeAppearanceEditor();
        store.get().updateField('backgroundColor', ['gray']);
        await finishRendering(editor);

        const themePicker = editor.querySelector('sp-field-group#backgroundColor sp-picker');
        expect(themePicker.value).to.equal('gray');
    });

    it('keeps the existing Background Color options for a non-pro variant', async () => {
        const { editor } = makeAppearanceEditor(VARIANT_NAMES.HEADLESS);
        await finishRendering(editor);
        const fieldGroup = editor.querySelector('sp-field-group#backgroundColor');
        const picker = fieldGroup.querySelector('sp-picker');

        expect(fieldGroup.querySelector('sp-field-label').textContent.trim()).to.equal('Background Color');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.deep.equal([
            'Default',
            'Transparent',
        ]);
    });

    it('declares the pro border-color editor rules', () => {
        expect(mapping.borderColor).to.deep.equal({
            attribute: 'border-color',
            specialValues: { Black: 'black' },
            hideTransparent: true,
            disableWhenBackgroundColor: 'dark',
        });
    });

    it('offers only Default and Black for Border Color (no Transparent)', async () => {
        const { editor } = makeAppearanceEditor();
        await finishRendering(editor);
        const picker = editor.querySelector('sp-field-group#border-color sp-picker');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.deep.equal(['Default', 'Black']);
    });

    it('disables Border Color when Theme is Dark and re-enables it on Light', async () => {
        const { editor } = makeAppearanceEditor();
        await finishRendering(editor);
        const border = () => editor.querySelector('sp-field-group#border-color sp-picker');
        const theme = editor.querySelector('sp-field-group#backgroundColor sp-picker');
        expect(border().disabled).to.be.false;

        theme.value = 'Dark';
        theme.dispatchEvent(new Event('change'));
        await editor.updateComplete;
        expect(border().disabled).to.be.true;

        theme.value = 'Light';
        theme.dispatchEvent(new Event('change'));
        await editor.updateComplete;
        expect(border().disabled).to.be.false;
    });

    it('keeps Transparent and stays enabled for a non-pro variant', async () => {
        const { editor } = makeAppearanceEditor(VARIANT_NAMES.HEADLESS);
        await finishRendering(editor);
        const picker = editor.querySelector('sp-field-group#border-color sp-picker');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.include('Transparent');
        expect(picker.disabled).to.be.false;
    });

    it('shows a legacy stored Transparent border value as Default', async () => {
        const { editor, store } = makeAppearanceEditor();
        store.get().updateField('borderColor', ['transparent']);
        await finishRendering(editor);
        const picker = editor.querySelector('sp-field-group#border-color sp-picker');
        expect(picker.value).to.equal('Default');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.not.include('Transparent');
    });

    it('renders a Default/Grey/Transparent Add-on style picker next to the addon field, defaulting to Default', async () => {
        const { editor } = makeAppearanceEditor();
        await finishRendering(editor);
        const group = editor.querySelector('sp-field-group#addonStyle');
        const picker = group.querySelector('sp-picker');
        expect(group.querySelector('sp-field-label').textContent.trim()).to.equal('Add-on style');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.deep.equal([
            'Default',
            'Grey',
            'Transparent',
        ]);
        expect(picker.value).to.equal('Default');
    });

    it('does not render the Add-on style field for a non-pro variant', async () => {
        const { editor } = makeAppearanceEditor(VARIANT_NAMES.HEADLESS);
        await finishRendering(editor);
        expect(editor.querySelector('sp-field-group#addonStyle')).to.not.exist;
    });

    it('shows the Add-on style field after toggleFields runs, since it has no fragment mapping key of its own', async () => {
        const { editor } = makeAppearanceEditor();
        await editor.updateComplete;
        await editor.toggleFields();
        const group = editor.querySelector('sp-field-group#addonStyle');
        expect(group.style.display).to.equal('block');
    });

    it('persists Grey/Default by writing the background attribute onto the authored addon HTML', async () => {
        const { editor, store } = makeAppearanceEditor();
        store.get().updateField('addon', ['<merch-addon>{{addon-placeholder}}</merch-addon>']);
        await finishRendering(editor);

        editor.querySelector('sp-field-group#addonStyle sp-picker').value = 'Grey';
        editor.querySelector('sp-field-group#addonStyle sp-picker').dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('addon')).to.equal(
            '<merch-addon background="grey">{{addon-placeholder}}</merch-addon>',
        );

        await editor.updateComplete;
        editor.querySelector('sp-field-group#addonStyle sp-picker').value = 'Default';
        editor.querySelector('sp-field-group#addonStyle sp-picker').dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('addon')).to.equal('{{addon-placeholder}}');
    });

    it('persists Transparent and restores the selection when reopening the editor', async () => {
        const { editor, store } = makeAppearanceEditor();
        store.get().updateField('addon', ['<merch-addon>{{addon-placeholder}}</merch-addon>']);
        await finishRendering(editor);

        const picker = editor.querySelector('sp-field-group#addonStyle sp-picker');
        picker.value = 'Transparent';
        picker.dispatchEvent(new Event('change'));
        expect(store.get().getFieldValue('addon')).to.equal(
            '<merch-addon background="transparent">{{addon-placeholder}}</merch-addon>',
        );
        const saved = store.get().getFieldValue('addon');
        editor.remove();
        const reopened = makeAppearanceEditor();
        reopened.store.get().updateField('addon', [saved]);
        await finishRendering(reopened.editor);
        const restoredPicker = reopened.editor.querySelector('sp-field-group#addonStyle sp-picker');
        expect(restoredPicker.value).to.equal('Transparent');

        restoredPicker.value = 'Default';
        restoredPicker.dispatchEvent(new Event('change'));
        expect(reopened.store.get().getFieldValue('addon')).to.equal('{{addon-placeholder}}');
    });

    it('offers Black in the existing badge color picker and preserves its white text on reopen', async () => {
        const { editor, store } = makeAppearanceEditor();
        store.get().updateField('badge', ['Save 50%']);
        await finishRendering(editor);
        const section = editor.querySelector('badge-section[field="badge"]');
        await section.updateComplete;
        const picker = section.querySelector('sp-picker[data-field="badgeColor"]');
        expect(section.querySelector('sp-picker[data-field="badgeBorderColor"]')).to.not.exist;
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.include('color-black');
        picker.value = 'color-black';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        const saved = store.get().getFieldValue('badge');
        expect(saved).to.contain('background-color="color-black"');
        expect(saved).to.contain('color="#fff"');
        expect(saved).to.contain('Save 50%');

        editor.remove();
        const reopened = makeAppearanceEditor();
        reopened.store.get().updateField('badge', [saved]);
        await finishRendering(reopened.editor);
        const restored = reopened.editor.querySelector('badge-section[field="badge"]');
        await restored.updateComplete;
        expect(restored.querySelector('rte-field').value).to.equal('Save 50%');
        expect(restored.querySelector('sp-picker[data-field="badgeColor"]').value).to.equal('color-black');
    });

    it('does not expose Plan add-ons or Stock controls for Pro', async () => {
        const { editor } = makeAppearanceEditor();
        await finishRendering(editor);
        await editor.toggleFields();
        expect(editor.querySelector('sp-field-group#planAddons')).to.not.exist;
        expect(editor.querySelector('#stock-addon-checkbox')).to.not.exist;
        expect(editor.querySelector('#ai-assistant-addon-checkbox')).to.not.exist;
        expect(editor.querySelector('#stock-addon-label')).to.not.exist;
    });

    it('persists White badge color and restores it when reopening', async () => {
        const { editor, store } = makeAppearanceEditor();
        store.get().updateField('badge', ['Save 50%']);
        await finishRendering(editor);
        const section = editor.querySelector('badge-section[field="badge"]');
        await section.updateComplete;
        const picker = section.querySelector('sp-picker[data-field="badgeColor"]');
        expect([...picker.querySelectorAll('sp-menu-item')].map((item) => item.value)).to.include('color-white');
        picker.value = 'color-white';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        const saved = store.get().getFieldValue('badge');
        expect(saved).to.contain('background-color="color-white"');
        expect(saved).to.not.contain('color="#fff"');
        editor.remove();
        const reopened = makeAppearanceEditor();
        reopened.store.get().updateField('badge', [saved]);
        await finishRendering(reopened.editor);
        const restored = reopened.editor.querySelector('badge-section[field="badge"]');
        await restored.updateComplete;
        expect(restored.querySelector('rte-field').value).to.equal('Save 50%');
        expect(restored.querySelector('sp-picker[data-field="badgeColor"]').value).to.equal('color-white');
    });
});

describe('merch-card-editor pro edu whats-included label field', () => {
    const RICH_LABEL =
        '<p class="whats-included-label"><span is="inline-price" data-wcs-osi="abc"></span> off</p>' +
        '<div class="section"><h4>PDF</h4></div>';

    function makeEditor(size) {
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
                { name: 'variant', values: [VARIANT_NAMES.PRO] },
                { name: 'size', values: size ? [size] : [] },
                { name: 'whatsIncluded', values: [RICH_LABEL] },
                ...emptyFields.map((name) => ({ name, values: [] })),
            ],
            tags: [],
            title: '',
            description: '',
        });
        const editor = new (customElements.get('merch-card-editor'))();
        editor.fragmentStore = generateFragmentStore(fragment);
        document.body.append(editor);
        return editor;
    }

    async function finishRendering(editor) {
        await editor.updateComplete;
        editor.fieldsReady = true;
        await editor.updateComplete;
    }

    afterEach(() => {
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    it('renders the label as an rte-field (OST) at size edu', async () => {
        const editor = makeEditor('edu');
        await finishRendering(editor);
        const field = editor.querySelector('#whatsIncludedLabel');
        expect(field?.tagName.toLowerCase()).to.equal('rte-field');
    });

    it('renders a plain textfield for non-edu and flattens rich markup to text', async () => {
        const editor = makeEditor('wide');
        await finishRendering(editor);
        const field = editor.querySelector('#whatsIncludedLabel');
        expect(field?.tagName.toLowerCase()).to.equal('sp-textfield');
        // The live offer is flattened to text, never leaked into the plain field.
        expect(field.value).to.not.contain('<span');
        expect(field.value).to.not.contain('data-wcs-osi');
    });
});
