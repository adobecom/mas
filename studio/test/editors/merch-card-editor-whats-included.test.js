import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import Events from '../../src/events.js';
import { VARIANT_NAMES } from '../../src/editors/variant-picker.js';
import { serializeProWhatsIncluded } from '../../src/utils/pro-whats-included.js';
import '../../../web-components/src/merch-card.js';

const BULLETS = [
    { icon: 'sp-icon-star', alt: 'Plain text', link: '' },
    { icon: 'https://adobe.com/assets/firefly-icon.svg', alt: '<p>Rich <strong>text</strong></p>', link: '' },
    { icon: 'sp-icon-brush', alt: '<p>Third</p>', link: '' },
];

const STANDARD_BULLETS = [
    { icon: 'sp-icon-star', alt: 'Plain text', link: '' },
    { icon: 'https://adobe.com/assets/firefly-icon.svg', alt: 'Rich text', link: '' },
    { icon: 'sp-icon-brush', alt: 'Third', link: '' },
];

const LOGOS = [
    { icon: 'https://www.adobe.com/cc-shared/assets/img/product-icons/svg/photoshop.svg', alt: 'Photoshop', link: '' },
    { icon: 'https://www.adobe.com/cc-shared/assets/img/product-icons/svg/illustrator.svg', alt: 'Illustrator', link: '' },
];

const CUSTOM_LOGO = { icon: 'https://example.com/custom-logo.svg', alt: 'Custom', link: 'https://example.com' };

const EMPTY_FIELDS = [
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

const RICH_LABEL = '<span is="inline-price" data-wcs-osi="abc"></span> off';

const createEditor = (variant, size, whatsIncluded) => {
    const fragment = new Fragment({
        model: { path: '/conf/mas/settings/dam/cfm/models/card' },
        fields: [
            { name: 'variant', values: [variant] },
            { name: 'size', values: size ? [size] : [] },
            { name: 'whatsIncluded', values: whatsIncluded ? [whatsIncluded] : [] },
            ...EMPTY_FIELDS.map((name) => ({ name, values: [] })),
        ],
        tags: [],
        title: '',
        description: '',
    });
    const editor = new (customElements.get('merch-card-editor'))();
    editor.fragmentStore = generateFragmentStore(fragment);
    document.body.append(editor);
    return editor;
};

const finishRendering = async (editor) => {
    await editor.updateComplete;
    editor.fieldsReady = true;
    await editor.updateComplete;
};

const standardSeed = () => {
    const helper = createEditor(VARIANT_NAMES.PLANS);
    const html = helper.createIncludedElement('Includes:', LOGOS, STANDARD_BULLETS).outerHTML;
    helper.remove();
    return html;
};

const setup = async (variant, size, whatsIncluded) => {
    const editor = createEditor(variant, size, whatsIncluded);
    await finishRendering(editor);
    return editor;
};

const modalOf = (editor) => editor.querySelector('#whatsIncluded mas-whats-included-modal');
const rowsOf = (editor) => [...editor.querySelectorAll('#whatsIncluded .feature-row')];
const logoRowsOf = (editor) => [...editor.querySelectorAll('#whatsIncluded .logo-row')];
const storedOf = (editor) => editor.fragmentStore.get().getFieldValue('whatsIncluded');

const styleTextOf = (editor) => [...editor.querySelectorAll('style')].map((style) => style.textContent).join('');

const deleteRow = (row) => {
    const menu = row.querySelector('sp-action-menu');
    menu.value = 'delete';
    menu.dispatchEvent(new Event('change', { bubbles: true }));
};

const confirm = async (editor) => {
    const modal = modalOf(editor);
    await modal.updateComplete;
    await new Promise((resolve) => setTimeout(resolve));
    modal.shadowRoot.querySelector('sp-button[variant="accent"]').click();
    await editor.updateComplete;
};

describe('merch-card-editor whats-included popup', () => {
    afterEach(() => {
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    it('renders one feature row per bullet with icon, bold name and description', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        const rows = rowsOf(editor);
        expect(rows).to.have.lengthOf(3);
        expect(rows.map((row) => row.querySelector('.image-row-name').textContent)).to.deep.equal([
            'Star',
            'firefly-icon.svg',
            'Brush',
        ]);
        for (const row of rows) {
            expect(row.querySelector('.image-row-name').tagName).to.equal('SPAN');
            expect(row.querySelector('strong')).to.be.null;
        }
        expect(rows[0].textContent).to.contain('Plain text');
        expect(rows[1].textContent).to.contain('Rich text');
        rows.forEach((row) => expect(row.querySelector('.image-row-icon').children.length).to.be.greaterThan(0));
    });

    it('clicking the second row or pressing Enter opens the popup with focusIndex 1', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        rowsOf(editor)[1].click();
        await editor.updateComplete;
        expect(modalOf(editor).open).to.be.true;
        expect(modalOf(editor).focusIndex).to.equal(1);
        expect(modalOf(editor).items).to.have.lengthOf(3);
        modalOf(editor).dispatchEvent(new CustomEvent('modal-close'));
        await editor.updateComplete;
        expect(modalOf(editor).open).to.be.false;
        rowsOf(editor)[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await editor.updateComplete;
        expect(modalOf(editor).focusIndex).to.equal(2);
    });

    it('Add feature opens the popup with all bullets plus one empty focused item', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        editor.querySelector('#whatsIncluded .add-feature').click();
        await editor.updateComplete;
        const modal = modalOf(editor);
        expect(modal.open).to.be.true;
        expect(modal.items).to.have.lengthOf(4);
        expect(modal.items[3]).to.deep.equal({ icon: '', alt: '', link: '' });
        expect(modal.focusIndex).to.equal(3);
        expect(modal.tab).to.equal('icon');
    });

    it('adding the section via Add section opens the popup with one empty item', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', '');
        editor.querySelector('sp-menu-item[value="whatsIncluded"]').click();
        await editor.updateComplete;
        const modal = modalOf(editor);
        expect(modal.open).to.be.true;
        expect(modal.items).to.deep.equal([{ icon: '', alt: '', link: '' }]);
    });

    it('keeps #whatsIncludedLabel as input and rte-field', async () => {
        const standard = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        expect(standard.querySelector('sp-textfield#whatsIncludedLabel')).to.exist;
        const edu = await setup(VARIANT_NAMES.PRO, 'edu', serializeProWhatsIncluded(BULLETS, RICH_LABEL, true));
        expect(edu.querySelector('rte-field#whatsIncludedLabel')).to.exist;
    });

    it('one Add feature button and no Add application in the section', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        expect(editor.querySelectorAll('#whatsIncluded .add-feature')).to.have.lengthOf(1);
        expect(editor.querySelector('#whatsIncluded mas-multifield[button-label="Add application"]')).to.be.null;
        expect(editor.querySelector('sp-field-group#whatsIncludedIconPicker')).to.exist;
        expect(editor.querySelector('#whatsIncluded mas-multifield[button-label="Add bullet"]')).to.be.null;
    });

    it('logo rows render after feature rows with 32px image, bold product name and alt text', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        const children = [...editor.querySelectorAll('#whatsIncluded .feature-row-item > .image-row')];
        expect(children.map((child) => child.className)).to.deep.equal([
            'image-row feature-row',
            'image-row feature-row',
            'image-row feature-row',
            'image-row logo-row',
            'image-row logo-row',
        ]);
        const logoRows = logoRowsOf(editor);
        expect(logoRows.map((row) => row.querySelector('.image-row-name').textContent)).to.deep.equal([
            'Photoshop',
            'Illustrator',
        ]);
        for (const row of logoRows) {
            expect(row.querySelector('.image-row-name').tagName).to.equal('SPAN');
            expect(row.querySelector('strong')).to.be.null;
        }
        expect(logoRows[0].querySelector('.image-row-description').textContent).to.equal('Photoshop');
        const box = logoRows[0].querySelector('.image-row-icon');
        expect(box.querySelector('img')).to.exist;
        expect(box.getBoundingClientRect().width).to.equal(40);
        expect(box.getBoundingClientRect().height).to.equal(40);
    });

    it('sizes a library icon in a feature row to fill the icon box', async () => {
        const helper = createEditor(VARIANT_NAMES.PLANS);
        const seed = helper.createIncludedElement('Includes:', LOGOS, [
            { icon: 'sp-icon-ribbon', alt: 'Ribbon row', link: '' },
        ]).outerHTML;
        helper.remove();
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        const icon = rowsOf(editor)[0].querySelector('.image-row-icon sp-theme > sp-icon-ribbon');
        await icon.updateComplete;
        const rect = icon.getBoundingClientRect();
        expect(rect.width).to.equal(40);
        expect(rect.height).to.equal(40);
        expect(getComputedStyle(icon.parentElement).backgroundColor).to.equal('rgba(0, 0, 0, 0)');
    });

    it('feature and logo rows use the shared image row style', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        const rows = [editor.querySelector('#whatsIncluded .feature-row'), logoRowsOf(editor)[0]];
        for (const row of rows) {
            const style = getComputedStyle(row);
            expect(style.borderTopWidth).to.equal('2px');
            expect(style.borderTopLeftRadius).to.equal('10px');
            expect(style.paddingTop).to.equal('12px');
            expect(style.columnGap).to.equal('8px');
            expect(style.backgroundColor).to.equal('rgb(255, 255, 255)');
            expect(style.cursor).to.equal('pointer');
        }
        const name = getComputedStyle(rows[0].querySelector('.image-row-text .image-row-name'));
        expect(name.fontWeight).to.equal('500');
        expect(name.color).to.equal('rgb(44, 44, 44)');
    });

    it('spaces the card, badge and trial badge groups 30px apart', async () => {
        const fragment = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [
                { name: 'variant', values: ['headless'] },
                { name: 'size', values: [] },
                { name: 'badge', values: ['<merch-badge>New</merch-badge>'] },
                { name: 'trialBadge', values: ['Trial'] },
                ...EMPTY_FIELDS.map((name) => ({ name, values: [] })),
            ],
            tags: [],
            title: '',
            description: '',
        });
        const editor = new (customElements.get('merch-card-editor'))();
        editor.fragmentStore = generateFragmentStore(fragment);
        document.body.append(editor);
        await finishRendering(editor);
        await editor.toggleFields();
        const section = editor.querySelector('.editor-section[data-section="Badge and card decoration"]');
        const badge = section.querySelector('badge-section[field="badge"]');
        const trialBadge = section.querySelector('badge-section[field="trialBadge"]');
        const cardGrid = section.querySelector(':scope > .two-column-grid');
        const cardToBadge =
            badge.querySelector('sp-field-label').getBoundingClientRect().top - cardGrid.getBoundingClientRect().bottom;
        const badgeToTrial =
            trialBadge.querySelector('sp-field-label').getBoundingClientRect().top -
            badge.querySelector('.two-column-grid').getBoundingClientRect().bottom;
        expect(cardToBadge).to.be.closeTo(30, 1);
        expect(badgeToTrial).to.be.closeTo(30, 1);
    });

    it('clicking a logo row (or Enter/Space) opens the dialog on Logo with that logo and index', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        logoRowsOf(editor)[1].click();
        await editor.updateComplete;
        const modal = modalOf(editor);
        expect(modal.open).to.be.true;
        expect(modal.tab).to.equal('logo');
        expect(modal.logo).to.deep.equal(LOGOS[1]);
        expect(modal.logoIndex).to.equal(1);
        modal.dispatchEvent(new CustomEvent('modal-close'));
        await editor.updateComplete;
        for (const key of ['Enter', ' ']) {
            logoRowsOf(editor)[0].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
            await editor.updateComplete;
            expect(modal.tab).to.equal('logo');
            expect(modal.logo).to.deep.equal(LOGOS[0]);
            expect(modal.logoIndex).to.equal(0);
            modal.dispatchEvent(new CustomEvent('modal-close'));
            await editor.updateComplete;
        }
    });

    it('Confirm without edits is byte-identical for a product logo and for a custom-URL logo', async () => {
        const productSeed = standardSeed();
        const productEditor = await setup(VARIANT_NAMES.PLANS, '', productSeed);
        logoRowsOf(productEditor)[0].click();
        await productEditor.updateComplete;
        await confirm(productEditor);
        expect(storedOf(productEditor)).to.equal(productSeed);

        const helper = createEditor(VARIANT_NAMES.PLANS);
        const customSeed = helper.createIncludedElement('Includes:', [CUSTOM_LOGO], STANDARD_BULLETS).outerHTML;
        helper.remove();
        const customEditor = await setup(VARIANT_NAMES.PLANS, '', customSeed);
        logoRowsOf(customEditor)[0].click();
        await customEditor.updateComplete;
        await confirm(customEditor);
        expect(storedOf(customEditor)).to.equal(customSeed);
    });

    it('Delete removes only that logo', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        const menu = logoRowsOf(editor)[0].querySelector('sp-action-menu');
        menu.value = 'delete';
        menu.dispatchEvent(new Event('change', { bubbles: true }));
        await editor.updateComplete;
        expect(editor.whatsIncluded.values).to.deep.equal([LOGOS[1]]);
        expect(editor.whatsIncluded.bullets).to.deep.equal(STANDARD_BULLETS);
        expect(editor.whatsIncluded.label).to.equal('Includes:');
        expect(modalOf(editor).open).to.be.false;
    });

    it('renders the same quiet Delete menu on every feature and logo row', async () => {
        const standard = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        const pro = await setup(VARIANT_NAMES.PRO, '', serializeProWhatsIncluded(BULLETS, 'Voir :', false));
        for (const editor of [standard, pro]) {
            const rows = [...rowsOf(editor), ...logoRowsOf(editor)];
            expect(rows.length).to.be.greaterThan(0);
            for (const row of rows) {
                const menu = row.querySelector('sp-action-menu.action-menu[quiet]');
                expect(menu).to.exist;
                const items = menu.querySelectorAll('sp-menu-item[value="delete"]');
                expect(items).to.have.lengthOf(1);
                expect(items[0].querySelector('sp-icon-delete')).to.exist;
                expect(items[0].textContent.trim()).to.equal('Delete');
            }
        }
        expect(styleTextOf(standard)).to.not.include('#whatsIncluded .feature-row .action-menu');
        expect(styleTextOf(standard)).to.match(/\.image-row \.action-menu \{\s*margin-left: auto;/);
    });

    it('keeps the dialog closed when using a row menu', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        for (const row of [rowsOf(editor)[0], logoRowsOf(editor)[0]]) {
            const menu = row.querySelector('sp-action-menu');
            menu.click();
            await editor.updateComplete;
            expect(modalOf(editor).open).to.be.false;
            for (const key of ['Enter', ' ']) {
                menu.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
                await editor.updateComplete;
                expect(modalOf(editor).open).to.be.false;
            }
        }
        const menu = rowsOf(editor)[2].querySelector('sp-action-menu');
        menu.value = 'delete';
        menu.dispatchEvent(new Event('change', { bubbles: true }));
        await editor.updateComplete;
        expect(modalOf(editor).open).to.be.false;
    });

    it('Delete removes only that feature on a standard card', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        deleteRow(rowsOf(editor)[1]);
        await editor.updateComplete;
        expect(storedOf(editor)).to.equal(
            editor.createIncludedElement('Includes:', LOGOS, [STANDARD_BULLETS[0], STANDARD_BULLETS[2]]).outerHTML,
        );
    });

    it('Delete removes only that feature on a Pro card', async () => {
        const editor = await setup(VARIANT_NAMES.PRO, '', serializeProWhatsIncluded(BULLETS, 'Voir :', false));
        deleteRow(rowsOf(editor)[1]);
        await editor.updateComplete;
        expect(storedOf(editor)).to.equal(serializeProWhatsIncluded([BULLETS[0], BULLETS[2]], 'Voir :', false));
    });

    it('Delete on the only feature leaves an empty list and keeps label and logos', async () => {
        const helper = createEditor(VARIANT_NAMES.PLANS);
        const seed = helper.createIncludedElement('Includes:', LOGOS, [STANDARD_BULLETS[0]]).outerHTML;
        helper.remove();
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        deleteRow(rowsOf(editor)[0]);
        await editor.updateComplete;
        expect(editor.whatsIncluded.bullets).to.deep.equal([]);
        expect(editor.whatsIncluded.label).to.equal('Includes:');
        expect(editor.whatsIncluded.values).to.deep.equal(LOGOS);
    });

    it('shows No description for empty feature descriptions only', async () => {
        const bullets = [
            { icon: 'sp-icon-star', alt: '', link: '' },
            { icon: 'sp-icon-brush', alt: '<p></p>', link: '' },
            { icon: 'sp-icon-star', alt: '<p>Filled</p>', link: '' },
        ];
        const editor = await setup(VARIANT_NAMES.PRO, '', serializeProWhatsIncluded(bullets, 'Voir :', false));
        const rows = rowsOf(editor);
        expect(rows).to.have.lengthOf(3);
        for (const row of rows.slice(0, 2)) {
            expect(row.querySelector('.feature-row-empty').textContent).to.equal('No description');
            expect(row.querySelector('.feature-row-empty').classList.contains('image-row-description')).to.be.true;
        }
        expect(rows[2].querySelector('.feature-row-empty')).to.be.null;
        expect(rows[2].textContent).to.contain('Filled');
        expect(styleTextOf(editor)).to.include('var(--spectrum-gray-700, #505050)');
    });

    it('logo rows show alt text or an empty span, never No description', async () => {
        const helper = createEditor(VARIANT_NAMES.PLANS);
        const logos = [LOGOS[0], { ...LOGOS[1], alt: '' }];
        const seed = helper.createIncludedElement('Includes:', logos, STANDARD_BULLETS).outerHTML;
        helper.remove();
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        const rows = logoRowsOf(editor);
        expect(rows[0].querySelector('.image-row-description').textContent).to.equal('Photoshop');
        expect(rows[1].querySelector('.image-row-description').textContent).to.equal('');
        expect(rows[1].querySelector('.feature-row-empty')).to.be.null;
        expect(rows[1].textContent).to.not.contain('No description');
    });

    it('tab icon writes label and features as before', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        const bullets = [{ icon: 'sp-icon-star', alt: 'Only one', link: '' }];
        modalOf(editor).dispatchEvent(
            new CustomEvent('save', { detail: { tab: 'icon', label: 'New label', items: bullets }, bubbles: true }),
        );
        await editor.updateComplete;
        expect(editor.whatsIncluded.label).to.equal('New label');
        expect(editor.whatsIncluded.bullets).to.deep.equal(bullets);
        expect(editor.whatsIncluded.values).to.deep.equal(LOGOS);
    });

    it('tab logo replaces at index', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        modalOf(editor).dispatchEvent(
            new CustomEvent('save', { detail: { tab: 'logo', index: 0, logo: CUSTOM_LOGO }, bubbles: true }),
        );
        await editor.updateComplete;
        expect(editor.whatsIncluded.values).to.deep.equal([CUSTOM_LOGO, LOGOS[1]]);
    });

    it('tab logo with index -1 appends', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        modalOf(editor).dispatchEvent(
            new CustomEvent('save', { detail: { tab: 'logo', index: -1, logo: CUSTOM_LOGO }, bubbles: true }),
        );
        await editor.updateComplete;
        expect(editor.whatsIncluded.values).to.deep.equal([...LOGOS, CUSTOM_LOGO]);
    });

    it('logo edit leaves features and label untouched', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        modalOf(editor).dispatchEvent(
            new CustomEvent('save', { detail: { tab: 'logo', index: 1, logo: CUSTOM_LOGO }, bubbles: true }),
        );
        await editor.updateComplete;
        expect(editor.whatsIncluded.bullets).to.deep.equal(STANDARD_BULLETS);
        expect(editor.whatsIncluded.label).to.equal('Includes:');
    });

    it('Pro has no Logo tab and no logo rows', async () => {
        const editor = await setup(VARIANT_NAMES.PRO, '', serializeProWhatsIncluded(BULLETS, 'Voir :', false));
        const modal = modalOf(editor);
        expect(modal.showLogoTab).to.be.false;
        expect(editor.querySelector('.logo-row')).to.be.null;
        await modal.updateComplete;
        expect(modal.shadowRoot.querySelector('sp-tab[value="logo"]')).to.be.null;
    });

    it('Confirm without edits leaves whatsIncluded byte-identical for a standard card', async () => {
        const seed = standardSeed();
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        rowsOf(editor)[0].click();
        await editor.updateComplete;
        await confirm(editor);
        expect(storedOf(editor)).to.equal(seed);
    });

    it('Confirm without edits leaves whatsIncluded byte-identical for a Pro card', async () => {
        const seed = serializeProWhatsIncluded(BULLETS, 'Voir :', false);
        const editor = await setup(VARIANT_NAMES.PRO, '', seed);
        rowsOf(editor)[0].click();
        await editor.updateComplete;
        await confirm(editor);
        expect(storedOf(editor)).to.equal(seed);
    });

    it('Confirm without edits leaves whatsIncluded byte-identical for a Pro edu rich label', async () => {
        const seed = serializeProWhatsIncluded(BULLETS, RICH_LABEL, true);
        const editor = await setup(VARIANT_NAMES.PRO, 'edu', seed);
        rowsOf(editor)[0].click();
        await editor.updateComplete;
        await confirm(editor);
        expect(storedOf(editor)).to.equal(seed);
    });

    it('Confirm after editing one description writes it and leaves logos untouched', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        rowsOf(editor)[0].click();
        await editor.updateComplete;
        const modal = modalOf(editor);
        await modal.updateComplete;
        await new Promise((resolve) => setTimeout(resolve));
        const rte = modal.shadowRoot.querySelector('.item-card rte-field');
        rte.value = '<p>Edited description</p>';
        rte.dispatchEvent(new Event('change'));
        await confirm(editor);
        expect(storedOf(editor)).to.contain('Edited description');
        expect(editor.whatsIncluded.values).to.deep.equal(LOGOS);
        expect(editor.whatsIncluded.bullets[1]).to.deep.equal(STANDARD_BULLETS[1]);
    });

    const chooseMenu = (row, value) => {
        const menu = row.querySelector('sp-action-menu');
        menu.value = value;
        menu.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const dragRow = (from, to) => {
        const dataTransfer = new DataTransfer();
        const fire = (row, type) => row.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
        fire(from, 'dragstart');
        fire(to, 'dragover');
        fire(to, 'drop');
        fire(from, 'dragend');
    };

    describe('reordering', () => {
        const reordered = (editor, order) =>
            editor.createIncludedElement(
                'Includes:',
                LOGOS,
                order.map((index) => STANDARD_BULLETS[index]),
            ).outerHTML;

        it('Move up and Move down reorder the bullets and keep the logos', async () => {
            const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
            chooseMenu(rowsOf(editor)[1], 'move-up');
            await editor.updateComplete;
            expect(storedOf(editor)).to.equal(reordered(editor, [1, 0, 2]));
            chooseMenu(rowsOf(editor)[0], 'move-down');
            await editor.updateComplete;
            expect(storedOf(editor)).to.equal(reordered(editor, [0, 1, 2]));
            expect(editor.whatsIncluded.values).to.deep.equal(LOGOS);
        });

        it('dragging a row onto another moves it there', async () => {
            const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
            dragRow(rowsOf(editor)[0], rowsOf(editor)[2]);
            await editor.updateComplete;
            expect(storedOf(editor)).to.equal(reordered(editor, [1, 2, 0]));
        });

        it('disables Move up on the first row and Move down on the last', async () => {
            const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
            const rows = rowsOf(editor);
            expect(rows[0].querySelector('sp-menu-item[value="move-up"]').hasAttribute('disabled')).to.be.true;
            expect(rows[0].querySelector('sp-menu-item[value="move-down"]').hasAttribute('disabled')).to.be.false;
            expect(rows[2].querySelector('sp-menu-item[value="move-down"]').hasAttribute('disabled')).to.be.true;
        });

        it('shows a chevron icon on Move up and Move down in every feature row', async () => {
            const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
            for (const row of rowsOf(editor)) {
                expect(!!row.querySelector('sp-menu-item[value="move-up"] > sp-icon-chevron-up[slot="icon"]')).to.be.true;
                expect(!!row.querySelector('sp-menu-item[value="move-down"] > sp-icon-chevron-down[slot="icon"]')).to.be.true;
            }
        });

        it('keeps the reordered bullets of a variation inherited', async () => {
            const editor = createEditor(VARIANT_NAMES.PLANS);
            editor.isVariation = true;
            editor.localeDefaultFragment = new Fragment({
                model: { path: '/conf/mas/settings/dam/cfm/models/card' },
                fields: [
                    { name: 'variant', values: [VARIANT_NAMES.PLANS] },
                    { name: 'whatsIncluded', values: [standardSeed()] },
                ],
                tags: [],
            });
            await finishRendering(editor);
            const before = editor.whatsIncludedItems.bullets;
            expect(before).to.have.lengthOf(STANDARD_BULLETS.length);
            const inherited = before[0].fieldState;
            for (const bullet of before) expect(bullet.fieldState).to.not.equal('overridden');
            chooseMenu(rowsOf(editor)[0], 'move-down');
            await editor.updateComplete;
            expect(storedOf(editor)).to.equal(reordered(editor, [1, 0, 2]));
            const after = editor.whatsIncludedItems.bullets;
            expect(after.map(({ icon, alt, link }) => ({ icon, alt, link }))).to.deep.equal([
                STANDARD_BULLETS[1],
                STANDARD_BULLETS[0],
                STANDARD_BULLETS[2],
            ]);
            for (const bullet of after) {
                expect(bullet.fieldState).to.equal(inherited);
                expect(bullet.fieldState).to.not.equal('overridden');
            }
        });

        it('renders Plans logo rows without drag and without Move items', async () => {
            const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
            const logoRows = logoRowsOf(editor);
            expect(logoRows).to.have.lengthOf(LOGOS.length);
            for (const row of logoRows) {
                expect(row.getAttribute('draggable')).to.not.equal('true');
                expect(row.querySelectorAll('sp-menu-item[value="move-up"]')).to.have.lengthOf(0);
                expect(row.querySelectorAll('sp-menu-item[value="move-down"]')).to.have.lengthOf(0);
            }
        });
    });

    describe('mini compare chart', () => {
        const MCC_ITEMS = [
            { icon: LOGOS[0].icon, alt: '<p>Photoshop</p>', link: 'https://example.com' },
            { icon: 'sp-icon-star', alt: '<p>Star</p>', link: '' },
            { icon: CUSTOM_LOGO.icon, alt: '<p>Custom</p>', link: '' },
        ];

        const mccSeed = () => {
            const helper = createEditor(VARIANT_NAMES.MINI_COMPARE_CHART);
            const markup = helper.createIncludedElement('', MCC_ITEMS, [], 'spectrum-gray-300-plans').outerHTML;
            helper.remove();
            return markup;
        };

        it('renders one row per item with Add feature and no old item cards or Add application', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            expect(rowsOf(editor)).to.have.lengthOf(MCC_ITEMS.length);
            expect(logoRowsOf(editor)).to.have.lengthOf(0);
            expect(editor.querySelectorAll('#whatsIncluded .add-feature')).to.have.lengthOf(1);
            // booleans avoid chai stalling on a failing DOM node
            expect(!!editor.querySelector('#whatsIncludedIconPicker')).to.be.false;
            expect(!!editor.querySelector('mas-icon-picker-field')).to.be.false;
            expect(!!editor.querySelector('#whatsIncluded #whatsIncludedLabel')).to.be.false;
        });

        it('keeps Divider color above the rows', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            const divider = editor.querySelector('#whats-included-divider-color');
            const rows = editor.querySelector('.feature-rows');
            expect(divider).to.exist;
            expect(divider.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).to.be.ok;
        });

        it('row click and Edit open the popup on that item; Delete removes it', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            rowsOf(editor)[1].click();
            await editor.updateComplete;
            expect(modalOf(editor).open).to.be.true;
            expect(modalOf(editor).focusIndex).to.equal(1);
            expect(modalOf(editor).items).to.deep.equal(editor.whatsIncluded.values);
            modalOf(editor).dispatchEvent(new CustomEvent('modal-close'));
            await editor.updateComplete;
            chooseMenu(rowsOf(editor)[2], 'edit');
            await editor.updateComplete;
            expect(modalOf(editor).open).to.be.true;
            expect(modalOf(editor).focusIndex).to.equal(2);
            modalOf(editor).dispatchEvent(new CustomEvent('modal-close'));
            await editor.updateComplete;
            chooseMenu(rowsOf(editor)[0], 'delete');
            await editor.updateComplete;
            expect(modalOf(editor).open).to.be.false;
            expect(editor.whatsIncluded.values.map((item) => item.icon)).to.deep.equal([MCC_ITEMS[1].icon, MCC_ITEMS[2].icon]);
        });

        const expectValuesOrder = (editor, order) => {
            expect(editor.whatsIncluded.values.map((item) => item.icon)).to.deep.equal(order.map((item) => item.icon));
            expect(storedOf(editor)).to.equal(editor.createIncludedElement('', order, [], 'spectrum-gray-300-plans').outerHTML);
        };

        it('Move down reorders the values', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            chooseMenu(rowsOf(editor)[0], 'move-down');
            await editor.updateComplete;
            expectValuesOrder(editor, [MCC_ITEMS[1], MCC_ITEMS[0], MCC_ITEMS[2]]);
        });

        it('Move up reorders the values', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            chooseMenu(rowsOf(editor)[2], 'move-up');
            await editor.updateComplete;
            expectValuesOrder(editor, [MCC_ITEMS[0], MCC_ITEMS[2], MCC_ITEMS[1]]);
        });

        it('dragging a row onto another reorders the values', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            dragRow(rowsOf(editor)[0], rowsOf(editor)[2]);
            await editor.updateComplete;
            expectValuesOrder(editor, [MCC_ITEMS[1], MCC_ITEMS[2], MCC_ITEMS[0]]);
        });

        it('disables Move up on the first row and Move down on the last', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            const rows = rowsOf(editor);
            expect(rows[0].querySelector('sp-menu-item[value="move-up"]').hasAttribute('disabled')).to.be.true;
            expect(rows[0].querySelector('sp-menu-item[value="move-down"]').hasAttribute('disabled')).to.be.false;
            expect(rows[2].querySelector('sp-menu-item[value="move-up"]').hasAttribute('disabled')).to.be.false;
            expect(rows[2].querySelector('sp-menu-item[value="move-down"]').hasAttribute('disabled')).to.be.true;
        });

        it('Add feature opens the popup for a new item and Confirm adds a row', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            editor.querySelector('#whatsIncluded .add-feature').click();
            await editor.updateComplete;
            const modal = modalOf(editor);
            expect(modal.items).to.have.lengthOf(MCC_ITEMS.length + 1);
            expect(modal.focusIndex).to.equal(MCC_ITEMS.length);
            modal.dispatchEvent(
                new CustomEvent('save', {
                    detail: {
                        tab: 'icon',
                        label: '',
                        items: [...MCC_ITEMS, { icon: 'sp-icon-brush', alt: '<p>New</p>', link: '' }],
                    },
                }),
            );
            await editor.updateComplete;
            expect(rowsOf(editor)).to.have.lengthOf(MCC_ITEMS.length + 1);
        });

        it('closing a new-item popup without Confirm leaves stored content unchanged', async () => {
            const seed = mccSeed();
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
            editor.querySelector('#whatsIncluded .add-feature').click();
            await editor.updateComplete;
            modalOf(editor).dispatchEvent(new CustomEvent('modal-close'));
            await editor.updateComplete;
            expect(storedOf(editor)).to.equal(seed);
        });

        it('passes Icon-only, no Section title and combined icons to the popup', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            const modal = modalOf(editor);
            expect(modal.showLogoTab).to.be.false;
            expect(modal.showSectionTitle).to.be.false;
            expect(modal.combinedIcons).to.be.true;
        });

        it('editing one item updates that row only', async () => {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
            const items = editor.whatsIncluded.values.map((item) => ({ ...item }));
            items[1].icon = 'sp-icon-brush';
            modalOf(editor).dispatchEvent(new CustomEvent('save', { detail: { tab: 'icon', label: '', items } }));
            await editor.updateComplete;
            const values = editor.whatsIncluded.values;
            expect(values[0]).to.deep.equal(MCC_ITEMS[0]);
            expect(values[1].icon).to.equal('sp-icon-brush');
            expect(values[2]).to.deep.equal(MCC_ITEMS[2]);
        });

        it('Confirm without edits saves identical content', async () => {
            const seed = mccSeed();
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
            rowsOf(editor)[0].click();
            await editor.updateComplete;
            await confirm(editor);
            expect(storedOf(editor)).to.equal(seed);
        });
    });
});

describe('merch-card-editor whats-included template change', () => {
    const PRO_BULLETS = [
        { icon: 'sp-icon-star', alt: '<p>First</p><p>row one</p><p>row two</p>', link: '' },
        { icon: 'sp-icon-brush', alt: '<p>Second</p>', link: '' },
    ];
    const MCC_VALUES = [
        { icon: LOGOS[0].icon, alt: '<p>Photoshop</p>', link: '' },
        { icon: LOGOS[1].icon, alt: '<p>Illustrator</p>', link: '' },
    ];

    const seedOf = (variant, label, values, bullets) => {
        const helper = createEditor(variant);
        const markup = helper.createIncludedElement(label, values, bullets).outerHTML;
        helper.remove();
        return markup;
    };
    const proSeed = () => serializeProWhatsIncluded(PRO_BULLETS, 'Includes:');
    const mccSeed = () => seedOf(VARIANT_NAMES.MINI_COMPARE_CHART, '', MCC_VALUES, []);

    const toasts = [];
    const onToast = (toast) => toasts.push(toast.content);

    const switchTemplate = async (editor, variant) => {
        editor.updateFragment = ({ target }) => editor.fragmentStore.updateField(target.dataset.field, [target.value]);
        const picker = editor.querySelector('#card-variant');
        picker.value = variant;
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        await editor.updateComplete;
    };

    beforeEach(() => {
        toasts.length = 0;
        Events.toast.subscribe(onToast);
    });

    afterEach(() => {
        Events.toast.unsubscribe(onToast);
        document.querySelectorAll('merch-card-editor').forEach((editor) => editor.remove());
    });

    it("reads What's included by stored format regardless of the current template", async () => {
        const onPro = await setup(VARIANT_NAMES.PRO, '', standardSeed());
        expect(onPro.whatsIncluded.values).to.have.lengthOf(2);
        expect(onPro.whatsIncluded.bullets).to.have.lengthOf(3);
        const onPlans = await setup(VARIANT_NAMES.PLANS, '', proSeed());
        expect(onPlans.whatsIncluded.bullets).to.have.lengthOf(PRO_BULLETS.length);
    });

    it("stores What's included unchanged when a list, Mini Compare Chart or Pro card is only confirmed", async () => {
        for (const [variant, seed] of [
            [VARIANT_NAMES.PLANS, standardSeed()],
            [VARIANT_NAMES.MINI_COMPARE_CHART, mccSeed()],
            [VARIANT_NAMES.PRO, proSeed()],
        ]) {
            const editor = await setup(variant, '', seed);
            rowsOf(editor)[0].click();
            await editor.updateComplete;
            await confirm(editor);
            expect(storedOf(editor)).to.equal(seed);
        }
    });

    it('list card switched to Pro shows its items and adding one keeps the others', async () => {
        const editor = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        expect(rowsOf(editor)).to.have.lengthOf(STANDARD_BULLETS.length + LOGOS.length);
        const items = [...editor.whatsIncluded.bullets, { icon: 'sp-icon-brush', alt: '<p>New</p>', link: '' }];
        modalOf(editor).dispatchEvent(new CustomEvent('save', { detail: { tab: 'icon', label: 'Includes:', items } }));
        await editor.updateComplete;
        expect(editor.whatsIncluded.bullets).to.have.lengthOf(STANDARD_BULLETS.length + LOGOS.length + 1);
        expect(editor.whatsIncluded.label).to.equal('Includes:');
    });

    it('Pro to a list template keeps each section and its bullet rows as rows', async () => {
        const seed = serializeProWhatsIncluded(
            [
                { icon: 'sp-icon-star', alt: '<p>First</p><p>row <strong>one</strong></p><p>row two</p>', link: '' },
                { icon: 'sp-icon-brush', alt: '<p>Second</p>', link: '' },
            ],
            'Includes:',
        );
        const editor = await setup(VARIANT_NAMES.PRO, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PLANS);
        const { bullets, values, label } = editor.whatsIncluded;
        expect(bullets.map((bullet) => bullet.icon)).to.deep.equal(['sp-icon-star', '', '', 'sp-icon-brush']);
        expect(bullets[1].alt).to.equal('<p>row <strong>one</strong></p>');
        expect(storedOf(editor)).to.contain('<strong>one</strong>');
        expect(values).to.have.lengthOf(0);
        expect(label).to.equal('Includes:');
        expect(toasts).to.deep.equal([]);
    });

    it('list to Pro makes every item a section, list to Mini Compare Chart keeps every item and drops the section title', async () => {
        const toPro = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        await switchTemplate(toPro, VARIANT_NAMES.PRO);
        const sections = toPro.whatsIncluded.bullets;
        expect(sections.map((section) => section.icon)).to.deep.equal([
            ...STANDARD_BULLETS.map((bullet) => bullet.icon),
            ...LOGOS.map((logo) => logo.icon),
        ]);
        expect(sections.map((section) => section.alt)).to.deep.equal(
            [...STANDARD_BULLETS, ...LOGOS].map((item) => `<p>${item.alt}</p>`),
        );
        expect(toPro.whatsIncluded.label).to.equal('Includes:');
        expect(toasts).to.deep.equal([]);
        const toMcc = await setup(VARIANT_NAMES.PLANS, '', standardSeed());
        await switchTemplate(toMcc, VARIANT_NAMES.MINI_COMPARE_CHART);
        const { values, bullets, label } = toMcc.whatsIncluded;
        expect(values.map((item) => item.alt)).to.deep.equal(
            [...STANDARD_BULLETS, ...LOGOS].map((item) => `<p>${item.alt}</p>`),
        );
        expect(bullets).to.have.lengthOf(0);
        expect(label).to.equal('');
        expect(toasts).to.deep.equal(["What's included: removed Section title"]);
    });

    it('Pro to Mini Compare Chart keeps every section and bullet row as items and drops the section title', async () => {
        const editor = await setup(VARIANT_NAMES.PRO, '', proSeed());
        await switchTemplate(editor, VARIANT_NAMES.MINI_COMPARE_CHART);
        const { values, bullets } = editor.whatsIncluded;
        expect(values.map((item) => item.alt)).to.deep.equal([
            '<p>First</p>',
            '<p>row one</p>',
            '<p>row two</p>',
            '<p>Second</p>',
        ]);
        expect(values[1].icon).to.equal('');
        expect(values[2].icon).to.equal('');
        expect(bullets).to.have.lengthOf(0);
        expect(toasts).to.deep.equal(["What's included: removed Section title"]);
    });

    it('Mini Compare Chart item with <strong> keeps it after switching to Pro', async () => {
        const seed = seedOf(
            VARIANT_NAMES.MINI_COMPARE_CHART,
            '',
            [{ icon: LOGOS[0].icon, alt: '<p>Photo<strong>shop</strong></p>', link: '' }],
            [],
        );
        const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        expect(editor.whatsIncluded.bullets[0].alt).to.equal('<p>Photo<strong>shop</strong></p>');
    });

    it('list to Pro with a linked item reports links', async () => {
        const seed = seedOf(VARIANT_NAMES.PLANS, 'Includes:', [CUSTOM_LOGO], STANDARD_BULLETS);
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        expect(toasts).to.deep.equal(["What's included: removed links"]);
        expect(editor.whatsIncluded.bullets.every((bullet) => bullet.link === '')).to.equal(true);
    });

    it('Mini Compare Chart to Pro turns each item into a section with icon and title kept and shows no toast', async () => {
        const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        const { bullets } = editor.whatsIncluded;
        expect(bullets.map((bullet) => bullet.icon)).to.deep.equal(MCC_VALUES.map((item) => item.icon));
        expect(bullets.map((bullet) => bullet.alt)).to.deep.equal(['<p>Photoshop</p>', '<p>Illustrator</p>']);
        expect(toasts).to.deep.equal([]);
    });

    it('Plans card with icon items [icon, text, text, icon] switched to Pro gives 2 sections, the first with 2 bullet rows and the second with none', async () => {
        const seed = seedOf(
            VARIANT_NAMES.PLANS,
            '',
            [],
            [
                { icon: 'sp-icon-star', alt: 'First', link: '' },
                { icon: '', alt: 'row one', link: '' },
                { icon: '', alt: 'row two', link: '' },
                { icon: 'sp-icon-brush', alt: 'Second', link: '' },
            ],
        );
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        const { bullets } = editor.whatsIncluded;
        expect(bullets).to.have.lengthOf(2);
        expect(bullets[0].alt.match(/<p>/g)).to.have.lengthOf(3);
        expect(bullets[1].alt.match(/<p>/g)).to.have.lengthOf(1);
    });

    it('Plans card whose first row has no icon switched to Pro gives a section with no icon and its title kept', async () => {
        const seed = seedOf(
            VARIANT_NAMES.PLANS,
            '',
            [],
            [
                { icon: '', alt: 'Lead', link: '' },
                { icon: 'sp-icon-brush', alt: 'Second', link: '' },
            ],
        );
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        const { bullets } = editor.whatsIncluded;
        expect(bullets[0].icon).to.equal('');
        expect(bullets[0].alt).to.equal('<p>Lead</p>');
    });

    it('Plans to Mini Compare Chart writes a different value', async () => {
        const seed = standardSeed();
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.MINI_COMPARE_CHART);
        expect(storedOf(editor)).to.not.equal(seed);
    });

    it('switching between templates of the same group neither writes nor reports', async () => {
        const seed = standardSeed();
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRODUCT);
        expect(storedOf(editor)).to.equal(seed);
        expect(toasts).to.have.lengthOf(0);
    });

    it('switching back to the original template restores the original markup exactly', async () => {
        const seed = mccSeed();
        const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        expect(storedOf(editor)).to.not.equal(seed);
        await switchTemplate(editor, VARIANT_NAMES.MINI_COMPARE_CHART);
        expect(storedOf(editor)).to.equal(seed);
    });

    it('converts from the original markup, never from a previous conversion', async () => {
        const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', mccSeed());
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        await switchTemplate(editor, VARIANT_NAMES.PLANS);
        expect(editor.whatsIncluded.values).to.have.lengthOf(MCC_VALUES.length);
    });

    it('list markup switched to a list-format template with nothing dropped writes nothing and shows no toast', async () => {
        const seed = mccSeed();
        for (const variant of [VARIANT_NAMES.PLANS, VARIANT_NAMES.PRODUCT, VARIANT_NAMES.FRIES, VARIANT_NAMES.HEADLESS]) {
            const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
            await switchTemplate(editor, variant);
            expect(storedOf(editor)).to.equal(seed);
            expect(editor.fragmentStore.get().getField('whatsIncluded')).to.exist;
            expect(toasts).to.have.lengthOf(0);
        }
    });

    it("Mini Compare Chart card whose own What's included equals its baseline parent keeps it when switched to Plans", async () => {
        const seed = mccSeed();
        const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
        editor.fragmentStore.baselineParent = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [
                { name: 'variant', values: [VARIANT_NAMES.MINI_COMPARE_CHART] },
                { name: 'whatsIncluded', values: [seed] },
            ],
            tags: [],
        });
        await switchTemplate(editor, VARIANT_NAMES.PLANS);
        expect(editor.fragmentStore.get().getField('whatsIncluded')).to.exist;
        expect(storedOf(editor)).to.equal(seed);
        expect(toasts).to.have.lengthOf(0);
    });

    it('Mini Compare Chart to Pro to Plans still converts and writes the original', async () => {
        const seed = mccSeed();
        const editor = await setup(VARIANT_NAMES.MINI_COMPARE_CHART, '', seed);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        expect(storedOf(editor)).to.not.equal(seed);
        await switchTemplate(editor, VARIANT_NAMES.PLANS);
        expect(storedOf(editor)).to.contain('merch-whats-included');
        expect(editor.whatsIncluded.values).to.have.lengthOf(MCC_VALUES.length);
    });

    it("leaves the inherited What's included of a variation alone", async () => {
        const editor = createEditor(VARIANT_NAMES.PLANS);
        editor.isVariation = true;
        editor.localeDefaultFragment = new Fragment({
            model: { path: '/conf/mas/settings/dam/cfm/models/card' },
            fields: [
                { name: 'variant', values: [VARIANT_NAMES.PLANS] },
                { name: 'whatsIncluded', values: [standardSeed()] },
            ],
            tags: [],
        });
        await finishRendering(editor);
        await switchTemplate(editor, VARIANT_NAMES.PRO);
        expect(editor.fragmentStore.get().getFieldValue('whatsIncluded') ?? '').to.equal('');
        expect(editor.whatsIncluded.bullets).to.have.lengthOf(STANDARD_BULLETS.length);
    });

    it('shows unrecognized non-empty markup read-only and never overwrites it', async () => {
        const seed = '<div class="custom">Legacy content</div>';
        const editor = await setup(VARIANT_NAMES.PLANS, '', seed);
        expect(editor.querySelector('.whats-included-unrecognized')).to.exist;
        expect(editor.querySelector('#whatsIncluded .add-feature')).to.be.null;
        modalOf(editor).dispatchEvent(
            new CustomEvent('save', {
                detail: { tab: 'icon', label: 'New', items: [{ icon: 'sp-icon-star', alt: 'x', link: '' }] },
            }),
        );
        await editor.updateComplete;
        expect(storedOf(editor)).to.equal(seed);
    });
});
