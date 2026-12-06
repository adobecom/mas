import { expect } from '@esm-bundle/chai';
import { html } from 'lit';
import { fixture } from '@open-wc/testing-helpers/pure';
import '../../src/swc.js';
import '../../src/editors/variant-picker.js';
import { getVariantTreeData, VARIANTS, VARIANT_NAMES } from '../../src/editors/variant-picker.js';
import { SURFACES } from '../../src/constants.js';
import { spTheme } from '../utils.js';

const names = (surface) => getVariantTreeData(surface).map(({ name }) => name);

describe('candy variant availability', () => {
    it('is listed on the sandbox surface', () => {
        expect(names('sandbox')).to.include('candy');
    });

    it('is excluded from every other surface', () => {
        const others = Object.values(SURFACES)
            .map(({ name }) => name)
            .filter((name) => name !== 'sandbox');
        expect(others).to.not.be.empty;
        for (const surface of others) {
            expect(names(surface), surface).to.not.include('candy');
        }
    });

    it('keeps nala equal to every variant except candy', () => {
        const expected = VARIANTS.filter((v) => v.value !== VARIANT_NAMES.ALL && v.value !== VARIANT_NAMES.CANDY).map(
            (v) => v.value,
        );
        expect(names('nala')).to.have.members(expected);
    });

    it('lists candy in a sandbox picker only', async () => {
        const values = async (surface) => {
            const el = await fixture(html`<variant-picker surface=${surface}></variant-picker>`, { parentNode: spTheme() });
            return [...el.shadowRoot.querySelectorAll('sp-menu-item')].map((item) => item.getAttribute('value'));
        };
        expect(await values('sandbox')).to.include('candy');
        expect(await values('acom')).to.not.include('candy');
    });

    it('selects candy on the sandbox picker', async () => {
        const el = await fixture(html`<variant-picker surface="sandbox"></variant-picker>`, { parentNode: spTheme() });
        const picker = el.shadowRoot.querySelector('sp-picker');
        picker.value = 'candy';
        picker.dispatchEvent(new Event('change', { bubbles: true }));
        await el.updateComplete;
        expect(el.value).to.equal('candy');
    });
});
