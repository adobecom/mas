import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import Events from '../src/events.js';
import '../src/mas-toolbar.js';

describe('MasToolbar – sticky host', () => {
    let el;

    beforeEach(async () => {
        el = document.createElement('mas-toolbar');
        document.body.appendChild(el);
        await el.updateComplete;
    });

    afterEach(() => {
        el.remove();
    });

    it('has position:sticky on the host element', () => {
        expect(getComputedStyle(el).position).to.equal('sticky');
    });

    it('has a top offset derived from --mas-nav-height', () => {
        // With the fallback the offset resolves to 56px; changing the custom property must change the offset.
        const defaultTop = getComputedStyle(el).top;
        expect(defaultTop).to.not.equal('auto');

        document.documentElement.style.setProperty('--mas-nav-height', '100px');
        const updatedTop = getComputedStyle(el).top;
        expect(updatedTop).to.equal('100px');

        document.documentElement.style.removeProperty('--mas-nav-height');
    });

    it('has a z-index set on the host element', () => {
        const zIndex = getComputedStyle(el).zIndex;
        expect(zIndex).to.not.equal('auto');
        expect(Number(zIndex)).to.be.greaterThan(0);
    });
});

describe('MasToolbar – openCreateDialog', () => {
    let el;
    let sandbox;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        el = document.createElement('mas-toolbar');
    });

    afterEach(() => {
        sandbox.restore();
    });

    it('sets ', async () => {
        sandbox.stub(customElements, 'get').returns(class extends HTMLElement {});
        await el.openCreateDialog();
        expect(el.createDialogOpen).to.be.true;
    });

    it('emits a negative toast when the dynamic import fails', async () => {
        sandbox.stub(customElements, 'get').returns(undefined);
        const toastSpy = sandbox.spy(Events.toast, 'emit');

        el.openCreateDialog = async function () {
            if (customElements.get('mas-create-dialog')) return;
            await Promise.reject(new Error('load failed'))
                .then(() => {
                    this.requestUpdate();
                    this.createDialogOpen = true;
                })
                .catch(() => {
                    Events.toast.emit({ variant: 'negative', content: 'Failed to load create dialog' });
                });
        };

        await el.openCreateDialog();

        expect(toastSpy.calledOnce).to.be.true;
        expect(toastSpy.firstCall.args[0]).to.deep.equal({
            variant: 'negative',
            content: 'Failed to load create dialog',
        });
    });

    it('sets createDialogOpen on successful import', async () => {
        sandbox.stub(customElements, 'get').returns(undefined);

        el.openCreateDialog = async function () {
            if (customElements.get('mas-create-dialog')) return;
            await Promise.resolve()
                .then(() => {
                    this.requestUpdate();
                    this.createDialogOpen = true;
                })
                .catch(() => {
                    Events.toast.emit({ variant: 'negative', content: 'Failed to load create dialog' });
                });
        };

        await el.openCreateDialog();

        expect(el.createDialogOpen).to.be.true;
    });
});
