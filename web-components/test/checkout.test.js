import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { Checkout } from '../src/checkout.js';
import { CheckoutWorkflowStep } from '../src/constants.js';

describe('Checkout', () => {
    let checkout;
    let meta;
    const mockSettings = {
        checkoutClientId: 'creative',
        checkoutWorkflowStep: CheckoutWorkflowStep.SEGMENTATION,
        country: 'US',
        language: 'en',
        promotionCode: 'TESTPROMO',
        quantity: 1,
        env: 'prod',
        landscape: 'published',
    };

    beforeEach(() => {
        checkout = Checkout({ settings: mockSettings });
    });

    afterEach(() => {
        meta?.remove();
        meta = undefined;
        sinon.restore();
    });

    describe('collectCheckoutOptions', () => {
        it('should collect options with default values', () => {
            const options = checkout.collectCheckoutOptions();
            expect(options).to.deep.include({
                checkoutClientId: 'creative',
                checkoutWorkflowStep: CheckoutWorkflowStep.SEGMENTATION,
                country: 'US',
                language: 'en',
                promotionCode: 'TESTPROMO',
                quantity: [1],
            });
        });

        it('should override defaults with provided options', () => {
            const overrides = {
                country: 'CA',
                language: 'fr',
                quantity: 2,
            };
            const options = checkout.collectCheckoutOptions(overrides);
            expect(options).to.deep.include({
                country: 'CA',
                language: 'fr',
                quantity: [2],
            });
        });

        it('should handle boolean conversions', () => {
            const overrides = {
                entitlement: 'true',
                upgrade: 'false',
                perpetual: 'true',
            };
            const options = checkout.collectCheckoutOptions(overrides);
            expect(options).to.deep.include({
                entitlement: true,
                upgrade: false,
                perpetual: true,
            });
        });

        it('should handle wcsOsi conversion', () => {
            const overrides = {
                wcsOsi: 'test-osi',
            };
            const options = checkout.collectCheckoutOptions(overrides);
            expect(options).to.deep.include({
                wcsOsi: ['test-osi'],
            });
        });

        it('should broadcast a single promotion code as promotionCodes', () => {
            const overrides = { promotionCode: 'SINGLECODE' };
            const options = checkout.collectCheckoutOptions(overrides);
            expect(options).to.deep.include({
                promotionCode: 'SINGLECODE',
                promotionCodes: ['SINGLECODE'],
            });
        });

        it('should split a comma-separated promotion code into promotionCodes and keep the first as promotionCode', () => {
            const overrides = { promotionCode: 'promo1,' };
            const options = checkout.collectCheckoutOptions(overrides);
            expect(options).to.deep.include({
                promotionCode: 'promo1',
            });
            expect(options.promotionCodes).to.deep.equal(['promo1', undefined]);
        });

        it('keeps promotionCodes aligned to wcsOsi when an OSI entry is blank', () => {
            const overrides = {
                wcsOsi: 'abm,,stock-abm',
                promotionCode: 'P1,P2,P3',
            };
            const options = checkout.collectCheckoutOptions(overrides);
            expect(options.wcsOsi).to.deep.equal(['abm', 'stock-abm']);
            expect(options.promotionCodes).to.deep.equal(['P1', 'P3']);
        });
    });

    describe('buildCheckoutURL', () => {
        const mockOffers = [
            {
                offerId: 'test-offer',
                productArrangementCode: 'test-pac',
                marketSegments: ['COM'],
                customerSegment: 'INDIVIDUAL',
                offerType: 'BASE',
            },
        ];

        it('should return empty string for invalid inputs', () => {
            expect(checkout.buildCheckoutURL([], {})).to.equal('');
            expect(checkout.buildCheckoutURL(null, {})).to.equal('');
            expect(checkout.buildCheckoutURL(mockOffers, null)).to.equal('');
        });

        it('should build URL with single offer for segmentation workflow', () => {
            const url = checkout.buildCheckoutURL(mockOffers, {});
            expect(url).to.equal(
                'https://commerce-stg.adobe.com/store/segmentation?apc=TESTPROMO&cli=creative&ctx=fp&co=US&lang=en&ms=COM&ot=BASE&cs=INDIVIDUAL&pa=test-pac',
            );
        });

        it('should build URL with single offer for other workflows', () => {
            const settings = {
                ...mockSettings,
                checkoutWorkflowStep: CheckoutWorkflowStep.COMMITMENT,
            };
            const checkout = Checkout({ settings });
            const url = checkout.buildCheckoutURL(mockOffers, {});
            expect(url).to.equal(
                'https://commerce-stg.adobe.com/store/commitment?items%5B0%5D%5Bid%5D=test-offer&apc=TESTPROMO&cli=creative&ctx=fp&co=US&lang=en',
            );
        });

        it('should handle multiple offers', () => {
            const settings = {
                ...mockSettings,
                checkoutWorkflowStep: CheckoutWorkflowStep.EMAIL,
            };
            const checkout = Checkout({ settings });
            const multipleOffers = [
                {
                    offerId: 'test-offer',
                    productArrangementCode: 'test-pac',
                    marketSegments: ['COM'],
                    customerSegment: 'INDIVIDUAL',
                    offerType: 'BASE',
                },
                {
                    offerId: 'test-offer-2',
                    productArrangementCode: 'test-pac-2',
                    marketSegments: ['EDU'],
                    customerSegment: 'INDIVIDUAL',
                    offerType: 'BASE',
                },
            ];
            const url = checkout.buildCheckoutURL(multipleOffers, {});
            expect(url).to.equal(
                'https://commerce-stg.adobe.com/store/email?items%5B0%5D%5Bid%5D=test-offer&items%5B1%5D%5Bid%5D=test-offer-2&apc=TESTPROMO&cli=creative&ctx=fp&co=US&lang=en',
            );
        });

        it('should handle preselectPlan for EDU', () => {
            const settings = { ...mockSettings, preselectPlan: 'edu' };
            const checkout = Checkout({ settings });
            const url = checkout.buildCheckoutURL(mockOffers, {});
            expect(url).to.equal(
                'https://commerce-stg.adobe.com/store/segmentation?apc=TESTPROMO&cli=creative&ctx=fp&co=US&lang=en&ms=EDU&ot=BASE&cs=INDIVIDUAL&pa=test-pac',
            );
        });

        it('should handle preselectPlan for TEAM', () => {
            const settings = { ...mockSettings, preselectPlan: 'team' };
            const checkout = Checkout({ settings });
            const url = checkout.buildCheckoutURL(mockOffers, {});
            expect(url).to.equal(
                'https://commerce-stg.adobe.com/store/segmentation?apc=TESTPROMO&cli=creative&ctx=fp&co=US&lang=en&ms=COM&ot=BASE&cs=TEAM&pa=test-pac',
            );
        });

        it('should handle quantity for single offer', () => {
            const url = checkout.buildCheckoutURL(mockOffers, { quantity: 2 });
            expect(url).to.include('q=2');
        });

        it('should handle 3-in-1 modal context', () => {
            const url = checkout.buildCheckoutURL(mockOffers, { modal: 'twp' });
            expect(url).to.include('ctx=if');
        });

        it('adds scid attribution to 3-in-1 URLs', () => {
            meta = document.createElement('meta');
            meta.name = 'mas-page-id';
            meta.content = 'cc-plans';
            document.head.append(meta);
            const url = checkout.buildCheckoutURL(mockOffers, { modal: 'crm' });
            expect(new URL(url).searchParams.get('scid')).to.equal(
                'creative|cc-plans|ctl',
            );
            const bucketed = Checkout({
                settings: { ...mockSettings, checkoutBucket: 'ch1' },
            }).buildCheckoutURL(mockOffers, { modal: 'twp' });
            expect(new URL(bucketed).searchParams.get('scid')).to.equal(
                'mini_plans|cc-plans|ch1',
            );
        });

        it('does not add scid outside 3-in-1', () => {
            const url = checkout.buildCheckoutURL(mockOffers, {});
            expect(new URL(url).searchParams.has('scid')).to.be.false;
        });

        it('keeps 3-in-1 disabled when the page flag is off', () => {
            meta = document.createElement('meta');
            meta.name = 'mas-ff-3in1';
            meta.content = 'off';
            document.head.append(meta);
            const url = checkout.buildCheckoutURL(mockOffers, { modal: 'twp' });
            const params = new URL(url).searchParams;
            expect(params.get('ctx')).to.equal('fp');
            expect(params.has('rtc')).to.be.false;
            expect(params.get('cli')).to.equal('creative');
        });

        it('collects iframe context outside the shared resolver', () => {
            sinon.stub(window, 'frameElement').value({});
            const url = checkout.buildCheckoutURL(mockOffers, {});
            expect(new URL(url).searchParams.get('ctx')).to.equal('if');
        });
    });

    describe('CheckoutLink', () => {
        it('should expose CheckoutLink', () => {
            expect(checkout.CheckoutLink).to.exist;
        });

        it('should expose createCheckoutLink', () => {
            expect(checkout.createCheckoutLink).to.be.a('function');
        });
    });
});
