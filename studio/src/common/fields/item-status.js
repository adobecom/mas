import { html, nothing } from 'lit';
import { isExplicitEmptySentinel } from '../../../../io/www/src/fragment/utils/explicit-empty.js';

/** Item state of a multifield item inherited from a baseline (other states are the variation ones, e.g. `overridden`). */
export const BASELINE_FIELD_STATE = 'baseline';

/** Inherited text of an empty value; rendered as the unquoted word "empty". */
export const EMPTY_INHERITED_TEXT = '';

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
        return titles.length ? titles.join(', ') : EMPTY_INHERITED_TEXT;
    }
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (value === null || value === undefined) return EMPTY_INHERITED_TEXT;
    const text = String(value).trim();
    if (!text || isExplicitEmptySentinel(text)) return EMPTY_INHERITED_TEXT;
    if (text === 'true' || text === 'false') return text === 'true' ? 'On' : 'Off';
    if (text.startsWith('<')) {
        const plain = (new DOMParser().parseFromString(text, 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();
        return plain || EMPTY_INHERITED_TEXT;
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
        aria-label="Reset to ${prefix} value: ${text === EMPTY_INHERITED_TEXT ? 'empty' : text}"
        @click=${(event) => {
            event.preventDefault();
            event.currentTarget.blur();
            onReset(event);
        }}
        ><sp-icon-undo slot="icon"></sp-icon-undo
    ></sp-action-button>`;
}

/** The inherited value line: `Baseline: "<value>"` or `Baseline: empty`; only the value is clipped so the closing quote stays visible. */
export function inheritedValueLine({ prefix, text }) {
    const value =
        text === EMPTY_INHERITED_TEXT
            ? html`<span class="field-status-label">${prefix}: </span><span class="field-status-value">empty</span>`
            : html`<span class="field-status-label">${prefix}: "</span
                  ><span class="field-status-value" title=${text}>${text}</span><span class="field-status-label">"</span>`;
    return html`<div class="field-status-indicator field-status-indicator--inherited">
        <sp-icon-unlink class="field-status-icon"></sp-icon-unlink>
        <span class="field-status-text">${value}</span>
    </div>`;
}

/** A field in a stable `.field-status-row`; only the reset button and inherited line depend on `overridden`, so the field is never re-created. */
export function fieldStatus({ overridden, prefix, text, onReset, field = nothing }) {
    return html`<div class="field-status-row">${field}${overridden ? resetButton({ prefix, text, onReset }) : nothing}</div>
        ${overridden ? inheritedValueLine({ prefix, text }) : nothing}`;
}

/** An overridden field with its own reset button on the right and its inherited value under it. */
export function overrideStatus(args) {
    return fieldStatus({ ...args, overridden: true });
}

/** Status line under a multifield item: the inherited value and a reset button firing a composed `restore-field` event. */
export function itemStatusIndicator(fieldState, { prefix = 'Baseline', text = EMPTY_INHERITED_TEXT, field = nothing } = {}) {
    return fieldStatus({
        overridden: fieldState === 'overridden',
        prefix,
        text,
        field,
        onReset: (event) =>
            event.currentTarget.dispatchEvent(new CustomEvent('restore-field', { bubbles: true, composed: true })),
    });
}
