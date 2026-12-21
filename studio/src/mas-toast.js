import { LitElement, html, css } from 'lit';
import Events from './events.js';

class MasToast extends LitElement {
    static styles = css`
        :host {
            position: fixed;
            bottom: 10%;
            z-index: 1000;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            gap: 8px;
        }

        sp-toast:not([open]) {
            display: none;
        }

        .long {
            --mod-toast-negative-background-color-default: var(--spectrum-orange-900);
        }

        .warning {
            --mod-toast-background-color-default: var(--spectrum-yellow-400, #f8d904);
            --mod-toast-text-and-icon-color: var(--spectrum-gray-900, #222);
            --mod-closebutton-icon-color-default: var(--spectrum-gray-900, #222);
            --mod-closebutton-focus-indicator-color: var(--spectrum-gray-900, #222);
        }

        .warning strong {
            display: block;
            font-weight: bold;
        }
    `;

    constructor() {
        super();
        this.show = this.show.bind(this);
    }

    connectedCallback() {
        super.connectedCallback();
        Events.toast.subscribe(this.show);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        Events.toast.unsubscribe(this.show);
    }

    show({ variant, content, long = false, warning = false }) {
        const toast = this.shadowRoot.querySelector(long ? '.long' : '.auto-close');
        if (!toast) return;
        toast.classList.toggle('warning', warning);
        if (warning) {
            const header = document.createElement('strong');
            header.textContent = 'Warning';
            toast.replaceChildren(header, content);
            toast.variant = '';
        } else {
            toast.textContent = content;
            toast.variant = variant;
        }
        toast.open = true;
    }

    render() {
        return html`
            <sp-toast class="auto-close" timeout="6000"></sp-toast>
            <sp-toast class="long" timeout="30000"></sp-toast>
        `;
    }
}

customElements.define('mas-toast', MasToast);
