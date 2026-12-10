import { LitElement, html, unsafeCSS } from 'lit';
import { toRelativeAssetUrl, redirectDexterToMiloDam } from './utils.js';
import { styles } from './merch-icon.css.js';

// Self-contained tooltip detection for MAS
function hasSpectrumTooltip() {
    return (
        customElements.get('sp-tooltip') !== undefined ||
        document.querySelector('sp-theme') !== null
    );
}

export default class MerchIcon extends LitElement {
    static properties = {
        size: { type: String, attribute: true },
        src: { type: String, attribute: true },
        alt: { type: String, attribute: true },
        href: { type: String, attribute: true },
        loading: { type: String, attribute: true },
    };

    constructor() {
        super();
        this.size = 'm';
        this.alt = '';
        this.loading = 'lazy';
    }

    connectedCallback() {
        super.connectedCallback();
        setTimeout(() => this.handleTooltips(), 0);
    }

    handleTooltips() {
        if (hasSpectrumTooltip()) return;

        const tooltipElements = this.querySelectorAll(
            'sp-tooltip, overlay-trigger',
        );

        tooltipElements.forEach((element) => {
            let content = '';
            let placement = 'top';

            if (element.tagName === 'SP-TOOLTIP') {
                content = element.textContent;
                placement = element.getAttribute('placement') || 'top';
            } else if (element.tagName === 'OVERLAY-TRIGGER') {
                const tooltip = element.querySelector('sp-tooltip');
                if (tooltip) {
                    content = tooltip.textContent;
                    placement =
                        tooltip.getAttribute('placement') ||
                        element.getAttribute('placement') ||
                        'top';
                }
            }

            if (content) {
                const masMnemonic = document.createElement('mas-mnemonic');
                masMnemonic.setAttribute('content', content);
                masMnemonic.setAttribute('placement', placement);

                const img = this.querySelector('img');
                const link = this.querySelector('a');

                if (link && link.contains(img)) {
                    masMnemonic.appendChild(link);
                } else if (img) {
                    masMnemonic.appendChild(img);
                }

                this.innerHTML = '';
                this.appendChild(masMnemonic);

                import('./mas-mnemonic.js');
            }

            element.remove();
        });
    }

    render() {
        const { href } = this;
        const miloDamSrc = redirectDexterToMiloDam(this.src);
        const src = toRelativeAssetUrl(miloDamSrc);
        return href
            ? html`<a href="${href}">
                  <img
                      src="${src}"
                      alt="${this.alt}"
                      loading="${this.loading}"
                  />
              </a>`
            : html` <img
                  src="${src}"
                  alt="${this.alt}"
                  loading="${this.loading}"
              />`;
    }

    static styles = unsafeCSS(styles);
}

customElements.define('merch-icon', MerchIcon);
