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

    .field-status-indicator--inherited {
        min-width: 0;
        white-space: nowrap;
    }

    /* No gap inside the quotes: the indicator's gap only separates the icon from the text. */
    .field-status-text {
        display: flex;
        min-width: 0;
    }

    .field-status-value {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .field-status-row {
        display: flex;
        align-items: flex-start;
        gap: 8px;
    }

    .field-status-row > :first-child {
        flex: 1;
        min-width: 0;
    }

    .field-status-reset {
        flex: none;
        width: 32px;
        height: 32px;
        --mod-actionbutton-min-width: 32px;
        --mod-actionbutton-height: 32px;
    }

    .field-status-icon {
        width: 16px;
        height: 16px;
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

    .section-readonly-value {
        font-size: 14px;
        line-height: 18px;
        color: var(--spectrum-gray-800, #292929);
        overflow-wrap: anywhere;
    }

    .section-readonly-subheading {
        font-size: 14px;
        font-weight: 700;
        color: var(--spectrum-gray-800, #292929);
    }

    sp-field-group:has(> .section-readonly-value, > .section-readonly-list) > sp-field-label {
        color: var(--spectrum-gray-700, #505050);
    }

    .section-readonly-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }

    .section-readonly-row {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .section-readonly-icon {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: 32px;
        height: 32px;
    }

    .section-readonly-icon img {
        max-width: 100%;
        max-height: 100%;
    }

    .section-readonly-row-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
    }

    .section-readonly-description {
        font-size: 12px;
        color: var(--spectrum-gray-700, #505050);
    }
`;
