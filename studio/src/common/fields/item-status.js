import { nothing } from 'lit';
import { overrideIndicator } from './override-indicator.js';

/** Item state of a multifield item inherited from a baseline (other states are the variation ones, e.g. `overridden`). */
export const BASELINE_FIELD_STATE = 'baseline';

function dispatchRestore(event) {
    event.currentTarget.blur();
    event.currentTarget.dispatchEvent(new CustomEvent('restore-field', { bubbles: true, composed: true }));
}

/** The parent multifield skips re-rendering while focus is inside an item, which would keep the item's state stale. */
export function blurFocusedElement(root) {
    let element = root.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    element?.blur();
}

/** Under a multifield item: the reset icon and the inherited value of an overridden item; its reset fires a composed `restore-field` event. */
export function itemStatusIndicator(fieldState, { label = 'Baseline', value = '' } = {}) {
    if (fieldState !== 'overridden') return nothing;
    return overrideIndicator({ label, value, onReset: dispatchRestore });
}
