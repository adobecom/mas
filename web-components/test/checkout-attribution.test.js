import { expect } from '@esm-bundle/chai';
import { toPageId } from '../src/checkout-attribution.js';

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
        ];
        for (const [pathname, expected] of cases) {
            it(`${JSON.stringify(pathname)} -> ${expected}`, () => {
                const pageId = toPageId(pathname);
                expect(pageId).to.equal(expected);
                expect(pageId).to.match(/^[a-z0-9-]{1,12}$/);
            });
        }
    });
});
