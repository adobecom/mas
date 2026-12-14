import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { registerContextOptionsProviders } from '../src/mas-context.js';
import { planTypeTextOptionsProvider } from '../src/plan-type-text.js';
import { Price } from '../src/price.js';
import { Checkout } from '../src/checkout.js';
import { Wcs } from '../src/wcs.js';
import { Defaults } from '../src/defaults.js';

function makeService({ priceRegistered = [], checkoutRegistered = [] } = {}) {
    const price = new Set(priceRegistered);
    const checkout = new Set(checkoutRegistered);
    return {
        providers: {
            price: sinon.spy((fn) => price.add(fn)),
            checkout: sinon.spy((fn) => checkout.add(fn)),
            has: (fn) => price.has(fn) || checkout.has(fn),
        },
    };
}

describe('mas-context - registerContextOptionsProviders', () => {
    let priceProvider, checkoutProvider;

    beforeEach(() => {
        priceProvider = () => {};
        checkoutProvider = () => {};
    });

    describe('fragment commerce market', () => {
        let service;
        let fetchStub;

        beforeEach(() => {
            service = makeService();
            registerContextOptionsProviders(
                service,
                () => {},
                () => {},
            );
            const providers = {
                price: service.providers.price
                    .getCalls()
                    .map(({ args: [provider] }) => provider),
                checkout: service.providers.checkout
                    .getCalls()
                    .map(({ args: [provider] }) => provider),
            };
            const settings = {
                ...Defaults,
                country: 'US',
                language: 'pt',
                locale: 'pt_BR',
            };
            Object.assign(
                service,
                Price({ settings, providers, literals: { price: {} } }),
                Checkout({ settings, providers }),
                Wcs({ settings }),
                { settings },
            );
            fetchStub = sinon.stub(window, 'fetch').resolves(
                new Response(
                    JSON.stringify({
                        resolvedOffers: [
                            {
                                offerId: 'BR-offer',
                                offerSelectorIds: ['market-osi'],
                            },
                        ],
                    }),
                ),
            );
        });

        afterEach(() => {
            fetchStub.restore();
        });

        function commerceElement(tag, market) {
            const host = document.createElement(tag);
            host.settings = market ? { market } : {};
            const element = document.createElement('span');
            element.dataset.wcsOsi = 'market-osi';
            host.append(element);
            return element;
        }

        for (const tag of ['merch-card', 'mas-field']) {
            for (const method of [
                'collectPriceOptions',
                'collectCheckoutOptions',
            ]) {
                it(`uses ${tag}'s resolved market in ${method} without changing page settings`, () => {
                    const element = commerceElement(tag, 'BR');
                    const options = service[method]({}, element);
                    expect(options.country).to.equal('BR');
                    expect(service.settings.country).to.equal('US');
                });
            }
        }

        it('hits the resolved market prefill instead of requesting the visitor country', async () => {
            const element = commerceElement('merch-card', 'BR');
            service.prefillWcsCache({
                prod: { 'market-osi-br-mult': [{ offerId: 'prefilled-BR' }] },
            });

            const offers = await Promise.all(
                service.resolveOfferSelectors(
                    service.collectPriceOptions({}, element),
                ),
            );

            expect(offers[0][0].offerId).to.equal('prefilled-BR');
            expect(fetchStub.called).to.be.false;
        });

        it('requests the resolved market and valid locale when prefill is unavailable', async () => {
            const element = commerceElement('mas-field', 'BR');

            await Promise.all(
                service.resolveOfferSelectors(
                    service.collectCheckoutOptions({}, element),
                ),
            );

            const url = new URL(fetchStub.firstCall.args[0]);
            expect(url.searchParams.get('country')).to.equal('BR');
            expect(url.searchParams.get('locale')).to.equal('pt_BR');
        });

        it('keeps the existing country for fragments without market metadata', () => {
            expect(
                service.collectPriceOptions({}, commerceElement('merch-card'))
                    .country,
            ).to.equal('US');
        });

        it('keeps supported cross-market requests unchanged', () => {
            expect(
                service.collectPriceOptions(
                    {},
                    commerceElement('mas-field', 'US'),
                ).country,
            ).to.equal('US');
        });

        it('preserves explicit element country overrides', () => {
            const element = commerceElement('merch-card', 'BR');
            element.dataset.country = 'PT';
            expect(service.collectPriceOptions({}, element).country).to.equal(
                'PT',
            );
        });
    });

    it('does nothing when service is missing', () => {
        expect(() =>
            registerContextOptionsProviders(
                null,
                priceProvider,
                checkoutProvider,
            ),
        ).to.not.throw();
    });

    it('does nothing when service.providers is missing', () => {
        const service = {};
        expect(() =>
            registerContextOptionsProviders(
                service,
                priceProvider,
                checkoutProvider,
            ),
        ).to.not.throw();
    });

    it('does not re-register when the price provider is already registered', () => {
        const service = makeService({ priceRegistered: [priceProvider] });
        registerContextOptionsProviders(
            service,
            priceProvider,
            checkoutProvider,
        );
        expect(service.providers.price.called).to.be.false;
        expect(service.providers.checkout.called).to.be.false;
    });

    it('registers price, checkout, and planTypeTextOptionsProvider when none are registered', () => {
        const service = makeService();
        registerContextOptionsProviders(
            service,
            priceProvider,
            checkoutProvider,
        );
        expect(service.providers.price.calledWith(priceProvider)).to.be.true;
        expect(service.providers.checkout.calledWith(checkoutProvider)).to.be
            .true;
        expect(service.providers.price.calledWith(planTypeTextOptionsProvider))
            .to.be.true;
    });

    it('does not re-register planTypeTextOptionsProvider when it is already registered', () => {
        const service = makeService({
            priceRegistered: [planTypeTextOptionsProvider],
        });
        registerContextOptionsProviders(
            service,
            priceProvider,
            checkoutProvider,
        );
        expect(service.providers.price.calledWith(priceProvider)).to.be.true;
        expect(service.providers.price.calledWith(planTypeTextOptionsProvider))
            .to.be.false;
    });
});
