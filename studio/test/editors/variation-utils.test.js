import { expect } from '@esm-bundle/chai';
import {
    effectiveIsVariation,
    isGroupedVariationFragment,
    pznTagsValue,
    normalizePznTagIds,
    getTagsFieldState,
    getGeoTags,
    getGroupedVariationTagsValue,
    getPromoVariationGeoTagsValue,
    getPromoVariationPersonalizationTagsValue,
    getPromoVariationPersonalizationTagLabels,
    getPromotionCode,
    getVariationTabItems,
    hasAnyVariationTabItems,
    listPromotionVariations,
    countryTagLeafToLocaleCode,
    normalizePznTagToLocaleCode,
    getCtaKeyIssues,
    summarizeCtaKeyIssues,
    VARIATION_TABS,
    parseCtas,
} from '../../src/editors/variation-utils.js';

describe('variation-utils', () => {
    describe('getGeoTags', () => {
        it('keeps geo tags and drops personalization tags and empty values', () => {
            expect(getGeoTags(['mas:pzn/pzn-edu', '', 'mas:pzn/country/fr'])).to.deep.equal(['mas:pzn/country/fr']);
        });
    });

    describe('parseCtas', () => {
        it('preserves CTA metadata without deriving label formatting from variants', () => {
            const ctas = parseCtas(
                '<strong><a class="secondary" data-key="trial" href="/trial">Trial</a></strong>' +
                    '<em><a class="primary" data-key="buy" href="/buy">Buy</a></em>' +
                    '<strong><a class="secondary-link" data-key="details" href="/details">Details</a></strong>',
            );
            expect(ctas).to.deep.equal([
                { text: 'Trial', href: '/trial', key: 'trial', className: 'secondary' },
                { text: 'Buy', href: '/buy', key: 'buy', className: 'primary' },
                { text: 'Details', href: '/details', key: 'details', className: 'secondary-link' },
            ]);
        });

        it('extracts plain labels from legacy wrapper-only CTAs', () => {
            const ctas = parseCtas('<strong><a href="/buy">Buy</a></strong><em><a href="/trial">Trial</a></em>');
            expect(ctas).to.deep.equal([
                { text: 'Buy', href: '/buy', key: null, className: '' },
                { text: 'Trial', href: '/trial', key: null, className: '' },
            ]);
        });
    });
    it('effectiveIsVariation requires a parent fragment', () => {
        expect(effectiveIsVariation({ path: '/foo' }, null, true)).to.equal(false);
        expect(effectiveIsVariation({ path: '/foo' }, { path: '/parent' }, true)).to.equal(true);
    });

    describe('getCtaKeyIssues', () => {
        it('reports no issues for unique keys', () => {
            const issues = getCtaKeyIssues([{ key: 'a' }, { key: 'b' }]);
            expect(issues).to.deep.equal({ missingCount: 0, duplicateKeys: [], hasIssues: false });
        });

        it('counts anchors missing a key', () => {
            const issues = getCtaKeyIssues([{ key: 'a' }, { key: null }, { key: '' }]);
            expect(issues.missingCount).to.equal(2);
            expect(issues.duplicateKeys).to.deep.equal([]);
            expect(issues.hasIssues).to.equal(true);
        });

        it('lists keys shared by more than one anchor', () => {
            const issues = getCtaKeyIssues([{ key: 'dup' }, { key: 'dup' }, { key: 'dup' }, { key: 'ok' }]);
            expect(issues.duplicateKeys).to.deep.equal(['dup']);
            expect(issues.hasIssues).to.equal(true);
        });

        it('tolerates an empty list', () => {
            expect(getCtaKeyIssues().hasIssues).to.equal(false);
        });
    });

    describe('summarizeCtaKeyIssues', () => {
        it('joins missing and duplicate counts', () => {
            expect(summarizeCtaKeyIssues({ missingCount: 2, duplicateKeys: ['a'] })).to.equal(
                '2 without a reference key, 1 duplicated',
            );
        });

        it('is empty when there is nothing to report', () => {
            expect(summarizeCtaKeyIssues()).to.equal('');
        });
    });

    describe('countryTagLeafToLocaleCode', () => {
        it('maps a bare country to the surface region locale', () => {
            expect(countryTagLeafToLocaleCode('au', 'acom', 'en')).to.equal('en_AU');
            expect(countryTagLeafToLocaleCode('SG', 'acom', 'en')).to.equal('en_SG');
        });

        it('prefers the requested language for multi-language countries', () => {
            expect(countryTagLeafToLocaleCode('CA', 'acom', 'fr')).to.equal('fr_CA');
            expect(countryTagLeafToLocaleCode('CA', 'acom', 'en')).to.equal('en_CA');
        });

        it('returns null for a country the surface does not serve', () => {
            expect(countryTagLeafToLocaleCode('ZZ', 'acom', 'en')).to.equal(null);
        });

        it('returns null without a surface', () => {
            expect(countryTagLeafToLocaleCode('AU', undefined, 'en')).to.equal(null);
        });
    });

    describe('normalizePznTagToLocaleCode', () => {
        it('passes a locale tag through unchanged', () => {
            expect(normalizePznTagToLocaleCode('mas:pzn/locale/en_US', 'acom', 'en')).to.equal('en_US');
        });

        it('maps a country tag to the surface locale', () => {
            expect(normalizePznTagToLocaleCode('mas:pzn/country/tr', 'acom', 'en')).to.equal('en_TR');
            expect(normalizePznTagToLocaleCode('mas:pzn/country/au', 'acom', 'en')).to.equal('en_AU');
        });

        it('returns null for a non-geo pzn tag', () => {
            expect(normalizePznTagToLocaleCode('mas:pzn/segment/edu', 'acom', 'en')).to.equal(null);
        });
    });

    it('isGroupedVariationFragment matches /pzn/ paths', () => {
        // Mirror Fragment.isGroupedVariationPath which keys off "/pzn/" segment.
        expect(isGroupedVariationFragment({ path: '/content/dam/mas/x/pzn/y' })).to.equal(true);
        expect(isGroupedVariationFragment({ path: '/content/dam/mas/x/y' })).to.equal(false);
    });

    it('getPromoVariationGeoTagsValue keeps only geo-shaped tags', () => {
        const fragment = {
            getFieldValues: (name) => (name === 'pznTags' ? ['mas:pzn/edu', 'mas:pzn/country/ar'] : []),
        };
        expect(getPromoVariationGeoTagsValue(fragment)).to.equal('mas:pzn/country/ar');
    });

    it('getPromoVariationGeoTagsValue treats mas:locale/ tags as geo-shaped too', () => {
        const fragment = {
            getFieldValues: (name) => (name === 'pznTags' ? ['mas:pzn/edu', 'mas:locale/fr_FR'] : []),
        };
        expect(getPromoVariationGeoTagsValue(fragment)).to.equal('mas:locale/fr_FR');
    });

    it('getPromoVariationPersonalizationTagsValue keeps only non-geo tags', () => {
        const fragment = {
            getFieldValues: (name) => (name === 'pznTags' ? ['mas:pzn/edu', 'mas:pzn/country/ar'] : []),
        };
        expect(getPromoVariationPersonalizationTagsValue(fragment)).to.equal('mas:pzn/edu');
    });

    it('getPromoVariationPersonalizationTagLabels returns only the leaf value(s), not the full tag id', () => {
        const fragment = {
            getFieldValues: (name) => (name === 'pznTags' ? ['mas:pzn/edu', 'mas:pzn/smb', 'mas:pzn/country/ar'] : []),
        };
        expect(getPromoVariationPersonalizationTagLabels(fragment)).to.equal('edu, smb');
    });

    it('pznTagsValue joins non-empty tag values', () => {
        const fragment = { getFieldValues: (name) => (name === 'pznTags' ? ['a', '', 'b'] : []) };
        expect(pznTagsValue(fragment)).to.equal('a,b');
    });

    it('normalizePznTagIds dedupes, trims, and converts entries', () => {
        const result = normalizePznTagIds([' mas:locale/fr_FR ', 'mas:locale/fr_FR', 'mas:locale/de_DE']);
        expect(result).to.have.lengthOf(2);
    });

    it('getTagsFieldState returns no-parent when not a variation', () => {
        const fragment = { tags: [{ id: 'a' }] };
        const state = getTagsFieldState({ fragment, localeDefaultFragment: null, isVariation: false });
        expect(state).to.equal('no-parent');
    });

    it('provides the shared variation tabs', () => {
        expect(VARIATION_TABS.map((tab) => tab.id)).to.deep.equal(['locale', 'promotion', 'grouped']);
        expect(VARIATION_TABS.map((tab) => tab.label)).to.deep.equal(['Locale', 'Promotion', 'Grouped variation']);
    });

    it('lists promotion variations from variation paths and references', () => {
        const promoRef = { path: '/content/dam/mas/sandbox/en_US/cards/promo', tags: [{ id: 'mas:promotion/spring' }] };
        const fragment = {
            getVariations: () => ['/content/dam/mas/sandbox/en_US/cards/promo', '/content/dam/mas/sandbox/en_US/pzn/grouped'],
            references: [
                promoRef,
                { path: '/content/dam/mas/sandbox/en_US/pzn/grouped', tags: [{ id: 'mas:promotion/fall' }] },
            ],
        };
        expect(listPromotionVariations(fragment)).to.deep.equal([promoRef]);
        expect(getVariationTabItems(fragment, 'promotion')).to.deep.equal([promoRef]);
        expect(hasAnyVariationTabItems(fragment)).to.equal(true);
    });

    it('reads grouped tags and promo code from plain fragments', () => {
        const fragment = {
            fields: [
                { name: 'pznTags', values: ['mas:locale/fr_FR', ''] },
                { name: 'promoCode', values: ['PROMO'] },
            ],
        };
        expect(getGroupedVariationTagsValue(fragment)).to.equal('mas:locale/fr_FR');
        expect(getPromotionCode(fragment)).to.equal('PROMO');
    });
});
