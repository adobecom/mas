import { TEMPLATE_LOAD_TIMEOUT } from './constants.js';
import { clearForegroundTimeout, setForegroundTimeout } from './utils.js';

// Registry for card templates / variants
const variantRegistry = new Map();

// Templates a card or collection is waiting for, by name: { promise, resolve, timer }
const pending = new Map();

const variantState = new WeakMap();

// Cache for variant shadow stylesheets to avoid duplicates
const variantStyleSheets = new Map();

/**
 * Registers a card template/variant. The first registration of a name wins, so
 * a page that loads multiple bundles containing the same template keeps a
 * single class.
 */
export const registerVariant = (
    name,
    variantClass,
    fragmentMapping = null,
    style = null,
    collectionOptions,
) => {
    if (variantRegistry.has(name)) return;
    const entry = {
        class: variantClass,
        fragmentMapping,
        style,
        collectionOptions,
    };
    variantRegistry.set(name, entry);
    const waiting = pending.get(name);
    if (!waiting) return;
    pending.delete(name);
    clearForegroundTimeout(waiting.timer);
    waiting.resolve(entry);
};

/**
 * Resolves with the template entry once registered. Rejects after
 * TEMPLATE_LOAD_TIMEOUT (foreground time) when no bundle on the page loads it.
 * @param {string} name
 * @returns {Promise<object>}
 */
export function whenTemplate(name) {
    const entry = variantRegistry.get(name);
    if (entry) return Promise.resolve(entry);
    let waiting = pending.get(name);
    if (!waiting) {
        waiting = {};
        waiting.promise = new Promise((resolve, reject) => {
            waiting.resolve = resolve;
            waiting.timer = setForegroundTimeout(() => {
                pending.delete(name);
                reject(
                    new Error(
                        `template "${name}" is not loaded on ${window.location.pathname}: add it to this page's bundle (MERCH_CARD_TEMPLATE_RULES in Milo libs/utils/utils.js)`,
                    ),
                );
            }, TEMPLATE_LOAD_TIMEOUT);
        });
        pending.set(name, waiting);
    }
    return waiting.promise;
}

export function getTemplate(name) {
    return variantRegistry.get(name);
}

const applyStyleSheet = (card, style, state) => {
    try {
        let sheet = variantStyleSheets.get(card.variant);
        if (!sheet) {
            sheet = new CSSStyleSheet();
            sheet.replaceSync(style);
            variantStyleSheets.set(card.variant, sheet);
        }

        // Remove old sheet if exists and it's different
        if (state?.styleSheet && state.styleSheet !== sheet) {
            const index = card.shadowRoot.adoptedStyleSheets.indexOf(
                state.styleSheet,
            );
            if (index !== -1) {
                card.shadowRoot.adoptedStyleSheets.splice(index, 1);
            }
        }

        if (!card.shadowRoot.adoptedStyleSheets.includes(sheet)) {
            card.shadowRoot.adoptedStyleSheets.push(sheet);
        }

        return { styleSheet: sheet };
    } catch (e) {
        // Fallback for browsers without CSSStyleSheet constructor
        const styleElement = document.createElement('style');
        styleElement.textContent = style;
        styleElement.setAttribute('data-variant-style', card.variant);

        // Remove old style element
        const oldElement =
            state?.styleElement ||
            card.shadowRoot.querySelector('[data-variant-style]');
        if (oldElement) oldElement.remove();

        card.shadowRoot.appendChild(styleElement);
        return { styleElement };
    }
};

export const getVariantLayout = (card) => {
    const variantInfo = variantRegistry.get(card.variant);
    if (!variantInfo) return undefined;

    const { class: VariantClass, style } = variantInfo;
    const state = variantState.get(card);

    if (state?.appliedVariant === card.variant) {
        return new VariantClass(card);
    }

    const styleState = style ? applyStyleSheet(card, style, state) : {};
    variantState.set(card, {
        appliedVariant: card.variant,
        ...styleState,
    });

    return new VariantClass(card);
};

export function getFragmentMapping(variant) {
    return variantRegistry.get(variant)?.fragmentMapping;
}

export function getCollectionOptions(variant) {
    return variantRegistry.get(variant)?.collectionOptions;
}
