import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { html } from 'lit';
import {
    getCollectionOptions,
    getFragmentMapping,
    getTemplate,
    registerVariant,
    whenTemplate,
} from '../src/template-registry.js';
import { registerTemplates } from '../src/templates/register.js';
import { VariantLayout } from '../src/variants/variant-layout.js';
import { TEMPLATE_LOAD_TIMEOUT } from '../src/constants.js';

describe('template-registry', () => {
    let clock;

    beforeEach(() => {
        Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => 'visible',
        });
    });

    afterEach(() => {
        delete document.visibilityState;
        clock?.restore();
        clock = null;
        sinon.restore();
    });

    it('keeps the first registration when the same template name is registered twice', () => {
        class FirstLayout extends VariantLayout {}
        class SecondLayout extends VariantLayout {}
        const firstMapping = { title: { tag: 'h3', slot: 'heading-xs' } };
        const secondMapping = { title: { tag: 'h4', slot: 'heading-s' } };
        const firstOptions = { headerVisibility: { sort: false } };
        const secondOptions = { headerVisibility: { sort: true } };

        registerVariant(
            'first-wins-test',
            FirstLayout,
            firstMapping,
            ':host { color: red; }',
            firstOptions,
        );
        registerVariant(
            'first-wins-test',
            SecondLayout,
            secondMapping,
            ':host { color: blue; }',
            secondOptions,
        );

        expect(getTemplate('first-wins-test').class).to.equal(FirstLayout);
        expect(getFragmentMapping('first-wins-test')).to.equal(firstMapping);
        expect(getCollectionOptions('first-wins-test')).to.equal(firstOptions);
    });

    it('resolves whenTemplate immediately when already registered', async () => {
        class ImmediateLayout extends VariantLayout {}
        registerVariant('immediate-test', ImmediateLayout);

        const entry = await whenTemplate('immediate-test');
        expect(entry.class).to.equal(ImmediateLayout);
    });

    it('resolves pending whenTemplate waiters as soon as the template registers and clears its timer', async () => {
        clock = sinon.useFakeTimers();
        class LateLayout extends VariantLayout {}

        const waiterA = whenTemplate('late-test');
        const waiterB = whenTemplate('late-test');
        expect(waiterA).to.equal(waiterB);

        registerVariant('late-test', LateLayout, { cardName: true });
        const [entryA, entryB] = await Promise.all([waiterA, waiterB]);
        expect(entryA.class).to.equal(LateLayout);
        expect(entryB).to.equal(entryA);

        // Advancing past timeout must not cause an unhandled rejection.
        await clock.tickAsync(TEMPLATE_LOAD_TIMEOUT + 100);
    });

    it('rejects whenTemplate after TEMPLATE_LOAD_TIMEOUT with a diagnostic naming the missing template', async () => {
        clock = sinon.useFakeTimers();

        let caught;
        const promise = whenTemplate('never-loaded-test').catch((error) => {
            caught = error;
        });

        await clock.tickAsync(TEMPLATE_LOAD_TIMEOUT - 1);
        expect(caught).to.be.undefined;

        await clock.tickAsync(1);
        await promise;
        expect(caught).to.be.instanceOf(Error);
        expect(caught.message).to.include('never-loaded-test');
        expect(caught.message).to.include(window.location.pathname);

        // A later registration still succeeds after timeout.
        class RecoveredLayout extends VariantLayout {}
        registerVariant('never-loaded-test', RecoveredLayout);
        const entry = await whenTemplate('never-loaded-test');
        expect(entry.class).to.equal(RecoveredLayout);
    });
});

describe('templates/register', () => {
    afterEach(() => {
        sinon.restore();
    });

    it('registers synchronously when merch-card is already defined', () => {
        const registerStub = sinon.spy();
        sinon
            .stub(customElements, 'get')
            .withArgs('merch-card')
            .returns({ registerVariant: registerStub });

        class SyncLayout extends VariantLayout {}
        registerTemplates([['sync-bundle', SyncLayout, { a: 1 }, 'css']]);

        expect(
            registerStub.calledOnceWithExactly(
                'sync-bundle',
                SyncLayout,
                { a: 1 },
                'css',
            ),
        ).to.be.true;
    });

    it('queues via customElements.whenDefined when a bundle loads before merch-card', async () => {
        const registerStub = sinon.spy();
        let resolveDefined;
        sinon
            .stub(customElements, 'get')
            .withArgs('merch-card')
            .returns(undefined);
        sinon
            .stub(customElements, 'whenDefined')
            .withArgs('merch-card')
            .returns(
                new Promise((resolve) => {
                    resolveDefined = resolve;
                }),
            );

        class EarlyLayout extends VariantLayout {}
        registerTemplates([['early-bundle', EarlyLayout, null, 'css']]);
        expect(registerStub.called).to.be.false;

        resolveDefined({ registerVariant: registerStub });
        await Promise.resolve();
        expect(
            registerStub.calledOnceWithExactly(
                'early-bundle',
                EarlyLayout,
                null,
                'css',
            ),
        ).to.be.true;
    });
});

describe('VariantLayout page CSS deduplication', () => {
    it('deduplicates identical global CSS across distinct classes without colliding on minified names', () => {
        const sharedCss =
            '/* shared-page-css-test */ .shared-test-rule { color: red; }';
        const otherCss =
            '/* other-page-css-test */ .other-test-rule { color: blue; }';

        const makeClass = (name, css) => {
            const Cls = class extends VariantLayout {
                getGlobalCSS() {
                    return css;
                }

                renderLayout() {
                    return html``;
                }
            };
            Object.defineProperty(Cls, 'name', { value: name });
            return Cls;
        };

        const ClassA = makeClass('a', sharedCss);
        const ClassB = makeClass('b', sharedCss);
        const CollidingName = makeClass('a', otherCss);
        const EmptyCss = makeClass('empty', '');

        const countWithText = (css) =>
            [...document.head.querySelectorAll('style')].filter(
                (el) => el.textContent === css,
            ).length;

        const beforeCount = document.head.querySelectorAll('style').length;
        new ClassA({});
        new ClassB({});
        expect(countWithText(sharedCss)).to.equal(1);

        new CollidingName({});
        expect(countWithText(otherCss)).to.equal(1);

        const afterCssCount = document.head.querySelectorAll('style').length;
        expect(afterCssCount).to.equal(beforeCount + 2);

        new EmptyCss({});
        expect(document.head.querySelectorAll('style').length).to.equal(
            afterCssCount,
        );
    });
});
