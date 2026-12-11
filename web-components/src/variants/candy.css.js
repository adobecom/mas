export const CSS = `
merch-card[variant="candy"] {
    width: 100%;
    text-align: center;
}

merch-card[variant="candy"] [slot="subtitle"] {
    margin: 0;
    font-family: var(--merch-body-font-family, 'Adobe Clean', sans-serif);
    font-size: 14px;
    font-weight: 700;
    line-height: 18px;
    color: var(--spectrum-black, #000);
}

merch-card[variant="candy"] [slot="heading-xs"] {
    margin: 0;
    font-family: 'Adobe Clean Display Black', adobe-clean-display, 'Arial Bold Adjusted', sans-serif;
    font-size: 24px;
    font-weight: 900;
    line-height: 24px;
    letter-spacing: -0.48px;
    color: var(--spectrum-black, #000);
}

merch-card[variant="candy"] [slot="heading-m"] {
    margin: 0;
    font-weight: 700;
    color: var(--spectrum-black, #000);
}

merch-card[variant="candy"] [slot="heading-m"] .price-plan-type,
merch-card[variant="candy"] [slot="heading-m"] .price-legal,
merch-card[variant="candy"] [slot="body-xs"] {
    font-weight: 400;
    color: var(--spectrum-gray-700, #505050);
}

merch-card[variant="candy"] [slot="footer"] {
    display: flex;
    width: 100%;
}

merch-card[variant="candy"] [slot="footer"] a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 100%;
    min-height: 40px;
    padding: 0 24px;
    border-radius: 20px;
    font-size: var(--consonant-merch-card-body-xs-font-size);
    line-height: var(--consonant-merch-card-body-xxs-line-height);
}
`;

export const SHADOW_CSS = `
    :host([variant='candy']) {
        display: flex;
        flex-direction: column;
        gap: 24px;
        padding: 24px;
        box-sizing: border-box;
        width: 100%;
        background-color: var(--spectrum-white, #fff);
        border: 4px solid var(--consonant-merch-card-border-color, var(--spectrum-black, #000));
        border-radius: 12px;
        text-align: center;
    }

    :host([variant='candy']) .body {
        display: flex;
        flex-direction: column;
        gap: 16px;
        padding: 0;
    }

    :host([variant='candy']) footer {
        padding: 0;
        justify-content: center;
    }
`;
