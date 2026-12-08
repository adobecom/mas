import { LitElement, html, css, nothing } from 'lit';
import { USAGE_METRICS } from './usage-analytics.js';
import { SURFACES } from '../constants.js';
import Store from '../store.js';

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

        p {
            margin: 0;
        }

        .selectors {
            display: flex;
            flex-wrap: wrap;
            gap: 16px;
        }

        .selector {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }

        .table-scroll {
            overflow-x: auto;
        }

        sp-table {
            min-width: 480px;
        }

        summary {
            cursor: pointer;
            padding: 12px 0;
        }

        sp-progress-circle {
            align-self: center;
        }
    `;

    static properties = {
        metrics: { attribute: false },
        states: { state: true },
        metricId: { state: true },
        surface: { state: true },
        days: { state: true },
    };

    constructor() {
        super();
        this.metrics = USAGE_METRICS;
        this.states = {};
        this.metricId = 'bulk-publish';
        const surface = Store.surface()?.split('/')[0];
        this.surface = Object.values(SURFACES).some(({ name }) => name === surface) ? surface : 'sandbox';
        this.days = 7;
        this.shared = new Map();
    }

    connectedCallback() {
        super.connectedCallback();
        this.loadSelection();
    }

    willUpdate(changed) {
        if (this.hasUpdated && ['metrics', 'metricId', 'surface', 'days'].some((key) => changed.has(key))) {
            this.loadSelection();
        }
    }

    get activeMetric() {
        return this.metrics.find(({ id }) => id === this.metricId) ?? this.metrics[0];
    }

    get stateKey() {
        return `${this.activeMetric.id}:${this.surface}:${this.activeMetric.id === 'activity' ? this.days : ''}`;
    }

    loadSelection() {
        if (this.abortController) {
            this.abortController.abort();
            if (this.states[this.loadingKey]?.loading || this.scanSurface !== this.surface) this.shared = new Map();
        }
        this.scanSurface = this.surface;
        this.abortController = new AbortController();
        const cached = this.states[this.stateKey];
        if (
            !this.activeMetric.refreshOnSelect &&
            cached?.data &&
            !cached.loading &&
            !Object.keys(cached.data.columnErrors ?? {}).length
        )
            return;
        const context = {
            repository: this.repository ?? document.querySelector('mas-repository'),
            signal: this.abortController.signal,
            shared: this.shared,
            surface: this.surface,
            days: this.days,
        };
        this.loadingKey = this.stateKey;
        void this.loadMetric(this.activeMetric, context, this.stateKey);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this.abortController.abort();
    }

    async loadMetric(metric, context, key) {
        this.setState(key, { loading: true, data: {} });
        try {
            const data = await metric.load({
                ...context,
                onProgress: (partial) => {
                    if (!context.signal.aborted) {
                        this.setState(key, { loading: true, data: { ...this.states[key].data, ...partial } });
                    }
                },
            });
            if (!context.signal.aborted) this.setState(key, { data });
        } catch (error) {
            if (context.signal.aborted) return;
            this.setState(key, { error });
        }
    }

    setState(id, state) {
        this.states = { ...this.states, [id]: state };
    }

    /** Rows of every column, restricted to the selected surface when not viewing all surfaces. */
    getRows(metric, data) {
        const rows = new Map();
        for (const { key } of metric.columns) {
            for (const row of data[key]?.rows ?? []) {
                if (this.surface !== 'all' && row.key !== this.surface) continue;
                if (!rows.has(row.key)) rows.set(row.key, row.label);
            }
        }
        return [...rows].map(([key, label]) => ({
            label,
            key,
            counts: metric.columns.map(
                (column) => data[column.key]?.rows.find((row) => row.key === key)?.count ?? (metric.progressive ? null : 0),
            ),
        }));
    }

    renderCount({ label }, count, error) {
        if (error) {
            return html`${count ?? nothing}<sp-help-text variant="negative" role="alert"
                    >${count == null ? 'Could not load' : 'Could not refresh'} ${label.toLowerCase()}.
                    ${count == null ? '' : 'Showing the saved count.'} ${error.message}</sp-help-text
                >`;
        }
        if (count === null || count === undefined) {
            return html`<sp-progress-circle
                indeterminate
                size="s"
                label=${`Loading ${label.toLowerCase()}`}
            ></sp-progress-circle>`;
        }
        return count;
    }

    get totalsTemplate() {
        const metric = this.activeMetric;
        const { data } = this.states[this.stateKey];
        return html`
            <div class="totals">
                ${metric.columns.map(
                    ({ key, label }) => html`
                        <div class="total">
                            <span class="total-count"
                                >${this.renderCount(
                                    { label },
                                    data[key]?.total,
                                    Object.values(data.columnErrors?.[key] ?? {})[0],
                                )}</span
                            >
                            <span class="total-label">${label}</span>
                        </div>
                    `,
                )}
            </div>
        `;
    }

    surfaceTable(metric, data) {
        return html`
            <div class="table-scroll">
                <sp-table size="s" quiet aria-label=${`${metric.title} by surface`}>
                    <sp-table-head>
                        <sp-table-head-cell>Surface</sp-table-head-cell>
                        ${metric.columns.map(
                            ({ label }) => html`<sp-table-head-cell class="center">${label}</sp-table-head-cell>`,
                        )}
                    </sp-table-head>
                    <sp-table-body>
                        ${this.getRows(metric, data).map(
                            ({ key, label, counts }) => html`
                                <sp-table-row>
                                    <sp-table-cell>${label}</sp-table-cell>
                                    ${counts.map(
                                        (count, index) => html`
                                            <sp-table-cell class="center">
                                                ${this.renderCount(
                                                    metric.columns[index],
                                                    count,
                                                    data.columnErrors?.[metric.columns[index].key]?.[key],
                                                )}
                                            </sp-table-cell>
                                        `,
                                    )}
                                </sp-table-row>
                            `,
                        )}
                    </sp-table-body>
                </sp-table>
            </div>
        `;
    }

    get templateDetailsTemplate() {
        const templates = this.states[this.stateKey].data.templates;
        if (!templates) return nothing;
        if (!templates.length) return html`<p>No cards found for this selection.</p>`;
        return templates.map(
            ({ label, cards }) => html`
                <details>
                    <summary>${label}: ${cards.total} cards</summary>
                    ${this.surfaceTable({ title: label, columns: [{ key: 'cards', label: 'Cards' }] }, { cards })}
                </details>
            `,
        );
    }

    get activityDetailsTemplate() {
        const { activity } = this.states[this.stateKey].data;
        if (!activity) return nothing;
        const tables = [
            { title: 'Daily activity (UTC)', rows: activity.days.map(({ day, ...counts }) => ({ label: day, ...counts })) },
            {
                title: 'Usage by hour (UTC)',
                rows: activity.hours.map(({ hour, ...counts }) => ({ label: `${hour}:00`, ...counts })),
            },
            {
                title: 'Usage by content type',
                rows: activity.features.map(({ kind, ...counts }) => ({ label: kind, ...counts })),
            },
            { title: 'Most viewed fragments', rows: activity.topViewed.map((item) => ({ ...item, label: item.fragmentId })) },
            { title: 'Most saved fragments', rows: activity.topEdited.map((item) => ({ ...item, label: item.fragmentId })) },
        ];
        return html`
            <p>
                ${new Date(activity.since).toLocaleString()} to ${new Date(activity.until).toLocaleString()}.
                ${activity.firstEventAt
                    ? `First recorded event in this selection: ${new Date(activity.firstEventAt).toLocaleString()}.`
                    : 'No recorded activity in this selection.'}
            </p>
            ${tables.map(
                ({ title, rows }) => html`
                    <details>
                        <summary>${title}</summary>
                        ${rows.length
                            ? html`
                                  <div class="table-scroll">
                                      <sp-table size="s" quiet aria-label=${title}>
                                          <sp-table-head>
                                              <sp-table-head-cell>${title}</sp-table-head-cell>
                                              <sp-table-head-cell>Views</sp-table-head-cell>
                                              <sp-table-head-cell>Saves</sp-table-head-cell>
                                              <sp-table-head-cell>Publish requests</sp-table-head-cell>
                                          </sp-table-head>
                                          <sp-table-body>
                                              ${rows.map(
                                                  (row) => html`
                                                      <sp-table-row>
                                                          <sp-table-cell>
                                                              ${row.fragmentId
                                                                  ? html`<a
                                                                        href=${`#page=fragment-editor&fragmentId=${row.fragmentId}`}
                                                                        >${row.label}</a
                                                                    >`
                                                                  : row.label}
                                                          </sp-table-cell>
                                                          <sp-table-cell>${row.view}</sp-table-cell>
                                                          <sp-table-cell>${row.edit}</sp-table-cell>
                                                          <sp-table-cell>${row.publish}</sp-table-cell>
                                                      </sp-table-row>
                                                  `,
                                              )}
                                          </sp-table-body>
                                      </sp-table>
                                  </div>
                              `
                            : html`<p>No recorded activity.</p>`}
                    </details>
                `,
            )}
        `;
    }

    get metricBodyTemplate() {
        const metric = this.activeMetric;
        const { loading, error, data } = this.states[this.stateKey] ?? { loading: true };
        if (loading && !metric.progressive) {
            return html`<sp-progress-circle indeterminate size="m" label=${`Loading ${metric.title}`}></sp-progress-circle>`;
        }
        if (error) {
            return html`
                <sp-help-text variant="negative" role="alert">
                    Could not load ${metric.title.toLowerCase()} counts. ${error.message}
                </sp-help-text>
            `;
        }
        return html`${this.inventoryStatusTemplate} ${this.totalsTemplate} ${this.surfaceTable(metric, data)}
        ${this.templateDetailsTemplate} ${this.activityDetailsTemplate}`;
    }

    get inventoryStatusTemplate() {
        if (!this.activeMetric.refreshOnSelect) return nothing;
        const { loading, data } = this.states[this.stateKey];
        const timestamps = Object.values(data.batchUpdatedAt ?? {});
        return html`
            <p class="inventory-status" role="status">
                ${timestamps.length
                    ? html`Oldest completed count:
                          <time datetime=${new Date(Math.min(...timestamps)).toISOString()}
                              >${new Date(Math.min(...timestamps)).toLocaleString()}</time
                          >.`
                    : 'No saved counts yet. Initial counts appear as each batch finishes.'}
                ${loading ? 'Refreshing in the background.' : ''}
            </p>
        `;
    }

    get metricTemplate() {
        const metric = this.activeMetric;
        return html`
            <section class="metric-card" data-metric=${metric.id}>
                <h2>${metric.title}</h2>
                <p>${metric.description}</p>
                ${this.metricBodyTemplate}
            </section>
        `;
    }

    get headerTemplate() {
        return html`
            <h1>Usage analytics</h1>
            <p>
                Only the selected group and surface load. Fragment counts are saved in this browser for your AEM sign-in and
                refresh in the background when selected. Other completed results are cached until you reload this page.
                Inventory is a current content snapshot, not activity history. Activity covers browser-observed operations after
                tracking is deployed, retained for 30 days. It does not include historical events, external tools, or
                server-side bulk-worker operations. No user identity or content is collected.
            </p>
            <div class="selectors">
                <div class="selector">
                    <sp-field-label for="metric-group">Data group</sp-field-label>
                    <sp-picker
                        id="metric-group"
                        .value=${this.activeMetric.id}
                        @change=${(event) => {
                            this.metricId = event.target.value;
                        }}
                    >
                        ${this.metrics.map(({ id, title }) => html`<sp-menu-item value=${id}>${title}</sp-menu-item>`)}
                    </sp-picker>
                </div>
                <div class="selector">
                    <sp-field-label for="metric-surface">Surface</sp-field-label>
                    <sp-picker
                        id="metric-surface"
                        .value=${this.surface}
                        @change=${(event) => {
                            this.surface = event.target.value;
                        }}
                    >
                        <sp-menu-item value="all">All surfaces (larger scan)</sp-menu-item>
                        ${Object.values(SURFACES).map(
                            ({ name, label }) => html`<sp-menu-item value=${name}>${label}</sp-menu-item>`,
                        )}
                    </sp-picker>
                </div>
                ${this.activeMetric.id === 'activity'
                    ? html`
                          <div class="selector">
                              <sp-field-label for="activity-period">Activity period</sp-field-label>
                              <sp-picker
                                  id="activity-period"
                                  .value=${String(this.days)}
                                  @change=${(event) => {
                                      this.days = Number(event.target.value);
                                  }}
                              >
                                  <sp-menu-item value="1">Last 24 hours</sp-menu-item>
                                  <sp-menu-item value="7">Last 7 days</sp-menu-item>
                                  <sp-menu-item value="30">Last 30 days</sp-menu-item>
                              </sp-picker>
                          </div>
                      `
                    : nothing}
            </div>
        `;
    }

    render() {
        return html` <div class="container">${this.headerTemplate} ${this.metricTemplate}</div> `;
    }
}

customElements.define('mas-usage-analytics', MasUsageAnalytics);
