export const CSS = `
merch-card[variant="candy"] {
    width: 100%;
}

merch-card[variant="candy"] [slot="heading-xs"] {
    margin: 0;
}

merch-card[variant="candy"] [slot="heading-m"] {
    margin: 0;
}

merch-card[variant="candy"] [slot="footer"] {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    width: 100%;
}

merch-card[variant="candy"] [slot="footer"] a:focus-visible,
merch-card[variant="candy"] [slot="footer"] button:focus-visible {
    outline: 2px solid var(--color-accent, #0265dc);
    outline-offset: 2px;
}
`;

export const SHADOW_CSS = `
    :host([variant='candy']) {
        display: flex;
        flex-direction: column;
        gap: 16px;
        padding: 24px;
        box-sizing: border-box;
        border-radius: 12px;
    }

    :host([variant='candy']) .body {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 0;
    }

    :host([variant='candy']) .heading {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
    }

    :host([variant='candy']) ::slotted([slot='image']),
    :host([variant='candy']) ::slotted([slot='badge']:empty) {
        display: block;
    }

    :host([variant='candy']) footer {
        gap: 8px;
        padding: 0;
        justify-content: flex-start;
    }
`;
