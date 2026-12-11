/**
 * Registers template entries once `<merch-card>` is defined, so a template
 * bundle can execute before or after `merch-card.js`. Runs synchronously when
 * `<merch-card>` is already defined. First registration of a name wins.
 * @param {Array<[string, Function, object?, string?, object?]>} entries
 */
export function registerTemplates(entries) {
    const apply = (MerchCard) => {
        for (const args of entries) {
            MerchCard.registerVariant(...args);
        }
    };
    const MerchCard = customElements.get('merch-card');
    if (MerchCard) {
        apply(MerchCard);
    } else {
        customElements.whenDefined('merch-card').then(apply);
    }
}
