import { expect } from '@esm-bundle/chai';
import { html } from 'lit';
import { fixture } from '@open-wc/testing-helpers/pure';
import '../src/swc.js';
import '../src/mas-toast.js';
import Events from '../src/events.js';

describe('mas-toast', () => {
    async function setup() {
        const theme = await fixture(
            html`<sp-theme system="spectrum-two" color="light" scale="medium"><mas-toast></mas-toast></sp-theme>`,
        );
        const el = theme.querySelector('mas-toast');
        const [regular, long] = el.shadowRoot.querySelectorAll('sp-toast');
        return { regular, long };
    }

    it('shows a regular toast that auto-closes', async () => {
        const { regular } = await setup();
        Events.toast.emit({ variant: 'info', content: 'hello' });
        expect([regular.textContent, regular.open, regular.timeout]).to.deep.equal(['hello', true, 6000]);
    });

    it('shows a long toast that closes after 30 seconds', async () => {
        const { long } = await setup();
        Events.toast.emit({ variant: 'warning', content: 'hello', long: true });
        expect([long.textContent, long.open, long.timeout]).to.deep.equal(['hello', true, 30000]);
    });

    it('keeps a long toast when a regular toast follows', async () => {
        const { long } = await setup();
        Events.toast.emit({ variant: 'warning', content: 'keep me', long: true });
        Events.toast.emit({ variant: 'positive', content: 'saved' });
        expect([long.textContent, long.open]).to.deep.equal(['keep me', true]);
    });

    it('shows a yellow warning toast with a Warning header', async () => {
        const { long } = await setup();
        Events.toast.emit({ warning: true, content: 'slow', long: true });
        expect(long.classList.contains('warning')).to.be.true;
        expect(long.variant).to.equal('');
        expect(long.firstElementChild.tagName).to.equal('STRONG');
        expect(long.firstElementChild.textContent).to.equal('Warning');
        expect(long.textContent).to.contain('slow');
        expect(getComputedStyle(long).getPropertyValue('--mod-toast-background-color-default')).to.not.equal('');
    });

    it('gives the warning dismiss icon the same dark color as its text', async () => {
        const { long } = await setup();
        Events.toast.emit({ warning: true, content: 'slow', long: true });
        await long.updateComplete;
        const close = long.shadowRoot.querySelector('sp-close-button');
        await close.updateComplete;
        const icon = close.shadowRoot.querySelector('.icon');

        expect(getComputedStyle(icon).color).to.equal(getComputedStyle(long.shadowRoot.querySelector('.content')).color);
        expect(getComputedStyle(icon).color).to.not.equal('rgb(255, 255, 255)');
    });

    it('keeps regular toasts free of the warning style', async () => {
        const { regular } = await setup();
        Events.toast.emit({ variant: 'positive', content: 'saved' });
        expect(regular.classList.contains('warning')).to.be.false;
        expect(regular.querySelector('strong')).to.be.null;
        expect([regular.variant, regular.textContent, regular.timeout]).to.deep.equal(['positive', 'saved', 6000]);
    });

    it('drops the warning style when a negative long toast follows', async () => {
        const { long } = await setup();
        Events.toast.emit({ warning: true, content: 'slow', long: true });
        Events.toast.emit({ variant: 'negative', content: 'failed', long: true });
        expect(long.classList.contains('warning')).to.be.false;
        expect(long.querySelector('strong')).to.be.null;
        expect([long.variant, long.textContent]).to.deep.equal(['negative', 'failed']);
    });

    it('takes no space while a toast is closed', async () => {
        const { long } = await setup();
        expect(getComputedStyle(long).display).to.equal('none');
    });
});
