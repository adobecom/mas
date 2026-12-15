import { LitElement, html, css, nothing } from 'lit';

class MasSideNavItem extends LitElement {
    static properties = {
        label: { type: String },
        selected: { type: Boolean },
        disabled: { type: Boolean },
        rail: { type: Boolean, reflect: true },
        expanded: { type: Boolean, reflect: true },
    };

    static styles = css`
        :host {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: 12px 8px;
            margin: 4px;
            border-radius: 8px;
            font-size: 12px;
            color: var(--spectrum-gray-800, #292929);
            text-align: center;
            min-height: 52px;
            width: 68px;
            box-sizing: border-box;
            cursor: pointer;
            transition:
                background-color 0.2s ease,
                color 0.2s ease;
            user-select: none;
        }

        :host(:hover:not([disabled])) {
            background-color: rgba(0, 0, 0, 0.04);
        }

        :host([disabled]) {
            opacity: 0.4;
            cursor: not-allowed;
        }

        .icon-container {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 30px;
            height: 30px;
            margin-bottom: 4px;
        }

        :host([selected]) .icon-container {
            background-color: var(--spectrum-gray-900, #000000);
            border-radius: 8px;
        }

        ::slotted(*) {
            width: 20px;
            height: 20px;
            color: var(--spectrum-gray-800, #292929);
        }

        :host([selected]) ::slotted(*) {
            color: var(--spectrum-white, #ffffff);
        }

        .label {
            font-family: 'Adobe Clean', sans-serif;
            font-size: 12px;
            font-weight: inherit;
            line-height: 18px;
            text-align: center;
        }

        :host(.bottom) {
            position: absolute;
            bottom: 0;
            left: 0;
            right: 0;
        }

        :host([rail]) {
            position: relative;
            flex-direction: row;
            justify-content: flex-start;
            gap: 8px;
            width: auto;
            min-height: 36px;
            margin: 2px 0;
            padding: 8px;
            text-align: start;
        }

        :host([rail]) .icon-container {
            margin-bottom: 0;
            flex-shrink: 0;
        }

        :host([rail]) .label {
            flex: 1;
            text-align: start;
            white-space: nowrap;
        }

        :host([rail]:not([expanded])) .label,
        :host([rail]:not([expanded])) .chevron {
            display: none;
        }

        :host([rail][selected]) .icon-container {
            background-color: transparent;
        }

        :host([rail][selected]) ::slotted(*) {
            color: var(--spectrum-gray-800, #292929);
        }

        :host([rail][selected])::before {
            content: '';
            position: absolute;
            left: 0;
            top: 6px;
            bottom: 6px;
            width: 2px;
            border-radius: 1px;
            background-color: var(--spectrum-gray-900, #000000);
        }

        :host([rail][selected]) .label {
            font-weight: 700;
        }

        :host([rail].bottom) {
            position: absolute;
        }

        .chevron {
            flex-shrink: 0;
            width: 12px;
            height: 12px;
        }
    `;

    constructor() {
        super();
        this.handleClick = this.handleClick.bind(this);
    }

    connectedCallback() {
        super.connectedCallback();
        this.addEventListener('click', this.handleClick);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this.removeEventListener('click', this.handleClick);
    }

    handleClick(event) {
        if (this.disabled) {
            event.stopPropagation();
            event.preventDefault();
            return;
        }
        this.dispatchEvent(
            new CustomEvent('nav-click', {
                bubbles: true,
                composed: true,
            }),
        );
    }

    willUpdate() {
        if (!this.rail) return;
        this.setAttribute('aria-label', this.label);
        if (this.expanded) this.removeAttribute('title');
        else this.setAttribute('title', this.label);
    }

    get chevronTemplate() {
        if (!this.rail || !this.expanded) return nothing;
        return html`<sp-icon-chevron-right class="chevron"></sp-icon-chevron-right>`;
    }

    render() {
        return html`
            <div class="icon-container">
                <slot name="icon"></slot>
            </div>
            <div class="label">${this.label}</div>
            ${this.chevronTemplate}
        `;
    }
}

customElements.define('mas-side-nav-item', MasSideNavItem);
