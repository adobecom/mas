// @ts-nocheck
import { runTests } from '@web/test-runner-mocha';
import { expect } from '@esm-bundle/chai';

import { mockLana } from './mocks/lana.js';
import { mockFetch } from './mocks/fetch.js';

import { setViewport } from '@web/test-runner-commands';
import { delay } from './utils.js';
import { mockIms } from './mocks/ims.js';
import { withWcs } from './mocks/wcs.js';
import { getService } from '../src/utilities.js';

const skipTests = sessionStorage.getItem('skipTests');

runTests(async () => {
    mockIms();
    mockLana();
    await mockFetch(withWcs);
    await import('../src/mas.js');
    describe('merch-card web component', () => {
        it('should exist in the HTML document', async () => {
            expect(document.querySelector('merch-card')).to.exist;
        });
        it('should exist segment card in HTML document', async () => {
            expect(document.querySelector('merch-card[variant="segment"]')).to
                .exist;
        });
        it('should exist a plans card in HTML document', async () => {
            expect(document.querySelector('merch-card[variant="plans"]')).to
                .exist;
        });
        it('should exist an image card in HTML document', async () => {
            expect(document.querySelector('merch-card[variant="image"]')).to
                .exist;
        });
        it('should exist an inline heading card in HTML document', async () => {
            expect(
                document.querySelector('merch-card[variant="inline-heading"]'),
            ).to.exist;
        });
        it('should exist an inline heading card in HTML document with CTA button', async () => {
            expect(
                document.querySelector(
                    'merch-card[variant="inline-heading"] div[slot="footer"] a.con-button.blue',
                ),
            ).to.exist;
        });
        it('should have stock trial checkbox', async () => {
            const plansCard = document.querySelector(
                'merch-card[variant="plans"]',
            );
            const stockCheckbox =
                plansCard.shadowRoot.getElementById('stock-checkbox');
            expect(stockCheckbox).to.exist;
            expect(plansCard.price.dataset.wcsOsi).to.equal('m2m');
            expect(plansCard.checkoutLinks[0].dataset.wcsOsi).to.equal('m2m');
            stockCheckbox.querySelector('input').click();
            await delay(100);
            expect(plansCard.checkoutLinks[0].dataset.wcsOsi).to.equal(
                'm2m,stock-m2m',
            );
        });

        it('should have and interact with quantity-selector', async () => {
            const plansCard = document.querySelector('merch-card[type="q-ty"]');
            const quantitySelect = plansCard.querySelector(
                'merch-quantity-select',
            );
            expect(quantitySelect).to.exist;
            await quantitySelect.updateComplete;
            const inputField =
                quantitySelect.shadowRoot.querySelector('.text-field-input');
            inputField.value = '3';
            const event = new KeyboardEvent('keyup', {
                key: '3',
                bubbles: true,
            });
            event.composedPath = () => [quantitySelect];
            inputField.dispatchEvent(event);
            await delay(100);
            expect(quantitySelect.selectedValue).to.equal(1);
            const button = plansCard.querySelector('.con-button');
            expect(button.getAttribute('data-quantity')).to.equal('1');
        });
    });

    describe('promotion project promo code bypass', () => {
        let card, priceEl, originalCompatVersion, originalContextCode;

        beforeEach(() => {
            card = document.querySelector('merch-card[variant="plans"]');
            priceEl = card.price;
            originalCompatVersion = card.compatVersion;
            originalContextCode = card.contextPromotionCode;
        });

        afterEach(() => {
            card.compatVersion = originalCompatVersion;
            card.contextPromotionCode = originalContextCode;
            card.removeAttribute('data-promotion-project');
        });

        it('forwards contextPromotionCode when data-promotion-project is set, even without compatVersion', () => {
            card.compatVersion = undefined;
            card.contextPromotionCode = 'TESTPROMO';
            card.setAttribute('data-promotion-project', 'TestProject');
            const options = getService().collectPriceOptions({}, priceEl);
            expect(options.promotionCode).to.equal('TESTPROMO');
        });

        it('does not forward contextPromotionCode without compatVersion nor a promotion project', () => {
            card.compatVersion = undefined;
            card.contextPromotionCode = 'TESTPROMO';
            const options = getService().collectPriceOptions({}, priceEl);
            expect(options.promotionCode).to.not.equal('TESTPROMO');
        });
    });

    it('should return title for segment card', async () => {
        const title = document.querySelector(
            'merch-card[variant="segment"]',
        ).title;
        expect(title).to.equal('Individuals');
    });

    it('should have custom border color for segment card', async () => {
        const segmentCard = document.querySelector(
            'merch-card[variant="segment"].custom-border-color',
        );
        const borderColor = segmentCard.getAttribute('border-color');
        expect(borderColor).to.exist;
        expect(borderColor).to.not.equal('');
    });

    describe('variant stylesheet handling', () => {
        it('should apply variant stylesheet to shadowRoot.adoptedStyleSheets', async () => {
            const plansCard = document.querySelector(
                'merch-card[variant="plans"]',
            );
            expect(plansCard.shadowRoot.adoptedStyleSheets).to.be.an('array');
            expect(
                plansCard.shadowRoot.adoptedStyleSheets.length,
            ).to.be.greaterThan(0);
        });

        it('should cache stylesheet for same variant cards', async () => {
            const plansCards = document.querySelectorAll(
                'merch-card[variant="plans"]',
            );
            expect(plansCards.length).to.be.greaterThan(1);
            const sheets1 = plansCards[0].shadowRoot.adoptedStyleSheets;
            const sheets2 = plansCards[1].shadowRoot.adoptedStyleSheets;
            const variantSheet1 = sheets1[sheets1.length - 1];
            const variantSheet2 = sheets2[sheets2.length - 1];
            expect(variantSheet1).to.equal(variantSheet2);
        });

        it('should not have duplicate stylesheets in adoptedStyleSheets', async () => {
            const plansCard = document.querySelector(
                'merch-card[variant="plans"]',
            );
            const sheets = plansCard.shadowRoot.adoptedStyleSheets;
            const uniqueSheets = new Set(sheets);
            expect(sheets.length).to.equal(uniqueSheets.size);
        });

        it('should have different stylesheets for different variants', async () => {
            const plansCard = document.querySelector(
                'merch-card[variant="plans"]',
            );
            const segmentCard = document.querySelector(
                'merch-card[variant="segment"]',
            );
            const plansSheets = plansCard.shadowRoot.adoptedStyleSheets;
            const segmentSheets = segmentCard.shadowRoot.adoptedStyleSheets;
            const plansVariantSheet = plansSheets[plansSheets.length - 1];
            const segmentVariantSheet = segmentSheets[segmentSheets.length - 1];
            expect(plansVariantSheet).to.not.equal(segmentVariantSheet);
        });

        it('should have variantLayout property set on card', async () => {
            const plansCard = document.querySelector(
                'merch-card[variant="plans"]',
            );
            expect(plansCard.variantLayout).to.exist;
            expect(plansCard.variantLayout.card).to.equal(plansCard);
        });

        it('should dispplay callout info tooltip in the right position', async () => {
            const card = document.querySelector(
                'merch-card#card-width-tooltip',
            );
            Object.defineProperty(window, 'screen', {
                configurable: true,
                value: {
                    ...window.screen,
                    width: 330,
                },
            });
            const originalGetBoundingClientRect =
                card.iconButton.getBoundingClientRect.bind(card.iconButton);
            card.iconButton.getBoundingClientRect = () => ({
                ...originalGetBoundingClientRect(),
                x: 260,
            });
            card.iconButton.dispatchEvent(
                new MouseEvent('mouseenter', { bubbles: true }),
            );
            await delay(100);
            expect(card.iconButton.className).to.equal(
                'icon-button tooltip-right tooltip-visible',
            );
            card.iconButton.dispatchEvent(
                new MouseEvent('mouseleave', { bubbles: true }),
            );
            await delay(100);
            expect(card.iconButton.className).to.equal(
                'icon-button tooltip-right',
            );
            card.iconButton.getBoundingClientRect =
                originalGetBoundingClientRect;
        });

        it('should dispplay callout info tooltip in the central position', async () => {
            const card = document.querySelector(
                'merch-card#card-width-tooltip',
            );
            Object.defineProperty(window, 'screen', {
                configurable: true,
                value: {
                    ...window.screen,
                    width: 599,
                },
            });
            const originalGetBoundingClientRect =
                card.iconButton.getBoundingClientRect.bind(card.iconButton);
            card.iconButton.getBoundingClientRect = () => ({
                ...originalGetBoundingClientRect(),
                x: 200,
            });
            card.iconButton.dispatchEvent(
                new MouseEvent('mouseenter', { bubbles: true }),
            );
            await delay(100);
            expect(card.iconButton.className).to.equal(
                'icon-button tooltip-visible',
            );
            card.iconButton.dispatchEvent(
                new MouseEvent('mouseleave', { bubbles: true }),
            );
            await delay(100);
            expect(card.iconButton.className).to.equal('icon-button');
            card.iconButton.getBoundingClientRect =
                originalGetBoundingClientRect;
        });

        describe('plan-type info tooltip on mobile', () => {
            const TEXT = 'Fee applies if you cancel after 14 days.';
            let cards;

            const build = async (marginLeft) => {
                const card = document.createElement('merch-card');
                card.setAttribute('variant', 'pro');
                card.style.cssText = `display:block;width:200px;margin-left:${marginLeft}px`;
                card.innerHTML = `<div slot="heading-m"><span class="price-plan-type">text <span class="icon-button" data-tooltip="${TEXT}"></span></span></div>`;
                document.body.appendChild(card);
                cards = [...(cards || []), card];
                await delay(100);
                const icon = card.querySelector('.icon-button');
                icon.classList.add('tooltip-visible');
                return icon;
            };

            afterEach(async () => {
                cards?.forEach((c) => c.remove());
                cards = undefined;
                await setViewport({ width: 800, height: 600 });
            });

            it('centres above the icon and clamps to the viewport at 390px', async () => {
                await setViewport({ width: 390, height: 844 });
                const left = await build(0);
                const right = await build(330);
                for (const icon of [left, right]) {
                    icon.dispatchEvent(
                        new MouseEvent('mouseover', { bubbles: true }),
                    );
                    const rect = icon.getBoundingClientRect();
                    const center = rect.left + rect.width / 2;
                    const shift = parseInt(
                        icon.style.getPropertyValue('--merch-tooltip-shift'),
                        10,
                    );
                    expect(center + shift - 80).to.be.at.least(0);
                    expect(center + shift + 80).to.be.at.most(390);
                    const style = getComputedStyle(icon, '::before');
                    expect(icon.isConnected).to.be.true;
                    expect(style.display).to.equal('block');
                    expect(style.transform).to.not.equal('none');
                    expect(style.bottom).to.not.equal('auto');
                }
                expect(
                    parseInt(
                        left.style.getPropertyValue('--merch-tooltip-shift'),
                        10,
                    ),
                ).to.be.greaterThan(0);
            });

            it('keeps the side placement at 1280px', async () => {
                await setViewport({ width: 1280, height: 800 });
                const icon = await build(0);
                const style = getComputedStyle(icon, '::before');
                expect(style.left).to.equal('18px');
                expect(style.top).to.equal('9px');
            });
        });
    });
});
