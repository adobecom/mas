import { LitElement, html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { styles } from './mas-delete-impact.css.js';
import { COLLECTION_MODEL_PATH } from '../constants.js';
import { buildCardsDeepLink, classifyVariationsToDelete, extractLocaleFromPath, hasNonEmptyCompareChart } from '../utils.js';
import { getPromoNameFromPromoVariationPath } from '../promotions/promotion-model.js';
import { ARTIFACT_TYPE_KEYS, REFERENCE_TYPES, parsePathTokens } from './references-repository.js';
import { hasDeleteImpactFailures } from './delete-impact.js';
import { USAGE_FAILURES } from './usage-repository.js';
import { pznTagsValue } from '../editors/variation-utils.js';
import { renderInheritedTagsNotice } from '../common/utils/render-utils.js';
import '../aem/aem-tag-picker-field.js';

const VARIATION_TYPES = [
    { key: 'locale', label: 'Locale' },
    { key: 'grouped', label: 'Grouped' },
    { key: 'promo', label: 'Promo' },
    { key: 'other', label: 'Other' },
];

const VARIATIONS_TAB = 'variations';

const VARIATION_COLUMNS = ['Variation', 'Type', 'Geos variation tags'];

const LIVE_PAGES_TAB = 'livePages';

const LIVE_PAGE_COLUMNS = ['Page', 'Locale', 'Region', 'Requests'];

const LIVE_PAGES_FAILURE_MESSAGES = {
    [USAGE_FAILURES.NOT_CONFIGURED]:
        "Couldn't check live pages: Studio has no connection to the fragment usage service here, or you're signed out.",
    [USAGE_FAILURES.NETWORK]:
        "Couldn't check live pages: the fragment usage service couldn't be reached. Check your connection.",
    [USAGE_FAILURES.TIMEOUT]: "Couldn't check live pages: the fragment usage service took too long to answer.",
    [USAGE_FAILURES.AUTH]: "Couldn't check live pages: you're not authorized to read fragment usage. Try signing in again.",
    [USAGE_FAILURES.NOT_FOUND]: "Couldn't check live pages: the fragment usage service isn't deployed in this environment.",
    [USAGE_FAILURES.SERVER]: "Couldn't check live pages: the fragment usage service returned an error.",
};

const LIVE_PAGES_FAILURE_FALLBACK = "Couldn't check live pages.";

const TAB_LABELS = {
    collections: 'Collections',
    cards: 'Cards',
    promoProjects: 'Promo Projects',
    bulkPublishProjects: 'Bulk Publish Projects',
    localizationProjects: 'Translation Projects',
    other: 'Other',
};

const LOCALE_GROUPED_KEYS = new Set(REFERENCE_TYPES.filter(({ grouping }) => grouping === 'locale').map(({ key }) => key));

const usedInColumns = (key) => (LOCALE_GROUPED_KEYS.has(key) ? ['Used in', 'Locales'] : ['Used in']);

const ITEM_NOUNS = {
    collections: 'collection',
    cards: 'card',
    promoProjects: 'promo project',
    bulkPublishProjects: 'bulk publish project',
    localizationProjects: 'translation project',
    other: 'other Studio item',
};

const LIST_FORMAT = new Intl.ListFormat('en', { type: 'conjunction' });

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const lastSegment = (path) => path.split('/').pop();

/**
 * Body of the delete confirmation dialog: what deleting the fragment takes with it. Lists the
 * variations deleted with it, the Studio items using them and the live pages that requested them, from the result
 * of `loadDeleteImpact`. Purely presentational: the editor owns the load, the heading and the buttons.
 */
export class MasDeleteImpact extends LitElement {
    static styles = styles;

    static properties = {
        fragment: { type: Object },
        variationsToDelete: { type: Array },
        impact: { type: Object },
        loading: { type: Boolean },
        retrying: { type: Boolean },
        isVariation: { type: Boolean },
        selectedTab: { state: true },
    };

    #referencesByPath = new Map();
    #variationNames = new Map();
    #variationRows = [];
    #usedInTabs = [];
    #tabs = [];
    #studioItemCount = 0;
    #livePageRows = [];

    constructor() {
        super();
        this.variationsToDelete = [];
        this.impact = null;
        this.loading = false;
        this.retrying = false;
        this.isVariation = false;
    }

    willUpdate(changedProperties) {
        if (this.loading) return;
        if (['fragment', 'variationsToDelete', 'impact', 'loading'].some((name) => changedProperties.has(name))) {
            this.#referencesByPath = new Map([
                ...(this.fragment?.references ?? []).map((reference) => [reference.path, reference]),
                ...(this.impact?.variationsByPath ?? []),
            ]);
            this.#variationRows = this.#classifyVariations();
            this.#usedInTabs = this.#buildUsedInTabs();
            this.#studioItemCount = this.#usedInTabs.reduce((count, tab) => count + tab.rows.length, 0);
            this.#livePageRows = this.#buildLivePageRows();
            this.#tabs = [
                {
                    key: VARIATIONS_TAB,
                    label: 'Variations',
                    rows: this.#variationRows,
                    columns: VARIATION_COLUMNS,
                    renderRow: this.#renderVariationRow,
                },
                ...this.#usedInTabs.map((tab) => ({
                    ...tab,
                    columns: usedInColumns(tab.key),
                    renderRow: this.#renderReferenceRow,
                })),
                {
                    key: LIVE_PAGES_TAB,
                    label: 'Live pages',
                    rows: this.#livePageRows,
                    columns: LIVE_PAGE_COLUMNS,
                    renderRow: this.#renderPageRow,
                },
            ];
            this.selectedTab = this.#tabs.find((tab) => tab.rows.length)?.key ?? LIVE_PAGES_TAB;
        }
    }

    #buildUsedInTabs() {
        const buckets = new Map((this.impact?.buckets ?? []).map((bucket) => [bucket.key, bucket]));
        const extraKeys = [...buckets.keys()].filter((key) => !ARTIFACT_TYPE_KEYS.includes(key));
        return [...ARTIFACT_TYPE_KEYS, ...extraKeys].map((key) => ({
            key,
            label: TAB_LABELS[key] ?? buckets.get(key).label,
            rows: (buckets.get(key)?.rows ?? []).map((row) => ({ ...row, viaLabel: this.#viaLabel(row.via) })),
        }));
    }

    #buildLivePageRows() {
        if (!this.impact?.usage?.available) return [];
        return this.impact.usage.pages.map((page) => ({
            ...page,
            path: `${page.url}#${page.locale}`,
            viaLabel: this.#viaLabel(page.via),
        }));
    }

    #isTabEnabled({ key, rows }) {
        return rows.length > 0 || (key === LIVE_PAGES_TAB && Boolean(this.#livePagesMessage));
    }

    #handleTabChange(event) {
        this.selectedTab = event.target.selected;
    }

    get #noun() {
        if (this.isVariation) return 'variation';
        if (hasNonEmptyCompareChart(this.fragment)) return 'compare chart';
        return this.fragment?.model?.path === COLLECTION_MODEL_PATH ? 'collection' : 'card';
    }

    #classifyVariations() {
        const paths = [
            ...new Set([
                ...this.variationsToDelete,
                ...(this.impact?.buckets ?? []).flatMap(({ rows }) => rows.flatMap((row) => row.via ?? [])),
            ]),
        ];
        const classified = classifyVariationsToDelete(this.fragment, paths);
        const classifiedPaths = new Set(Object.values(classified).flat());
        const groups = { ...classified, other: paths.filter((path) => !classifiedPaths.has(path)) };
        const rows = VARIATION_TYPES.flatMap(({ key, label }) =>
            groups[key].map((path) => ({
                path,
                name: this.#variationName(path, key),
                type: label,
                link: this.#variationLink(path),
                locale: key === 'locale' ? extractLocaleFromPath(path) : null,
                geos:
                    key === 'promo' || (key === 'grouped' && this.#referencesByPath.get(path)?.fields)
                        ? pznTagsValue(this.#referencesByPath.get(path))
                        : null,
            })),
        );
        this.#variationNames = new Map(rows.map(({ path, name }) => [path, name]));
        const deletedPaths = new Set(this.variationsToDelete);
        return rows.filter(({ path }) => deletedPaths.has(path));
    }

    #variationLink(path) {
        const variation = this.#referencesByPath.get(path);
        return buildCardsDeepLink(
            {
                id: variation?.id,
                model: this.fragment?.model,
                fields: hasNonEmptyCompareChart(variation) ? variation.fields : this.fragment?.fields,
            },
            parsePathTokens(path)?.surface,
        );
    }

    #variationName(path, key) {
        const title = this.#referencesByPath.get(path)?.title?.trim();
        if (title) return title;
        if (key === 'promo') return getPromoNameFromPromoVariationPath(path) || 'Untitled variation';
        if (key === 'locale') return extractLocaleFromPath(path);
        return lastSegment(path);
    }

    #viaLabel(via) {
        if (!via?.length) return null;
        const names = [...new Set(via.map((path) => this.#variationNames.get(path)))];
        return `via ${names.join(', ')} variation${new Set(via).size === 1 ? '' : 's'}`;
    }

    get #activeTabTable() {
        const tab = this.#tabs.find(({ key }) => key === this.selectedTab);
        if (!tab?.rows.length) return nothing;
        const { rows, renderRow, columns } = tab;
        return html`
            <div class="impact-table-frame">
                <sp-table class="item-table impact-table" size="s">
                    <sp-table-head>
                        <sp-table-head-cell class="impact-name-head">${columns[0]}</sp-table-head-cell>
                        ${columns.slice(1).map((column) => html`<sp-table-head-cell>${column}</sp-table-head-cell>`)}
                    </sp-table-head>
                    <sp-table-body>${repeat(rows, (row) => row.path, renderRow)}</sp-table-body>
                </sp-table>
            </div>
        `;
    }

    #linkTemplate(link, label) {
        if (!link) return label;
        return html`<a
            class="impact-row-link"
            href=${link}
            target="_blank"
            rel="noopener"
            aria-label="${label} (opens in new tab)"
        >
            <span>${label}</span>
        </a>`;
    }

    #renderVariationRow = (row) => html`
        <sp-table-row class="impact-row">
            <sp-table-cell class="impact-row-name">${this.#linkTemplate(row.link, row.name)}</sp-table-cell>
            <sp-table-cell class="impact-row-type">${row.type}</sp-table-cell>
            <sp-table-cell class="impact-row-geos">
                ${row.locale
                    ? html`<sp-tags><sp-tag size="m" readonly>${row.locale}</sp-tag></sp-tags>`
                    : row.geos !== null
                      ? row.geos
                          ? html`<aem-tag-picker-field
                                namespace="/content/cq:tags/mas"
                                display-value
                                top="locale,pzn"
                                value=${row.geos}
                                readonly
                            ></aem-tag-picker-field>`
                          : renderInheritedTagsNotice()
                      : html`&mdash;`}
            </sp-table-cell>
        </sp-table-row>
    `;

    #renderReferenceRow = (row) => {
        const title = row.title?.trim() || lastSegment(row.path);
        const via = row.viaLabel;
        return html`
            <sp-table-row class="impact-row">
                <sp-table-cell class="impact-row-name">
                    ${this.#linkTemplate(row.link, title)} ${via ? html`<span class="impact-row-via">${via}</span>` : nothing}
                    ${this.selectedTab === 'other'
                        ? html`
                              <span class="impact-row-path">${row.path}</span>
                              ${row.modelPath ? html`<span class="impact-row-model">Model: ${row.modelPath}</span>` : nothing}
                              ${row.availability !== 'available'
                                  ? html`<span class="impact-row-availability"
                                        >${row.availability === 'not-found'
                                            ? 'Not found - may have been deleted.'
                                            : 'Could not verify fragment availability.'}</span
                                    >`
                                  : nothing}
                          `
                        : nothing}
                </sp-table-cell>
                ${row.locales
                    ? html`<sp-table-cell class="impact-row-meta">
                          <sp-tags>
                              ${repeat(
                                  row.locales,
                                  (locale) => locale,
                                  (locale) => html`<sp-tag size="m" readonly>${locale}</sp-tag>`,
                              )}
                          </sp-tags>
                      </sp-table-cell>`
                    : nothing}
            </sp-table-row>
        `;
    };

    #renderPageRow = (row) => {
        const label = row.url.replace(/^https?:\/\//, '');
        return html`
            <sp-table-row class="impact-row">
                <sp-table-cell class="impact-row-name">
                    <a
                        class="impact-row-link"
                        href=${row.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="${[label, row.locale].filter(Boolean).join(', ')} (opens in new tab)"
                    >
                        <span>${label}</span>
                    </a>
                    ${row.viaLabel ? html`<span class="impact-row-via">${row.viaLabel}</span>` : nothing}
                </sp-table-cell>
                <sp-table-cell class="impact-row-meta">${row.locale}</sp-table-cell>
                <sp-table-cell class="impact-row-meta">${row.region}</sp-table-cell>
                <sp-table-cell class="impact-row-meta">${row.requests.toLocaleString()}</sp-table-cell>
            </sp-table-row>
        `;
    };

    get #livePagesFootnote() {
        const { updatedAt } = this.impact.usage;
        return html`<div class="impact-footnote">
            From CDN traffic.${updatedAt ? ` Updated ${new Date(updatedAt).toLocaleString()}.` : ''}
        </div>`;
    }

    get #livePagesMessage() {
        const usage = this.impact?.usage;
        if (usage === null) return LIVE_PAGES_FAILURE_MESSAGES[USAGE_FAILURES.NOT_CONFIGURED];
        if (!usage?.available) return LIVE_PAGES_FAILURE_MESSAGES[usage?.reason] ?? LIVE_PAGES_FAILURE_FALLBACK;
        if (!usage.incomplete) return null;
        return `No live pages showed this ${this.#noun} in the last 7 days. Some variations couldn't be checked, so pages may be missing.`;
    }

    get #livePagesPanel() {
        if (this.#livePageRows.length) return html`${this.#activeTabTable}${this.#livePagesFootnote}`;
        const message = this.#livePagesMessage;
        return message ? html`<p class="impact-tab-message">${message}</p>` : nothing;
    }

    get #summary() {
        const noun = this.#noun;
        const variationCount = this.variationsToDelete.length;
        const studioItemCount = this.#studioItemCount;
        const livePageCount = this.#livePageRows.length;
        const irreversible = html` <span class="irreversible">This can't be undone.</span>`;
        const parentNote = this.isVariation ? ' Pages that request its parent can still show it.' : '';
        if (!variationCount && !studioItemCount && !livePageCount && !this.#lookupFailed) {
            if (this.isVariation) {
                return html`<p class="impact-summary">
                    Nothing else uses this variation, and no live page requested it directly.${parentNote}${irreversible}
                </p>`;
            }
            return html`<p class="impact-summary">Nothing else uses this ${noun}.${irreversible}</p>`;
        }
        return html`<p class="impact-summary">
            This deletes the
            ${noun}${variationCount
                ? html` and <strong>${plural(variationCount, 'variation')}</strong>`
                : nothing}.${studioItemCount ? html` Used in ${this.#studioItemList}.` : nothing}${livePageCount
                ? html` <strong>${plural(livePageCount, 'live page')}</strong> showed ${variationCount ? 'them' : 'it'} in the
                      last 7 days.`
                : nothing}${parentNote}${irreversible}
        </p>`;
    }

    get #studioItemList() {
        const counts = this.#usedInTabs
            .filter(({ rows }) => rows.length)
            .map(({ key, rows }) => plural(rows.length, ITEM_NOUNS[key] ?? 'Studio item'));
        return LIST_FORMAT.formatToParts(counts).map(({ type, value }) =>
            type === 'element' ? html`<strong>${value}</strong>` : value,
        );
    }

    get #lookupFailed() {
        return hasDeleteImpactFailures(this.impact);
    }

    get #failedTargetsWarning() {
        const failedCount = this.impact?.failedTargets?.length ?? 0;
        if (!failedCount) return nothing;
        return html`<div class="impact-warning-retry">
            <p>Couldn't check ${failedCount} of ${this.impact.total} items. The impact list may be incomplete.</p>
            <sp-button
                variant="secondary"
                treatment="outline"
                size="s"
                ?pending=${this.retrying}
                pending-label="Retrying…"
                @click=${this.#handleRetry}
                >${this.retrying ? 'Retrying…' : 'Retry'}</sp-button
            >
        </div>`;
    }

    #handleRetry() {
        if (this.retrying) return;
        this.dispatchEvent(new CustomEvent('retry-failed-references'));
    }

    get #warnings() {
        const messages = [];
        if (this.impact?.promotionLookupFailed) messages.push('Promo project lookup unavailable.');
        if (this.impact?.parentLookupFailed) messages.push('Parent lookup unavailable. The impact list may be incomplete.');
        if (this.impact?.usage?.available === false) messages.push('Live page data unavailable.');
        if (this.impact?.usage?.incomplete) messages.push('Live page data may be incomplete.');
        const failedTargetsWarning = this.#failedTargetsWarning;
        if (!messages.length && failedTargetsWarning === nothing) return nothing;
        return html`<div class="impact-warning">
            ${failedTargetsWarning}${messages.map((message) => html`<p>${message}</p>`)}
        </div>`;
    }

    get #loadingBox() {
        const variationCount = this.variationsToDelete.length;
        const checked = this.impact?.checked ?? 0;
        const total = this.impact?.total ?? variationCount + 1;
        return html`<div class="impact-box impact-loading">
            <sp-progress-circle indeterminate size="s" aria-hidden="true"></sp-progress-circle>
            <span
                >Checking usages of the ${this.#noun}${variationCount ? ` and ${plural(variationCount, 'variation')}` : ''}…
                <span aria-hidden="true">(${checked} of ${total})</span></span
            >
        </div>`;
    }

    get #details() {
        return html`<div class="impact-box" role="region" aria-label="Deletion impact" tabindex="0">
            <sp-tabs
                class="impact-tabs"
                quiet
                compact
                label="Impact categories"
                .selected=${this.selectedTab}
                @change=${this.#handleTabChange}
            >
                ${this.#tabs.map((tab) => {
                    const tabLabel = tab.rows.length ? `${tab.label} - ${tab.rows.length}` : tab.label;
                    return html`<sp-tab value=${tab.key} label=${tabLabel} ?disabled=${!this.#isTabEnabled(tab)}
                        >${tabLabel}</sp-tab
                    >`;
                })}
                ${this.#tabs.map(({ key }) => html`<sp-tab-panel value=${key}>${this.#tabPanel(key)}</sp-tab-panel>`)}
            </sp-tabs>
        </div>`;
    }

    #tabPanel(key) {
        if (key !== this.selectedTab) return nothing;
        return key === LIVE_PAGES_TAB ? this.#livePagesPanel : this.#activeTabTable;
    }

    render() {
        return html`
            <div role="status">${this.loading ? this.#loadingBox : html`${this.#summary} ${this.#warnings}`}</div>
            ${this.loading ? nothing : this.#details}
        `;
    }
}

customElements.define('mas-delete-impact', MasDeleteImpact);
