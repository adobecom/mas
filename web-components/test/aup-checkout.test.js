import { CheckoutLink } from '../src/checkout-link.js';
import { CheckoutButton } from '../src/checkout-button.js';
import { launchAupCheckout } from '../src/aup-checkout.js';
import { toPageId } from '../src/checkout-attribution.js';
import { mockFetch } from './mocks/fetch.js';
import { withWcs } from './mocks/wcs.js';
import { mockLana, unmockLana } from './mocks/lana.js';
import { mockIms, unmockIms } from './mocks/ims.js';
import {
    expect,
    sinon,
    initMasCommerceService,
    removeMasCommerceService,
} from './utilities.js';
import '../src/mas.js';
import '../src/mas-field.js';

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('aup-select checkout routing', () => {
    let meta;
    let container;
    let sdk;
    let previousSdk;
    let launch;
    let legacy;
    let lifecycle;
    let service;
    let cleanup;

    beforeEach(async () => {
        await mockFetch(withWcs);
        await mockIms();
        mockLana();
        cleanup = [];
        previousSdk = window.aupsdk;
        launch = sinon.stub().resolves({ status: 'cancel' });
        sdk = {
            getOrchestratorContext: sinon
                .stub()
                .resolves({ launchWorkflowInModal: launch }),
        };
        window.aupsdk = sdk;
        legacy = sinon.spy((event) => event.preventDefault());
        lifecycle = sinon.stub();
        container = document.createElement('div');
        document.body.append(container);
        meta = document.createElement('meta');
        meta.name = 'aup-select';
        meta.content = 'on';
        document.head.append(meta);
        service = initMasCommerceService(
            { 'checkout-client-id': 'creative' },
            () => ({
                handler: legacy,
                aupHandler: lifecycle,
            }),
        );
    });

    afterEach(async () => {
        cleanup.forEach((callback) => callback());
        await Promise.all(
            [...container.querySelectorAll('[is]')].map(
                (element) => element.aupCheckoutPromise,
            ),
        );
        meta.remove();
        container.remove();
        window.aupsdk = previousSdk;
        removeMasCommerceService();
        unmockIms();
        unmockLana();
        sinon.restore();
    });

    async function create(Class = CheckoutLink, options = {}) {
        const factory = Class.createCheckoutLink ?? Class.createCheckoutButton;
        const element = factory({ wcsOsi: 'abm', ...options }, 'Checkout');
        container.append(element);
        await element.onceSettled();
        return element;
    }

    function click(element, init = {}) {
        const event = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            ...init,
        });
        element.dispatchEvent(event);
        return event;
    }

    async function createCard(Class = CheckoutLink) {
        await customElements.whenDefined('merch-card');
        const card = document.createElement('merch-card');
        card.setAttribute('variant', 'plans');
        const footer = document.createElement('div');
        footer.slot = 'footer';
        const addon = document.createElement('merch-addon');
        addon.innerHTML =
            '<p data-plan-type="ABM"><span is="inline-price" data-offer-type="TRIAL" data-wcs-osi="stock-abm"></span></p>';
        card.append(addon, footer);
        container.append(card);
        await addon.querySelector('[is="inline-price"]').onceSettled();
        const link = await create(Class);
        link.setAttribute('data-modal-id', 'checkout-modal');
        footer.append(link);
        await link.onceSettled();
        await card.updateComplete;
        expect(card.checkoutLinks).to.include(link);
        return { card, addon, link };
    }

    function closeMessage(cart) {
        return {
            subType: 'AppClosed',
            data: {
                statusCode: 0,
                actions: [
                    {
                        required: true,
                        actionMessage: {
                            type: 'System',
                            subType: 'ReportState',
                            data: { commerce: { cart } },
                        },
                    },
                ],
            },
        };
    }

    function launchWithCart(cart, exit = Promise.resolve()) {
        launch.callsFake(async (request, handler) => {
            await exit;
            handler('System', closeMessage(cart), sinon.spy());
            return { status: 'cancel' };
        });
    }

    it('applies the AUP cart to only the originating card on close', async () => {
        const first = await createCard();
        const second = await createCard();
        const exit = deferred();
        const items = [
            {
                productArrangementCode:
                    first.link.value[0].productArrangementCode,
                quantity: 1,
            },
            {
                productArrangementCode: first.addon.querySelector(
                    '[is="inline-price"]',
                ).value[0].productArrangementCode,
                quantity: 1,
            },
        ];
        launchWithCart(items, exit.promise);
        click(first.link);
        expect(first.addon.checked).to.be.false;
        exit.resolve();
        await first.link.aupCheckoutPromise;
        expect(first.addon.checked).to.be.true;
        expect(first.link.dataset.wcsOsi).to.equal('abm,stock-abm');
        expect(second.addon.checked).to.be.false;
        expect(second.link.dataset.wcsOsi).to.equal('abm');
    });

    for (const cart of [
        undefined,
        [],
        {},
        [null, { productArrangementCode: 'ccsn_direct_individual' }],
        [{ productArrangementCode: 'another-product' }],
    ]) {
        it(`does not update the card for an absent or unrelated AUP cart: ${JSON.stringify(cart)}`, async () => {
            const { card, addon, link } = await createCard();
            const update = sinon.spy();
            card.addEventListener(
                'merch-modal:addon-and-quantity-update',
                update,
            );
            launchWithCart(cart);
            click(link);
            await link.aupCheckoutPromise;
            expect(update.called).to.be.false;
            expect(addon.checked).to.be.false;
            expect(legacy.called).to.be.false;
        });
    }

    it('applies Stock deselection made while an AUP dialog is open', async () => {
        const { addon, link } = await createCard();
        const exit = deferred();
        const mainProduct = link.value[0].productArrangementCode;
        launchWithCart(
            [{ productArrangementCode: mainProduct, quantity: 1 }],
            exit.promise,
        );
        click(link);
        addon.checked = true;
        exit.resolve();
        await link.aupCheckoutPromise;
        expect(addon.checked).to.be.false;
        expect(link.dataset.wcsOsi).to.equal('abm');
    });

    it('does not select Stock when Select returns a different addon', async () => {
        const { addon, link } = await createCard();
        launchWithCart([
            {
                productArrangementCode: link.value[0].productArrangementCode,
                quantity: 1,
            },
            { productArrangementCode: 'ai-assistant', quantity: 1 },
        ]);
        click(link);
        await link.aupCheckoutPromise;
        expect(addon.checked).to.be.false;
        expect(link.dataset.wcsOsi).to.equal('abm');
    });

    it('does not apply the cart if the originating card now shows another product', async () => {
        const { addon, link } = await createCard();
        const exit = deferred();
        launchWithCart(
            [
                {
                    productArrangementCode:
                        link.value[0].productArrangementCode,
                    quantity: 1,
                },
                {
                    productArrangementCode: 'stks_direct_individual',
                    quantity: 1,
                },
            ],
            exit.promise,
        );
        click(link);
        link.updateOptions({ wcsOsi: 'stock-m2m' });
        await link.onceSettled();
        exit.resolve();
        await link.aupCheckoutPromise;
        expect(addon.checked).to.be.false;
    });

    it('preserves the host handler and SDK default handler for all messages', async () => {
        const { link } = await createCard();
        const parent = sinon.spy();
        const host = sinon.spy((name, payload, parentHandler) =>
            parentHandler(name, payload),
        );
        sdk.getOrchestratorContext.resolves({
            launchWorkflowInModal: launch,
            clientMessageHandler: host,
        });
        const payload = closeMessage([
            {
                productArrangementCode: link.value[0].productArrangementCode,
                quantity: 1,
            },
        ]);
        launch.callsFake(async (request, handler) => {
            handler('Analytics', { subType: 'track' }, parent);
            handler(
                'System',
                { subType: 'AppClosed', data: { actions: {} } },
                parent,
            );
            handler('System', payload, parent);
            return { status: 'cancel' };
        });
        click(link);
        await link.aupCheckoutPromise;
        expect(host.callCount).to.equal(3);
        expect(parent.callCount).to.equal(3);
        expect(parent.lastCall.args).to.deep.equal(['System', payload]);
        expect(
            (await sdk.getOrchestratorContext()).clientMessageHandler,
        ).to.equal(host);
    });

    for (const Class of [CheckoutLink, CheckoutButton]) {
        for (const href of [null, '#']) {
            it(`syncs ${Class.is} without an explicit PA when href is ${href}`, async () => {
                const { card, addon, link } = await createCard(Class);
                if (href === null) {
                    link.removeAttribute('href');
                    link.removeAttribute('data-href');
                } else {
                    link.setCheckoutUrl(href);
                }
                const mainItem = {
                    productArrangementCode:
                        link.value[0].productArrangementCode,
                    quantity: 1,
                };
                const update = (items) =>
                    card.handleAddonAndQuantityUpdate({
                        detail: { id: 'checkout-modal', items },
                    });
                update([
                    mainItem,
                    {
                        productArrangementCode: 'stks_direct_individual',
                        quantity: 1,
                    },
                ]);
                expect(addon.checked).to.be.true;
                expect(link.dataset.wcsOsi).to.equal('abm,stock-abm');
                await link.onceSettled();
                update([mainItem]);
                expect(addon.checked).to.be.false;
                expect(link.dataset.wcsOsi).to.equal('abm');
            });
        }
    }

    for (const checked of [false, true]) {
        it(`preserves addon selection (${checked}) when the main PA is unavailable`, async () => {
            const { card, addon, link } = await createCard();
            addon.checked = checked;
            link.masElement.value = undefined;
            card.handleAddonAndQuantityUpdate({
                detail: {
                    id: 'checkout-modal',
                    items: [
                        {
                            productArrangementCode: 'stks_direct_individual',
                            quantity: 1,
                        },
                    ],
                },
            });
            expect(addon.checked).to.equal(checked);
            expect(link.dataset.wcsOsi).to.equal('abm');
        });
    }

    for (const Class of [CheckoutLink, CheckoutButton]) {
        it(`syncs ${Class.is} with a hash checkout URL`, async () => {
            const { addon, link } = await createCard(Class);
            link.setCheckoutUrl('#');
            launchWithCart([
                {
                    productArrangementCode:
                        link.value[0].productArrangementCode,
                    quantity: 1,
                },
                {
                    productArrangementCode: 'stks_direct_individual',
                    quantity: 1,
                },
            ]);
            click(link);
            await link.aupCheckoutPromise;
            expect(addon.checked).to.be.true;
            expect(link.dataset.wcsOsi).to.equal('abm,stock-abm');
            expect(launch.calledOnce).to.be.true;
            expect(legacy.called).to.be.false;
        });
    }

    for (const state of ['pending', 'failed', 'missing']) {
        it(`preserves Stock selection when addon prices are ${state}`, async () => {
            const { addon, link } = await createCard();
            const exit = deferred();
            cleanup.push(() => exit.resolve());
            launchWithCart(
                [
                    {
                        productArrangementCode:
                            link.value[0].productArrangementCode,
                        quantity: 1,
                    },
                    {
                        productArrangementCode: 'stks_direct_individual',
                        quantity: 1,
                    },
                ],
                exit.promise,
            );
            click(link);
            addon.checked = true;
            const price = addon.querySelector('[is="inline-price"]');
            if (state === 'pending') {
                price.masElement.togglePending(price.options);
            } else if (state === 'failed') {
                const failedPrice = document.createElement('span', {
                    is: 'inline-price',
                });
                failedPrice.dataset.wcsOsi = 'network-error';
                price.replaceWith(failedPrice);
                await failedPrice.onceSettled().then(
                    () => expect.fail('Expected addon fetch failure'),
                    (error) => expect(error).to.exist,
                );
            } else {
                price.remove();
            }
            const change = sinon.spy();
            addon.addEventListener('change', change);
            exit.resolve();
            await link.aupCheckoutPromise;
            expect(addon.checked).to.be.true;
            expect(change.called).to.be.false;
            expect(legacy.called).to.be.false;
        });
    }

    it('does not fall back or keep checkout locked after a cart synchronization error', async () => {
        const { card, link } = await createCard();
        launchWithCart([
            {
                productArrangementCode: link.value[0].productArrangementCode,
                quantity: 1,
            },
        ]);
        const query = sinon.stub(card, 'querySelectorAll').callThrough();
        query
            .withArgs('merch-addon [is="inline-price"]')
            .throws(new Error('Cart update failed'));
        click(link);
        await link.aupCheckoutPromise;
        expect(legacy.called).to.be.false;
        query.restore();
        click(link);
        await link.aupCheckoutPromise;
        expect(launch.calledTwice).to.be.true;
        expect(legacy.called).to.be.false;
    });

    for (const Class of [CheckoutLink, CheckoutButton]) {
        describe(Class.is, () => {
            const hrefAttribute = Class === CheckoutLink ? 'href' : 'data-href';

            it('keeps the checkout URL for perpetual offers and download actions', async () => {
                await service.registerCheckoutAction(() => undefined);
                const perpetual = await create(Class, {
                    wcsOsi: 'perpetual',
                    perpetual: true,
                });
                expect(perpetual.getAttribute(hrefAttribute)).to.include(
                    'https://',
                );
                await service.registerCheckoutAction(() => ({
                    url: 'https://www.adobe.com/download',
                    className: 'download',
                }));
                const download = await create(Class);
                expect(download.getAttribute(hrefAttribute)).to.equal(
                    'https://www.adobe.com/download',
                );
            });

            it('switches the href when aup-select is set after the link resolved', async () => {
                meta.remove();
                service.setAttribute('aup-select', 'off');
                const element = await create(Class);
                expect(element.getAttribute(hrefAttribute)).to.equal(
                    element.checkoutUrl,
                );
                service.setAttribute('aup-select', 'on');
                expect(element.getAttribute(hrefAttribute)).to.equal('#');
                service.setAttribute('aup-select', 'off');
                expect(element.getAttribute(hrefAttribute)).to.equal(
                    element.checkoutUrl,
                );
                element.remove();
                service.setAttribute('aup-select', 'on');
                expect(element.getAttribute(hrefAttribute)).to.equal(
                    element.checkoutUrl,
                );
            });

            it('restores the destination for native checkout when the SDK is missing', async () => {
                await service.registerCheckoutAction(() => undefined);
                const element = await create(Class);
                expect(element.getAttribute(hrefAttribute)).to.equal('#');
                delete window.aupsdk;
                const event = new MouseEvent('click', { cancelable: true });
                expect(element.handleAupCheckout(event)).to.be.false;
                expect(event.defaultPrevented).to.be.false;
                expect(element.getAttribute(hrefAttribute)).to.equal(
                    element.checkoutUrl,
                );
            });

            it('routes resolved buy checkout without changing the URL or emitting another click', async () => {
                const element = await create(Class);
                const href = element.href;
                const analytics = sinon.spy();
                container.addEventListener('click', analytics);
                const event = click(element);
                expect(event.defaultPrevented).to.be.true;
                await element.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
                expect(launch.firstCall.args).to.deep.equal([
                    {
                        intent: 'buy',
                        context: {
                            clientId: 'creative',
                            clientType: 'web',
                            co: 'US',
                            pa: 'ccsn_direct_individual',
                            cs: 'INDIVIDUAL',
                            ms: 'COM',
                        },
                        params: {
                            lang: 'en',
                            nr: 'adobe-com-stable',
                            ctxrturl: window.location.href,
                            ot: 'BASE',
                            items: `${element.value[0].offerId}|1`,
                            step: 'email',
                            via: `${toPageId(window.location.pathname)}|ch1`,
                        },
                        enableRenderIn: 'iframe',
                    },
                ]);
                expect(element.href).to.equal(href);
                expect(legacy.called).to.be.false;
                expect(analytics.calledOnceWithExactly(event)).to.be.true;
            });

            it('notifies the host when the handled AUP modal opens and closes', async () => {
                const exit = deferred();
                launch.returns(exit.promise);
                const element = await create(Class);
                element.dataset.modalId = 'checkout-modal';
                click(element);
                expect(lifecycle.calledOnce).to.be.true;
                expect(lifecycle.firstCall.args).to.deep.equal([
                    {
                        type: 'open',
                        element,
                    },
                ]);
                exit.resolve({ status: 'cancel' });
                await element.aupCheckoutPromise;
                expect(lifecycle.callCount).to.equal(2);
                expect(lifecycle.secondCall.args).to.deep.equal([
                    {
                        type: 'close',
                        element,
                    },
                ]);
            });

            it('uses try for a resolved trial offer and supports keyboard-generated clicks', async () => {
                const element = await create(Class, { wcsOsi: 'stock-m2m' });
                click(element, { detail: 0 });
                await element.aupCheckoutPromise;
                expect(launch.firstCall.args[0].intent).to.equal('try');
                expect(launch.firstCall.args[0].params.ot).to.equal('TRIAL');
            });

            it('falls back synchronously when the host SDK is not ready, and uses it on a later click', async () => {
                const element = await create(Class);
                delete window.aupsdk;
                click(element);
                expect(legacy.calledOnce).to.be.true;
                expect(lifecycle.called).to.be.false;
                window.aupsdk = sdk;
                click(element);
                await element.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
                expect(legacy.calledOnce).to.be.true;
            });

            it('closes the AUP lifecycle before the legacy no-workflow fallback', async () => {
                launch.resolves({ status: 'no-workflow-found' });
                const element = await create(Class);
                const calls = [];
                lifecycle.callsFake(({ type }) => calls.push(type));
                legacy = sinon.spy((event) => {
                    calls.push('fallback');
                    event.preventDefault();
                });
                element.checkoutActionHandler = legacy;
                const event = click(element);
                await element.aupCheckoutPromise;
                expect(legacy.calledOnceWithExactly(event)).to.be.true;
                expect(calls).to.deep.equal(['open', 'close', 'fallback']);
            });

            for (const failure of ['context', 'launch', 'launch-sync']) {
                it(`runs the saved action once after ${failure} failure`, async () => {
                    const element = await create(Class);
                    const failed =
                        failure === 'context'
                            ? sdk.getOrchestratorContext
                            : launch;
                    const error = new Error('SDK unavailable');
                    if (failure === 'launch-sync') {
                        failed.throws(error);
                    } else {
                        failed.rejects(error);
                    }
                    const log = sinon.spy(element.masElement.log, 'error');
                    const event = click(element);
                    const replacement = sinon.spy();
                    element.checkoutActionHandler = replacement;
                    await element.aupCheckoutPromise;
                    expect(legacy.calledOnceWithExactly(event)).to.be.true;
                    expect(replacement.called).to.be.false;
                    expect(lifecycle.callCount).to.equal(2);
                    expect(lifecycle.firstCall.args[0].type).to.equal('open');
                    expect(lifecycle.secondCall.args[0].type).to.equal('close');
                    expect(lifecycle.secondCall.callId).to.be.lessThan(
                        legacy.firstCall.callId,
                    );
                    expect(
                        log.calledWithExactly(
                            'AUP checkout launch failed',
                            error,
                        ),
                    ).to.be.true;
                });
            }

            for (const failure of ['throws', 'rejects']) {
                it(`logs a host fallback that ${failure} once and releases checkout`, async () => {
                    const element = await create(Class);
                    const error = new Error('Host checkout failed');
                    const handler = sinon.stub()[failure](error);
                    element.checkoutActionHandler = handler;
                    const log = sinon.spy(element.masElement.log, 'error');
                    launch.resolves({ status: 'no-workflow-found' });
                    const event = click(element);
                    await element.aupCheckoutPromise;
                    expect(handler.calledOnceWithExactly(event)).to.be.true;
                    expect(
                        log.calledWithExactly(
                            'AUP checkout fallback failed',
                            error,
                        ),
                    ).to.be.true;
                    launch.resolves({ status: 'cancel' });
                    click(element);
                    await element.aupCheckoutPromise;
                    expect(launch.calledTwice).to.be.true;
                    expect(handler.calledOnce).to.be.true;
                });
            }

            it('logs lifecycle callback errors and preserves fallback', async () => {
                const element = await create(Class);
                const error = new Error('Host lifecycle failed');
                element.aupHandler = sinon.stub().throws(error);
                const log = sinon.spy(element.masElement.log, 'error');
                launch.resolves({ status: 'no-workflow-found' });
                const event = click(element);
                await element.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
                expect(legacy.calledOnceWithExactly(event)).to.be.true;
                expect(element.aupHandler.callCount).to.equal(2);
                expect(
                    log.calledWithExactly(
                        'AUP checkout open handler failed',
                        error,
                    ),
                ).to.be.true;
                expect(
                    log.calledWithExactly(
                        'AUP checkout close handler failed',
                        error,
                    ),
                ).to.be.true;
            });

            it('preserves a resolved empty-offer action without locking subsequent checkout', async () => {
                const element = await create(Class);
                element.renderOffers(
                    [],
                    { ...element.options, ms: undefined },
                    {},
                    { handler: legacy },
                );
                expect(element.marketSegment).to.be.undefined;
                const event = click(element);
                expect(legacy.calledOnceWithExactly(event)).to.be.true;
                expect(sdk.getOrchestratorContext.called).to.be.false;
                const other = await create(Class);
                click(other);
                await other.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
            });

            it('preserves download checkout actions', async () => {
                await service.registerCheckoutAction(() => ({
                    handler: legacy,
                    className: 'download',
                }));
                const element = await create(Class);
                click(element);
                expect(legacy.calledOnce).to.be.true;
                expect(sdk.getOrchestratorContext.called).to.be.false;
            });

            it('routes authored upgrade intent through AUP', async () => {
                const element = await create(Class, { upgrade: true });
                click(element);
                await element.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
                expect(legacy.called).to.be.false;
            });

            it('reopens qualified upgrade checkout actions on subsequent clicks', async () => {
                await service.registerCheckoutAction(() => ({
                    handler: legacy,
                    className: 'upgrade',
                }));
                const element = await create(Class, { upgrade: true });
                expect(element.getAttribute(hrefAttribute)).to.equal(
                    element.checkoutUrl,
                );
                const firstEvent = click(element);
                const secondEvent = click(element);
                expect(sdk.getOrchestratorContext.called).to.be.false;
                expect(launch.called).to.be.false;
                expect(legacy.firstCall.calledWithExactly(firstEvent)).to.be
                    .true;
                expect(legacy.secondCall.calledWithExactly(secondEvent)).to.be
                    .true;
            });

            it('clears a stale upgrade action before routing through AUP', async () => {
                let hasUpgradeAction = true;
                await service.registerCheckoutAction(() =>
                    hasUpgradeAction
                        ? {
                              handler: legacy,
                              className: 'upgrade',
                          }
                        : undefined,
                );
                const element = await create(Class, { upgrade: true });
                expect(element.classList.contains('upgrade')).to.be.true;
                hasUpgradeAction = false;
                element.requestUpdate(true);
                await element.onceSettled();
                expect(element.classList.contains('upgrade')).to.be.false;
                click(element);
                await element.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
                expect(legacy.called).to.be.false;
            });

            it('keeps workflows open beyond 20 seconds and suppresses repeated clicks until exit', async () => {
                const exit = deferred();
                const opened = deferred();
                cleanup.push(() => exit.resolve({ status: 'cancel' }));
                launch.callsFake(() => {
                    opened.resolve();
                    return exit.promise;
                });
                const element = await create(Class);
                const clock = sinon.useFakeTimers({
                    toFake: ['setTimeout', 'clearTimeout'],
                });
                try {
                    click(element);
                    await opened.promise;
                    await clock.tickAsync(60000);
                    expect(legacy.called).to.be.false;
                    click(element);
                    expect(launch.calledOnce).to.be.true;
                    expect(sdk.getOrchestratorContext.calledOnce).to.be.true;
                    expect(lifecycle.calledOnce).to.be.true;
                    exit.resolve({ status: 'cancel' });
                    await element.aupCheckoutPromise;
                    expect(lifecycle.callCount).to.equal(2);
                } finally {
                    clock.restore();
                }
                click(element);
                await element.aupCheckoutPromise;
                expect(launch.calledTwice).to.be.true;
                expect(legacy.called).to.be.false;
            });

            for (const bypass of ['perpetual', 'pending', 'missing-sdk']) {
                it(`preserves ${bypass} checkout while another AUP launch is pending`, async () => {
                    const context = deferred();
                    cleanup.push(() =>
                        context.resolve({ launchWorkflowInModal: launch }),
                    );
                    sdk.getOrchestratorContext.returns(context.promise);
                    const first = await create(Class);
                    const other = await create(
                        Class,
                        bypass === 'perpetual'
                            ? { wcsOsi: 'perpetual', perpetual: true }
                            : {},
                    );
                    if (bypass === 'pending')
                        other.masElement.togglePending(other.options);
                    click(first);
                    if (bypass === 'missing-sdk') delete window.aupsdk;
                    const event = click(other);
                    expect(legacy.calledOnceWithExactly(event)).to.be.true;
                    expect(sdk.getOrchestratorContext.calledOnce).to.be.true;
                    context.resolve({ launchWorkflowInModal: launch });
                    await first.aupCheckoutPromise;
                });
            }

            it('does not fall back after workflow success', async () => {
                launch.resolves({ status: 'success' });
                const element = await create(Class);
                click(element);
                await element.aupCheckoutPromise;
                expect(legacy.called).to.be.false;
            });

            it('preserves the saved URL when there is no host action', async () => {
                const element = await create(Class);
                element.checkoutActionHandler = undefined;
                element.setCheckoutUrl('#aup-fallback');
                launch.rejects(new Error('Launch failed'));
                click(element);
                element.setCheckoutUrl('#another-checkout');
                await element.aupCheckoutPromise;
                expect(window.location.hash).to.equal('#aup-fallback');
                history.replaceState(
                    null,
                    '',
                    window.location.pathname + window.location.search,
                );
            });
        });
    }

    it('rejects when the host getOrchestratorContext never settles', async () => {
        const offers = [
            {
                offerId: 'o1',
                offerType: 'COM',
                productArrangementCode: 'pac',
            },
        ];
        const hostSdk = {
            getOrchestratorContext: () => new Promise(() => {}),
        };
        let error;
        await launchAupCheckout(
            hostSdk,
            offers,
            { checkoutClientId: 'creative', language: 'en' },
            undefined,
            20,
        ).catch((reason) => {
            error = reason;
        });
        expect(error).to.be.an('error');
        expect(error.message).to.equal(
            'AUP host timed out: getOrchestratorContext',
        );
    });

    for (const value of ['off', 'false']) {
        it(`does not opt in for metadata value ${JSON.stringify(value)}`, async () => {
            meta.content = value;
            removeMasCommerceService();
            service = initMasCommerceService(
                { 'checkout-client-id': 'creative' },
                () => ({ handler: legacy }),
            );
            const element = await create();
            click(element);
            expect(sdk.getOrchestratorContext.called).to.be.false;
            expect(legacy.calledOnce).to.be.true;
        });
    }

    for (const value of ['on', 'enabled', 'ucv3_in_iframe']) {
        it(`routes using commerce service initialization ${JSON.stringify(value)} without metadata`, async () => {
            meta.remove();
            removeMasCommerceService();
            service = initMasCommerceService(
                {
                    'aup-select': value,
                    'checkout-client-id': 'creative',
                },
                () => ({ handler: legacy }),
            );
            const element = await create();
            click(element);
            await element.aupCheckoutPromise;
            expect(launch.calledOnce).to.be.true;
            expect(legacy.called).to.be.false;
        });
    }

    for (const value of ['enabled', 'ucv3_in_iframe']) {
        it(`routes using ${JSON.stringify(value)} metadata`, async () => {
            meta.content = value;
            removeMasCommerceService();
            service = initMasCommerceService(
                { 'checkout-client-id': 'creative' },
                () => ({ handler: legacy }),
            );
            const element = await create();
            click(element);
            await element.aupCheckoutPromise;
            expect(launch.calledOnce).to.be.true;
            expect(legacy.called).to.be.false;
        });
    }

    it('does not accept the old metadata name', async () => {
        meta.name = 'mas-select';
        removeMasCommerceService();
        service = initMasCommerceService(
            { 'checkout-client-id': 'creative' },
            () => ({ handler: legacy }),
        );
        const element = await create();
        click(element);
        expect(legacy.calledOnce).to.be.true;
        expect(sdk.getOrchestratorContext.called).to.be.false;
    });

    for (const init of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
        { button: 1 },
    ]) {
        for (const Class of [CheckoutLink, CheckoutButton]) {
            it(`ignores modified AUP clicks on ${Class.is}: ${JSON.stringify(init)}`, async () => {
                const element = await create(Class);
                const event = click(element, init);
                expect(event.defaultPrevented).to.be.true;
                expect(sdk.getOrchestratorContext.called).to.be.false;
                expect(legacy.called).to.be.false;
                expect(
                    element.getAttribute(
                        Class === CheckoutLink ? 'href' : 'data-href',
                    ),
                ).to.equal('#');
                click(element);
                await element.aupCheckoutPromise;
                expect(launch.calledOnce).to.be.true;
            });
        }
        it(`preserves modified clicks with AUP disabled: ${JSON.stringify(init)}`, async () => {
            meta.content = 'off';
            removeMasCommerceService();
            service = initMasCommerceService(
                { 'checkout-client-id': 'creative' },
                () => ({ handler: legacy }),
            );
            const element = await create();
            const event = click(element, init);
            expect(legacy.calledOnceWithExactly(event)).to.be.true;
            expect(sdk.getOrchestratorContext.called).to.be.false;
        });
    }

    it('prevents native middle-click navigation for AUP links', async () => {
        const element = await create();
        const event = new MouseEvent('auxclick', {
            button: 1,
            bubbles: true,
            cancelable: true,
        });
        element.dispatchEvent(event);
        expect(event.defaultPrevented).to.be.true;
        expect(legacy.called).to.be.false;
        expect(sdk.getOrchestratorContext.called).to.be.false;
    });

    it('ignores Command-click even before the host SDK is ready', async () => {
        const element = await create();
        delete window.aupsdk;
        const event = click(element, { metaKey: true });
        expect(event.defaultPrevented).to.be.true;
        expect(legacy.called).to.be.false;
    });

    it('preserves Command-click for perpetual checkout', async () => {
        const element = await create(CheckoutLink, {
            wcsOsi: 'perpetual',
            perpetual: true,
        });
        const event = click(element, { metaKey: true });
        expect(legacy.calledOnceWithExactly(event)).to.be.true;
        expect(sdk.getOrchestratorContext.called).to.be.false;
    });

    it('preserves links with a target or download attribute', async () => {
        const element = await create();
        element.target = '_blank';
        click(element);
        element.removeAttribute('target');
        element.setAttribute('download', '');
        click(element);
        expect(sdk.getOrchestratorContext.called).to.be.false;
        expect(legacy.calledTwice).to.be.true;
    });

    it('does not launch from a cancelled event or stale offers during resolution', async () => {
        const element = await create();
        const event = new MouseEvent('click', { cancelable: true });
        event.preventDefault();
        element.dispatchEvent(event);
        element.masElement.togglePending(element.options);
        click(element);
        expect(sdk.getOrchestratorContext.called).to.be.false;
    });

    it('suppresses another CTA while the orchestrator is loading', async () => {
        const context = deferred();
        sdk.getOrchestratorContext.returns(context.promise);
        const link = await create();
        const button = await create(CheckoutButton);
        click(link);
        click(button);
        context.resolve({ launchWorkflowInModal: launch });
        await link.aupCheckoutPromise;
        expect(launch.calledOnce).to.be.true;
        expect(legacy.called).to.be.false;
    });

    it('retains the clicked offer if the CTA updates while the SDK is loading', async () => {
        const context = deferred();
        cleanup.push(() => context.resolve({ launchWorkflowInModal: launch }));
        sdk.getOrchestratorContext.returns(context.promise);
        const element = await create();
        click(element);
        element.updateOptions({ wcsOsi: 'stock-m2m' });
        click(element);
        expect(legacy.calledOnce).to.be.true;
        await element.onceSettled();
        context.resolve({ launchWorkflowInModal: launch });
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].context.pa).to.equal(
            'ccsn_direct_individual',
        );
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.secondCall.args[0].intent).to.equal('try');
    });

    it('falls back if the context has no modal support', async () => {
        sdk.getOrchestratorContext.resolves({});
        const element = await create();
        click(element);
        await element.aupCheckoutPromise;
        expect(legacy.calledOnce).to.be.true;
    });

    it('falls back if no workflow is found', async () => {
        launch.resolves({ status: 'no-workflow-found' });
        const element = await create();
        click(element);
        await element.aupCheckoutPromise;
        expect(legacy.calledOnce).to.be.true;
    });

    it('forwards the direct addon option to AUP', async () => {
        const element = await create(CheckoutLink, {
            extraOptions: '{"ao":"stock"}',
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.calledOnce).to.be.true;
        expect(launch.firstCall.args[0].params.ao).to.equal('stock');
        expect(legacy.called).to.be.false;
    });

    it('retains existing checkout for perpetual CTAs', async () => {
        const element = await create(CheckoutLink, {
            wcsOsi: 'perpetual',
            perpetual: true,
        });
        const event = click(element);
        await element.aupCheckoutPromise;
        expect(sdk.getOrchestratorContext.called).to.be.false;
        expect(launch.called).to.be.false;
        expect(legacy.calledOnceWithExactly(event)).to.be.true;
    });

    it('rejects a resolved upgrade action inside the launch gate', async () => {
        const element = await create();
        const handled = await launchAupCheckout(
            sdk,
            element.value,
            element.options,
            undefined,
            undefined,
            true,
        );
        expect(handled).to.be.false;
        expect(sdk.getOrchestratorContext.called).to.be.false;
        expect(launch.called).to.be.false;
    });

    for (const mixed of [false, true]) {
        it(`rejects resolved perpetual offers without the CTA flag (mixed: ${mixed})`, async () => {
            const subscription = await create();
            const perpetual = await create(CheckoutLink, {
                wcsOsi: 'perpetual',
                perpetual: true,
            });
            const offers = mixed
                ? [...subscription.value, ...perpetual.value]
                : perpetual.value;
            const handled = await launchAupCheckout(
                sdk,
                offers,
                subscription.options,
            );
            expect(handled).to.be.false;
            expect(sdk.getOrchestratorContext.called).to.be.false;
            expect(launch.called).to.be.false;
        });
    }

    for (const [modal, clientId, expected] of [
        [undefined, 'creative', 'creative'],
        ['true', 'creative', 'creative'],
        [undefined, 'mini_plans', 'mini_plans'],
        ['crm', 'doc_cloud', 'doc_cloud'],
        ['twp', 'doc_cloud', 'doc_cloud'],
        ['d2p', 'doc_cloud', 'doc_cloud'],
        [undefined, 'acom_bc', 'acom_bc'],
        ['crm', 'adobe_com', 'creative'],
        ['twp', 'adobe_com', 'mini_plans'],
        ['d2p', 'adobe_com', 'mini_plans'],
    ]) {
        it(`maps client ${clientId} with modal ${modal} to ${expected}`, async () => {
            removeMasCommerceService();
            service = initMasCommerceService(
                { 'checkout-client-id': clientId },
                () => ({ handler: legacy }),
            );
            const element = await create(CheckoutLink, { modal });
            expect(element.getAttribute('href')).to.equal('#');
            click(element);
            await element.aupCheckoutPromise;
            expect(launch.calledOnce).to.be.true;
            expect(launch.firstCall.args[0].context.clientId).to.equal(
                expected,
            );
            expect(element.options.checkoutClientId).to.equal(clientId);
            expect(legacy.called).to.be.false;
        });
    }

    for (const modal of [undefined, 'true']) {
        it(`uses the existing checkout flow for unsupported client adobe_com with modal ${modal}`, async () => {
            removeMasCommerceService();
            service = initMasCommerceService(
                { 'checkout-client-id': 'adobe_com' },
                () => ({ handler: legacy }),
            );
            const element = await create(CheckoutLink, { modal });
            const event = click(element);
            expect(legacy.calledOnceWithExactly(event)).to.be.true;
            expect(sdk.getOrchestratorContext.called).to.be.false;
            expect(launch.called).to.be.false;
        });
    }

    it('maps optional context and params without forwarding internal variants or mode flags', async () => {
        const element = await create(CheckoutLink, {
            extraOptions: JSON.stringify({
                cs: 't',
                ms: 'e',
                svar: 'campaign',
                customerIntent: 'personal',
                sid: 'session-id',
                ctxrturl: 'https://www.adobe.com/plans',
                rtc: 't',
                lo: 'sl',
                af: 'feature',
                wvar: 'internal',
                cvar: 'internal',
                enableRenderIn: 'iframe',
            }),
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0]).to.deep.equal({
            intent: 'buy',
            context: {
                clientId: 'creative',
                clientType: 'web',
                co: 'US',
                pa: 'ccsn_direct_individual',
                cs: 'TEAM',
                ms: 'EDU',
                svar: 'campaign',
                customerIntent: 'personal',
                sid: 'session-id',
            },
            params: {
                lang: 'en',
                nr: 'adobe-com-stable',
                ctxrturl: 'https://www.adobe.com/plans',
                ot: 'BASE',
                items: `${element.value[0].offerId}|1`,
                step: 'email',
                rtc: 't',
                lo: 'sl',
                af: 'feature',
                via: `${toPageId(window.location.pathname)}|ch1`,
            },
            enableRenderIn: 'iframe',
        });
    });

    it('sends the Challenger-2 bucket for other aup-select values', async () => {
        meta.content = 'enabled';
        const element = await create(CheckoutLink);
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params.via).to.equal(
            `${toPageId(window.location.pathname)}|ch2`,
        );
    });

    it('lets a checkout provider set via', async () => {
        cleanup.push(
            service.providers.checkout((element, options) => {
                options.via = 'pricing|ch1';
            }),
        );
        const element = await create(CheckoutLink);
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params.via).to.equal('pricing|ch1');
    });

    it('lets the link override via through extra options', async () => {
        const element = await create(CheckoutLink, {
            extraOptions: JSON.stringify({ via: 'cc-plans|ch1' }),
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params.via).to.equal('cc-plans|ch1');
    });

    it('forwards all cart offers with their quantities and promotion code', async () => {
        const element = await create(CheckoutLink, {
            wcsOsi: 'abm-promo,stock-m2m',
            quantity: '2,3',
            promotionCode: 'nicopromo',
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params).to.include({
            items: `${element.value[0].offerId}|2,${element.value[1].offerId}|3`,
            apc: 'nicopromo',
            ot: element.value[0].offerType,
        });
        expect(legacy.called).to.be.false;
    });

    it('forwards the addon product arrangement of a checked Stock offer on segmentation', async () => {
        const element = await create(CheckoutLink, {
            wcsOsi: 'abm,stock-abm',
            checkoutWorkflowStep: 'segmentation',
        });
        const [primary, addon] = element.value;
        expect(addon.productArrangementCode).to.not.equal(
            primary.productArrangementCode,
        );
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params).to.include({
            items: `${primary.offerId}|1,${addon.offerId}|1`,
            step: 'segmentation',
            ao: addon.productArrangementCode,
        });
    });

    it('omits the addon product arrangement without an addon offer', async () => {
        const element = await create(CheckoutLink, {
            checkoutWorkflowStep: 'segmentation',
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params).to.not.have.property('ao');
    });

    it('does not derive the addon product arrangement outside segmentation', async () => {
        const element = await create(CheckoutLink, {
            wcsOsi: 'abm,stock-abm',
            checkoutWorkflowStep: 'email',
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params).to.not.have.property('ao');
    });

    it('prefers an explicit addon product arrangement over the derived one', async () => {
        const element = await create(CheckoutLink, {
            wcsOsi: 'abm,stock-abm',
            checkoutWorkflowStep: 'segmentation',
            extraOptions: JSON.stringify({
                addonProductArrangementCode: 'explicit-addon',
            }),
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params.ao).to.equal('explicit-addon');
    });

    it('forwards quantity overrides and checkout workflow parameters', async () => {
        const element = await create(CheckoutLink, {
            quantity: 2,
            checkoutWorkflowStep: 'change-plan/team-upgrade/plans',
            extraOptions: JSON.stringify({
                addonProductArrangementCode: 'stock-addon',
                q: '4',
                apc: 'campaign-promo',
                trackingid: 'campaign-id',
                otac: 'offer-token',
                nglwfdata: 'workflow-data',
                'so.su': 'subscription-id',
                'context.guid': 'context-id',
                rtc: false,
                cf: 0,
                referrer: 'https://www.adobe.com/plans',
            }),
        });
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.firstCall.args[0].params).to.include({
            items: `${element.value[0].offerId}|4`,
            step: 'change-plan/team-upgrade/plans',
            ao: 'stock-addon',
            apc: 'campaign-promo',
            trackingid: 'campaign-id',
            otac: 'offer-token',
            nglwfdata: 'workflow-data',
            soSu: 'subscription-id',
            contextGuid: 'context-id',
            rtc: false,
            cf: 0,
            referrer: 'https://www.adobe.com/plans',
        });
    });

    it('lets AUP decide whether an offer type and incomplete context are supported', async () => {
        const element = await create();
        const offer = {
            ...element.value[0],
            offerType: 'NEW_OFFER_TYPE',
            productArrangementCode: undefined,
        };
        await launchAupCheckout(sdk, [offer], {
            ...element.options,
            country: undefined,
        });
        expect(launch.calledOnce).to.be.true;
        expect(launch.firstCall.args[0].params.ot).to.equal('NEW_OFFER_TYPE');
    });

    it('maps product code and plan preselection from resolved offer data', async () => {
        const element = await create();
        const offer = {
            ...element.value[0],
            productArrangement: { productCode: 'CCSN' },
        };
        await launchAupCheckout(sdk, [offer], {
            ...element.options,
            preselectPlan: 'EDU',
        });
        expect(launch.firstCall.args[0].context).to.include({
            pc: 'CCSN',
            ms: 'EDU',
        });
        await launchAupCheckout(sdk, [offer], {
            ...element.options,
            preselectPlan: 'TEAM',
        });
        expect(launch.secondCall.args[0].context.cs).to.equal('TEAM');
    });

    it('routes a headless CTA after its mas-field wrapper is removed', async () => {
        const field = document.createElement('mas-field');
        field.setAttribute('field', 'ctas');
        const fragment = document.createElement('aem-fragment');
        field.append(fragment);
        container.append(field);
        fragment.dispatchEvent(
            new CustomEvent('aem:load', {
                bubbles: true,
                detail: {
                    fields: {
                        ctas: '<a data-wcs-osi="abm" data-analytics-id="buy-now">Buy now</a>',
                    },
                },
            }),
        );
        const element = field.querySelector('a[is="checkout-link"]');
        expect(element).to.exist;
        await element.onceSettled();
        field.replaceWith(element);
        await element.onceSettled();
        click(element);
        await element.aupCheckoutPromise;
        expect(launch.calledOnce).to.be.true;
    });
});
