import { css } from 'lit';

export const fieldStatusStyles = css`
    .field-status-indicator {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 6px;
        font-size: 14px;
        line-height: 18px;
        color: var(--spectrum-accent-content-color-default, #3b63fb);
    }

    .field-status-indicator--error {
        color: var(--spectrum-red-800, #d31510);
    }

    .field-status-indicator--baseline {
        color: var(--spectrum-purple-900, #893de7);
    }

    .field-status-icon {
        color: inherit;
        flex: none;
    }

    .field-status-label {
        color: inherit;
    }

    .field-status-restore-link {
        position: relative;
        color: inherit;
        font: inherit;
        line-height: inherit;
        text-decoration: underline;
        cursor: pointer;
    }

    .field-status-restore-link-prefix {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
    }

    .field-status-restore-link:hover {
        color: var(--spectrum-accent-content-color-hover, #2f55e0);
    }

    .field-status-restore-link:focus-visible {
        outline: 2px solid var(--spectrum-accent-content-color-key-focus, #2f55e0);
        outline-offset: 2px;
    }

    .setting-override-indicator {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--spectrum-blue-700);
        line-height: 0;
    }

    .field-inherited-line {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        margin-top: 6px;
        font-size: 14px;
        line-height: 18px;
        color: #3b63fb;
    }

    .field-inherited-text {
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
    }

    .field-reset-button {
        flex: none;
        color: #3b63fb;
    }

    sp-field-group:has(> .field-reset-button) {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        column-gap: 8px;
    }

    sp-field-group:has(> .field-reset-button) > * {
        grid-column: 1;
    }

    sp-field-group:has(> .field-reset-button) > sp-field-label,
    sp-field-group:has(> .field-reset-button) > .field-inherited-line {
        grid-column: 1 / -1;
    }

    sp-field-group:has(> .field-reset-button) > .field-reset-button {
        grid-column: 2;
        grid-row: 2;
        align-self: start;
    }
`;
