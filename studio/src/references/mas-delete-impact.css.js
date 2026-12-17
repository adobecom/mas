import { css } from 'lit';
import {
    tableBodyBaseStyles,
    tableCellBaseStyles,
    tableHeaderBaseStyles,
    textWithTooltipStyles,
} from '../common/styles/table-styles.css.js';

export const styles = [
    tableHeaderBaseStyles,
    tableBodyBaseStyles,
    tableCellBaseStyles,
    textWithTooltipStyles,
    css`
        :host {
            display: block;
            font-size: var(--spectrum-font-size-100);
            color: var(--spectrum-gray-800);
        }

        .impact-summary {
            margin: 0 0 var(--spectrum-spacing-300);
            line-height: 1.5;
        }

        .impact-table sp-tag {
            --mod-tag-border-color: transparent;
            --mod-tag-background-color: var(--spectrum-gray-100);
        }

        .impact-summary strong {
            color: var(--spectrum-gray-900);
        }

        .impact-box {
            max-height: 50vh;
            overflow: hidden auto;
            padding-bottom: var(--spectrum-spacing-50);
        }

        .impact-box:focus-visible {
            outline: 2px solid var(--spectrum-focus-indicator-color);
            outline-offset: 2px;
        }

        .impact-loading {
            display: flex;
            align-items: center;
            gap: var(--spectrum-spacing-200);
            padding: var(--spectrum-spacing-200) 0;
        }

        sp-tab-panel[value='livePages'][selected] {
            display: flex;
            flex-direction: column;
        }

        .impact-tab-message {
            margin: var(--spectrum-spacing-200) 0 0;
            line-height: 1.5;
        }

        .impact-table-frame {
            width: 100%;
            margin-top: var(--spectrum-spacing-200);
            border: 1px solid var(--spectrum-gray-300);
            border-radius: 12px;
            overflow: hidden;
        }

        .impact-table {
            --mod-table-header-background-color: var(--spectrum-gray-75);
            --mod-tag-font-size: 14px;
            width: 100%;
        }

        .impact-row sp-table-cell {
            font-size: 14px;
        }

        .impact-table sp-table-head-cell {
            color: var(--spectrum-gray-900);
            font-weight: 700;
        }

        .impact-table sp-table-body {
            border-radius: 0;
        }

        .impact-tabs {
            margin-top: 10px;
            --mod-tabs-item-horizontal-spacing: 0;
        }

        .impact-tabs sp-tab {
            flex-grow: 1;
            text-align: center;
        }

        .impact-table .impact-name-head,
        .impact-table .impact-row-name {
            min-width: 250px;
        }

        .impact-row-link {
            display: inline-flex;
            align-items: center;
            gap: var(--spectrum-spacing-75);
            min-width: 0;
            overflow-wrap: anywhere;
            color: var(--spectrum-blue-900);
            text-decoration: underline;
        }

        .impact-table .impact-row-name {
            flex-direction: column;
            align-items: flex-start;
            justify-content: center;
        }

        .impact-row-meta,
        .impact-row-via {
            color: var(--spectrum-gray-700);
        }

        .impact-row-via,
        .impact-row-path,
        .impact-row-model,
        .impact-row-availability {
            font-size: var(--spectrum-font-size-75, 12px);
        }

        .impact-row-path,
        .impact-row-model {
            overflow-wrap: anywhere;
        }

        .impact-footnote {
            margin-top: var(--spectrum-spacing-100);
            font-size: var(--spectrum-font-size-75);
            color: var(--spectrum-gray-700);
        }

        .impact-warning {
            margin-bottom: var(--spectrum-spacing-300);
            color: var(--spectrum-notice-color-900);
        }

        .impact-warning p {
            margin: 0;
        }

        .impact-warning-retry {
            display: flex;
            align-items: center;
            gap: var(--spectrum-spacing-200);
        }

        .irreversible {
            font-weight: 700;
            color: var(--spectrum-negative-content-color-default);
        }
    `,
];
