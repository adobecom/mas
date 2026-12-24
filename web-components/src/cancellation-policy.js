import { SELECTOR_MAS_INLINE_PRICE } from './constants.js';

const hiddenCopies = new WeakMap();

function hideCopy(parent, nodes) {
    for (const node of [...parent.childNodes]) {
        if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches(SELECTOR_MAS_INLINE_PRICE)) continue;
            if (node.querySelector(SELECTOR_MAS_INLINE_PRICE)) {
                hideCopy(node, nodes);
                continue;
            }
        } else if (node.nodeType === Node.COMMENT_NODE) {
            continue;
        }
        const marker = document.createComment('mas-cancellation-copy');
        node.replaceWith(marker);
        nodes.set(marker, node);
    }
}

export function updateCancellationPolicyCopy(card, mapping) {
    const container = card.querySelector(`[slot="${mapping.prices?.slot}"]`);
    if (!container) return;
    const policyContainer = mapping.cancellationPolicy?.slot
        ? card.querySelector(`[slot="${mapping.cancellationPolicy.slot}"]`)
        : container;
    const policySelector =
        '[data-display-cancellation-policy="true"] .price-cancellation-policy:not(.disabled)';
    const policy = card.settings?.displayCancellationPolicy
        ? (policyContainer?.querySelector(policySelector) ??
          container.querySelector(policySelector))
        : undefined;
    const state = hiddenCopies.get(container);
    if (!policy?.textContent.trim()) {
        if (!state) return;
        for (const [marker, node] of state.nodes) marker.replaceWith(node);
        if (state.actionMenu !== null)
            card.setAttribute('action-menu', state.actionMenu);
        hiddenCopies.delete(container);
        return;
    }
    const current = state ?? {
        nodes: new Map(),
        actionMenu: card.getAttribute('action-menu'),
    };
    hiddenCopies.set(container, current);
    hideCopy(container, current.nodes);
    const shortDescription = card.querySelector(
        `[slot="${mapping.shortDescription?.slot}"]`,
    );
    if (shortDescription) {
        const marker = document.createComment('mas-cancellation-copy');
        shortDescription.replaceWith(marker);
        current.nodes.set(marker, shortDescription);
    }
    card.removeAttribute('action-menu');
}
