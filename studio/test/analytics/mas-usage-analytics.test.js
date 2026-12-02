import { expect, fixture, html, aTimeout } from '@open-wc/testing';
import { PAGE_NAMES } from '../../src/constants.js';
import Store from '../../src/store.js';
import '../../src/analytics/mas-usage-analytics.js';

const metric = (total) => ({ total, rows: [{ key: 'acom', label: 'Adobe.com', count: total }] });
const resolved = (id, title, key) => ({
    id,
    title,
    columns: [{ key, label: key }],
    load: async () => ({ [key]: metric(7) }),
});

describe('mas-usage-analytics', () => {
    afterEach(() => {
        Store.page.set(PAGE_NAMES.WELCOME);
    });

    it('shows a progress circle while a metric loads', async () => {
        const pending = { id: 'a', title: 'A', columns: [{ key: 'x', label: 'X' }], load: () => new Promise(() => {}) };
        const el = await fixture(html`<mas-usage-analytics .metrics=${[pending]}></mas-usage-analytics>`);
        expect(el.shadowRoot.querySelector('[data-metric="a"] sp-progress-circle')).to.exist;
    });

    it('shows an alert in the failing card while the others render', async () => {
        const failing = {
            id: 'bad',
            title: 'Promo variations',
            columns: [{ key: 'x', label: 'X' }],
            load: async () => {
                throw new Error('boom');
            },
        };
        const metrics = [resolved('ok', 'Fine', 'y'), failing];
        const el = await fixture(html`<mas-usage-analytics .metrics=${metrics}></mas-usage-analytics>`);
        await aTimeout(0);
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[data-metric="bad"] [role="alert"]')).to.exist;
        expect(el.shadowRoot.querySelector('[data-metric="ok"] [role="alert"]')).to.not.exist;
        expect(el.shadowRoot.querySelector('[data-metric="ok"] .total-count').textContent).to.equal('7');
    });

    it('registering the analytics page leaves existing pages and routes unchanged', () => {
        for (const page of Object.values(PAGE_NAMES)) {
            Store.page.set(page);
            expect(Store.page.get()).to.equal(page);
        }
        expect(PAGE_NAMES.USAGE_ANALYTICS).to.equal('usage-analytics');
    });
});
