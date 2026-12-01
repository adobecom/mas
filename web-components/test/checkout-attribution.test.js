import { expect } from '@esm-bundle/chai';
import {
    toPageId,
    getPageId,
    toCheckoutBucket,
    getCheckoutVia,
} from '../src/checkout-attribution.js';

describe('checkout attribution', () => {
    describe('toPageId', () => {
        const cases = [
            ['/', 'home'],
            ['', 'home'],
            ['/index.html', 'home'],
            ['/fr/', 'home'],
            ['/pricing.html', 'pricing'],
            ['/creativecloud.html', 'creativeclou'],
            ['/creativecloud/all-apps-plans.html', 'creati-all-a'],
            ['/acrobat/free-trial-download.html', 'acroba-free'],
            ['/fr/acrobat/free-trial-download.html', 'acroba-free'],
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
        ];
        for (const [pathname, expected] of cases) {
            it(`${JSON.stringify(pathname)} -> ${expected}`, () => {
                const pageId = toPageId(pathname);
                expect(pageId).to.equal(expected);
                expect(pageId).to.match(/^[a-z0-9-]{1,12}$/);
            });
        }
    });

    describe('getPageId', () => {
        let meta;
        afterEach(() => meta?.remove());

        it('prefers the mas-page-id metadata', () => {
            meta = document.createElement('meta');
            meta.name = 'mas-page-id';
            meta.content = ' Catalog Page With Long Name ';
            document.head.append(meta);
            expect(getPageId()).to.equal('catalog-page');
        });

        it('falls back to the current pathname', () => {
            expect(getPageId()).to.equal(toPageId(window.location.pathname));
        });
    });

    describe('toCheckoutBucket', () => {
        it('maps aup-select to the A/B/C bucket', () => {
            expect(toCheckoutBucket(undefined, false)).to.equal('ctl');
            expect(toCheckoutBucket('off', false)).to.equal('ctl');
            expect(toCheckoutBucket('ucv3_in_iframe', true)).to.equal('ch1');
            expect(toCheckoutBucket('on', true)).to.equal('ch2');
            expect(toCheckoutBucket('', true)).to.equal('ch2');
        });
    });

    describe('getCheckoutVia', () => {
        it('joins page id and bucket within 16 characters', () => {
            const via = getCheckoutVia({ checkoutBucket: 'ch1' });
            expect(via).to.match(/^[a-z0-9-]{1,12}\|ch1$/);
            expect(via.length).to.be.at.most(16);
        });

        it('defaults to the control bucket', () => {
            expect(getCheckoutVia()).to.match(/\|ctl$/);
        });
    });
});
