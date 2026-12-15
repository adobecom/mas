import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { sendKeys, setViewport } from '@web/test-runner-commands';
// mas.js first to break the circular dep between variant-layout and variants
import '../src/mas.js';
import '../src/merch-card-collection.js';
import {
    EVENT_MERCH_CARD_QUANTITY_CHANGE,
    EVENT_MERCH_QUANTITY_SELECTOR_CHANGE,
    EVENT_TYPE_RESOLVED,
} from '../src/constants.js';
import { mockFetch } from './mocks/fetch.js';
import { withWcs } from './mocks/wcs.js';
import { hydrate } from '../src/hydrate.js';

let Pro;

before(async () => {
    // merch-card's connectedCallback needs a commerce service in the DOM,
    // mirroring the setup in hydrate.test.js.
    if (!document.querySelector('mas-commerce-service')) {
        document.head.appendChild(
            document.createElement('mas-commerce-service'),
        );
    }
    await customElements.whenDefined('merch-card');
    ({ Pro } = await import('../src/variants/pro.js'));
});

async function renderCard(innerHTML, props) {
    const card = document.createElement('merch-card');
    Object.assign(card, props);
    card.setAttribute('variant', 'pro');
    card.innerHTML = innerHTML;
    document.body.appendChild(card);
    await card.updateComplete;
    // firstUpdated swaps in a fresh variantLayout after the first render;
    // re-render so the shadow DOM event listeners bind to card.variantLayout
    // (real cards re-render on hydration anyway).
    card.requestUpdate();
    await card.updateComplete;
    return card;
}

describe('pro collection responsive widths', () => {
    const fixtures = [];
    const wrapperStyle = document.createElement('style');
    const initialViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
    };

    before(() => {
        wrapperStyle.textContent =
            '.pro-layout-fixture { display: grid; grid-template-columns: min-content; }';
        document.head.appendChild(wrapperStyle);
    });

    async function renderCollection(
        count,
        columns = count === 3 ? 'three' : 'four',
        variant = 'pro',
        sizes = [],
    ) {
        const wrapper = document.createElement('div');
        wrapper.className = 'collection-container plans pro-layout-fixture';
        wrapper.style.cssText =
            'width: calc(100vw - 48px); margin-inline: auto;';
        const collection = document.createElement('merch-card-collection');
        collection.className = `plans ${columns}-merch-${count === 1 ? 'card' : 'cards'}`;
        collection.setAttribute('filtered', 'all');
        const cards = [];
        for (let index = 0; index < count; index++) {
            const card = document.createElement('merch-card');
            card.setAttribute('variant', variant);
            if (sizes[index]) card.setAttribute('size', sizes[index]);
            card.filters = { all: { order: index, size: sizes[index] } };
            card.innerHTML =
                '<h3 slot="heading-xs">Plan</h3><div slot="body-xs">Plan description</div>';
            cards.push(card);
            collection.appendChild(card);
        }
        wrapper.appendChild(collection);
        document.body.appendChild(wrapper);
        fixtures.push(wrapper);
        await collection.updateComplete;
        await Promise.all(cards.map((card) => card.updateComplete));
        return { wrapper, collection, cards };
    }

    afterEach(() => {
        for (const fixture of fixtures) fixture.remove();
        fixtures.length = 0;
    });

    after(async () => {
        wrapperStyle.remove();
        await setViewport(initialViewport);
    });

    for (const width of [
        375, 767, 768, 1024, 1279, 1280, 1281, 1439, 1440, 1441, 1920, 2560,
    ]) {
        it(`fills the available tracks for 3+ authored cards at ${width}px`, async () => {
            await setViewport({ width, height: 1000 });
            for (const count of [3, 4, 5]) {
                const { wrapper, collection, cards } =
                    await renderCollection(count);
                const availableWidth = wrapper.getBoundingClientRect().width;
                const desktopCap = count === 3 ? 1192 : 1600;
                const cap =
                    width < 768
                        ? availableWidth
                        : width <= 1280
                          ? 1280
                          : width < 1440
                            ? desktopCap
                            : 1920;
                const expectedWidth = Math.min(availableWidth, cap);
                const columnCount =
                    width < 768 ? 1 : width < 1280 ? 2 : Math.min(count, 4);
                const expectedCardWidth =
                    (expectedWidth - (columnCount - 1) * 8) / columnCount;
                const rect = collection.getBoundingClientRect();
                if (width >= 768 && width <= 1280) {
                    expect(getComputedStyle(collection).maxWidth).to.equal(
                        '1280px',
                    );
                }
                expect(
                    rect.width,
                    `${count} cards: collection width`,
                ).to.be.closeTo(expectedWidth, 1);
                expect(
                    rect.left - wrapper.getBoundingClientRect().left,
                    `${count} cards: centered collection`,
                ).to.be.closeTo((availableWidth - expectedWidth) / 2, 1);
                for (const card of cards) {
                    expect(
                        card.getBoundingClientRect().width,
                        `${count} cards: track width`,
                    ).to.be.closeTo(expectedCardWidth, 1);
                }
                expect(cards[0].getBoundingClientRect().left).to.be.closeTo(
                    rect.left,
                    1,
                );
                expect(
                    cards[columnCount - 1].getBoundingClientRect().right,
                ).to.be.closeTo(rect.right, 1);
                if (count > columnCount) {
                    expect(
                        cards[columnCount].getBoundingClientRect().top,
                    ).to.be.greaterThan(cards[0].getBoundingClientRect().top);
                    expect(
                        cards[columnCount].getBoundingClientRect().left,
                    ).to.be.closeTo(rect.left, 1);
                }
            }
        });
    }

    for (const width of [1024, 2560]) {
        it(`preserves standalone, one-card, two-card and EDU caps at ${width}px`, async () => {
            await setViewport({ width, height: 1000 });
            const single = await renderCollection(1, 'one');
            expect(single.cards[0].getBoundingClientRect().width).to.be.closeTo(
                394,
                1,
            );
            for (const columns of ['two', 'four']) {
                const { collection, cards } = await renderCollection(
                    2,
                    columns,
                    'pro',
                    ['wide', 'wide'],
                );
                const cardCap = width < 1280 ? 394 : 596;
                expect(getComputedStyle(collection).maxWidth).to.equal(
                    width < 1280 ? '720px' : '1204px',
                );
                for (const card of cards) {
                    expect(getComputedStyle(card).maxWidth).to.equal(
                        `${cardCap}px`,
                    );
                }
            }
            const standalone = await renderCard(
                '<h3 slot="heading-xs">Standalone</h3>',
            );
            fixtures.push(standalone);
            expect(standalone.getBoundingClientRect().width).to.be.closeTo(
                394,
                1,
            );
            const { cards } = await renderCollection(3, 'three', 'pro', [
                'edu',
            ]);
            expect(getComputedStyle(cards[0]).maxWidth).to.equal('1068px');
        });
    }

    it('does not apply pro width overrides to other plans variants', async () => {
        await setViewport({ width: 2560, height: 1000 });
        const { collection } = await renderCollection(3, 'three', 'plans');
        expect(getComputedStyle(collection).maxWidth).to.not.equal('1920px');
    });

    it('keeps the authored-count layout when filtering hides cards', async () => {
        await setViewport({ width: 2560, height: 1000 });
        const { collection, cards } = await renderCollection(4);
        for (const card of cards.slice(0, 2)) {
            card.filters.selected = { order: 0 };
        }
        collection.filter = 'selected';
        await collection.updateComplete;
        expect(collection.resultCount).to.equal(2);
        expect(getComputedStyle(collection).maxWidth).to.equal('1920px');
        expect(getComputedStyle(cards[2]).display).to.equal('none');
        expect(getComputedStyle(cards[3]).display).to.equal('none');
        for (const card of cards.slice(0, 2)) {
            expect(card.getBoundingClientRect().width).to.be.closeTo(474, 1);
        }
    });
});

describe('pro edu mobile side spacing', () => {
    let initialViewport;
    const wrappers = [];

    before(() => {
        initialViewport = {
            width: window.innerWidth,
            height: window.innerHeight,
        };
    });

    afterEach(() => {
        for (const wrapper of wrappers) wrapper.remove();
        wrappers.length = 0;
    });

    after(async () => {
        await setViewport(initialViewport);
    });

    async function render(width, size) {
        await setViewport({ width, height: 1000 });
        const wrapper = document.createElement('div');
        wrapper.style.cssText =
            'width: 100vw; margin: 0; padding: 0; display: block';
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'pro');
        if (size) card.setAttribute('size', size);
        wrapper.append(card);
        document.body.append(wrapper);
        wrappers.push(wrapper);
        await card.updateComplete;
        return {
            wrapper: wrapper.getBoundingClientRect(),
            card: card.getBoundingClientRect(),
            style: getComputedStyle(card),
        };
    }

    for (const [width, expected] of [
        [375, 327],
        [320, 272],
        [767, 719],
    ]) {
        it(`gives the edu card 24px per side at ${width}px`, async () => {
            const { wrapper, card } = await render(width, 'edu');
            expect(card.width).to.be.closeTo(expected, 1);
            expect(card.left - wrapper.left).to.be.closeTo(24, 1);
            expect(wrapper.right - card.right).to.be.closeTo(24, 1);
        });
    }

    for (const width of [768, 1280]) {
        it(`adds no edu side spacing at ${width}px`, async () => {
            const { wrapper, card, style } = await render(width, 'edu');
            expect(style.maxWidth).to.equal('1068px');
            expect(style.marginLeft).to.equal('0px');
            expect(style.marginRight).to.equal('0px');
            expect(card.width).to.be.closeTo(Math.min(wrapper.width, 1068), 1);
        });
    }

    it('keeps non-edu pro cards full width at 375px', async () => {
        const { wrapper, card, style } = await render(375);
        expect(card.width).to.be.closeTo(wrapper.width, 1);
        expect(style.marginLeft).to.equal('0px');
    });
});

describe('pro add-on slot', () => {
    let card;
    afterEach(() => card?.remove());

    it('detects an add-on at slot="addon" and projects it', async () => {
        card = await renderCard(
            '<merch-addon slot="addon"><p>Add AI</p></merch-addon>',
        );
        expect(card.variantLayout.hasAddOn).to.be.true;
        expect(card.shadowRoot.querySelector('slot[name="addon"]')).to.exist;
        expect(card.shadowRoot.querySelector('slot[name="add-on"]')).to.not
            .exist;
    });
});

describe('pro add-on transparent style', () => {
    let card;
    afterEach(() => card?.remove());

    for (const size of ['', 'wide', 'edu']) {
        it(`removes padding, border and sparkle while keeping the control and focus outline on ${size || 'default'} cards`, async () => {
            card = await renderCard(
                '<merch-addon slot="addon" background="transparent"><p>Add AI</p></merch-addon>',
                { size },
            );
            const addOn = card.shadowRoot.querySelector('.add-on');
            expect(addOn.hasAttribute('data-addon-transparent')).to.be.true;
            const style = getComputedStyle(addOn);
            expect(style.borderTopWidth).to.equal('0px');
            expect(style.backgroundColor).to.equal('rgba(0, 0, 0, 0)');
            for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
                expect(style[`padding${side}`]).to.equal('0px');
            }
            expect(getComputedStyle(addOn, '::after').display).to.equal('none');
            const addon = card.querySelector('merch-addon');
            await addon.updateComplete;
            const checkbox = addon.shadowRoot.querySelector('#custom-checkbox');
            expect(getComputedStyle(checkbox).width).to.equal('20px');
            expect(getComputedStyle(checkbox).height).to.equal('20px');
            expect(getComputedStyle(checkbox).backgroundImage).to.contain(
                'svg',
            );
            await sendKeys({ press: 'Tab' });
            checkbox.focus();
            expect(addon.shadowRoot.activeElement).to.equal(checkbox);
            expect(getComputedStyle(checkbox).outlineStyle).to.equal('solid');
            expect(getComputedStyle(checkbox).outlineWidth).to.equal('2px');
            expect(getComputedStyle(checkbox).outlineOffset).to.equal('2px');
            await sendKeys({ press: 'Space' });
            await addon.updateComplete;
            expect(addon.checked).to.be.true;
            expect(checkbox.getAttribute('aria-checked')).to.equal('true');
        });
    }

    for (const size of ['', 'wide', 'edu']) {
        it(`keeps the Default frame without the background token on ${size || 'default'} cards`, async () => {
            card = await renderCard(
                '<merch-addon slot="addon"><p>Add AI</p></merch-addon>',
                { size },
            );
            const addOn = card.shadowRoot.querySelector('.add-on');
            expect(addOn.hasAttribute('data-addon-transparent')).to.be.false;
            expect(getComputedStyle(addOn).borderTopWidth).to.equal('1px');
            expect(getComputedStyle(addOn).paddingTop).to.equal('16px');
            expect(getComputedStyle(addOn).backgroundImage).to.contain(
                'linear-gradient',
            );
        });
    }
});

describe('pro badge', () => {
    let card;
    const initialViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
    };
    afterEach(() => card?.remove());
    after(() => setViewport(initialViewport));

    it('renders no badge slot or stock row without authored content', async () => {
        card = await renderCard('');
        expect(card.shadowRoot.querySelector('slot[name="badge"]')).to.not
            .exist;
        expect(card.shadowRoot.querySelector('#stock-checkbox')).to.not.exist;
    });

    it('renders the badge slot when a badge is slotted', async () => {
        card = await renderCard('<div slot="badge">New</div>');
        expect(card.shadowRoot.querySelector('slot[name="badge"]')).to.exist;
    });

    it('hydrates authored badge color and text, preserves the black card frame, and clears optional content', async () => {
        card = await renderCard('');
        const fields = {
            variant: 'pro',
            borderColor: 'black',
            badge: '<merch-badge background-color="color-black" color="#fff">Save 50%</merch-badge>',
            checkboxLabel: 'Add Stock',
        };
        await hydrate({ fields }, card);
        await card.updateComplete;
        const badge = card.querySelector('merch-badge');
        await badge.updateComplete;
        expect(badge.textContent).to.equal('Save 50%');
        expect(getComputedStyle(badge).backgroundColor).to.equal(
            'rgb(0, 0, 0)',
        );
        expect(getComputedStyle(badge).color).to.equal('rgb(255, 255, 255)');
        expect(card.getAttribute('border-color')).to.equal('black');
        expect(card.shadowRoot.querySelector('#stock-checkbox')).to.not.exist;

        await hydrate(
            { fields: { ...fields, badge: '', checkboxLabel: '' } },
            card,
        );
        await card.updateComplete;
        expect(card.querySelector('[slot="badge"]')).to.not.exist;
        expect(card.shadowRoot.querySelector('slot[name="badge"]')).to.not
            .exist;
        expect(card.shadowRoot.querySelector('#stock-checkbox')).to.not.exist;
        expect(card.getAttribute('border-color')).to.equal('black');
    });

    for (const size of ['', 'edu']) {
        it(`renders a white badge with black text on a dark ${size || 'default'} card`, async () => {
            card = await renderCard('', {
                size,
                backgroundColor: 'dark',
            });
            await hydrate(
                {
                    fields: {
                        variant: 'pro',
                        size,
                        backgroundColor: 'dark',
                        badge: '<merch-badge background-color="color-white">Save 50%</merch-badge>',
                    },
                },
                card,
            );
            await card.updateComplete;
            const badge = card.querySelector('merch-badge');
            await badge.updateComplete;
            expect(getComputedStyle(badge).backgroundColor).to.equal(
                'rgb(255, 255, 255)',
            );
            expect(getComputedStyle(badge).color).to.equal('rgb(0, 0, 0)');
        });
    }

    for (const direction of ['ltr', 'rtl']) {
        it(`rounds all four EDU badge corners in ${direction}`, async () => {
            card = await renderCard(
                '<div slot="badge"><merch-badge background-color="spectrum-yellow-300-plans">Save 50%</merch-badge></div>',
                { size: 'edu' },
            );
            card.setAttribute('dir', direction);
            const badge = card.querySelector('merch-badge');
            await badge.updateComplete;
            const style = getComputedStyle(badge);
            for (const corner of [
                'TopLeft',
                'TopRight',
                'BottomLeft',
                'BottomRight',
            ]) {
                expect(style[`border${corner}Radius`]).to.equal('4.5px');
            }
        });
    }

    for (const direction of ['ltr', 'rtl']) {
        it(`sizes the badge and rounds all four corners in ${direction}`, async () => {
            card = await renderCard(
                '<p slot="subtitle">All-in-one toolkit</p>' +
                    '<h3 slot="heading-xs">Creative Cloud Pro</h3>' +
                    '<div slot="badge"><merch-badge background-color="spectrum-yellow-300-plans">Save 50%</merch-badge></div>',
            );
            card.setAttribute('dir', direction);
            card.style.width = '294px';
            const badge = card.querySelector('merch-badge');
            await badge.updateComplete;
            const style = getComputedStyle(badge);
            expect(badge.getBoundingClientRect().height).to.equal(24);
            expect(style.paddingLeft).to.equal('8px');
            expect(style.paddingRight).to.equal('8px');
            expect(style.borderTopWidth).to.equal('0px');
            expect(style.fontSize).to.equal('12px');
            expect(style.lineHeight).to.equal('16px');
            expect(style.fontWeight).to.equal('700');
            for (const corner of [
                'TopLeft',
                'TopRight',
                'BottomLeft',
                'BottomRight',
            ]) {
                expect(style[`border${corner}Radius`]).to.equal('4.5px');
            }
            const mnemonic = card.shadowRoot.querySelector('.mnemonic');
            expect(mnemonic.querySelector('slot[name="badge"]')).to.exist;
            const subtitle = getComputedStyle(
                card.querySelector('[slot="subtitle"]'),
            );
            expect(subtitle.fontSize).to.equal('14px');
            expect(subtitle.lineHeight).to.equal('18px');
            expect(
                getComputedStyle(card.querySelector('[slot="heading-xs"]'))
                    .fontSize,
            ).to.equal('24px');
        });
    }

    for (const eyebrow of ['', '<p slot="subtitle">All-in-one toolkit</p>']) {
        it(`right-aligns the badge within the card padding ${eyebrow ? 'with' : 'without'} an eyebrow`, async () => {
            card = await renderCard(
                `<div slot="icons"></div>${eyebrow}` +
                    '<div slot="badge"><merch-badge background-color="color-black">Save 50%</merch-badge></div>',
            );
            card.style.width = '294px';
            const badge = card.querySelector('merch-badge');
            await badge.updateComplete;
            const row = card.shadowRoot
                .querySelector('.mnemonic')
                .getBoundingClientRect();
            expect(badge.getBoundingClientRect().right).to.be.closeTo(
                row.right,
                1,
            );
            const surface = card.shadowRoot
                .querySelector('.top-card')
                .getBoundingClientRect();
            expect(
                surface.right - badge.getBoundingClientRect().right,
            ).to.be.closeTo(24, 1);
            expect(
                badge.getBoundingClientRect().top - surface.top,
            ).to.be.closeTo(24, 1);
        });
    }

    it('wraps long eyebrow and badge text without overlap at a narrow viewport', async () => {
        await setViewport({ width: 320, height: 900 });
        card = await renderCard(
            '<p slot="subtitle">An exceptionally long localized product eyebrow</p>' +
                '<div slot="badge"><merch-badge background-color="spectrum-yellow-300-plans">An exceptionally long promotional badge</merch-badge></div>',
        );
        card.style.width = '272px';
        const eyebrow = card.querySelector('[slot="subtitle"]');
        const badge = card.querySelector('merch-badge');
        await badge.updateComplete;
        const row = card.shadowRoot
            .querySelector('.mnemonic')
            .getBoundingClientRect();
        expect(eyebrow.getBoundingClientRect().right + 12).to.be.at.most(
            badge.getBoundingClientRect().left + 1,
        );
        expect(badge.getBoundingClientRect().right).to.be.at.most(
            row.right + 1,
        );
        expect(badge.scrollWidth).to.be.at.most(badge.clientWidth);
    });

    it('does not render a nonfunctional Stock row for an authored checkbox label', async () => {
        card = await renderCard('', { checkboxLabel: 'Add Stock' });
        expect(card.shadowRoot.querySelector('#stock-checkbox')).to.not.exist;
    });
});

describe('pro add-on grey style', () => {
    let card;
    afterEach(() => card?.remove());

    it('keeps the AI-gradient frame and sparkle when no background is authored', async () => {
        card = await renderCard(
            '<merch-addon slot="addon"><p>Add AI</p></merch-addon>',
        );
        const addOn = card.shadowRoot.querySelector('.add-on');
        expect(addOn.hasAttribute('data-addon-grey')).to.be.false;
        expect(getComputedStyle(addOn).backgroundImage).to.contain(
            'linear-gradient',
        );
        expect(getComputedStyle(addOn, '::after').display).to.not.equal('none');
    });

    it('flattens the frame to #e4e4e4 and hides the sparkle when background="grey"', async () => {
        card = await renderCard(
            '<merch-addon slot="addon" background="grey"><p>Add AI</p></merch-addon>',
        );
        const addOn = card.shadowRoot.querySelector('.add-on');
        expect(addOn.hasAttribute('data-addon-grey')).to.be.true;
        expect(getComputedStyle(addOn).borderTopColor).to.equal(
            'rgb(228, 228, 228)',
        );
        expect(getComputedStyle(addOn, '::after').display).to.equal('none');
    });

    it('draws a 16px, 2px-bordered black checkbox when background="grey"', async () => {
        card = await renderCard(
            '<merch-addon slot="addon" background="grey"><p>Add AI</p></merch-addon>',
        );
        const addon = card.querySelector('merch-addon');
        await addon.updateComplete;
        const checkbox = addon.shadowRoot.querySelector('#custom-checkbox');
        const cs = getComputedStyle(checkbox);
        expect(cs.borderTopColor).to.equal('rgb(0, 0, 0)');
        expect(cs.borderTopWidth).to.equal('2px');
        expect(cs.width).to.equal('16px');
        expect(cs.height).to.equal('16px');
    });

    it('keeps the default checkbox at 20px with no border override when no background is authored', async () => {
        card = await renderCard(
            '<merch-addon slot="addon"><p>Add AI</p></merch-addon>',
        );
        const addon = card.querySelector('merch-addon');
        await addon.updateComplete;
        const checkbox = addon.shadowRoot.querySelector('#custom-checkbox');
        const cs = getComputedStyle(checkbox);
        expect(cs.width).to.equal('20px');
        expect(cs.height).to.equal('20px');
    });

    it('paints the default checkbox and check mark solid black instead of the low-contrast AI gradient (MWPW-198038)', async () => {
        card = await renderCard(
            '<merch-addon slot="addon"><p>Add AI</p></merch-addon>',
        );
        const addon = card.querySelector('merch-addon');
        await addon.updateComplete;
        const token = (name) =>
            getComputedStyle(addon).getPropertyValue(
                `--merch-addon-checkbox-${name}`,
            );
        expect(token('bg')).to.contain('000000');
        expect(token('bg')).to.not.contain('8D88F2');
        expect(token('bg')).to.not.contain('EB1000');
        expect(token('checked-bg')).to.contain('000000');
        expect(token('checked-bg')).to.not.contain('8D88F2');
        expect(token('checked-bg')).to.not.contain('EB1000');
    });
});

describe('Pro.adjustAddon', () => {
    function makeLayout(cardOverrides = {}) {
        const layout = Object.create(Pro.prototype);
        layout.card = {
            updateComplete: Promise.resolve(),
            querySelector: () => null,
            addon: null,
            ...cardOverrides,
        };
        return layout;
    }

    it('does nothing when there is no add-on', async () => {
        const layout = makeLayout({ addon: null });
        await layout.adjustAddon(); // must not throw
    });

    it('sets custom-checkbox and planType from the settled main price', async () => {
        const addon = { setAttribute: sinon.spy() };
        const price = {
            onceSettled: () => Promise.resolve(),
            value: [{ planType: 'PUF' }],
        };
        const layout = makeLayout({
            addon,
            querySelector: (sel) => (sel.includes('heading-m') ? price : null),
        });
        await layout.adjustAddon();
        expect(addon.setAttribute.calledWith('custom-checkbox', '')).to.be.true;
        expect(addon.planType).to.equal('PUF');
    });

    it('sets custom-checkbox but skips planType when no price', async () => {
        const addon = { setAttribute: sinon.spy() };
        const layout = makeLayout({ addon, querySelector: () => null });
        await layout.adjustAddon();
        expect(addon.setAttribute.calledWith('custom-checkbox', '')).to.be.true;
        expect(addon.planType).to.be.undefined;
    });

    it('does not throw when price element lacks onceSettled (unupgraded custom element)', async () => {
        const addon = { setAttribute: sinon.spy() };
        const price = { value: [{ planType: 'PUF' }] }; // no onceSettled
        const layout = makeLayout({
            addon,
            querySelector: (sel) => (sel.includes('heading-m') ? price : null),
        });
        await layout.adjustAddon();
        expect(addon.planType).to.equal('PUF');
    });
});

describe('pro plan type', () => {
    let card;
    afterEach(() => card?.remove());

    it('exposes planType in the AEM fragment mapping so the editor shows the toggle', async () => {
        const { PRO_AEM_FRAGMENT_MAPPING } = await import(
            '../src/variants/pro.js'
        );
        expect(PRO_AEM_FRAGMENT_MAPPING.planType).to.be.true;
    });

    it('forwards settings.displayPlanType to legal-template prices only', async () => {
        card = await renderCard('<h3 slot="heading-xs">Title</h3>');
        card.settings = { displayPlanType: true };

        const legalOptions = {};
        card.variantLayout.priceOptionsProvider(
            { dataset: { template: 'legal' } },
            legalOptions,
        );
        expect(legalOptions.displayPlanType).to.be.true;

        const priceOptions = {};
        card.variantLayout.priceOptionsProvider(
            { dataset: { template: 'price' } },
            priceOptions,
        );
        expect(priceOptions.displayPlanType).to.be.undefined;
    });

    it('defaults displayPlanType to false without settings', async () => {
        card = await renderCard('<h3 slot="heading-xs">Title</h3>');
        card.settings = undefined;
        const options = {};
        card.variantLayout.priceOptionsProvider(
            { dataset: { template: 'legal' } },
            options,
        );
        expect(options.displayPlanType).to.be.false;
    });
});

describe('pro appearance mapping', () => {
    it('maps Theme and Size selections to existing fragment fields', async () => {
        const { PRO_AEM_FRAGMENT_MAPPING } = await import(
            '../src/variants/pro.js'
        );

        expect(PRO_AEM_FRAGMENT_MAPPING.backgroundColor).to.deep.equal({
            attribute: 'background-color',
            editorLabel: 'Theme',
            specialValues: { Light: 'light', Dark: 'dark' },
        });
        expect(PRO_AEM_FRAGMENT_MAPPING.size).to.deep.equal(['wide', 'edu']);
    });
});

describe('pro dark theme rendering', () => {
    let card;
    afterEach(() => card?.remove());

    it('keeps whats-included list items muted in dark even with a leftover Black border', async () => {
        card = await renderCard(
            '<div slot="whats-included"><div class="section"><h4>Apps</h4><ul><li id="wi-li">Desktop, web, and mobile</li></ul></div></div>',
        );
        card.setAttribute('background-color', 'dark');
        card.setAttribute('border-color', 'black');
        await card.updateComplete;
        const li = card.querySelector('#wi-li');
        // muted white #ffffffa3 (0.64 alpha), not the black-border inverse full white
        expect(getComputedStyle(li).color).to.match(
            /rgba?\(255,\s*255,\s*255,\s*0\.6/,
        );
    });

    const ETF_ICON =
        '<div slot="heading-m"><span class="price-plan-type"><span class="icon-button" data-tooltip="x"></span></span></div>';

    it('greys the ETF info icon on light', async () => {
        card = await renderCard(ETF_ICON);
        const icon = card.querySelector('.price-plan-type .icon-button');
        expect(getComputedStyle(icon).backgroundImage).to.contain('000000a3');
    });

    it('greys the ETF info icon in white on dark', async () => {
        card = await renderCard(ETF_ICON);
        card.setAttribute('background-color', 'dark');
        await card.updateComplete;
        const icon = card.querySelector('.price-plan-type .icon-button');
        expect(getComputedStyle(icon).backgroundImage).to.contain('ffffffa3');
    });

    it('greys the ETF info icon in white on dark with a Black border', async () => {
        card = await renderCard(ETF_ICON);
        card.setAttribute('background-color', 'dark');
        card.setAttribute('border-color', 'black');
        await card.updateComplete;
        const icon = card.querySelector('.price-plan-type .icon-button');
        expect(getComputedStyle(icon).backgroundImage).to.contain('ffffffa3');
    });

    it('outlines the CTA in white on dark and black on light at rest', async () => {
        // S2A's on-dark border is #fff, not the #dadada other variants use.
        card = await renderCard(
            '<div slot="footer"><a class="con-button primary" href="#">Buy now</a></div>',
        );
        const cta = card.querySelector('[slot="footer"] a');
        expect(getComputedStyle(cta).borderColor).to.equal('rgb(0, 0, 0)');

        card.setAttribute('background-color', 'dark');
        await card.updateComplete;
        expect(getComputedStyle(cta).borderColor).to.equal(
            'rgb(255, 255, 255)',
        );
    });

    it('washes the outline CTA with white@64% and knocks its label to black on hover', async () => {
        // S2A Button/Core/Primary, outlined + on-dark + hover (node 2161:54613).
        // The hover itself is plain CSS, so assert the tokens the rule reads.
        card = await renderCard('<div slot="footer"></div>');
        card.setAttribute('background-color', 'dark');
        await card.updateComplete;
        const token = (name) =>
            getComputedStyle(card)
                .getPropertyValue(`--consonant-merch-card-pro-${name}`)
                .trim();
        expect(token('cta-outline-hover-color')).to.equal('#ffffffa3');
        expect(token('cta-outline-hover-text-color')).to.equal('#000');
    });

    it('washes the outline CTA with black@8% and leaves its label alone on light', async () => {
        // Same component, on-light (node 2074:86782): only the background moves,
        // so the label override stays unset and falls back to the resting color.
        card = await renderCard('<div slot="footer"></div>');
        await card.updateComplete;
        const token = (name) =>
            getComputedStyle(card)
                .getPropertyValue(`--consonant-merch-card-pro-${name}`)
                .trim();
        expect(token('cta-outline-hover-color')).to.equal('#00000014');
        expect(token('cta-outline-hover-text-color')).to.equal('');
    });
});

describe('pro strikethrough price', () => {
    let card;
    afterEach(() => card?.remove());

    // The two shapes WCS produces: a standalone struck price (what EDU uses),
    // or one price element holding both.
    const AUTHORED =
        '<div slot="heading-m"><p><span is="inline-price" data-template="strikethrough" class="placeholder-resolved">' +
        '<span class="price price-strikethrough">US$69.99/mo</span></span></p></div>';
    const PROMO =
        '<div slot="heading-m"><p><span is="inline-price" data-template="price" class="placeholder-resolved">' +
        '<span class="price price-strikethrough">US$69.99/mo</span>&nbsp;' +
        '<span class="price price-alternative">US$19.99/mo</span></span></p></div>';

    it('strikes the authored price once, from the inner span only', async () => {
        // The global sheet strikes the wrapper too, in the card's heavier font
        // and full-opacity color — that second line read as a bolder strike.
        card = await renderCard(AUTHORED);
        const wrapper = card.querySelector('[data-template="strikethrough"]');
        const inner = card.querySelector('.price-strikethrough');
        expect(getComputedStyle(wrapper).textDecorationLine).to.equal('none');
        expect(getComputedStyle(inner).textDecorationLine).to.equal(
            'line-through',
        );
    });

    it('leaves the promo shape striking from its inner span', async () => {
        card = await renderCard(PROMO);
        const inner = card.querySelector('.price-strikethrough');
        expect(getComputedStyle(inner).textDecorationLine).to.equal(
            'line-through',
        );
        expect(getComputedStyle(inner).fontWeight).to.equal('400');
    });
});

describe('pro whats-included section header typography', () => {
    let card;
    afterEach(() => card?.remove());

    const SECTION =
        '<div slot="whats-included"><div class="section"><h4 id="wi-h4">Apps</h4>' +
        '<ul><li id="wi-item">Desktop, web, and mobile</li></ul></div></div>';

    // Figma body-sm: 400, 14/18, no tracking. `letter-spacing: 0` computes to
    // `normal` in Chrome.
    const expectBodySm = (el) => {
        const cs = getComputedStyle(el);
        expect(cs.fontWeight).to.equal('400');
        expect(cs.fontSize).to.equal('14px');
        expect(cs.lineHeight).to.equal('18px');
        expect(cs.letterSpacing).to.be.oneOf(['normal', '0px']);
    };

    it('renders section headers as body-sm', async () => {
        card = await renderCard(SECTION);
        expectBodySm(card.querySelector('#wi-h4'));
    });

    it('renders list items as body-sm', async () => {
        card = await renderCard(SECTION);
        expectBodySm(card.querySelector('#wi-item'));
    });

    it('keeps body-sm in dark', async () => {
        card = await renderCard(SECTION);
        card.setAttribute('background-color', 'dark');
        await card.updateComplete;
        expectBodySm(card.querySelector('#wi-h4'));
        expectBodySm(card.querySelector('#wi-item'));
    });

    // Guard the other half of the token set: heading-5 (title) and the price keep
    // their -0.48px tracking — they are the only pro text that carries any.
    it('keeps -0.48px tracking on the title and the price', async () => {
        card = await renderCard(
            '<h3 slot="heading-xs" id="t">Lightroom for teams</h3>' +
                '<p slot="heading-m" id="p">US$37.99/mo</p>',
        );
        expect(
            getComputedStyle(card.querySelector('#t')).letterSpacing,
        ).to.equal('-0.48px');
        expect(
            getComputedStyle(card.querySelector('#p')).letterSpacing,
        ).to.equal('-0.48px');
    });
});

describe('pro edu size', () => {
    let card;
    afterEach(() => card?.remove());

    it('shows whats-included persistently (no toggle) at size edu', async () => {
        card = await renderCard(
            '<div slot="whats-included">Everything included</div>',
        );
        card.setAttribute('size', 'edu');
        card.requestUpdate();
        await card.updateComplete;
        const toggle = card.shadowRoot.querySelector('.whats-included-toggle');
        const zone = card.shadowRoot.querySelector('.features-zone');
        expect(getComputedStyle(toggle).display).to.equal('none');
        expect(getComputedStyle(zone).display).to.not.equal('none');
    });
});

describe('pro edu heading semantics', () => {
    let card;
    afterEach(() => card?.remove());

    const PROMO = 'Students and teachers <strong>save 7%</strong>';
    const SECTION =
        '<div class="section"><h4>Apps</h4><ul><li>Desktop, web, and mobile</li></ul></div>';

    async function renderEduCard(placeholders, size = 'edu') {
        const rendered = await renderCard(
            '<h3 slot="heading-xs">Creative Cloud Pro</h3>' +
                `<div slot="whats-included"><p class="whats-included-label">${PROMO}</p>${SECTION}</div>`,
        );
        rendered.setAttribute('size', size);
        if (placeholders) rendered.placeholders = placeholders;
        rendered.requestUpdate();
        await rendered.updateComplete;
        return rendered;
    }

    const headingsIn = (el) => el.querySelectorAll('h1, h2, h3, h4, h5, h6');

    it('makes "What\'s included" the H4 under the card title, not the promo', async () => {
        card = await renderEduCard({ whatsIncludedLabel: "What's included:" });
        expect(card.querySelector('[slot="heading-xs"]').tagName).to.equal(
            'H3',
        );
        const slot = card.querySelector('[slot="whats-included"]');
        const headings = headingsIn(slot);
        expect(headings.length).to.equal(1);
        expect(headings[0].tagName).to.equal('H4');
        expect(headings[0].className).to.equal('whats-included-label');
        expect(headings[0].textContent).to.equal("What's included:");
        const promo = slot.querySelector('.whats-included-title');
        expect(promo.tagName).to.equal('P');
        expect(promo.innerHTML).to.equal(PROMO);
        expect(slot.querySelector('.section p').textContent).to.equal('Apps');
    });

    it('keeps the H4 when the page wraps the card in a section', async () => {
        const page = document.createElement('div');
        page.className = 'section';
        document.body.append(page);
        card = await renderCard(
            '<h3 slot="heading-xs">Creative Cloud Pro</h3>' +
                `<div slot="whats-included"><p class="whats-included-label">${PROMO}</p>${SECTION}</div>`,
        );
        page.append(card);
        card.setAttribute('size', 'edu');
        card.placeholders = { whatsIncludedLabel: "What's included:" };
        card.requestUpdate();
        await card.updateComplete;
        const slot = card.querySelector('[slot="whats-included"]');
        const headings = headingsIn(slot);
        page.remove();
        expect(headings.length).to.equal(1);
        expect(headings[0].tagName).to.equal('H4');
        expect(headings[0].className).to.equal('whats-included-label');
    });

    for (const [what, placeholders, text] of [
        ['missing', undefined, ''],
        ['absent', {}, ''],
        ['empty', { whatsIncludedLabel: '' }, ''],
        ['blank', { whatsIncludedLabel: '   ' }, '   '],
    ]) {
        it(`adds no heading when the label is ${what}`, async () => {
            card = await renderEduCard(placeholders);
            const slot = card.querySelector('[slot="whats-included"]');
            expect(headingsIn(slot).length).to.equal(0);
            const label = slot.querySelector('.whats-included-label');
            expect(label.tagName).to.equal('P');
            expect(label.textContent).to.equal(text);
            expect(
                slot.querySelector('.whats-included-title').tagName,
            ).to.equal('P');
        });
    }

    it('applies once across re-renders', async () => {
        card = await renderEduCard({
            whatsIncludedLabel: "What's included:",
            eduDisclaimer: 'Eligibility required.',
        });
        card.variantLayout.adjustEduWhatsIncluded();
        card.requestUpdate();
        await card.updateComplete;
        const slot = card.querySelector('[slot="whats-included"]');
        expect(slot.querySelectorAll('.whats-included-title').length).to.equal(
            1,
        );
        expect(slot.querySelectorAll('.whats-included-label').length).to.equal(
            1,
        );
        expect(
            slot.querySelectorAll('.whats-included-disclaimer').length,
        ).to.equal(1);
    });

    it('leaves non-edu cards alone', async () => {
        card = await renderEduCard(
            { whatsIncludedLabel: "What's included:" },
            'wide',
        );
        const slot = card.querySelector('[slot="whats-included"]');
        expect(slot.querySelector('.whats-included-title')).to.be.null;
        expect(slot.querySelector('.whats-included-label').tagName).to.equal(
            'P',
        );
        expect(slot.querySelector('.section h4')).to.exist;
    });

    it('keeps the promo and label typography', async () => {
        card = await renderEduCard({ whatsIncludedLabel: "What's included:" });
        const promo = getComputedStyle(
            card.querySelector('.whats-included-title'),
        );
        expect(promo.fontWeight).to.equal('900');
        expect(promo.marginTop).to.equal('0px');
        expect(promo.marginBottom).to.equal('0px');
        const label = getComputedStyle(
            card.querySelector('.whats-included-label'),
        );
        expect(label.fontWeight).to.equal('700');
        expect(label.fontSize).to.equal('16px');
        expect(label.lineHeight).to.equal('20px');
        expect(label.marginTop).to.equal('0px');
        expect(label.marginBottom).to.equal('0px');
    });
});

describe('pro edu disclaimer', () => {
    let card;
    afterEach(() => card?.remove());

    it('maps eduDisclaimer to the edu-disclaimer slot', async () => {
        const { PRO_AEM_FRAGMENT_MAPPING } = await import(
            '../src/variants/pro.js'
        );
        expect(PRO_AEM_FRAGMENT_MAPPING.eduDisclaimer).to.deep.equal({
            tag: 'div',
            slot: 'edu-disclaimer',
        });
    });

    it('renders the disclaimer slot when content is present', async () => {
        card = await renderCard(
            '<div slot="edu-disclaimer">Students and teachers only.</div>',
        );
        expect(card.variantLayout.hasEduDisclaimer).to.be.true;
        expect(card.shadowRoot.querySelector('slot[name="edu-disclaimer"]')).to
            .exist;
    });

    it('hides the disclaimer when settings.hideEduDisclaimer is true', async () => {
        card = await renderCard(
            '<div slot="edu-disclaimer">Students and teachers only.</div>',
        );
        card.settings = { hideEduDisclaimer: true };
        card.requestUpdate();
        await card.updateComplete;
        expect(card.shadowRoot.querySelector('slot[name="edu-disclaimer"]')).to
            .not.exist;
    });

    it('shows the disclaimer when settings.hideEduDisclaimer is false', async () => {
        card = await renderCard(
            '<div slot="edu-disclaimer">Students and teachers only.</div>',
        );
        card.settings = { hideEduDisclaimer: false };
        card.requestUpdate();
        await card.updateComplete;
        expect(card.shadowRoot.querySelector('slot[name="edu-disclaimer"]')).to
            .exist;
    });

    it("overrides Milo's global .fragment.link-block hiding on a disclaimer link", async () => {
        const style = document.createElement('style');
        style.textContent = '.fragment.link-block { display: none; }';
        document.head.appendChild(style);
        try {
            card = await renderCard(
                '<div slot="whats-included"><p class="whats-included-label">See what\'s included</p></div>',
            );
            card.setAttribute('size', 'edu');
            card.placeholders = {
                eduDisclaimer:
                    '<p>Students and teachers only. <a class="fragment link-block" href="#">Check eligibility</a></p>',
            };
            card.requestUpdate();
            await card.updateComplete;
            const link = card.querySelector('.whats-included-disclaimer a');
            expect(link).to.exist;
            expect(getComputedStyle(link).display).to.not.equal('none');
        } finally {
            style.remove();
        }
    });
});

describe('pro fragment link-block override', () => {
    let card;
    afterEach(() => card?.remove());

    it("overrides Milo's global .fragment.link-block hiding on any authored link, e.g. in body-xs (not edu-size specific)", async () => {
        const style = document.createElement('style');
        style.textContent = '.fragment.link-block { display: none; }';
        document.head.appendChild(style);
        try {
            card = await renderCard(
                '<div slot="body-xs"><p><a class="fragment link-block" href="#" target="_blank">See what\'s included</a> | <a class="spectrum-Link spectrum-Link--secondary" href="#">See terms</a></p></div>',
            );
            const link = card.querySelector('[slot="body-xs"] a.fragment');
            expect(link).to.exist;
            expect(getComputedStyle(link).display).to.not.equal('none');
        } finally {
            style.remove();
        }
    });
});

describe('Pro.adjustLegal', () => {
    const sandbox = sinon.createSandbox();
    afterEach(() => sandbox.restore());

    function makeFixture(priceOverrides = {}) {
        const clone = document.createElement('span', { is: 'inline-price' });
        sandbox.stub(clone, 'onceSettled').resolves();
        sandbox.spy(clone, 'setAttribute');
        sandbox.spy(clone, 'addEventListener');
        sandbox
            .stub(document, 'createElement')
            .callThrough()
            .withArgs('span', { is: 'inline-price' })
            .returns(clone);
        const insertBefore = sinon.spy();
        const price = {
            attributes: [
                { name: 'is', value: 'inline-price' },
                { name: 'data-wcs-osi', value: 'test-osi' },
                { name: 'data-template', value: 'price' },
                { name: 'class', value: 'authored-price' },
            ],
            innerHTML: '<span class="price">Original price</span>',
            dataset: {},
            options: {},
            cloneNode: sinon.stub().returns(document.createElement('span')),
            onceSettled: () => Promise.resolve(),
            parentNode: { insertBefore },
            nextSibling: 'next-sibling',
            ...priceOverrides,
        };
        const layout = Object.create(Pro.prototype);
        layout.card = {
            updateComplete: Promise.resolve(),
            querySelector: (sel) =>
                sel.includes('heading-m') && sel.includes('price')
                    ? price
                    : null,
        };
        layout.card.variantLayout = layout;
        return { layout, price, clone, insertBefore };
    }

    it('creates an upgraded legal-template sibling — no authoring needed', async () => {
        const { layout, price, clone, insertBefore } = makeFixture({
            options: { displayPerUnit: true, displayTax: true },
        });
        await layout.adjustLegal();
        expect(clone.setAttribute.calledWith('data-template', 'legal')).to.be
            .true;
        expect(insertBefore.calledWith(clone, 'next-sibling')).to.be.true;
        // tax moves off the main price onto the legal clone, but per-unit
        // stays on the pricing line (Figma 3260:44659) and is disabled on
        // the clone so it doesn't render twice.
        expect(price.dataset.displayTax).to.equal('false');
        expect(price.dataset.displayPerUnit).to.be.undefined;
        expect(clone.dataset.displayPerUnit).to.equal('false');
    });

    it('does not depend on synchronous clone upgrades in Safari', async () => {
        const { layout, price, clone, insertBefore } = makeFixture();
        expect(price.cloneNode().onceSettled).to.be.undefined;
        price.cloneNode.resetHistory();

        await layout.adjustLegal();

        expect(price.cloneNode.called).to.be.false;
        expect(insertBefore.calledWith(clone, 'next-sibling')).to.be.true;
        expect(clone.onceSettled.calledOnce).to.be.true;
        expect(clone.dataset.wcsOsi).to.equal('test-osi');
        expect(clone.className).to.equal('authored-price');
        expect(clone.innerHTML).to.equal(price.innerHTML);
    });

    it('leaves disabled display options untouched on the main price', async () => {
        const { layout, price } = makeFixture({ options: {} });
        await layout.adjustLegal();
        expect(price.dataset.displayPerUnit).to.be.undefined;
        expect(price.dataset.displayTax).to.be.undefined;
        expect(price.dataset.displayPlanType).to.be.undefined;
    });

    it('runs only once (legalAdjusted guard)', async () => {
        const { layout, insertBefore } = makeFixture();
        await layout.adjustLegal();
        await layout.adjustLegal();
        expect(insertBefore.callCount).to.equal(1);
    });

    it('does nothing without a main price', async () => {
        const { layout, insertBefore } = makeFixture();
        layout.card.querySelector = () => null;
        await layout.adjustLegal(); // must not throw
        expect(insertBefore.called).to.be.false;
    });

    it('retries when hydration adds the main price after an early update', async () => {
        const { layout, insertBefore } = makeFixture();
        const hydratedQuery = layout.card.querySelector;
        layout.card.querySelector = () => null;
        await layout.adjustLegal();

        layout.card.querySelector = hydratedQuery;
        await layout.adjustLegal();

        expect(insertBefore.calledOnce).to.be.true;
    });

    it('retries legal setup when a price resolves after the initial card update', async () => {
        const card = await renderCard('');
        try {
            const adjust = sandbox
                .stub(card.variantLayout, 'adjustLegal')
                .resolves();
            sandbox.stub(card.variantLayout, 'resyncOnReflow');
            const price = document.createElement('span');
            card.append(price);
            price.dispatchEvent(
                new CustomEvent(EVENT_TYPE_RESOLVED, { bubbles: true }),
            );
            expect(adjust.calledOnce).to.be.true;
        } finally {
            card.remove();
        }
    });

    it('creates only one legal price when updates overlap while the main price settles', async () => {
        let settle;
        const settled = new Promise((resolve) => {
            settle = resolve;
        });
        const { layout, insertBefore } = makeFixture({
            onceSettled: () => settled,
        });
        const first = layout.adjustLegal();
        const second = layout.adjustLegal();
        settle();
        await Promise.all([first, second]);
        expect(insertBefore.calledOnce).to.be.true;
    });

    it('ignores a main price replaced during an asynchronous resolution', async () => {
        let settle;
        const settled = new Promise((resolve) => {
            settle = resolve;
        });
        const { layout, price, insertBefore } = makeFixture({
            onceSettled: () => {
                layout.card.querySelector = () => null;
                return settled;
            },
        });
        const adjustment = layout.adjustLegal();
        settle();
        await adjustment;
        expect(insertBefore.called).to.be.false;
        expect(layout.legalAdjusted).not.to.be.true;
        expect(price.dataset.displayPlanType).to.be.undefined;
    });

    it('does not add a legal price once merch-card replaced the layout', async () => {
        let settle;
        const settled = new Promise((resolve) => {
            settle = resolve;
        });
        const { layout, price, insertBefore } = makeFixture({
            onceSettled: () => settled,
        });
        const adjustment = layout.adjustLegal();
        layout.card.variantLayout = Object.create(Pro.prototype);
        settle();
        await adjustment;
        expect(insertBefore.called).to.be.false;
        expect(price.dataset.displayTax).to.be.undefined;
    });

    it('bails out when the price settles without options', async () => {
        // onceSettled can resolve on a price WCS never priced; reading
        // .options off it would throw and lose the rest of the update.
        const { layout, clone, insertBefore } = makeFixture({
            options: undefined,
        });
        await layout.adjustLegal();
        expect(insertBefore.called).to.be.false;
        expect(clone.setAttribute.called).to.be.false;
    });

    it('can retry after an initial resolution without price options', async () => {
        const { layout, price, insertBefore } = makeFixture({
            options: undefined,
        });
        await layout.adjustLegal();
        price.options = {};
        await layout.adjustLegal();
        expect(insertBefore.calledOnce).to.be.true;
    });

    it('moves the plan type onto the legal clone', async () => {
        const { layout, price } = makeFixture({
            options: { displayPlanType: true },
        });
        await layout.adjustLegal();
        expect(price.dataset.displayPlanType).to.equal('false');
    });

    it('drops a cloned plan type flag when a short description is authored', async () => {
        // The dataset outranks priceOptionsProvider, so a flag copied from the
        // main price would otherwise decide whether the description shows.
        const { layout, clone } = makeFixture();
        clone.dataset.displayPlanType = 'false';
        const { querySelector } = layout.card;
        layout.card.querySelector = (sel) =>
            sel === '[slot="legal-text"]'
                ? { textContent: 'Fee applies', innerHTML: 'Fee applies' }
                : querySelector(sel);
        await layout.adjustLegal();
        expect('displayPlanType' in clone.dataset).to.be.false;
    });

    it('keeps a cloned plan type flag without a short description', async () => {
        const { layout, clone } = makeFixture();
        clone.dataset.displayPlanType = 'true';
        await layout.adjustLegal();
        expect(clone.dataset.displayPlanType).to.equal('true');
    });

    it('swallows a price that never settles so the rest of the update runs', async () => {
        // adjustLegal is one step of postCardUpdateHook; a rejected settle must
        // not take the height sync and short description down with it.
        const { layout, insertBefore } = makeFixture({
            onceSettled: () => Promise.reject(new Error('never priced')),
        });
        await layout.adjustLegal(); // must not reject
        expect(insertBefore.called).to.be.false;
    });
});

describe('pro license-zone gating', () => {
    let card;
    afterEach(() => card?.remove());

    it('does not render the license-zone for an unconfigured quantity-select with no callout', async () => {
        // "Show quantity selector" off authors the empty sentinel
        // <merch-quantity-select/>, which hydrate still wraps in a slot div.
        card = await renderCard(
            '<div slot="quantity-select"><merch-quantity-select></merch-quantity-select></div>',
        );
        expect(card.variantLayout.hasQuantitySelect).to.be.false;
        expect(card.shadowRoot.querySelector('.license-zone')).to.not.exist;
    });

    it('renders the license-zone for a configured quantity-select', async () => {
        card = await renderCard(
            '<div slot="quantity-select"><merch-quantity-select title="License" min="1" max="10" step="1"></merch-quantity-select></div>',
        );
        expect(card.variantLayout.hasQuantitySelect).to.be.true;
        expect(card.shadowRoot.querySelector('.license-zone')).to.exist;
    });

    it('renders the license-zone for a callout even without a quantity-select', async () => {
        card = await renderCard('<div slot="callout-content">Save 20%</div>');
        expect(card.shadowRoot.querySelector('.license-zone')).to.exist;
    });
});

describe('pro license dropdown accessible name', () => {
    let cards = [];
    afterEach(() => {
        cards.forEach((card) => card.remove());
        cards = [];
    });

    const qs = (title) =>
        `<div slot="quantity-select"><merch-quantity-select${title === null ? '' : ` title="${title}"`} min="1" max="5" step="1" default-value="1"></merch-quantity-select></div>`;

    async function render(heading, title = 'License|Licenses', props) {
        const card = await renderCard(`${heading}${qs(title)}`, props);
        cards.push(card);
        return card;
    }

    // Unit tests can't compute accname, so a "name" here is the text of the
    // referenced elements joined with a space, as aria-labelledby builds it.
    function nameOf(card, selector) {
        const el = card.shadowRoot.querySelector(selector);
        return el
            .getAttribute('aria-labelledby')
            .split(' ')
            .map((id) => card.shadowRoot.getElementById(id).textContent.trim())
            .join(' ');
    }
    const triggerName = (card) => nameOf(card, '.license-select-trigger');
    const listboxName = (card) => nameOf(card, '#license-popover');

    it('names each card dropdown after its product', async () => {
        const photoshop = await render('<h3 slot="heading-xs">Photoshop</h3>');
        const illustrator = await render(
            '<h3 slot="heading-xs">Illustrator</h3>',
        );
        expect(triggerName(photoshop)).to.equal('Photoshop License');
        expect(listboxName(photoshop)).to.equal('Photoshop License');
        expect(triggerName(illustrator)).to.equal('Illustrator License');
        expect(listboxName(illustrator)).to.equal('Illustrator License');
    });

    it('keeps the product copy hidden and out of the value', async () => {
        const card = await render('<h3 slot="heading-xs">Photoshop</h3>');
        const product = card.shadowRoot.getElementById(
            'license-select-product',
        );
        expect(product.hidden).to.be.true;
        expect(getComputedStyle(product).display).to.equal('none');
        const trigger = card.shadowRoot.querySelector(
            '.license-select-trigger',
        );
        expect(trigger.contains(product)).to.be.false;
        expect(trigger.textContent.replace(/\s+/g, ' ').trim()).to.equal(
            '1 License',
        );
    });

    it('follows the visible singular and plural label', async () => {
        const card = await render('<h3 slot="heading-xs">Photoshop</h3>');
        card.variantLayout.selectLicenseQty('5');
        await card.updateComplete;
        expect(triggerName(card)).to.equal('Photoshop Licenses');
        card.variantLayout.selectLicenseQty('1');
        await card.updateComplete;
        expect(triggerName(card)).to.equal('Photoshop License');
    });

    it('uses the authored label as is, in any language', async () => {
        const card = await render(
            '<h3 slot="heading-xs">Photoshop</h3>',
            'ライセンス',
        );
        expect(triggerName(card)).to.equal('Photoshop ライセンス');
    });

    it('uses the published license label when none is authored', async () => {
        const card = await render(
            '<h3 slot="heading-xs">Photoshop</h3>',
            null,
            {
                placeholders: { licenseLabel: 'Lizenz|Lizenzen' },
            },
        );
        expect(
            card.querySelector('merch-quantity-select').hasAttribute('title'),
        ).to.be.false;
        expect(triggerName(card)).to.equal('Photoshop Lizenz');
    });

    it('names the dropdown after the product when no label exists', async () => {
        const card = await render('<h3 slot="heading-xs">Photoshop</h3>', null);
        expect(triggerName(card).trim()).to.equal('Photoshop');
        expect(listboxName(card).trim()).to.equal('Photoshop');
    });

    for (const [what, heading] of [
        ['missing', ''],
        ['empty', '<h3 slot="heading-xs"></h3>'],
        ['blank', '<h3 slot="heading-xs">   </h3>'],
    ]) {
        it(`falls back to the label alone when the title is ${what}`, async () => {
            const card = await render(heading);
            expect(
                card.shadowRoot
                    .querySelector('.license-select-trigger')
                    .getAttribute('aria-labelledby'),
            ).to.equal('license-select-label');
            expect(
                card.shadowRoot
                    .querySelector('#license-popover')
                    .getAttribute('aria-labelledby'),
            ).to.equal('license-select-label');
            expect(card.shadowRoot.getElementById('license-select-product')).to
                .be.null;
            expect(triggerName(card)).to.equal('License');
        });
    }
});

describe('pro whats-included toggle label', () => {
    let card;
    afterEach(() => card?.remove());

    const SECTION =
        '<div class="section"><h4>PDF tools</h4><ul><li>row</li></ul></div>';

    it('renders an empty label when none is authored or localized', async () => {
        card = await renderCard(`<div slot="whats-included">${SECTION}</div>`);
        const label = card.shadowRoot.querySelector(
            '.whats-included-toggle-label',
        );
        expect(label.textContent.trim()).to.equal('');
    });

    it('uses the localized placeholder when no label is authored', async () => {
        card = await renderCard(`<div slot="whats-included">${SECTION}</div>`, {
            placeholders: { whatsIncludedToggleLabel: 'Xem nội dung :' },
        });
        const label = card.shadowRoot.querySelector(
            '.whats-included-toggle-label',
        );
        expect(label.textContent.trim()).to.equal('Xem nội dung :');
    });

    it('ignores the placeholder when the dictionary left it unresolved', async () => {
        card = await renderCard(`<div slot="whats-included">${SECTION}</div>`, {
            placeholders: { whatsIncludedToggleLabel: 'see-whats-included' },
        });
        const label = card.shadowRoot.querySelector(
            '.whats-included-toggle-label',
        );
        expect(label.textContent.trim()).to.equal('');
    });

    it('ignores the raw token when no dictionary was applied', async () => {
        card = await renderCard(`<div slot="whats-included">${SECTION}</div>`, {
            placeholders: {
                whatsIncludedToggleLabel: '{{see-whats-included}}',
            },
        });
        const label = card.shadowRoot.querySelector(
            '.whats-included-toggle-label',
        );
        expect(label.textContent.trim()).to.equal('');
    });

    it('uses the authored whats-included label in the toggle', async () => {
        card = await renderCard(
            `<div slot="whats-included"><p class="whats-included-label">Voir le contenu :</p>${SECTION}</div>`,
        );
        const label = card.shadowRoot.querySelector(
            '.whats-included-toggle-label',
        );
        expect(label.textContent.trim()).to.equal('Voir le contenu :');
    });

    it('hides the authored label element inside the features zone', async () => {
        card = await renderCard(
            `<div slot="whats-included"><p class="whats-included-label">Voir le contenu :</p>${SECTION}</div>`,
        );
        const authored = card.querySelector('.whats-included-label');
        expect(getComputedStyle(authored).display).to.equal('none');
    });
});

describe('pro short description plan type', () => {
    let card;
    afterEach(() => card?.remove());

    const SHORT_DESCRIPTION =
        '<em>Fee applies of half your remaining annual commitment if you cancel after 14 days.</em> <span class="icon-button" data-tooltip="Details"></span>';
    const legalOptionsFor = (legal) => {
        const options = {};
        card.variantLayout.priceOptionsProvider(legal, options);
        return options;
    };

    it('hands the authored short description to the legal template as the plan type', async () => {
        card = await renderCard(
            '<p slot="heading-m"><span data-template="legal"></span></p>' +
                `<div slot="legal-text">${SHORT_DESCRIPTION}</div>`,
            { settings: { displayPlanType: true } },
        );
        const options = legalOptionsFor(
            card.querySelector('[data-template="legal"]'),
        );
        expect(options.displayPlanType).to.be.true;
        expect(options.customPlanTypeLabel).to.equal(SHORT_DESCRIPTION);
        // The source element stays in the light DOM but never projects — the
        // shadow template has no legal-text slot.
        expect(card.querySelector('[slot="legal-text"]').assignedSlot).to.be
            .null;
    });

    it('shows the short description even when Show Plan type is off', async () => {
        // Business cards on /acrobat/plans author a Short Description with the
        // plan type line off; production shows it.
        card = await renderCard(
            '<p slot="heading-m"><span data-template="legal"></span></p>' +
                `<div slot="legal-text">${SHORT_DESCRIPTION}</div>`,
            { settings: { displayPlanType: false } },
        );
        const options = legalOptionsFor(
            card.querySelector('[data-template="legal"]'),
        );
        expect(options.displayPlanType).to.be.true;
        expect(options.customPlanTypeLabel).to.equal(SHORT_DESCRIPTION);
    });

    it('keeps the Show Plan type setting without a short description', async () => {
        card = await renderCard(
            '<p slot="heading-m"><span data-template="legal"></span></p>' +
                '<div slot="legal-text"> </div>',
            { settings: { displayPlanType: true } },
        );
        const options = legalOptionsFor(
            card.querySelector('[data-template="legal"]'),
        );
        expect(options.displayPlanType).to.be.true;
        expect(options).to.not.have.property('customPlanTypeLabel');
    });

    it('only overrides the legal price of the price block', async () => {
        card = await renderCard(
            '<div slot="body-xs"><span data-template="legal"></span></div>' +
                `<div slot="legal-text">${SHORT_DESCRIPTION}</div>`,
        );
        const options = legalOptionsFor(
            card.querySelector('[data-template="legal"]'),
        );
        expect(options.displayPlanType).to.be.false;
        expect(options).to.not.have.property('customPlanTypeLabel');
    });
});

describe('pro short description rendered by the legal price (MWPW-214359)', () => {
    const SHORT_DESCRIPTION =
        '<em>Fee applies of half your remaining annual commitment if you cancel after 14 days.</em> <span class="icon-button" data-tooltip="Details"></span>';
    const WCS_PLAN_TYPE = 'Annual, billed monthly';
    let originalFetch;
    let card;
    let written;
    let observer;

    before(async () => {
        originalFetch = window.fetch;
        document.querySelector('mas-commerce-service')?.remove();
        await mockFetch(withWcs);
        // en_GB so the legal line carries a tax label to separate.
        const service = document.createElement('mas-commerce-service');
        service.setAttribute('locale', 'en_GB');
        document.head.appendChild(service);
    });

    after(() => {
        window.fetch = originalFetch;
        document.querySelector('mas-commerce-service')?.remove();
        document.head.appendChild(
            document.createElement('mas-commerce-service'),
        );
    });

    afterEach(() => {
        observer?.disconnect();
        card?.remove();
    });

    // Records every node ever written under the card, so a short-lived WCS
    // plan type is caught even if a later write replaces it.
    async function renderPricedCard(
        legalText,
        settings = { displayPlanType: true },
    ) {
        card = document.createElement('merch-card');
        card.settings = settings;
        card.setAttribute('variant', 'pro');
        const legal = legalText
            ? `<div slot="legal-text">${legalText}</div>`
            : '';
        card.innerHTML = `<p slot="heading-m"><span is="inline-price" data-template="price" data-wcs-osi="abm-mult" data-display-tax="true"></span></p>${legal}`;
        written = [];
        observer = new MutationObserver((records) => {
            for (const { addedNodes } of records) {
                for (const node of addedNodes) written.push(node.textContent);
            }
        });
        observer.observe(card, { childList: true, subtree: true });
        document.body.appendChild(card);
        return settledLegal();
    }

    async function settledLegal() {
        let legal;
        for (let i = 0; i < 100 && !legal; i++) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            legal = card.querySelector(
                '[slot="heading-m"] [data-template="legal"]',
            );
        }
        await legal.onceSettled();
        return legal;
    }

    const expectAuthoredLegal = (legal) => {
        expect(
            card.querySelectorAll('[data-template="legal"]').length,
        ).to.equal(1);
        expect(legal.querySelectorAll('.price-plan-type').length).to.equal(1);
        expect(legal.querySelector('.price-plan-type').innerHTML).to.equal(
            SHORT_DESCRIPTION,
        );
        expect(
            legal.querySelector('.price-plan-type .icon-button').dataset
                .tooltip,
        ).to.equal('Details');
        const tax = legal.querySelector(
            '.price-tax-inclusivity:not(.disabled)',
        ).textContent;
        expect(tax).to.match(/\. $/);
        expect(legal.textContent.match(/Fee applies/g)).to.have.length(1);
        expect(written.join('|')).to.not.include(WCS_PLAN_TYPE);
    };

    it('renders the short description in the first legal render', async () => {
        expectAuthoredLegal(await renderPricedCard(SHORT_DESCRIPTION));
    });

    it('keeps it through a forced re-render of the legal price', async () => {
        const legal = await renderPricedCard(SHORT_DESCRIPTION);
        legal.requestUpdate(true);
        await legal.onceSettled();
        expectAuthoredLegal(legal);
    });

    it('keeps it when the rendered card is moved in the DOM', async () => {
        // Milo's tabs and merch-card-collection re-attach rendered cards,
        // which re-renders every price in them.
        const legal = await renderPricedCard(SHORT_DESCRIPTION);
        const host = document.createElement('div');
        document.body.append(host);
        const reRendered = new Promise((resolve) =>
            legal.addEventListener(EVENT_TYPE_RESOLVED, resolve, {
                once: true,
            }),
        );
        host.append(card);
        await reRendered;
        expectAuthoredLegal(legal);
        host.remove();
    });

    it('keeps the WCS plan type for cards without a short description', async () => {
        const legal = await renderPricedCard();
        expect(
            card.querySelectorAll('[data-template="legal"]').length,
        ).to.equal(1);
        expect(legal.querySelector('.price-plan-type').textContent).to.equal(
            WCS_PLAN_TYPE,
        );
    });

    it('shows the short description when Show Plan type is off', async () => {
        const legal = await renderPricedCard(SHORT_DESCRIPTION, {
            displayPlanType: false,
        });
        expectAuthoredLegal(legal);
    });

    it('shows the edited short description after a Studio re-hydration', async () => {
        const { hydrate } = await import('../src/hydrate.js');
        await renderPricedCard(SHORT_DESCRIPTION);
        const edited =
            '<em>Cancel anytime.</em> <span class="icon-button" data-tooltip="Details"></span>';
        await hydrate(
            {
                id: 'pro-card',
                settings: { displayPlanType: true },
                fields: {
                    variant: 'pro',
                    prices: '<span is="inline-price" data-template="price" data-wcs-osi="abm-mult" data-display-tax="true"></span>',
                    shortDescription: edited,
                },
            },
            card,
        );
        const legal = await settledLegal();
        expect(
            card.querySelectorAll('[data-template="legal"]').length,
        ).to.equal(1);
        expect(legal.querySelector('.price-plan-type').innerHTML).to.equal(
            edited,
        );
        expect(legal.textContent).to.not.include('Fee applies');
    });

    it('disconnects the layout merch-card replaces after the first render', async () => {
        const connect = sinon.spy(Pro.prototype, 'connectedCallbackHook');
        const disconnect = sinon.spy(Pro.prototype, 'disconnectedCallbackHook');
        try {
            await renderPricedCard(SHORT_DESCRIPTION);
            const replaced = connect.thisValues.filter(
                (layout) => layout !== card.variantLayout,
            );
            expect(replaced.length).to.be.above(0);
            for (const layout of replaced) {
                expect(disconnect.thisValues.includes(layout)).to.be.true;
            }
        } finally {
            connect.restore();
            disconnect.restore();
        }
    });
});

describe('pro whats-included toggle interaction', () => {
    let card;
    afterEach(() => card?.remove());

    const SECTION =
        '<div class="section"><h4>PDF tools</h4><ul><li>row</li></ul></div>';

    it('expands and collapses the features zone on toggle click', async () => {
        card = await renderCard(`<div slot="whats-included">${SECTION}</div>`);
        const toggle = card.shadowRoot.querySelector('.whats-included-toggle');
        const zone = card.shadowRoot.querySelector('#features-zone');
        expect(zone.hasAttribute('hidden')).to.be.true;

        toggle.click();
        await card.updateComplete;
        expect(zone.hasAttribute('hidden')).to.be.false;
        expect(toggle.getAttribute('aria-expanded')).to.equal('true');

        toggle.click();
        await card.updateComplete;
        expect(zone.hasAttribute('hidden')).to.be.true;
        expect(toggle.getAttribute('aria-expanded')).to.equal('false');
    });
});

describe('pro section grid (no collection)', () => {
    const fixtures = [];
    const initialViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
    };

    // Milo markup: <div class="section X-merch-cards"><div class="content">cards
    async function renderSection(layout, cardVariants) {
        const section = document.createElement('div');
        section.className = `section ${layout}`;
        section.style.cssText =
            'width: calc(100vw - 48px); margin-inline: auto;';
        const content = document.createElement('div');
        content.className = 'content';
        section.appendChild(content);
        const cards = cardVariants.map((variant) => {
            const card = document.createElement('merch-card');
            card.setAttribute('variant', variant);
            card.innerHTML = '<h3 slot="heading-xs">Plan</h3>';
            content.appendChild(card);
            return card;
        });
        document.body.appendChild(section);
        fixtures.push(section);
        await Promise.all(cards.map((card) => card.updateComplete));
        return { section, content, cards };
    }

    const tracks = (el) =>
        getComputedStyle(el).gridTemplateColumns.split(' ').length;
    const pro = (count) => Array(count).fill('pro');

    afterEach(() => {
        for (const fixture of fixtures) fixture.remove();
        fixtures.length = 0;
    });

    after(() => setViewport(initialViewport));

    // [layout, cards, columns at 375, 768, 1280]
    for (const [layout, count, mobile, tablet, desktop] of [
        ['one-merch-card', 1, 1, 1, 1],
        ['two-merch-cards', 2, 1, 2, 2],
        ['three-merch-cards', 3, 1, 2, 3],
        ['four-merch-cards', 4, 1, 2, 4],
    ]) {
        it(`lays out pro cards in ${layout} at the collection breakpoints`, async () => {
            for (const [width, columns] of [
                [375, mobile],
                [768, tablet],
                [1280, desktop],
            ]) {
                await setViewport({ width, height: 1000 });
                const { section, content, cards } = await renderSection(
                    layout,
                    pro(count),
                );
                expect(
                    getComputedStyle(content).display,
                    `${layout} @${width}: content`,
                ).to.equal('contents');
                expect(tracks(section), `${layout} @${width}: tracks`).to.equal(
                    columns,
                );
                // Cards share one row, cap at the pro width and fill their track.
                const [first] = cards;
                const rows = new Set(
                    cards.map((card) => card.getBoundingClientRect().top),
                );
                expect(rows.size).to.equal(Math.ceil(count / columns));
                expect(first.getBoundingClientRect().width).to.be.at.most(
                    count === 2 && width >= 1280 ? 596.5 : 1000,
                );
                if (width === 375) {
                    expect(first.getBoundingClientRect().width).to.be.closeTo(
                        section.getBoundingClientRect().width,
                        1,
                    );
                }
                section.remove();
            }
        });
    }

    it('caps a lone pro card at the pro max width', async () => {
        await setViewport({ width: 1280, height: 1000 });
        const { cards } = await renderSection('one-merch-card', pro(1));
        expect(cards[0].getBoundingClientRect().width).to.be.closeTo(394, 1);
    });

    it('leaves a lone edu card at its own 1068px cap', async () => {
        await setViewport({ width: 1280, height: 1000 });
        const { section, content, cards } = await renderSection(
            'one-merch-card',
            pro(1),
        );
        cards[0].setAttribute('size', 'edu');
        expect(getComputedStyle(content).display).to.not.equal('contents');
        expect(getComputedStyle(section).gridTemplateColumns).to.not.equal(
            '394px',
        );
    });

    it('leaves collections and mixed sections to their own rules', async () => {
        await setViewport({ width: 1280, height: 1000 });
        const mixed = await renderSection('three-merch-cards', [
            'pro',
            'plans',
            'plans',
        ]);
        expect(getComputedStyle(mixed.content).display).to.not.equal(
            'contents',
        );
        expect(getComputedStyle(mixed.section).maxWidth).to.not.equal('1192px');

        const wrapped = await renderSection('three-merch-cards', []);
        const collection = document.createElement('merch-card-collection');
        collection.className = 'plans three-merch-cards';
        wrapped.content.appendChild(collection);
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'pro');
        collection.appendChild(card);
        await card.updateComplete;
        expect(getComputedStyle(wrapped.content).display).to.not.equal(
            'contents',
        );
        expect(getComputedStyle(wrapped.section).maxWidth).to.not.equal(
            '1192px',
        );
    });
});

describe('pro row-synced whats-included toggle', () => {
    let container;
    afterEach(() => container?.remove());

    const SECTION =
        '<div class="section"><h4>PDF tools</h4><ul><li>row</li></ul></div>';

    // display:flex puts both cards on the same row (same top edge);
    // display:block stacks them onto different rows.
    async function renderCards(display) {
        container = document.createElement('div');
        container.className = 'two-merch-cards';
        container.style.display = display;
        document.body.appendChild(container);
        const cards = [];
        for (let i = 0; i < 2; i += 1) {
            const card = document.createElement('merch-card');
            card.setAttribute('variant', 'pro');
            card.innerHTML = `<div slot="whats-included">${SECTION}</div>`;
            container.appendChild(card);
            await card.updateComplete;
            card.requestUpdate();
            await card.updateComplete;
            cards.push(card);
        }
        return cards;
    }

    const zoneHidden = (card) =>
        card.shadowRoot.querySelector('#features-zone').hasAttribute('hidden');
    const clickToggle = (card) =>
        card.shadowRoot.querySelector('.whats-included-toggle').click();

    it('expands and collapses every card on the same row together', async () => {
        const [first, second] = await renderCards('flex');

        clickToggle(first);
        await first.updateComplete;
        await second.updateComplete;
        expect(zoneHidden(first)).to.be.false;
        expect(zoneHidden(second)).to.be.false;

        // Collapsing from the OTHER card collapses the whole row too.
        clickToggle(second);
        await first.updateComplete;
        await second.updateComplete;
        expect(zoneHidden(first)).to.be.true;
        expect(zoneHidden(second)).to.be.true;
    });

    it('leaves stacked (different-row) cards independent', async () => {
        const [first, second] = await renderCards('block');

        clickToggle(first);
        await first.updateComplete;
        await second.updateComplete;
        expect(zoneHidden(first)).to.be.false;
        expect(zoneHidden(second)).to.be.true;
    });
});

describe('pro license dropdown interaction', () => {
    let card;
    afterEach(() => card?.remove());

    const QS =
        '<div slot="quantity-select"><merch-quantity-select title="License" min="1" max="10" step="1" default-value="2"></merch-quantity-select></div>';

    async function openPopover() {
        const trigger = card.shadowRoot.querySelector(
            '.license-select-trigger',
        );
        trigger.click();
        await card.updateComplete;
        return trigger;
    }

    it('opens and closes the popover from the trigger', async () => {
        card = await renderCard(QS);
        const popover = () => card.shadowRoot.querySelector('#license-popover');

        const trigger = await openPopover();
        expect(popover().hasAttribute('hidden')).to.be.false;
        expect(trigger.getAttribute('aria-expanded')).to.equal('true');

        trigger.click();
        await card.updateComplete;
        expect(popover().hasAttribute('hidden')).to.be.true;
        expect(trigger.getAttribute('aria-expanded')).to.equal('false');
    });

    it('closes the popover on an outside mousedown', async () => {
        card = await renderCard(QS);
        await openPopover();

        document.body.dispatchEvent(
            new MouseEvent('mousedown', { bubbles: true }),
        );
        await card.updateComplete;
        expect(
            card.shadowRoot
                .querySelector('#license-popover')
                .hasAttribute('hidden'),
        ).to.be.true;
    });

    it('routes an option click through the authored quantity selector', async () => {
        card = await renderCard(QS);
        const events = [];
        card.addEventListener(EVENT_MERCH_QUANTITY_SELECTOR_CHANGE, (e) =>
            events.push(e.detail),
        );
        await openPopover();

        const option = [
            ...card.shadowRoot.querySelectorAll('.license-select-option'),
        ].find((li) => li.textContent.trim() === '5');
        option.click();
        await card.updateComplete;

        const qs = card.querySelector('merch-quantity-select');
        expect(qs.selectedValue).to.equal(5);
        expect(events).to.deep.include({ option: 5 });
        expect(
            card.shadowRoot
                .querySelector('.license-select-value')
                .textContent.trim(),
        ).to.equal('5');
        expect(
            card.shadowRoot
                .querySelector('#license-popover')
                .hasAttribute('hidden'),
        ).to.be.true;
    });
});

describe('pro license dropdown stacking', () => {
    const cards = [];
    const initialViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
    };

    afterEach(() => {
        for (const card of cards) card.remove();
        cards.length = 0;
    });

    after(() => setViewport(initialViewport));

    for (const width of [360, 768, 1280]) {
        it(`keeps options above the next animated card at ${width}px`, async () => {
            await setViewport({ width, height: 780 });
            const card = await renderCard(
                '<div slot="quantity-select"><merch-quantity-select title="Licenses" min="1" max="10" step="1"></merch-quantity-select></div>',
            );
            cards.push(card);
            const nextCard = await renderCard(
                '<h3 slot="heading-xs">Next plan</h3>',
            );
            cards.push(nextCard);
            for (const element of cards) {
                element.style.transform = 'translateY(0)';
            }
            nextCard.style.minHeight = '600px';
            const trigger = card.shadowRoot.querySelector(
                '.license-select-trigger',
            );
            trigger.click();
            await card.updateComplete;

            const nextRect = nextCard.getBoundingClientRect();
            const option = [
                ...card.shadowRoot.querySelectorAll('.license-select-option'),
            ].find((element) => {
                const rect = element.getBoundingClientRect();
                return rect.top > nextRect.top && rect.bottom < nextRect.bottom;
            });
            expect(option, 'an option overlaps the next card').to.exist;
            option.scrollIntoView({ block: 'center' });
            const rect = option.getBoundingClientRect();
            expect(
                document.elementFromPoint(
                    rect.x + rect.width / 2,
                    rect.y + rect.height / 2,
                ),
            ).to.equal(card);

            trigger.click();
            await card.updateComplete;
            expect(getComputedStyle(card).zIndex).to.equal('auto');
        });
    }
});

describe('pro license sync from the 3-in-1 modal', () => {
    let card;
    afterEach(() => card?.remove());

    const QS =
        '<div slot="quantity-select"><merch-quantity-select title="License" min="1" max="10" step="1" default-value="2"></merch-quantity-select></div>';

    const value = () =>
        card.shadowRoot
            .querySelector('.license-select-value')
            .textContent.trim();

    // merch-card.handleAddonAndQuantityUpdate fires this on the quantity-select
    // when the 3-in-1 modal closes with a new license count (MWPW-198372).
    const modalQuantityChange = (quantity) =>
        card.querySelector('merch-quantity-select').dispatchEvent(
            new CustomEvent(EVENT_MERCH_CARD_QUANTITY_CHANGE, {
                detail: { quantity },
                bubbles: true,
                composed: true,
            }),
        );

    it('reflects a modal license change in the custom selector', async () => {
        card = await renderCard(QS);
        expect(value()).to.equal('2');

        modalQuantityChange(6);
        await card.updateComplete;

        expect(value()).to.equal('6');
        expect(
            card.shadowRoot
                .querySelector('.license-select-option.selected')
                .textContent.trim(),
        ).to.equal('6');
    });

    it('ignores a modal quantity outside the configured range', async () => {
        card = await renderCard(QS);

        modalQuantityChange(99);
        await card.updateComplete;

        expect(value()).to.equal('2');
    });
});

describe('pro license dropdown keyboard navigation', () => {
    let card;
    afterEach(() => card?.remove());

    const QS =
        '<div slot="quantity-select"><merch-quantity-select title="License|Licenses" min="1" max="5" step="1" default-value="3"></merch-quantity-select></div>';

    // Options are values 1..5, so the default "3" is at index 2.

    function key(target, keyName) {
        const event = new KeyboardEvent('keydown', {
            key: keyName,
            bubbles: true,
            cancelable: true,
        });
        target.dispatchEvent(event);
        return event;
    }

    const trigger = () =>
        card.shadowRoot.querySelector('.license-select-trigger');
    const popoverHidden = () =>
        card.shadowRoot
            .querySelector('#license-popover')
            .hasAttribute('hidden');
    const highlighted = () =>
        card.shadowRoot.querySelector('.license-select-option.highlighted');
    const activeDescendant = () =>
        card.shadowRoot.querySelector(
            `#${trigger().getAttribute('aria-activedescendant')}`,
        );

    it('shows exactly one focus ring while the popover is open', async () => {
        // The trigger's ring escaped around the popover and doubled up with the
        // option's. :focus-visible is unreliable here, so assert the rule.
        card = await renderCard(QS);
        trigger().click();
        await card.updateComplete;
        expect(trigger().getAttribute('aria-expanded')).to.equal('true');

        const rules = [
            ...[...card.shadowRoot.adoptedStyleSheets].flatMap((s) => [
                ...s.cssRules,
            ]),
            ...[...card.shadowRoot.querySelectorAll('style')].flatMap((s) => [
                ...s.sheet.cssRules,
            ]),
        ].filter(
            (r) =>
                r.selectorText?.includes('aria-expanded') &&
                r.selectorText?.includes('focus-visible'),
        );
        expect(rules).to.have.lengthOf(1);
        expect(rules[0].style.outline).to.equal('none');

        // The indicator lives on the option being navigated instead — this one
        // is a plain class, so it is deterministic.
        expect(getComputedStyle(highlighted()).outlineStyle).to.equal('solid');
    });

    it('curves the last option so its ring follows the popover corner', async () => {
        // The popover clips to an 8px radius less its 1px border; a square
        // outline on the last row got cut by that corner.
        card = await renderCard(QS);
        trigger().click();
        await card.updateComplete;
        const opts = [
            ...card.shadowRoot.querySelectorAll('.license-select-option'),
        ];
        const cs = getComputedStyle(opts[opts.length - 1]);
        expect(cs.borderBottomLeftRadius).to.equal('7px');
        expect(cs.borderBottomRightRadius).to.equal('7px');
        // rows above the corner stay square
        expect(getComputedStyle(opts[0]).borderBottomLeftRadius).to.equal(
            '0px',
        );
    });

    it('exposes the trigger as a combobox in the tab order', async () => {
        card = await renderCard(QS);
        expect(trigger().getAttribute('role')).to.equal('combobox');
        expect(trigger().getAttribute('tabindex')).to.equal('0');
        expect(trigger().getAttribute('aria-controls')).to.equal(
            'license-popover',
        );
        // role=combobox is name-from-author, so inner text does not supply an
        // accessible name — it must come from aria-labelledby.
        const labelledby = trigger().getAttribute('aria-labelledby');
        expect(labelledby).to.equal('license-select-label');
        expect(
            card.shadowRoot.getElementById(labelledby)?.textContent.trim(),
        ).to.not.equal('');
    });

    it('opens on ArrowDown and highlights the selected option', async () => {
        card = await renderCard(QS);
        const event = key(trigger(), 'ArrowDown');
        await card.updateComplete;
        expect(popoverHidden()).to.be.false;
        expect(event.defaultPrevented).to.be.true;
        // DOM focus stays on the trigger; the highlight is the selected value.
        expect(highlighted().id).to.equal('license-option-2');
        expect(trigger().getAttribute('aria-activedescendant')).to.equal(
            'license-option-2',
        );
        expect(activeDescendant().textContent.trim()).to.equal('3');
    });

    it('opens on ArrowUp and prevents the default page scroll', async () => {
        card = await renderCard(QS);
        const event = key(trigger(), 'ArrowUp');
        await card.updateComplete;
        expect(popoverHidden()).to.be.false;
        expect(event.defaultPrevented).to.be.true;
    });

    it('opens on Enter and Space', async () => {
        card = await renderCard(QS);
        key(trigger(), 'Enter');
        await card.updateComplete;
        expect(popoverHidden()).to.be.false;
        // Space closes (toggles) the open popover...
        key(trigger(), ' ');
        await card.updateComplete;
        expect(popoverHidden()).to.be.true;
        // ...and reopens from closed.
        key(trigger(), ' ');
        await card.updateComplete;
        expect(popoverHidden()).to.be.false;
    });

    it('moves the highlight with ArrowDown/ArrowUp and wraps around', async () => {
        card = await renderCard(QS);
        key(trigger(), 'ArrowDown'); // open, highlight idx 2 ("3")
        await card.updateComplete;
        key(trigger(), 'ArrowDown');
        await card.updateComplete;
        expect(highlighted().id).to.equal('license-option-3');
        key(trigger(), 'ArrowUp');
        await card.updateComplete;
        expect(highlighted().id).to.equal('license-option-2');
        // Wrap: from idx 2 up three times -> 1 -> 0 -> last (4)
        key(trigger(), 'ArrowUp');
        await card.updateComplete;
        key(trigger(), 'ArrowUp');
        await card.updateComplete;
        key(trigger(), 'ArrowUp');
        await card.updateComplete;
        expect(highlighted().id).to.equal('license-option-4');
    });

    it('Home and End jump the highlight to first and last option', async () => {
        card = await renderCard(QS);
        key(trigger(), 'ArrowDown');
        await card.updateComplete;
        key(trigger(), 'End');
        await card.updateComplete;
        expect(highlighted().id).to.equal('license-option-4');
        key(trigger(), 'Home');
        await card.updateComplete;
        expect(highlighted().id).to.equal('license-option-0');
    });

    it('keeps DOM focus on the trigger while navigating', async () => {
        card = await renderCard(QS);
        trigger().focus();
        key(trigger(), 'ArrowDown');
        await card.updateComplete;
        key(trigger(), 'ArrowDown');
        await card.updateComplete;
        expect(card.shadowRoot.activeElement).to.equal(trigger());
    });

    it('selects the highlighted option on Enter and closes', async () => {
        card = await renderCard(QS);
        key(trigger(), 'ArrowDown'); // open at "3"
        await card.updateComplete;
        key(trigger(), 'ArrowDown'); // highlight "4"
        await card.updateComplete;
        key(trigger(), 'ArrowDown'); // highlight "5"
        await card.updateComplete;
        key(trigger(), 'Enter');
        await card.updateComplete;
        expect(
            card.shadowRoot
                .querySelector('.license-select-value')
                .textContent.trim(),
        ).to.equal('5');
        expect(popoverHidden()).to.be.true;
    });

    it('routes the keyboard selection through the quantity selector', async () => {
        card = await renderCard(QS);
        const events = [];
        card.addEventListener(EVENT_MERCH_QUANTITY_SELECTOR_CHANGE, (e) =>
            events.push(e.detail),
        );
        key(trigger(), 'ArrowDown'); // open at "3"
        await card.updateComplete;
        key(trigger(), 'Enter'); // select "3"
        await card.updateComplete;
        expect(
            card.querySelector('merch-quantity-select').selectedValue,
        ).to.equal(3);
        expect(events).to.deep.include({ option: 3 });
    });

    it('closes on Escape and keeps focus on the trigger', async () => {
        card = await renderCard(QS);
        trigger().focus();
        key(trigger(), 'ArrowDown');
        await card.updateComplete;
        const event = key(trigger(), 'Escape');
        await card.updateComplete;
        expect(popoverHidden()).to.be.true;
        expect(event.defaultPrevented).to.be.true;
        expect(card.shadowRoot.activeElement).to.equal(trigger());
    });

    it('commits the highlight on Tab and lets focus advance', async () => {
        card = await renderCard(QS);
        key(trigger(), 'ArrowDown'); // open at "3"
        await card.updateComplete;
        key(trigger(), 'ArrowDown'); // highlight "4"
        await card.updateComplete;
        const event = key(trigger(), 'Tab');
        await card.updateComplete;
        expect(popoverHidden()).to.be.true;
        // Tab must NOT be prevented — focus continues to the next control.
        expect(event.defaultPrevented).to.be.false;
        expect(
            card.shadowRoot
                .querySelector('.license-select-value')
                .textContent.trim(),
        ).to.equal('4');
    });

    it('drops aria-activedescendant when closed', async () => {
        card = await renderCard(QS);
        expect(trigger().hasAttribute('aria-activedescendant')).to.be.false;
        key(trigger(), 'ArrowDown');
        await card.updateComplete;
        expect(trigger().hasAttribute('aria-activedescendant')).to.be.true;
    });

    it('header list item is hidden from assistive technology', async () => {
        card = await renderCard(QS);
        trigger().click();
        await card.updateComplete;
        const header = card.shadowRoot.querySelector(
            '.license-select-popover-header',
        );
        expect(header.getAttribute('aria-hidden')).to.equal('true');
    });
});

describe('pro license selected option contrast', () => {
    let card;
    afterEach(() => card?.remove());

    const QS =
        '<div slot="quantity-select"><merch-quantity-select title="License|Licenses" min="1" max="5" step="1" default-value="3"></merch-quantity-select></div>';

    const trigger = () =>
        card.shadowRoot.querySelector('.license-select-trigger');
    const option = (value) =>
        [...card.shadowRoot.querySelectorAll('.license-select-option')].find(
            (o) => o.textContent.trim() === value,
        );
    const styles = (value) => getComputedStyle(option(value));
    const popoverBg = () =>
        getComputedStyle(card.shadowRoot.querySelector('#license-popover'))
            .backgroundColor;

    function luminance(color) {
        const [r, g, b] = color
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map((c) => {
                const v = Number(c) / 255;
                return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    function contrast(a, b) {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    }

    async function open(theme) {
        card = await renderCard(QS);
        if (theme) {
            card.setAttribute('background-color', theme);
            await card.updateComplete;
        }
        trigger().click();
        await card.updateComplete;
    }

    async function arrowDown() {
        trigger().dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                bubbles: true,
                cancelable: true,
            }),
        );
        await card.updateComplete;
    }

    for (const theme of [null, 'dark']) {
        it(`sets the selected option apart at 3:1 (${theme ?? 'light'})`, async () => {
            await open(theme);
            const selected = styles('3');
            expect(option('3').getAttribute('aria-selected')).to.equal('true');
            expect(selected.backgroundColor).to.equal('rgb(59, 99, 251)');
            expect(selected.color).to.equal('rgb(255, 255, 255)');
            // unselected rows show the popover surface
            expect(styles('1').backgroundColor).to.equal('rgba(0, 0, 0, 0)');
            expect(
                contrast(selected.backgroundColor, popoverBg()),
            ).to.be.at.least(3);
            expect(
                contrast(selected.color, selected.backgroundColor),
            ).to.be.at.least(4.5);
        });
    }

    it('draws a white ring inside the selected row when it is highlighted', async () => {
        await open();
        const selected = styles('3');
        expect(option('3').classList.contains('highlighted')).to.be.true;
        expect(selected.outlineStyle).to.equal('solid');
        expect(selected.outlineColor).to.equal('rgb(255, 255, 255)');
        expect(selected.outlineOffset).to.equal('-4px');
        expect(
            contrast(selected.outlineColor, selected.backgroundColor),
        ).to.be.at.least(3);
    });

    // Flatten a translucent background onto the popover it sits on.
    function flatten(color) {
        const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
        if (a === 1) return color;
        const [br, bg, bb] = popoverBg()
            .match(/[\d.]+/g)
            .map(Number);
        const mix = (c, base) => Math.round(c * a + base * (1 - a));
        return `rgb(${mix(r, br)}, ${mix(g, bg)}, ${mix(b, bb)})`;
    }

    for (const theme of [null, 'dark']) {
        it(`keeps the selection blue while the highlight moves on (${theme ?? 'light'})`, async () => {
            await open(theme);
            await arrowDown();
            const next = styles('4');
            expect(option('4').classList.contains('selected')).to.be.false;
            expect(next.outlineColor).to.equal('rgb(20, 115, 230)');
            expect(next.outlineOffset).to.equal('-2px');
            expect(
                contrast(next.outlineColor, flatten(next.backgroundColor)),
            ).to.be.at.least(3);
            const selected = styles('3');
            expect(selected.backgroundColor).to.equal('rgb(59, 99, 251)');
            expect(selected.outlineStyle).to.equal('none');
        });
    }
});

describe('pro license label pluralization', () => {
    let card;
    afterEach(() => card?.remove());

    const QS = (title, def) =>
        `<div slot="quantity-select"><merch-quantity-select title="${title}" min="1" max="10" step="1" default-value="${def}"></merch-quantity-select></div>`;

    const labelText = () =>
        card.shadowRoot
            .querySelector('.license-select-trigger .license-select-label')
            .textContent.trim();

    async function selectQty(value) {
        card.shadowRoot.querySelector('.license-select-trigger').click();
        await card.updateComplete;
        [...card.shadowRoot.querySelectorAll('.license-select-option')]
            .find((li) => li.textContent.trim() === value)
            .click();
        await card.updateComplete;
    }

    // The title arrives as "singular|plural" — typically authored as two
    // dictionary placeholders ({{license-label}}|{{licenses-label}}) that the
    // fragment pipeline resolves per locale before hydration.
    it('picks singular at 1 and plural above from a "singular|plural" title', async () => {
        card = await renderCard(QS('License|Licenses', '2'));
        expect(labelText()).to.equal('Licenses');
        await selectQty('1');
        expect(labelText()).to.equal('License');
        await selectQty('5');
        expect(labelText()).to.equal('Licenses');
        // the "|" form never leaks into the UI
        expect(card.shadowRoot.textContent).to.not.contain('|');
    });

    it('uses the published license label when the title is empty', async () => {
        card = await renderCard(QS('', '2'), {
            placeholders: { licenseLabel: 'Lizenz|Lizenzen' },
        });
        expect(labelText()).to.equal('Lizenzen');
        await selectQty('1');
        expect(labelText()).to.equal('Lizenz');
    });

    it('prefers an authored title over the published license label', async () => {
        card = await renderCard(QS('Seat|Seats', '2'), {
            placeholders: { licenseLabel: 'Lizenz|Lizenzen' },
        });
        expect(labelText()).to.equal('Seats');
    });

    it('never derives plurals for plain-text titles (CJK-safe)', async () => {
        card = await renderCard(QS('License', '2'));
        expect(labelText()).to.equal('License');
        await selectQty('5');
        expect(labelText()).to.equal('License');
        await selectQty('1');
        expect(labelText()).to.equal('License');
    });
});

describe('pro license options from the authored selector', () => {
    let card;
    afterEach(() => card?.remove());

    const QS = (attrs) =>
        `<div slot="quantity-select"><merch-quantity-select title="License|Licenses" ${attrs}></merch-quantity-select></div>`;

    const options = () => card.variantLayout.licenseOptions;

    it('renders no selector for a negative step instead of hanging', async () => {
        // A negative step counts away from max forever — reading this getter
        // used to hang the browser. The real selector stops below step 1 too.
        card = await renderCard(QS('min="1" max="5" step="-1"'));
        expect(options()).to.be.null;
        expect(card.variantLayout.hasLicenseSelector).to.be.false;
        expect(card.shadowRoot.querySelector('.license-select-trigger')).to.be
            .null;
    });

    it('falls back to a step of 1 when the step is absent or unusable', async () => {
        card = await renderCard(QS('min="1" max="3"'));
        expect(options(), 'absent').to.deep.equal(['1', '2', '3']);
        card.remove();
        card = await renderCard(QS('min="1" max="3" step="0"'));
        expect(options(), 'zero').to.deep.equal(['1', '2', '3']);
        card.remove();
        card = await renderCard(QS('min="1" max="3" step="abc"'));
        expect(options(), 'unparseable').to.deep.equal(['1', '2', '3']);
    });

    it('walks min to max on the authored step', async () => {
        card = await renderCard(QS('min="2" max="8" step="3"'));
        expect(options()).to.deep.equal(['2', '5', '8']);
    });

    it('has no options without a usable range', async () => {
        card = await renderCard(QS('min="5" max="2" step="1"'));
        expect(options()).to.be.null;
    });
});

describe('pro resize handling', () => {
    let card;
    // Real animation frames are throttled for backgrounded test pages, so the
    // frames are stubbed and flushed by hand to keep these deterministic.
    let frames;
    let rafStub;
    let cafStub;

    beforeEach(() => {
        frames = [];
        rafStub = sinon
            .stub(window, 'requestAnimationFrame')
            .callsFake((callback) => frames.push(callback));
        cafStub = sinon
            .stub(window, 'cancelAnimationFrame')
            .callsFake((id) => (frames[id - 1] = null));
    });

    afterEach(() => {
        rafStub.restore();
        cafStub.restore();
        card?.remove();
    });

    const flushFrames = () => frames.splice(0).forEach((cb) => cb?.());

    // syncHeights now awaits document.fonts (which settle on a macrotask) before
    // the double rAF, so deterministic driving needs real macrotask yields
    // between frame flushes, not just microtask drains.
    const flushUntilCalled = async (spy) => {
        for (let i = 0; i < 30 && !spy.called; i += 1) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            flushFrames();
        }
    };

    it('observes the card on connect and re-syncs on reflow', async () => {
        const observers = [];
        const RealObserver = window.ResizeObserver;
        class FakeObserver {
            constructor(callback) {
                this.callback = callback;
                observers.push(this);
            }
            observe() {}
            disconnect() {
                this.disconnected = true;
            }
        }
        window.ResizeObserver = FakeObserver;
        try {
            card = await renderCard('<div slot="body-xs">desc</div>');
            const layout = card.variantLayout;
            const resync = sinon.stub(layout, 'resyncOnReflow');
            // The surviving layout (card.variantLayout) owns the last observer.
            const obs = observers[observers.length - 1];
            expect(obs, 'observes on connect').to.exist;
            obs.callback([]);
            expect(resync.calledOnce, 'a reflow re-runs the sync').to.be.true;
        } finally {
            window.ResizeObserver = RealObserver;
        }
    });

    it('re-syncs on a real reflow but dedupes unchanged geometry', async () => {
        // resyncOnReflow keys on width:descriptionHeight so a genuine reflow
        // (mount at 0 → width, or a font swap changing the description height)
        // re-syncs, while publishing the min-height (a top-card height change)
        // leaves the key unchanged and can't loop the observer.
        const rect = { width: 0, top: 0, height: 0 };
        let descHeight = 18;
        const desc = { getBoundingClientRect: () => ({ height: descHeight }) };
        const layout = new Pro({
            getBoundingClientRect: () => rect,
            querySelector: (sel) => (sel.includes('body-xs') ? desc : null),
        });
        const sync = sinon.stub(layout, 'syncHeights').resolves();

        layout.resyncOnReflow();
        expect(sync.called, 'no sync while width 0').to.be.false;

        rect.width = 300;
        layout.resyncOnReflow();
        expect(sync.calledOnce, 'syncs when width becomes real').to.be.true;

        layout.resyncOnReflow();
        expect(sync.calledOnce, 'deduped on unchanged geometry').to.be.true;

        descHeight = 36;
        layout.resyncOnReflow();
        expect(sync.calledTwice, 're-syncs when the description reflows').to.be
            .true;
    });

    // Reports a border-box size the way a ResizeObserver entry does.
    const entry = (target, width, height) => ({
        target,
        borderBoxSize: [{ inlineSize: width, blockSize: height }],
    });

    const installFakeObserver = () => {
        const observers = [];
        const RealObserver = window.ResizeObserver;
        class FakeObserver {
            observed = [];
            unobserved = [];
            constructor(callback) {
                this.callback = callback;
                observers.push(this);
            }
            observe(target, options) {
                this.observed.push({ target, options });
            }
            unobserve(target) {
                this.unobserved.push(target);
            }
            disconnect() {
                this.disconnected = true;
            }
        }
        window.ResizeObserver = FakeObserver;
        return {
            observers,
            restore: () => (window.ResizeObserver = RealObserver),
        };
    };

    it('keys on the sizes the observer reports instead of measuring the card and description', () => {
        const { observers, restore } = installFakeObserver();
        try {
            const measured = sinon.spy(() => ({ width: 1, height: 1 }));
            const desc = { getBoundingClientRect: measured };
            const card = {
                addEventListener: () => {},
                getBoundingClientRect: measured,
                querySelector: (sel) => (sel.includes('body-xs') ? desc : null),
            };
            const layout = new Pro(card);
            card.variantLayout = layout;
            const sync = sinon.stub(layout, 'syncHeights').resolves();
            layout.connectedCallbackHook();
            const obs = observers[0];
            expect(
                obs.observed.map(({ target }) => target),
                'observes the card and the description',
            ).to.deep.equal([card, desc]);
            expect(
                obs.observed.every(
                    ({ options }) => options.box === 'border-box',
                ),
                'observes the border box, which getBoundingClientRect reports',
            ).to.be.true;

            obs.callback([entry(card, 300, 400), entry(desc, 300, 54)]);
            expect(sync.calledOnce, 'syncs on the first report').to.be.true;

            // The card has no new entry: its last reported width still counts.
            obs.callback([entry(desc, 300, 72)]);
            expect(sync.calledTwice, 'a description reflow re-syncs').to.be
                .true;

            obs.callback([entry(card, 300, 460)]);
            expect(sync.calledTwice, 'a card height change is not a reflow').to
                .be.true;

            obs.callback([entry(card, 0, 0), entry(desc, 0, 0)]);
            expect(sync.calledTwice, 'a hidden card is skipped').to.be.true;
            expect(measured.called, 'no geometry read for either').to.be.false;
        } finally {
            restore();
        }
    });

    it('asks for a fresh report on a price resolution instead of measuring', async () => {
        const { observers, restore } = installFakeObserver();
        try {
            card = await renderCard('<div slot="body-xs">desc</div>');
            const layout = card.variantLayout;
            const resync = sinon.stub(layout, 'resyncOnReflow');
            const obs = observers[observers.length - 1];
            const measure = sinon.spy(
                Element.prototype,
                'getBoundingClientRect',
            );
            try {
                card.querySelector('[slot="body-xs"]').dispatchEvent(
                    new CustomEvent(EVENT_TYPE_RESOLVED, {
                        bubbles: true,
                        composed: true,
                    }),
                );
                expect(measure.called, 'nothing is measured mid-task').to.be
                    .false;
            } finally {
                measure.restore();
            }
            expect(resync.called, 'the check waits for the frame').to.be.false;
            expect(obs.unobserved, 'drops the card observation').to.deep.equal([
                card,
            ]);
            const rearmed = obs.observed.at(-1);
            expect(rearmed.target, 'observes the card again').to.equal(card);
            expect(rearmed.options.box).to.equal('border-box');

            obs.callback([entry(card, 300, 400)]);
            expect(resync.calledOnce, 'the report runs the check').to.be.true;
        } finally {
            restore();
        }
    });

    it('leaves measuring to the layout the card keeps', async () => {
        // merch-card builds a layout before its first render and another in
        // firstUpdated; the first one still holds an observer and a listener.
        const { observers, restore } = installFakeObserver();
        try {
            card = await renderCard('<div slot="body-xs">desc</div>');
            const layout = card.variantLayout;
            const resync = sinon.stub(layout, 'resyncOnReflow');
            const obs = observers[observers.length - 1];
            card.variantLayout = {};
            obs.callback([entry(card, 300, 400)]);
            layout.requestReflowCheck();
            card.variantLayout = layout;
            expect(resync.called, 'a replaced layout does not measure').to.be
                .false;
            expect(obs.unobserved, 'nor re-arms').to.be.empty;
        } finally {
            restore();
        }
    });

    it('does not observe again once the layout is disconnected', async () => {
        const { observers, restore } = installFakeObserver();
        try {
            card = await renderCard('<div slot="body-xs">desc</div>');
            const layout = card.variantLayout;
            const obs = observers[observers.length - 1];
            const observed = obs.observed.length;
            card.remove();
            expect(obs.disconnected, 'observer cleaned up').to.be.true;
            layout.requestReflowCheck();
            expect(
                obs.observed.length,
                'a late resolution is ignored',
            ).to.equal(observed);
        } finally {
            restore();
        }
    });

    it('disconnects its resize observer when the card is removed', async () => {
        // A card torn down while still collapsed must clean up its observer.
        const observers = [];
        const RealObserver = window.ResizeObserver;
        class FakeObserver {
            constructor(callback) {
                this.callback = callback;
                observers.push(this);
            }
            observe() {}
            disconnect() {
                this.disconnected = true;
            }
        }
        window.ResizeObserver = FakeObserver;
        try {
            card = await renderCard('<h3 slot="heading-xs">Title</h3>');
            // connectedCallbackHook observes the card on connect.
            expect(observers.length, 'observes on connect').to.be.greaterThan(
                0,
            );

            card.remove();
            expect(
                observers.some((o) => o.disconnected),
                'observer cleaned up on remove',
            ).to.be.true;
        } finally {
            window.ResizeObserver = RealObserver;
        }
    });

    it('waits for the web fonts to settle before measuring the row', async () => {
        // The .top-card height is driven by the heading/description, which
        // reflow when the Adobe Clean fonts swap in; measuring before the swap
        // publishes a stale row max. syncHeights must defer until
        // document.fonts.ready + a frame, matching full-pricing-express.
        // Isolated instance so a render-triggered sync can't pollute the count.
        const layout = Object.create(Pro.prototype);
        layout.card = {
            getBoundingClientRect: () => ({ width: 300, top: 0, height: 400 }),
            querySelector: () => null,
            variant: 'pro',
        };
        // getContainer is the first thing touched once measuring begins.
        const getContainer = sinon.stub(layout, 'getContainer').returns(null);

        const done = layout.syncHeights();
        // Regression: the old code measured right here, before the font swap.
        expect(getContainer.called, 'must not measure before fonts settle').to
            .be.false;

        await flushUntilCalled(getContainer);
        await done;
        expect(getContainer.calledOnce, 'measures once fonts settle').to.be
            .true;
    });

    it('groups rows by offsetTop, immune to the entrance animation transform', async () => {
        // The tab-switch entrance animation translateY-staggers the cards, so
        // their painted tops (getBoundingClientRect) drift apart while offsetTop
        // holds still. Grouping by offsetTop keeps same-row cards together —
        // grouping on the drifted top would split the row and publish a wrong
        // per-card height (the flicker).
        const prop = '--consonant-merch-card-pro-top-card-height';
        const makeCard = (offsetTop, topCardHeight) => {
            const topCard = { __h: topCardHeight };
            const styles = {};
            const card = {
                offsetTop,
                variant: 'pro',
                getBoundingClientRect: () => ({ width: 300 }),
                // no strikethrough authored, so no reserve is published
                querySelector: () => null,
                querySelectorAll: () => [],
                removeAttribute: () => {},
                toggleAttribute: () => {},
                shadowRoot: { querySelector: () => topCard },
                style: {
                    setProperty: (k, v) => (styles[k] = v),
                    removeProperty: (k) => delete styles[k],
                    getPropertyValue: (k) => styles[k] ?? '',
                },
                __styles: styles,
            };
            card.variantLayout = { card };
            return card;
        };
        // Row A (offsetTop 0): 200 & 260 → max 260. Row B (offsetTop 500): a
        // lone card keeps its natural height (no var published).
        const a1 = makeCard(0, 200);
        const a2 = makeCard(0, 260);
        const b1 = makeCard(500, 180);
        const cards = [a1, a2, b1];

        const layout = Object.create(Pro.prototype);
        layout.card = a1;
        sinon.stub(layout, 'waitForContentFonts').resolves();
        sinon
            .stub(layout, 'getContainer')
            .returns({ querySelectorAll: () => cards });
        const gcs = sinon
            .stub(window, 'getComputedStyle')
            .callsFake((el) =>
                el && '__h' in el ? { height: `${el.__h}px` } : { height: '' },
            );
        // syncHeights only lines rows up at >=768px; pin it so the test doesn't
        // depend on the test runner's window width.
        const mm = sinon.stub(window, 'matchMedia').returns({ matches: true });
        try {
            const done = layout.syncHeights();
            await flushUntilCalled({
                get called() {
                    return a1.__styles[prop] !== undefined;
                },
            });
            await done;
            expect(
                a1.__styles[prop],
                'shorter card pulled to row max',
            ).to.equal('260px');
            expect(a2.__styles[prop], 'tallest card sets the row max').to.equal(
                '260px',
            );
            expect(
                b1.__styles[prop],
                'lone card on its own row keeps natural height',
            ).to.be.undefined;
        } finally {
            gcs.restore();
            mm.restore();
        }
    });

    it('clears the synced heights below the sync breakpoint', async () => {
        // The caller gates on 768px but the ResizeObserver doesn't, and a stale
        // desktop reserve leaves a gap above the price on a stacked card.
        const styles = {
            '--consonant-merch-card-pro-top-card-height': '260px',
            '--consonant-merch-card-pro-name-description-height': '120px',
            '--consonant-merch-card-pro-strike-reserve': '18px',
        };
        const card = {
            offsetTop: 0,
            variant: 'pro',
            getBoundingClientRect: () => ({ width: 300 }),
            querySelector: () => null,
            removeAttribute: () => {},
            shadowRoot: { querySelector: () => null },
            style: {
                setProperty: (k, v) => (styles[k] = v),
                removeProperty: (k) => delete styles[k],
                getPropertyValue: (k) => styles[k] ?? '',
            },
        };
        card.variantLayout = { card };

        const layout = Object.create(Pro.prototype);
        layout.card = card;
        sinon.stub(layout, 'waitForContentFonts').resolves();
        sinon
            .stub(layout, 'getContainer')
            .returns({ querySelectorAll: () => [card] });
        const mm = sinon.stub(window, 'matchMedia').returns({ matches: false });
        try {
            const done = layout.syncHeights();
            await flushUntilCalled({
                get called() {
                    return Object.keys(styles).length === 0;
                },
            });
            await done;
            expect(Object.keys(styles)).to.deep.equal([]);
        } finally {
            mm.restore();
        }
    });

    // Fake card for syncHeights: it only reads offsetTop, the width, the struck
    // price and the bands, so that's all we need to stand in.
    const makeSyncCard = ({
        offsetTop = 0,
        topCardHeight = 300,
        strikeHeight = null,
        // A strikethrough that exists but has not been laid out yet, so
        // getComputedStyle reports no usable height.
        strikeUnmeasured = false,
        nameDescHeight = null,
    } = {}) => {
        const topCard = { __h: topCardHeight };
        const strike = strikeUnmeasured
            ? {}
            : strikeHeight == null
              ? null
              : { __h: strikeHeight };
        const nameDesc =
            nameDescHeight == null ? null : { __h: nameDescHeight };
        const styles = {};
        const card = {
            offsetTop,
            variant: 'pro',
            getBoundingClientRect: () => ({ width: 300 }),
            querySelector: (selector) =>
                selector.includes('strikethrough') ? strike : null,
            querySelectorAll: () => [],
            removeAttribute: () => {},
            toggleAttribute: () => {},
            shadowRoot: {
                querySelector: (selector) => {
                    if (selector === '.top-card') return topCard;
                    if (selector === '.name-description') return nameDesc;
                    return null;
                },
            },
            style: {
                setProperty: (key, value) => (styles[key] = value),
                removeProperty: (key) => delete styles[key],
                getPropertyValue: (key) => styles[key] ?? '',
            },
            __styles: styles,
        };
        card.variantLayout = { card };
        return card;
    };

    // Heights come from the fakes' __h, so getComputedStyle has to be taught to
    // read it; the row only lines up at >=768px, so matchMedia is pinned too.
    const stubMeasurement = () => [
        sinon
            .stub(window, 'getComputedStyle')
            .callsFake((el) =>
                el && '__h' in el ? { height: `${el.__h}px` } : { height: '' },
            ),
        sinon.stub(window, 'matchMedia').returns({ matches: true }),
    ];

    const layoutFor = (card, cards) => {
        const layout = Object.create(Pro.prototype);
        layout.card = card;
        sinon.stub(layout, 'waitForContentFonts').resolves();
        sinon
            .stub(layout, 'getContainer')
            .returns({ querySelectorAll: () => cards });
        return layout;
    };

    it('undoes a completed sync when a card opts out of height syncing', async () => {
        // heightSync going false after a sync has to remove the heights, not just
        // skip the next pass, or the card keeps a min-height it doesn't want.
        const prop = '--consonant-merch-card-pro-top-card-height';
        const optOut = makeSyncCard({ topCardHeight: 200 });
        const rowMate = makeSyncCard({ topCardHeight: 260 });
        const layout = layoutFor(optOut, [optOut, rowMate]);
        const [gcs, mm] = stubMeasurement();
        try {
            const first = layout.syncHeights();
            await flushUntilCalled({
                get called() {
                    return optOut.__styles[prop] !== undefined;
                },
            });
            await first;
            expect(
                optOut.__styles[prop],
                'the first sync published the row height',
            ).to.equal('260px');

            optOut.heightSync = false;
            await layout.syncHeights();
            expect(
                optOut.__styles[prop],
                'opting out clears what the sync published',
            ).to.be.undefined;
            expect(
                rowMate.__styles[prop],
                'the rest of the row is left alone',
            ).to.equal('260px');
        } finally {
            gcs.restore();
            mm.restore();
        }
    });

    it('reserves the tallest strikethrough in the row on cards without one', async () => {
        // Figma keeps the price at the same height across a row, so a card with
        // no struck price pads by the row's tallest one.
        const reserveProp = '--consonant-merch-card-pro-strike-reserve';
        const nameDescProp =
            '--consonant-merch-card-pro-name-description-height';
        const promo = makeSyncCard({ strikeHeight: 18, nameDescHeight: 120 });
        const plain = makeSyncCard();
        const unlaidOut = makeSyncCard({ strikeUnmeasured: true });
        const layout = layoutFor(promo, [promo, plain, unlaidOut]);
        const [gcs, mm] = stubMeasurement();
        try {
            const done = layout.syncHeights();
            await flushUntilCalled({
                get called() {
                    return plain.__styles[reserveProp] !== undefined;
                },
            });
            await done;
            expect(
                plain.__styles[reserveProp],
                'the card with no struck price reserves the full line',
            ).to.equal('18px');
            expect(
                promo.__styles[reserveProp],
                'the card setting the row max needs no reserve',
            ).to.be.undefined;
            // An unmeasured strike counts as 0 rather than NaN — arithmetic on
            // NaN would publish "NaNpx" and silently drop the reserve.
            expect(
                unlaidOut.__styles[reserveProp],
                'an unmeasured strike falls back to a full reserve',
            ).to.equal('18px');
            // The band max still comes from the one card that has the block,
            // so the row shares an offset even when a card lacks the element.
            expect(plain.__styles[nameDescProp]).to.equal('120px');
            expect(promo.__styles[nameDescProp]).to.equal('120px');
        } finally {
            gcs.restore();
            mm.restore();
        }
    });
});

describe('pro strikethrough price', () => {
    let card;
    afterEach(() => card?.remove());

    // Promo shape: WCS resolves a single price-template inline-price into a
    // struck regular price + the promo price, separated by an &nbsp;.
    const PROMO_PRICE_HTML =
        '<p slot="heading-m"><span is="inline-price" data-template="price" class="placeholder-resolved">' +
        '<span class="price price-strikethrough"><span class="price-currency-symbol">US$</span>' +
        '<span class="price-integer">49</span><span class="price-decimals-delimiter">.</span>' +
        '<span class="price-decimals">99</span><span class="price-recurrence">/MO</span></span>' +
        '&nbsp;<span class="price price-alternative"><span class="price-currency-symbol">US$</span>' +
        '<span class="price-integer">34</span><span class="price-decimals-delimiter">.</span>' +
        '<span class="price-decimals">97</span><span class="price-recurrence">/MO</span></span>' +
        '</span></p>';

    it('renders the struck regular price small, muted and above the promo price (Figma 988:14784-5)', async () => {
        card = await renderCard(PROMO_PRICE_HTML);
        const struck = card.querySelector('.price-strikethrough');
        const promo = card.querySelector('.price-alternative');

        const struckStyles = getComputedStyle(struck);
        expect(struckStyles.display).to.equal('block');
        expect(struckStyles.fontSize).to.equal('14px');
        expect(struckStyles.fontWeight).to.equal('400');
        expect(struckStyles.textDecorationLine).to.contain('line-through');
        // --consonant-merch-card-pro-text-muted-color: #000000a3
        expect(struckStyles.color).to.match(/rgba\(0, 0, 0, 0\.6/);
        // Inner spans must not fall through to the 18px/900 price rules
        const recurrence = getComputedStyle(
            struck.querySelector('.price-recurrence'),
        );
        expect(recurrence.fontSize).to.equal('14px');
        expect(recurrence.fontWeight).to.equal('400');

        // The promo price keeps the full pricing typography, unstruck
        const promoStyles = getComputedStyle(promo);
        expect(promoStyles.fontSize).to.equal('18px');
        expect(promoStyles.fontWeight).to.equal('900');
        expect(promoStyles.textDecorationLine).to.not.contain('line-through');

        // Stacked: struck price on its own line above, left-aligned with the
        // promo price (the separating &nbsp; must not indent the promo line)
        const struckBox = struck.getBoundingClientRect();
        const promoBox = promo.getBoundingClientRect();
        expect(struckBox.bottom).to.be.at.most(promoBox.top + 1);
        expect(Math.abs(struckBox.left - promoBox.left)).to.be.below(1);
    });

    it('stacks an authored strikethrough-template price above the main price', async () => {
        card = await renderCard(
            '<p slot="heading-m"><span is="inline-price" data-template="strikethrough" class="placeholder-resolved">' +
                '<span class="price price-strikethrough"><span class="price-currency-symbol">US$</span>' +
                '<span class="price-integer">49</span><span class="price-recurrence">/MO</span></span></span> ' +
                '<span is="inline-price" data-template="price" class="placeholder-resolved">' +
                '<span class="price"><span class="price-currency-symbol">US$</span>' +
                '<span class="price-integer">34</span><span class="price-recurrence">/MO</span></span></span></p>',
        );
        const struckWrapper = card.querySelector(
            '[data-template="strikethrough"]',
        );
        expect(getComputedStyle(struckWrapper).display).to.equal('block');
        const struckBox = struckWrapper.getBoundingClientRect();
        const mainBox = card
            .querySelector('[data-template="price"]')
            .getBoundingClientRect();
        expect(struckBox.bottom).to.be.at.most(mainBox.top + 1);
    });
});

describe('pro add-on theming', () => {
    let card;
    afterEach(() => card?.remove());

    it('renders the bordered add-on wrapper around the slotted merch-addon', async () => {
        card = await renderCard(
            '<merch-addon slot="addon"><p>Add AI</p></merch-addon>',
        );
        const wrapper = card.shadowRoot.querySelector('.add-on');
        expect(wrapper).to.exist;
        const styles = getComputedStyle(wrapper);
        // Gradient border (Figma 1098:33812): the 1px border is transparent and
        // the purple→red AI gradient is painted on border-box behind a white
        // padding-box fill. #8d88f2 === rgb(141, 136, 242), #eb1000 === rgb(235, 16, 0).
        expect(styles.borderTopColor).to.equal('rgba(0, 0, 0, 0)');
        expect(styles.backgroundImage).to.contain('rgb(141, 136, 242)');
        expect(styles.backgroundImage).to.contain('rgb(235, 16, 0)');
    });

    it('holds the checkbox at 20px against a label that overruns the row', async () => {
        // merch-addon's flex layout lets the box shrink, so a long label squeezed
        // it to a sliver. Pro re-lays the host out on two grid tracks.
        card = await renderCard(
            '<merch-addon slot="addon" custom-checkbox plan-type="ABM">' +
                '<p data-plan-type="ABM">Add Acrobat AI Assistant to your plan for US$4.99/mo</p>' +
                '</merch-addon>',
        );
        const addon = card.querySelector('merch-addon');
        addon.style.width = '160px';
        const box = addon.shadowRoot.querySelector('#custom-checkbox');
        expect(getComputedStyle(addon).display).to.equal('grid');
        expect(box.getBoundingClientRect().width).to.equal(20);
    });

    // merch-addon skips its label styling once the paragraph has a
    // data-plan-type, so pro styles it directly.
    ['<p>Add AI</p>', '<p data-plan-type="ABM">Add AI</p>'].forEach((copy) => {
        it(`sets the add-on label to 14/18/700 for ${copy}`, async () => {
            card = await renderCard(
                `<merch-addon slot="addon" plan-type="ABM">${copy}</merch-addon>`,
            );
            const cs = getComputedStyle(card.querySelector('merch-addon p'));
            expect(cs.fontSize).to.equal('14px');
            expect(cs.lineHeight).to.equal('18px');
            expect(cs.fontWeight).to.equal('700');
        });
    });

    it('keeps the plan-type paragraphs switching on display', async () => {
        // The rule above must not touch display, or every plan type shows.
        card = await renderCard(
            '<merch-addon slot="addon" plan-type="ABM">' +
                '<p id="abm" data-plan-type="ABM">Annual</p>' +
                '<p id="puf" data-plan-type="PUF">Prepaid</p>' +
                '</merch-addon>',
        );
        expect(getComputedStyle(card.querySelector('#abm')).display).to.equal(
            'block',
        );
        expect(getComputedStyle(card.querySelector('#puf')).display).to.equal(
            'none',
        );
    });
});

describe('pro quantity selector repricing', () => {
    // Price lives in slot="heading-m" for pro (see PRO_AEM_FRAGMENT_MAPPING).
    const PRICE =
        '<p slot="heading-m"><span is="inline-price" data-wcs-osi="abc" data-template="price"></span></p>';
    const QS =
        '<div slot="quantity-select"><merch-quantity-select title="License" min="1" max="10" step="1"></merch-quantity-select></div>';
    let card;
    afterEach(() => {
        card?.remove();
        card = undefined;
    });

    it('pushes the selected quantity onto the main price on a selector change', async () => {
        card = await renderCard(PRICE + QS);
        const variantLayout = card.variantLayout;
        expect(variantLayout.updatePriceQuantity).to.be.a('function');
        const mainPrice = variantLayout.mainPrice;
        expect(mainPrice, 'price must resolve in slot heading-m').to.exist;

        card.dispatchEvent(
            new CustomEvent(EVENT_MERCH_QUANTITY_SELECTOR_CHANGE, {
                detail: { option: '7' },
                bubbles: true,
            }),
        );

        expect(mainPrice.dataset.quantity).to.equal('7');
    });

    it('leaves the price untouched without a main price or a usable option', () => {
        const layout = Object.create(Pro.prototype);
        // No main price → no-op, no throw.
        layout.card = { querySelector: () => null };
        expect(() =>
            layout.updatePriceQuantity({ detail: { option: 5 } }),
        ).to.not.throw();
        // Main price present but empty/absent detail → quantity stays unset.
        const price = { dataset: {} };
        layout.card = { querySelector: () => price };
        layout.updatePriceQuantity({ detail: null });
        layout.updatePriceQuantity({});
        layout.updatePriceQuantity({ detail: {} });
        expect(price.dataset.quantity).to.be.undefined;
    });
});

describe('pro CTAs', () => {
    // Background test pages never fire animation frames, which syncHeights awaits.
    let raf;
    beforeEach(() => {
        raf = sinon
            .stub(window, 'requestAnimationFrame')
            .callsFake((cb) => setTimeout(cb, 0));
    });
    afterEach(() => raf.restore());

    const footer = (...labels) =>
        `<div slot="footer">${labels
            .map((l, i) => `<a href="#"${i ? ' class="outline"' : ''}>${l}</a>`)
            .join('')}</div>`;

    const renderRow = async (footers, column) => {
        const wrap = document.createElement('div');
        wrap.style.cssText = `display:grid;grid-template-columns:repeat(${footers.length},${column});gap:8px;`;
        document.body.appendChild(wrap);
        const cards = [];
        for (const html of footers) {
            const card = document.createElement('merch-card');
            card.setAttribute('variant', 'pro');
            card.innerHTML = html;
            wrap.appendChild(card);
            cards.push(card);
        }
        await Promise.all(cards.map((c) => c.updateComplete));
        return { wrap, cards };
    };

    const rects = (card) =>
        [...card.querySelectorAll('[slot="footer"] a')].map((el) =>
            el.getBoundingClientRect(),
        );

    it('share a row while both labels fit on one line', async () => {
        const { wrap, cards } = await renderRow(
            [footer('Free trial', 'Buy now')],
            '340px',
        );
        try {
            const [a, b] = rects(cards[0]);
            expect(b.top).to.equal(a.top);
            expect(a.height).to.equal(40);
        } finally {
            wrap.remove();
        }
    });

    it('stack, full width, when a label outgrows its half', async () => {
        const { wrap, cards } = await renderRow(
            [footer('Starta gratis provperiod nu', 'Köp nu')],
            '340px',
        );
        try {
            const [a, b] = rects(cards[0]);
            expect(b.top).to.be.at.least(a.bottom);
            expect(b.width).to.equal(a.width);
            expect(a.height).to.equal(40);
        } finally {
            wrap.remove();
        }
    });

    it('ignore a hidden CTA when checking for wrapping', async () => {
        const { wrap, cards } = await renderRow(
            [
                '<div slot="footer"><a href="#" style="display:none">Trial</a><a href="#">Buy now</a></div>',
                footer('Buy', 'Try'),
            ],
            '340px',
        );
        const mm = sinon.stub(window, 'matchMedia').returns({ matches: true });
        try {
            await cards[0].variantLayout.syncHeights();
            cards.forEach(
                (card) => expect(card.hasAttribute('stacked')).to.be.false,
            );
        } finally {
            mm.restore();
            wrap.remove();
        }
    });

    it('do not stack the row for a lone CTA with a long label', async () => {
        const { wrap, cards } = await renderRow(
            [
                '<div slot="footer"><a href="#">Starta gratis provperiod nu och köp senare</a></div>',
                footer('Buy', 'Try'),
            ],
            '340px',
        );
        const mm = sinon.stub(window, 'matchMedia').returns({ matches: true });
        try {
            await cards[0].variantLayout.syncHeights();
            cards.forEach(
                (card) => expect(card.hasAttribute('stacked')).to.be.false,
            );
        } finally {
            mm.restore();
            wrap.remove();
        }
    });

    it('stack every card in a row when one card must', async () => {
        const { wrap, cards } = await renderRow(
            [
                footer('Buy', 'Try'),
                footer('Starta gratis provperiod nu', 'Köp nu'),
            ],
            '340px',
        );
        const mm = sinon.stub(window, 'matchMedia').returns({ matches: true });
        try {
            await cards[0].variantLayout.syncHeights();
            cards.forEach((card) => {
                expect(card.hasAttribute('stacked')).to.be.true;
                const [a, b] = rects(card);
                expect(b.top).to.be.at.least(a.bottom);
            });
        } finally {
            mm.restore();
            wrap.remove();
        }
    });

    it('drop the row stacking when the layout narrows', async () => {
        const { wrap, cards } = await renderRow(
            [
                footer('Buy', 'Try'),
                footer('Starta gratis provperiod nu', 'Köp nu'),
            ],
            '340px',
        );
        const mm = sinon.stub(window, 'matchMedia').returns({ matches: true });
        try {
            await cards[0].variantLayout.syncHeights();
            expect(cards[0].hasAttribute('stacked')).to.be.true;
            mm.returns({ matches: false });
            await cards[0].variantLayout.syncHeights();
            cards.forEach(
                (card) => expect(card.hasAttribute('stacked')).to.be.false,
            );
        } finally {
            mm.restore();
            wrap.remove();
        }
    });
});

describe('pro plan-type tooltip on mobile', () => {
    const initialViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
    };
    const TOOLTIP =
        'A long explanation of the early termination fee that must wrap inside the bubble';
    const openStyle = document.createElement('style');
    let card;

    before(() => {
        // Computed pseudo-element geometry only resolves while it is shown.
        openStyle.textContent =
            'merch-card .price-plan-type .icon-button::before, merch-card .price-plan-type .icon-button::after { display: block !important; }';
        document.head.appendChild(openStyle);
    });

    after(() => openStyle.remove());

    const fixture = (align) =>
        `<div slot="heading-m" style="text-align:${align}"><span class="price-plan-type"><span class="icon-button" data-tooltip="${TOOLTIP}" style="display:inline-block;width:16px;height:16px;position:relative"></span></span></div>`;

    afterEach(async () => {
        card?.remove();
        await setViewport(initialViewport);
    });

    const bubble = (icon) => {
        const iconRect = icon.getBoundingClientRect();
        const style = getComputedStyle(icon, '::before');
        const width = parseFloat(style.width);
        const left = iconRect.left + parseFloat(style.left) - 0; // icon is the containing block
        return { iconRect, style, width, left };
    };

    ['right', 'left'].forEach((align) => {
        it(`keeps the bubble above the icon and on screen with the icon near the ${align} edge`, async () => {
            await setViewport({ width: 390, height: 844 });
            card = await renderCard(fixture(align));
            card.style.width = '100%';
            const icon = card.querySelector('.price-plan-type .icon-button');
            icon.dispatchEvent(new Event('pointerover', { bubbles: true }));
            const { iconRect, style, width, left } = bubble(icon);
            expect(left).to.be.at.least(0);
            expect(left + width).to.be.at.most(window.innerWidth);
            expect(parseFloat(style.bottom)).to.be.greaterThan(0);
            expect(iconRect.height).to.be.greaterThan(0);
        });
    });

    it('draws a down-pointing arrow centered on the icon', async () => {
        await setViewport({ width: 390, height: 844 });
        card = await renderCard(fixture('left'));
        const icon = card.querySelector('.price-plan-type .icon-button');
        const after = getComputedStyle(icon, '::after');
        expect(after.borderTopColor).to.equal('rgb(4, 105, 227)');
        expect(parseFloat(after.left)).to.equal(
            icon.getBoundingClientRect().width / 2,
        );
    });

    it('keeps the sideways bubble on desktop and sets no shift', async () => {
        await setViewport({ width: 1280, height: 900 });
        card = await renderCard(fixture('left'));
        const icon = card.querySelector('.price-plan-type .icon-button');
        icon.dispatchEvent(new Event('pointerover', { bubbles: true }));
        expect(getComputedStyle(icon, '::before').left).to.equal(
            `${icon.getBoundingClientRect().width}px`,
        );
        expect(
            icon.style.getPropertyValue('--merch-card-tooltip-shift'),
        ).to.equal('');
    });

    it('does not shift tooltips on non-pro cards', async () => {
        await setViewport({ width: 390, height: 844 });
        card = await renderCard(fixture('right'));
        card.setAttribute('variant', 'plans');
        await card.updateComplete;
        const icon = card.querySelector('.price-plan-type .icon-button');
        icon.dispatchEvent(new Event('pointerover', { bubbles: true }));
        expect(
            icon.style.getPropertyValue('--merch-card-tooltip-shift'),
        ).to.equal('');
    });

    it('does not clip the bubble at the card edge', async () => {
        await setViewport({ width: 390, height: 844 });
        card = await renderCard(fixture('left'));
        expect(getComputedStyle(card).overflow).to.equal('visible');
    });
});
