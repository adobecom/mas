import { expect } from '@esm-bundle/chai';
import {
    convertWhatsIncluded,
    createIncludedElement,
    detectWhatsIncludedFormat,
    formatRemovedMessage,
    fromEditorLists,
    getWhatsIncludedReadOnly,
    getWhatsIncludedSupport,
    parseWhatsIncluded,
    serializeWhatsIncluded,
    toEditorLists,
} from '../../src/utils/whats-included-items.js';

const BULLET = { icon: 'sp-icon-all', alt: 'Bullet', link: '' };
const LOGOS = [
    { icon: 'https://example.com/a.svg', alt: 'App A', link: '' },
    { icon: 'https://example.com/b.svg', alt: 'App B', link: 'https://example.com/b' },
];
const MINI_ROWS = Array.from({ length: 8 }, (_, index) => ({
    icon: `https://example.com/${index}.svg`,
    alt: `<p>Logo ${index}</p>`,
    link: '',
}));

const LIST_HTML = createIncludedElement('Included', LOGOS, [BULLET], '').outerHTML;
const MINI_HTML = createIncludedElement('', MINI_ROWS, [], 'spectrum-red-700-plans').outerHTML;
const PRO_HTML =
    '<p class="whats-included-label">See what’s included:</p>' +
    '<div class="section"><h4><sp-icon-star class="sp-icon"></sp-icon-star>70+ PDF tools</h4>' +
    '<ul><li>Get all the PDF tools in Acrobat Pro</li></ul></div>' +
    '<div class="section"><h4><sp-icon-brush class="sp-icon"></sp-icon-brush>AI Assistant</h4>' +
    '<ul><li>Ask AI to edit</li><li>Get AI summaries</li><li>Organize and share</li></ul></div>';

const parse = (html, variant, format = getWhatsIncludedSupport(variant).format) =>
    parseWhatsIncluded(html, format, { variant }).model;

describe('detectWhatsIncludedFormat', () => {
    it('tells empty, list, pro and unknown markup apart', () => {
        expect(detectWhatsIncludedFormat('')).to.equal('empty');
        expect(detectWhatsIncludedFormat(undefined)).to.equal('empty');
        expect(detectWhatsIncludedFormat(LIST_HTML)).to.equal('list');
        expect(detectWhatsIncludedFormat(PRO_HTML)).to.equal('pro');
        expect(detectWhatsIncludedFormat('<p>something else</p>')).to.equal('unknown');
    });
});

describe('getWhatsIncludedSupport', () => {
    it('declares what each template supports', () => {
        for (const variant of ['plans', 'plans-v2', 'product', 'fries', 'headless']) {
            expect(getWhatsIncludedSupport(variant)).to.deep.equal({
                format: 'list',
                iconItems: true,
                logoItems: true,
                bullets: false,
                title: true,
            });
        }
        expect(getWhatsIncludedSupport('mini-compare-chart')).to.include({ iconItems: false, logoItems: true, title: false });
        expect(getWhatsIncludedSupport('pro')).to.include({ format: 'pro', bullets: true, logoItems: false });
        expect(getWhatsIncludedSupport('bizpro')).to.equal(getWhatsIncludedSupport('pro'));
        expect(getWhatsIncludedSupport('plans-education')).to.be.null;
    });
});

describe('open and save without changes', () => {
    it('keeps List format content exactly', () => {
        const model = parse(LIST_HTML, 'plans');
        expect(model.items.map(({ type }) => type)).to.deep.equal(['icon', 'logo', 'logo']);
        expect(serializeWhatsIncluded(model, 'list', { variant: 'plans', original: LIST_HTML })).to.equal(LIST_HTML);
        expect(serializeWhatsIncluded(model, 'list', { variant: 'plans' })).to.equal(LIST_HTML);
    });

    it('keeps Mini Compare Chart logo items and divider exactly', () => {
        const model = parse(MINI_HTML, 'mini-compare-chart');
        expect(model.items).to.have.lengthOf(8);
        expect(model.divider).to.equal('spectrum-red-700-plans');
        const options = { variant: 'mini-compare-chart', original: MINI_HTML };
        expect(serializeWhatsIncluded(model, 'list', options)).to.equal(MINI_HTML);
        expect(serializeWhatsIncluded(model, 'list', { variant: 'mini-compare-chart' })).to.equal(MINI_HTML);
    });

    it('keeps Pro format content exactly', () => {
        const model = parse(PRO_HTML, 'pro');
        expect(model.title).to.equal('See what’s included:');
        expect(model.items.map(({ bullets }) => bullets.length)).to.deep.equal([1, 3]);
        expect(serializeWhatsIncluded(model, 'pro', { original: PRO_HTML })).to.equal(PRO_HTML);
        expect(serializeWhatsIncluded(model, 'pro')).to.equal(PRO_HTML);
    });

    it('keeps empty content empty', () => {
        const model = parse('', 'plans');
        expect(serializeWhatsIncluded(model, 'list', { variant: 'plans', original: '' })).to.equal('');
    });

    it('survives the editor row projection', () => {
        for (const [html, variant] of [
            [LIST_HTML, 'plans'],
            [MINI_HTML, 'mini-compare-chart'],
            [PRO_HTML, 'pro'],
        ]) {
            const { format } = getWhatsIncludedSupport(variant);
            const model = parse(html, variant);
            const rebuilt = fromEditorLists(toEditorLists(model, format), format, { divider: model.divider });
            expect(rebuilt).to.deep.equal(model);
        }
    });

    it('rebuilds the markup once an item changes', () => {
        const model = parse(LIST_HTML, 'plans');
        model.items[0].text = 'Changed';
        const saved = serializeWhatsIncluded(model, 'list', { variant: 'plans', original: LIST_HTML });
        expect(saved).to.not.equal(LIST_HTML);
        expect(saved).to.include('Changed');
    });
});

describe('convertWhatsIncluded', () => {
    it('Pro to Plans removes the bullets and keeps the sections as icon items', () => {
        const { model, removed } = convertWhatsIncluded(parse(PRO_HTML, 'pro'), 'pro', 'plans');
        expect(removed).to.deep.equal({ bullets: 4, title: false, iconItems: 0, logoItems: 0 });
        expect(model.title).to.equal('See what’s included:');
        expect(model.items.map(({ type, bullets }) => [type, bullets.length])).to.deep.equal([
            ['icon', 0],
            ['icon', 0],
        ]);
        const saved = serializeWhatsIncluded(model, 'list', { variant: 'plans', original: PRO_HTML, originalVariant: 'pro' });
        expect(detectWhatsIncludedFormat(saved)).to.equal('list');
        expect(saved).to.include('70+ PDF tools');
        expect(saved).to.include('AI Assistant');
        expect(saved).to.not.include('Get AI summaries');
    });

    it('Plans to Pro removes the logo items and keeps icon items and the title', () => {
        const { model, removed } = convertWhatsIncluded(parse(LIST_HTML, 'plans'), 'plans', 'pro');
        expect(removed).to.deep.equal({ bullets: 0, title: false, iconItems: 0, logoItems: 2 });
        const saved = serializeWhatsIncluded(model, 'pro', { original: LIST_HTML });
        expect(detectWhatsIncludedFormat(saved)).to.equal('pro');
        expect(saved).to.include('<p class="whats-included-label">Included</p>');
        expect(saved).to.include('sp-icon-all');
        expect(saved).to.not.include('example.com');
    });

    it('Plans to Mini Compare Chart removes the title and the icon items', () => {
        const { model, removed } = convertWhatsIncluded(parse(LIST_HTML, 'plans'), 'plans', 'mini-compare-chart');
        expect(removed).to.deep.equal({ bullets: 0, title: true, iconItems: 1, logoItems: 0 });
        expect(model.title).to.equal('');
        expect(model.items.map(({ type }) => type)).to.deep.equal(['logo', 'logo']);
    });

    it('Mini Compare Chart to Pro removes all 8 logo items', () => {
        const { model, removed } = convertWhatsIncluded(parse(MINI_HTML, 'mini-compare-chart'), 'mini-compare-chart', 'pro');
        expect(removed).to.deep.equal({ bullets: 0, title: false, iconItems: 0, logoItems: 8 });
        expect(model.items).to.have.lengthOf(0);
    });

    it('Mini Compare Chart to Plans keeps everything', () => {
        const { model, removed } = convertWhatsIncluded(parse(MINI_HTML, 'mini-compare-chart'), 'mini-compare-chart', 'plans');
        expect(removed).to.deep.equal({ bullets: 0, title: false, iconItems: 0, logoItems: 0 });
        expect(model.items).to.have.lengthOf(8);
        const saved = serializeWhatsIncluded(model, 'list', {
            variant: 'plans',
            original: MINI_HTML,
            originalVariant: 'mini-compare-chart',
        });
        expect(saved).to.equal(MINI_HTML);
    });

    it('keeps the content as is between templates with the same declaration', () => {
        const model = parse(LIST_HTML, 'plans');
        for (const variant of ['plans-v2', 'product', 'fries', 'headless']) {
            const converted = convertWhatsIncluded(model, 'plans', variant);
            expect(converted.unchanged).to.be.true;
            expect(converted.model).to.equal(model);
            expect(formatRemovedMessage(converted.removed)).to.equal('');
        }
    });

    it('brings the original back when converting from the remembered original', () => {
        const model = parse(LIST_HTML, 'plans');
        const toPro = convertWhatsIncluded(model, 'plans', 'pro');
        expect(toPro.removed.logoItems).to.equal(2);
        const back = convertWhatsIncluded(model, 'plans', 'plans');
        expect(serializeWhatsIncluded(back.model, 'list', { variant: 'plans', original: LIST_HTML })).to.equal(LIST_HTML);
    });
});

describe('formatRemovedMessage', () => {
    it('lists what was removed', () => {
        expect(formatRemovedMessage({ bullets: 3, title: true, iconItems: 1, logoItems: 8 })).to.equal(
            'Removed when changing the Template: 3 bullet points, the section title, 1 icon item, 8 logo items.',
        );
    });

    it('is empty when nothing was removed', () => {
        expect(formatRemovedMessage({ bullets: 0, title: false, iconItems: 0, logoItems: 0 })).to.equal('');
    });
});

describe('getWhatsIncludedReadOnly', () => {
    it('is editable when the content matches the template', () => {
        expect(getWhatsIncludedReadOnly(LIST_HTML, 'plans').readOnly).to.be.false;
        expect(getWhatsIncludedReadOnly(PRO_HTML, 'pro').readOnly).to.be.false;
        expect(getWhatsIncludedReadOnly('', 'pro').readOnly).to.be.false;
    });

    it('shows List content read-only on a Pro card', () => {
        const { readOnly, items } = getWhatsIncludedReadOnly(MINI_HTML, 'pro');
        expect(readOnly).to.be.true;
        expect(items).to.have.lengthOf(8);
    });

    it('shows unknown content read-only', () => {
        expect(getWhatsIncludedReadOnly('<p>something else</p>', 'plans')).to.deep.equal({ readOnly: true, items: [] });
    });

    it('shows Pro content with raw svg icons read-only', () => {
        const html = '<div class="section"><h4><svg></svg>Title</h4><ul><li>row</li></ul></div>';
        const { readOnly, items } = getWhatsIncludedReadOnly(html, 'pro');
        expect(readOnly).to.be.true;
        expect(items).to.have.lengthOf(1);
    });
});
