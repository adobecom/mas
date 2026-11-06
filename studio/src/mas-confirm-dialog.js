import { LitElement, html, css, nothing } from 'lit';
import Store from './store.js';
import ReactiveController from './reactivity/reactive-controller.js';

let resolver;

export function confirmation(options) {
    return new Promise((resolve) => {
        Store.confirmDialogOptions.set(options);
        resolver = resolve;
    });
}

class MasConfirmDialog extends LitElement {
    static properties = {
        approved: { state: true },
    };

    #previousOptions = null;

    static styles = css`
        .confirm-dialog-overlay {
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background-color: transparent;
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1500;
        }

        .confirm-dialog-overlay sp-dialog-wrapper {
            max-width: 100vw;
            background: var(--spectrum-white);
            border-radius: 16px;
        }

        .warning-overlay::part(dialog) {
            inset: 50% auto auto 50%;
            transform: translate(-50%, -50%);
        }

        .warning-dialog {
            --mod-dialog-min-inline-size: 0;
            --mod-dialog-confirm-padding-grid: 20px;
            --mod-dialog-confirm-title-text-size: 18px;
            --mod-dialog-confirm-buttongroup-padding-top: 12px;
            width: 560px;
            max-width: calc(100vw - 32px);
            max-height: calc(100dvh - 32px);
            border-radius: 16px;
            background: var(--spectrum-background-layer-1-color, #fff);
        }

        .warning-heading {
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .warning-heading sp-icon {
            flex-shrink: 0;
            color: var(--spectrum-orange-900, #e66f00);
        }

        .warning-summary {
            margin: 0 0 12px;
            font-size: 14px;
            line-height: 1.6;
        }

        .warning-panel {
            padding: 12px;
            border-radius: 8px;
            background: #fff6e8;
        }

        .warning-panel-heading {
            display: flex;
            align-items: flex-start;
            gap: 8px;
            margin-bottom: 12px;
            font-size: 12px;
            line-height: 1.5;
        }

        .warning-panel-heading sp-icon {
            flex-shrink: 0;
            margin-top: 2px;
        }

        .warning-panel-heading p {
            margin: 0;
        }

        .warning-fragments {
            max-height: 280px;
            overflow-y: auto;
            margin: 0;
            padding: 0 12px;
            border-radius: 6px;
            background: var(--spectrum-background-layer-1-color, #fff);
            list-style: none;
        }

        .warning-fragment {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
            padding: 10px 0;
        }

        .warning-fragment + .warning-fragment {
            border-top: 1px solid var(--spectrum-gray-200, #e6e6e6);
        }

        .warning-fragment-info {
            min-width: 0;
        }

        .warning-fragment-title {
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: 12px;
            line-height: 1.5;
        }

        .warning-fragment-metadata {
            color: var(--spectrum-gray-600, #6e6e6e);
            font-size: 11px;
            line-height: 1.5;
            overflow-wrap: anywhere;
        }

        .warning-fragment sp-link {
            flex-shrink: 0;
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 12px;
        }

        .publish-summary {
            display: grid;
            grid-template-columns: 108px minmax(0, 1fr);
            gap: 12px;
            padding: 16px;
            margin: 0 0 12px;
            border-radius: 8px;
            background: var(--spectrum-gray-100, #f8f8f8);
            font-size: 12px;
            line-height: 1.5;
        }

        .publish-summary dt {
            color: var(--spectrum-gray-600, #6e6e6e);
        }

        .publish-summary dd {
            margin: 0;
            overflow-wrap: anywhere;
        }

        .publish-approval {
            margin-top: 16px;
        }
    `;

    constructor() {
        super();
        this.approved = false;
        this.reactiveController = new ReactiveController(this, [Store.confirmDialogOptions]);
    }

    get options() {
        return Store.confirmDialogOptions.get();
    }

    willUpdate() {
        if (this.options !== this.#previousOptions) {
            this.#previousOptions = this.options;
            this.approved = false;
        }
    }

    handleDialogAction(result) {
        if (result && this.options.approvalLabel && !this.approved) return;
        Store.confirmDialogOptions.set(null);
        resolver(result);
        resolver = null;
    }

    get warningDialog() {
        const { title, content, approvalLabel, confirmLabel = 'Confirm', cancelLabel = 'Cancel' } = this.options;
        const isPublish = this.options.variant === 'publish';
        return html`
            <sp-underlay open></sp-underlay>
            <sp-overlay
                class="warning-overlay"
                type="modal"
                open
                @sp-closed=${(event) => {
                    if (event.target === event.currentTarget && this.options) this.handleDialogAction(false);
                }}
            >
                <sp-dialog id="global-confirm-dialog" class="warning-dialog" no-divider>
                    <h2 slot="heading" class="warning-heading">
                        ${isPublish
                            ? nothing
                            : html`<sp-icon size="s" aria-hidden="true">
                                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25">
                                      <path d="M8 1 15 8 8 15 1 8Z" stroke-linejoin="round"></path>
                                      <path d="M8 4.5v4M8 10.5v1" stroke-linecap="round"></path>
                                  </svg>
                              </sp-icon>`}
                        ${title}
                    </h2>
                    <div>
                        ${content}
                        ${approvalLabel
                            ? html`<sp-checkbox
                                  class="publish-approval"
                                  size="s"
                                  .checked=${this.approved}
                                  @change=${(event) => {
                                      this.approved = event.target.checked;
                                  }}
                                  >${approvalLabel}</sp-checkbox
                              >`
                            : nothing}
                    </div>
                    <sp-button
                        slot="button"
                        size="s"
                        variant="secondary"
                        treatment="outline"
                        @click=${() => this.handleDialogAction(false)}
                        >${cancelLabel}</sp-button
                    >
                    <sp-button
                        slot="button"
                        size="s"
                        variant=${isPublish ? 'accent' : 'primary'}
                        ?disabled=${!!approvalLabel && !this.approved}
                        @click=${() => this.handleDialogAction(true)}
                        >${confirmLabel}</sp-button
                    >
                </sp-dialog>
            </sp-overlay>
        `;
    }

    render() {
        if (!this.options) return nothing;
        if (['warning', 'publish'].includes(this.options.variant)) {
            return html`<div class="confirm-dialog-overlay">${this.warningDialog}</div>`;
        }
        const { variant, title, content, confirmLabel = 'Confirm', cancelLabel = 'Cancel' } = this.options;
        return html`<div class="confirm-dialog-overlay">
            <sp-dialog-wrapper
                open
                underlay
                id="global-confirm-dialog"
                .headline=${title}
                .variant=${variant || 'negative'}
                .confirmLabel=${confirmLabel}
                .cancelLabel=${cancelLabel}
                @confirm=${() => this.handleDialogAction(true)}
                @cancel=${() => this.handleDialogAction(false)}
            >
                <div>${content}</div>
            </sp-dialog-wrapper>
        </div>`;
    }
}

customElements.define('mas-confirm-dialog', MasConfirmDialog);
