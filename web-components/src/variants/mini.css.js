export const CSS = `
merch-card[variant="mini"] {
  color: var(--spectrum-body-color);
  width: 400px;
  height: 250px;
}

merch-card[variant="mini"] .price-tax-inclusivity::before {
  content: initial;
}

merch-card[variant="mini"] [slot="title"] {
    font-size: 16px;
    font-weight: 700;
    line-height: 24px;
}

merch-card[variant="mini"] [slot="legal"] {
    min-height: 17px;
}

merch-card[variant="mini"] [slot="legal"][data-display-cancellation-policy="true"] {
    margin-top: calc(-1 * var(--consonant-merch-spacing-xxs));
}

merch-card[variant="mini"] [slot="legal"][data-display-cancellation-policy="true"] .price-legal {
    display: flex;
    flex-wrap: wrap;
    column-gap: 0.25em;
}

merch-card[variant="mini"] [slot="legal"][data-display-cancellation-policy="true"] .price-legal > .disabled {
    display: none;
}

merch-card[variant="mini"] [slot="legal"] .price-cancellation-policy {
    order: 1;
    flex-basis: 100%;
    color: var(--ah-gray-500);
}

merch-card[variant="mini"] [slot="ctas"] {
  display: flex;
  flex: 1;
  gap: 16px;
  align-items: end;
  justify-content: end;
}

merch-card[variant="mini"] span.promo-duration-text,
merch-card[variant="mini"] span.renewal-text {
    display: block;
}
`;

export const SHADOW_CSS = `
    :host([variant='mini']) {
        min-width: 209px;
        min-height: 103px;
        background-color: var(--spectrum-background-base-color);
        border: 1px solid var(--consonant-merch-card-border-color, #dadada);
    }
`;
