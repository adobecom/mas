import { expect } from '@open-wc/testing';
import { VARIANTS, RECOGNIZED_VARIANT_NAMES, getVariantTreeData } from '../../src/editors/variant-picker.js';
import { TEMPLATE_REQUIRED_FIELDS } from '../../src/constants.js';

describe('variant-picker candy', () => {
    it('lists Candy as a variant', () => {
        expect(VARIANTS.find((v) => v.value === 'candy')?.label).to.equal('Candy');
        expect(RECOGNIZED_VARIANT_NAMES.has('candy')).to.be.true;
    });

    it('offers Candy on sandbox and nala only', () => {
        const candy = VARIANTS.find((v) => v.value === 'candy');
        expect(candy.surfaces.map((s) => s.name).sort()).to.deep.equal(['nala', 'sandbox']);
    });

    it('includes Candy in the sandbox tree data', () => {
        const names = getVariantTreeData('sandbox').map((v) => v.name);
        expect(names).to.include('candy');
    });

    it('requires title, description, prices and ctas', () => {
        expect(TEMPLATE_REQUIRED_FIELDS.candy).to.deep.equal(['cardTitle', 'description', 'prices', 'ctas']);
    });
});
