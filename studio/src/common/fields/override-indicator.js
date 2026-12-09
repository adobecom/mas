import { html } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';

/**
 * Plain text of an inherited value for the "Baseline: …" line: markup is stripped,
 * and with `file` a URL or path is reduced to its filename.
 * @param {string} value inherited field value
 * @param {{ file?: boolean }} [options]
 * @returns {string}
 */
export function formatInheritedValue(value, { file = false } = {}) {
    const text = `${value ?? ''}`.trim();
    if (!text) return '';
    if (file) return text.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? '';
    if (!text.includes('<')) return text;
    return (new DOMParser().parseFromString(text, 'text/html').body.textContent ?? '').trim();
}

/**
 * Reset icon (right of the field) and the line below it with the value the field goes back to.
 * @param {{ label: string, value: string, onReset: () => void, resetClass?: string, slot?: string }} options
 */
export function overrideIndicator({ label, value, onReset, resetClass = 'field-reset-button', slot }) {
    const text = `${label}: "${value}"`;
    const action = `Reset to ${label.toLowerCase()}`;
    return html`
        <sp-action-button
            slot=${ifDefined(slot)}
            class=${resetClass}
            quiet
            title=${action}
            aria-label=${action}
            @click=${(event) => {
                event.preventDefault();
                onReset(event);
            }}
        >
            <sp-icon-undo slot="icon"></sp-icon-undo>
        </sp-action-button>
        <div class="field-inherited-line">
            <sp-icon-unlink class="field-status-icon"></sp-icon-unlink>
            <span class="field-inherited-text" title=${text}>${text}</span>
        </div>
    `;
}
