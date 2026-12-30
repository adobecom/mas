import { expect } from '@esm-bundle/chai';
import {
    classifyVariationByPath,
    getRegionalDefaultLocale,
    resolveLocaleVariationParentPath,
    resolvePromoVariationParentPath,
    VARIATION_SEARCH_TABS,
} from '../src/utils/variation-search.js';
import { ROOT_PATH } from '../src/constants.js';

describe('classifyVariationByPath', () => {
    it('classifies grouped (pzn) variation', () => {
        const path = `${ROOT_PATH}/acom/en_US/photoshop/pzn/my-card`;
        expect(classifyVariationByPath(path)).to.deep.equal({
            isVariation: true,
            tab: VARIATION_SEARCH_TABS.GROUPED,
        });
    });

    it('classifies promo variation', () => {
        const path = `${ROOT_PATH}/acom/en_US/promotions/summer-sale/my-card`;
        expect(classifyVariationByPath(path).tab).to.equal(VARIATION_SEARCH_TABS.PROMOTION);
    });

    it('classifies promo variation of a grouped variation as promotion', () => {
        const path = `${ROOT_PATH}/acom/en_US/promotions/summer-sale/photoshop/pzn/my-card`;
        expect(classifyVariationByPath(path)).to.deep.equal({
            isVariation: true,
            tab: VARIATION_SEARCH_TABS.PROMOTION,
        });
    });

    it('classifies locale variation', () => {
        const path = `${ROOT_PATH}/acom/fr_CA/my-card`;
        expect(classifyVariationByPath(path).tab).to.equal(VARIATION_SEARCH_TABS.LOCALE);
    });

    it('returns non-variation for default-locale parent', () => {
        const path = `${ROOT_PATH}/acom/en_US/my-card`;
        expect(classifyVariationByPath(path).isVariation).to.be.false;
    });

    it('classifies a regional locale path as a locale variation even without a parent', () => {
        const path = `${ROOT_PATH}/sandbox/en_CA/orphan-card`;
        expect(classifyVariationByPath(path).tab).to.equal(VARIATION_SEARCH_TABS.LOCALE);
    });

    it('returns non-variation for a translation default locale', () => {
        const path = `${ROOT_PATH}/acom/fr_FR/my-card`;
        expect(classifyVariationByPath(path).isVariation).to.be.false;
    });
});

describe('getRegionalDefaultLocale', () => {
    it('returns the default locale of a regional locale folder', () => {
        expect(getRegionalDefaultLocale(`${ROOT_PATH}/acom/en_CA/my-card`)).to.equal('en_US');
    });

    it('returns null for a default locale folder', () => {
        expect(getRegionalDefaultLocale(`${ROOT_PATH}/acom/en_US/my-card`)).to.equal(null);
    });

    it('resolves the locale against an explicit surface', () => {
        expect(getRegionalDefaultLocale(`${ROOT_PATH}/sandbox/fr_CA/my-card`, 'acom')).to.equal('fr_FR');
    });
});

describe('resolveLocaleVariationParentPath', () => {
    it('replaces regional locale with default locale', () => {
        const path = `${ROOT_PATH}/acom/fr_CA/my-card`;
        const parent = resolveLocaleVariationParentPath(path);
        expect(parent).to.equal(`${ROOT_PATH}/acom/fr_FR/my-card`);
    });
});

describe('resolvePromoVariationParentPath', () => {
    it('resolves default fragment path candidates from promo variation path', () => {
        const path = `${ROOT_PATH}/acom/en_US/promotions/summer-sale/my-card`;
        const candidates = resolvePromoVariationParentPath(path);
        expect(candidates).to.deep.equal([`${ROOT_PATH}/acom/en_US/my-card`]);
    });
});
