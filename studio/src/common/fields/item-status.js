import { html, nothing } from 'lit';
import { isExplicitEmptySentinel } from '../../../../io/www/src/fragment/utils/explicit-empty.js';

/** Item state of a multifield item inherited from a baseline (other states are the variation ones, e.g. `overridden`). */
export const BASELINE_FIELD_STATE = 'baseline';

/** The parent multifield skips re-rendering while focus is inside an item, which would keep the item's state stale. */
export function blurFocusedElement(root) {
    let element = root.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    element?.blur();
}

const FILE_URL = /^(https?:)?\/\/|^\//;

/** Plain text of an inherited value as shown in the "Baseline: ..." line; the full text is kept (CSS ellipsis clips it). */
export function inheritedText(value) {
    if (Array.isArray(value)) {
        const titles = value.map((item) => (typeof item === 'string' ? item : (item?.title ?? item?.id))).filter(Boolean);
        return titles.length ? titles.join(', ') : '-';
    }
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (value === null || value === undefined) return '-';
    const text = String(value).trim();
    if (!text || isExplicitEmptySentinel(text)) return '-';
    if (text === 'true' || text === 'false') return text === 'true' ? 'On' : 'Off';
    if (text.startsWith('<')) {
        const plain = (new DOMParser().parseFromString(text, 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();
        return plain || '-';
    }
    if (FILE_URL.test(text) && !/\s/.test(text)) {
        const name = text.split(/[?#]/)[0].split('/').filter(Boolean).pop();
        if (name?.includes('.')) return name;
    }
    return text;
}

/** Button resetting one overridden field; the `aria-label` names the value it restores. */
export function resetButton({ prefix, text, onReset, className = '' }) {
    return html`<sp-action-button
        quiet
        class="field-status-reset ${className}"
        aria-label="Reset to ${prefix} value: ${text}"
        @click=${(event) => {
            event.preventDefault();
            event.currentTarget.blur();
            onReset(event);
        }}
        ><sp-icon-undo slot="icon"></sp-icon-undo
    ></sp-action-button>`;
}

/** The inherited value line: `Baseline: "<value>"`; only the value is clipped so the closing quote stays visible. */
export function inheritedValueLine({ prefix, text }) {
    return html`<div class="field-status-indicator field-status-indicator--inherited">
        <sp-icon-unlink class="field-status-icon"></sp-icon-unlink>
        <span class="field-status-text"
            ><span class="field-status-label">${prefix}: "</span><span class="field-status-value" title=${text}>${text}</span
            ><span class="field-status-label">"</span></span
        >
    </div>`;
}

/** An overridden field with its own reset button on the right and its inherited value under it. */
export function overrideStatus({ prefix, text, onReset, field = nothing }) {
    return html`<div class="field-status-row">${field}${resetButton({ prefix, text, onReset })}</div>
        ${inheritedValueLine({ prefix, text })}`;
}

/** Status line under a multifield item: the inherited value and a reset button firing a composed `restore-field` event. */
export function itemStatusIndicator(fieldState, { prefix = 'Baseline', text = '-', field = nothing } = {}) {
    if (fieldState !== 'overridden') return field;
    return overrideStatus({
        prefix,
        text,
        field,
        onReset: (event) =>
            event.currentTarget.dispatchEvent(new CustomEvent('restore-field', { bubbles: true, composed: true })),
    });
}
