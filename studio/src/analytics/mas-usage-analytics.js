import { LitElement, html, css, nothing } from 'lit';
import { USAGE_METRICS } from './usage-analytics.js';

/**
 * Read-only dashboard of feature usage by surface. Every metric loads on its own, so a failing
 * metric only shows its own error.
 */
class MasUsageAnalytics extends LitElement {
    static styles = css`
        :host {
            display: block;
            height: 100%;
            overflow-y: auto;
            background: var(--spectrum-gray-50, #ffffff);
            border-top-left-radius: 16px;
            border-top-right-radius: 16px;
        }

        .container {
            max-width: 960px;
            margin: 0 auto;
            padding: 40px 24px;
            display: flex;
            flex-direction: column;
            gap: 24px;
        }

        h1 {
            margin: 0;
            font-size: 24px;
            line-height: 30px;
            color: var(--spectrum-gray-800, #292929);
        }

        .metric-card {
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 20px;
            background: var(--spectrum-gray-25, #ffffff);
            border: 1px solid var(--spectrum-gray-300, #dadada);
            border-radius: 12px;
            color: var(--spectrum-gray-800, #292929);
        }

        h2 {
            margin: 0;
            font-size: 16px;
            font-weight: 700;
            line-height: 20px;
        }

        .totals {
            display: flex;
            flex-wrap: wrap;
            gap: 24px;
        }

        .total {
            display: flex;
            flex-direction: column;
        }

        .total-count {
            font-size: 28px;
            font-weight: 700;
            line-height: 34px;
        }

        .total-label {
            font-size: 12px;
        }

        .center {
            justify-content: center;
            text-align: center;
        }

        sp-progress-circle {
            align-self: center;
        }
    `;

    static properties = {
        metrics: { attribute: false },
        states: { state: true },
    };

    constructor() {
        super();
        this.metrics = USAGE_METRICS;
        this.states = {};
    }

    connectedCallback() {
        super.connectedCallback();
        this.abortController = new AbortController();
        const context = {
            repository: this.repository ?? document.querySelector('mas-repository'),
            signal: this.abortController.signal,
            shared: new Map(),
        };
        for (const metric of this.metrics) this.loadMetric(metric, context);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this.abortController.abort();
    }

    async loadMetric(metric, context) {
        this.setState(metric.id, { loading: true });
        try {
            this.setState(metric.id, { data: await metric.load(context) });
        } catch (error) {
            if (context.signal.aborted) return;
            this.setState(metric.id, { error });
        }
    }

    setState(id, state) {
        this.states = { ...this.states, [id]: state };
    }

    /** Rows of every column, in surface order, with extra rows (other, multiple, none) when any column has them. */
    getRows(metric, data) {
        const rows = new Map();
        for (const { key } of metric.columns) {
            for (const row of data[key].rows) if (!rows.has(row.key)) rows.set(row.key, row.label);
        }
        return [...rows].map(([key, label]) => ({
            label,
            counts: metric.columns.map((column) => data[column.key].rows.find((row) => row.key === key)?.count ?? 0),
        }));
    }

    renderTotals(metric, data) {
        return html`
            <div class="totals">
                ${metric.columns.map(
                    ({ key, label }) => html`
                        <div class="total">
                            <span class="total-count">${data[key].total}</span>
                            <span class="total-label">${label}</span>
                        </div>
                    `,
                )}
            </div>
        `;
    }

    renderTable(metric, data) {
        return html`
            <sp-table size="s" quiet aria-label=${`${metric.title} by surface`}>
                <sp-table-head>
                    <sp-table-head-cell>Surface</sp-table-head-cell>
                    ${metric.columns.map(({ label }) => html`<sp-table-head-cell class="center">${label}</sp-table-head-cell>`)}
                </sp-table-head>
                <sp-table-body>
                    ${this.getRows(metric, data).map(
                        ({ label, counts }) => html`
                            <sp-table-row>
                                <sp-table-cell>${label}</sp-table-cell>
                                ${counts.map((count) => html`<sp-table-cell class="center">${count}</sp-table-cell>`)}
                            </sp-table-row>
                        `,
                    )}
                </sp-table-body>
            </sp-table>
        `;
    }

    renderMetricBody(metric) {
        const { loading, error, data } = this.states[metric.id] ?? { loading: true };
        if (loading) {
            return html`<sp-progress-circle indeterminate size="m" label=${`Loading ${metric.title}`}></sp-progress-circle>`;
        }
        if (error) {
            return html`
                <sp-help-text variant="negative" role="alert">
                    Could not load ${metric.title.toLowerCase()} counts.
                </sp-help-text>
            `;
        }
        return html`${this.renderTotals(metric, data)} ${this.renderTable(metric, data)}`;
    }

    renderMetric(metric) {
        return html`
            <section class="metric-card" data-metric=${metric.id}>
                <h2>${metric.title}</h2>
                ${this.renderMetricBody(metric)}
            </section>
        `;
    }

    get headerTemplate() {
        return html`<h1>Usage analytics</h1>`;
    }

    render() {
        return html`
            <div class="container">${this.headerTemplate} ${this.metrics.map((metric) => this.renderMetric(metric))}</div>
        `;
    }
}

customElements.define('mas-usage-analytics', MasUsageAnalytics);
