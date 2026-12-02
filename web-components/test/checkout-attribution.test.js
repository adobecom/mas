import { expect } from '@esm-bundle/chai';
import { getCheckoutVia, toPageId } from '../src/checkout-attribution.js';

describe('checkout attribution', () => {
    describe('toPageId', () => {
        const cases = [
            ['/', 'home'],
            ['', 'home'],
            ['/index.html', 'home'],
            ['/fr/', 'home'],
            ['/FR/', 'home'],
            ['/pricing.html', 'pricing'],
            ['/creativecloud.html', 'creativeclou'],
            ['/creativecloud/all-apps-plans.html', 'creati-all-a'],
            ['/acrobat/free-trial-download.html', 'acroba-free'],
            ['/fr/acrobat/free-trial-download.html', 'acroba-free'],
            ['/FR/acrobat/free-trial-download.HTML', 'acroba-free'],
            ['/ca_fr/acrobat/free-trial-download.html', 'acroba-free'],
            ['/mena_en/acrobat/free-trial-download.html', 'acroba-free'],
            ['/products/photoshop.html', 'produc-photo'],
            ['/creativecloud/plans.html', 'creati-plans'],
            ['/express/pricing', 'expres-prici'],
            ['/creativecloud/business/teams.html', 'crea-bus-tea'],
            ['/creativecloud/business/teams/index.html', 'crea-bus-tea'],
            ['/a/b/c/d/e/f/g/h.html', 'a-b-c-d-e-f'],
            ['/uk/creativecloud/plans.html', 'creati-plans'],
            ['/langstore/fr/creativecloud/plans.html', 'creati-plans'],
            ['/Products/Photo%20Shop.html', 'produc-photo'],
            ['/photo%20shop.html', 'photo-shop'],
            ['/photo%zzshop.html', 'photo-zzshop'],
            ['/a_b:c--d-.html', 'a-b-c-d'],
            ['/---/!!!.html', 'home'],
            ['/cc.html', 'cc'],
            ['/fr/cc.html', 'cc'],
            ['/fr/cc/plans.html', 'cc-plans'],
            ['/sea/creativecloud/plans.html', 'creati-plans'],
            ['/zh-hant/creativecloud/plans.html', 'creati-plans'],
            ['/langstore/zh-hant/creativecloud/plans.html', 'creati-plans'],
            ['/langstore/fil/creativecloud/plans.html', 'creati-plans'],
            ['/fr/index.html', 'home'],
            ['/products/frame.io/pricing.html', 'prod-fra-pri'],
        ];
        it('defaults to home without a pathname', () => {
            expect(toPageId()).to.equal('home');
        });

        for (const [pathname, expected] of cases) {
            it(`${JSON.stringify(pathname)} -> ${expected}`, () => {
                const pageId = toPageId(pathname);
                expect(pageId).to.equal(expected);
                expect(pageId).to.match(/^[a-z0-9-]{1,12}$/);
            });
        }
    });

    describe('getCheckoutVia', () => {
        const pageId = toPageId(window.location.pathname);

        it('maps aup-select=on to Challenger-1', () => {
            expect(getCheckoutVia('on')).to.equal(`${pageId}|ch1`);
        });

        it('maps other enabling values to Challenger-2', () => {
            expect(getCheckoutVia('enabled')).to.equal(`${pageId}|ch2`);
            expect(getCheckoutVia('true')).to.equal(`${pageId}|ch2`);
        });

        it('stays within 16 characters', () => {
            const href = window.location.href;
            window.history.replaceState(
                {},
                '',
                '/creativecloud/business/teams/plans/compare.html',
            );
            try {
                expect(getCheckoutVia('on')).to.have.lengthOf(16);
            } finally {
                window.history.replaceState({}, '', href);
            }
        });
    });
});
