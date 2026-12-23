import { expect } from '@esm-bundle/chai';
import { html } from 'lit';
import { fixture } from '@open-wc/testing-helpers/pure';

import '../../src/swc.js';
import '../../src/rte/rte-field.js';

const editingArea = (el) => el.shadowRoot.querySelector('.ProseMirror');

describe('rte-field spellcheck opt-in', () => {
    it('leaves the editing area untouched by default', async () => {
        const el = await fixture(html`<rte-field></rte-field>`);
        expect(editingArea(el).hasAttribute('spellcheck')).to.be.false;
    });

    it('sets spellcheck on the editing area when enabled', async () => {
        const el = await fixture(html`<rte-field enable-spellcheck></rte-field>`);
        expect(editingArea(el).getAttribute('spellcheck')).to.equal('true');
    });

    it('adds and removes spellcheck when toggled after render', async () => {
        const el = await fixture(html`<rte-field></rte-field>`);
        el.enableSpellcheck = true;
        await el.updateComplete;
        expect(editingArea(el).getAttribute('spellcheck')).to.equal('true');
        el.enableSpellcheck = false;
        await el.updateComplete;
        expect(editingArea(el).hasAttribute('spellcheck')).to.be.false;
    });

    it('does not leak spellcheck into the serialized value', async () => {
        const el = await fixture(html`<rte-field enable-spellcheck .value=${'<p>hello</p>'}></rte-field>`);
        expect(el.value).to.not.include('spellcheck');
    });
});
