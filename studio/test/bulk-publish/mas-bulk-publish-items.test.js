import { fixture, html, expect, oneEvent } from '@open-wc/testing';
import '../../src/bulk-publish/mas-bulk-publish-items.js';

describe('mas-bulk-publish-items', () => {
    for (const status of ['resolved', 'valid']) {
        it(`labels ${status} items as Fragment found without claiming content validation`, async () => {
            const el = await fixture(html`
                <mas-bulk-publish-items .items=${[{ url: '/x', path: '/x', status }]}></mas-bulk-publish-items>
            `);
            const cell = el.shadowRoot.querySelector('[data-testid="item-row"] .status-cell');

            expect(cell.textContent.trim()).to.equal('Fragment found');
            expect(cell.querySelector('sp-icon-checkmark-circle')).to.exist;
        });

        it(`keeps staged status ahead of ${status} resolution status`, async () => {
            const el = await fixture(html`
                <mas-bulk-publish-items .items=${[{ url: '/x', path: '/x', status, staged: true }]}></mas-bulk-publish-items>
            `);

            expect(el.shadowRoot.querySelector('[data-testid="item-row"] .status-cell').textContent.trim()).to.equal('Staged');
        });
    }

    it('prevents plain-click navigation on the full-row overlay', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[{ fragmentId: 'card-id', url: 'https://mas.adobe.com/' }]}
            ></mas-bulk-publish-items>
        `);
        const link = el.shadowRoot.querySelector('a.row-link-overlay');
        const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
        let defaultPrevented;
        link.addEventListener('click', () => {
            defaultPrevented = event.defaultPrevented;
            event.preventDefault();
        });

        link.dispatchEvent(event);

        expect(defaultPrevented).to.be.true;
        expect(link.hasAttribute('target')).to.be.false;
    });

    it('renders sp-textfield in empty state', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        expect(el.shadowRoot.querySelector('sp-textfield[multiline]')).to.exist;
        expect(el.shadowRoot.querySelector('[data-testid="items-list"]')).to.be.null;
    });

    it('renders item list when items is non-empty', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[
                    { url: 'https://a', path: '/x', status: 'valid' },
                    { url: 'https://b', path: null, status: 'error', reason: 'not-found' },
                ]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const list = el.shadowRoot.querySelector('[data-testid="items-list"]');
        expect(list).to.exist;
        expect(list.querySelectorAll('[data-testid="item-row"]')).to.have.lengthOf(2);
    });

    it('prefixes the locale to the Studio path when item has locale and authorPath', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[{ url: 'https://a', authorPath: 'merch-card: SANDBOX / default', locale: 'en_US', status: 'valid' }]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const link = el.shadowRoot.querySelector('[data-testid="item-row"] a');
        expect(link.textContent.trim()).to.equal('[en_US] merch-card: SANDBOX / default');
    });

    it('renders the Studio path without brackets when locale is missing', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[{ url: 'https://a', authorPath: 'merch-card: SANDBOX / default', locale: '', status: 'valid' }]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const link = el.shadowRoot.querySelector('[data-testid="item-row"] a');
        expect(link.textContent.trim()).to.equal('merch-card: SANDBOX / default');
    });

    it('renders a link with the resolved href when one is present', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[
                    {
                        url: '/content/dam/mas/x',
                        href: 'https://mas.adobe.com/studio.html#query=1',
                        authorPath: 'merch-card: SANDBOX',
                        status: 'valid',
                    },
                ]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const link = el.shadowRoot.querySelector('[data-testid="item-row"] a');
        expect(link).to.exist;
        expect(link.getAttribute('href')).to.equal('https://mas.adobe.com/studio.html#query=1');
    });

    for (const { name, type, url, href, expected } of [
        {
            name: 'preserves the resolved placeholder link',
            type: 'placeholder',
            url: '/content/dam/mas/sandbox/en_US/dictionary/test',
            href: 'https://mas.adobe.com/studio.html#page=content&content-type=placeholder&search=placeholder-id',
            expected: 'https://mas.adobe.com/studio.html#page=content&content-type=placeholder&search=placeholder-id',
        },
        {
            name: 'preserves the pasted placeholder URL when no resolved href exists',
            type: 'placeholder',
            url: 'https://mas.adobe.com/studio.html#page=content&content-type=placeholder&search=placeholder-id',
            expected: 'https://mas.adobe.com/studio.html#page=content&content-type=placeholder&search=placeholder-id',
        },
        {
            name: 'preserves the placeholder link when the dictionary path identifies its type',
            url: '/content/dam/mas/sandbox/en_US/dictionary/test',
            href: 'https://mas.adobe.com/studio.html#page=placeholders&search=placeholder-id',
            expected: 'https://mas.adobe.com/studio.html#page=placeholders&search=placeholder-id',
        },
    ]) {
        it(name, async () => {
            const el = await fixture(html`
                <mas-bulk-publish-items
                    .items=${[
                        {
                            fragmentId: 'placeholder-id',
                            path: '/content/dam/mas/sandbox/en_US/dictionary/test',
                            type,
                            url,
                            href,
                            status: 'valid',
                        },
                    ]}
                ></mas-bulk-publish-items>
            `);
            const links = el.shadowRoot.querySelectorAll('[data-testid="item-row"] a');
            expect(links).to.have.lengthOf(2);
            for (const link of links) {
                expect(link.getAttribute('href')).to.equal(expected);
            }
        });
    }

    for (const type of ['fragment', 'collection']) {
        it(`keeps the editor deep link for a ${type}`, async () => {
            const el = await fixture(html`
                <mas-bulk-publish-items
                    .items=${[{ fragmentId: 'card-id', type, url: 'https://mas.adobe.com/studio.html#query=card-id' }]}
                ></mas-bulk-publish-items>
            `);
            const links = el.shadowRoot.querySelectorAll('[data-testid="item-row"] a');
            expect(links).to.have.lengthOf(2);
            for (const link of links) {
                const params = new URLSearchParams(new URL(link.href).hash.slice(1));
                expect(params.get('page')).to.equal('fragment-editor');
                expect(params.get('fragmentId')).to.equal('card-id');
            }
        });
    }

    it('renders plain text instead of a broken link when no resolved href exists', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[{ url: '/content/dam/mas/x', path: '/content/dam/mas/x', authorPath: null, status: 'valid' }]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const row = el.shadowRoot.querySelector('[data-testid="item-row"]');
        expect(row.querySelector('a')).to.be.null;
        expect(row.textContent).to.include('/content/dam/mas/x');
    });

    it('falls back to the url label when authorPath is absent', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[{ url: 'https://a', href: 'https://a', status: 'error', reason: 'not-found' }]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const link = el.shadowRoot.querySelector('[data-testid="item-row"] a');
        expect(link.textContent.trim()).to.equal('https://a');
    });

    it('footer row shows error count when errors exist', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[
                    { url: 'https://a', status: 'valid' },
                    { url: 'https://b', status: 'error', reason: 'not-found' },
                ]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const footer = el.shadowRoot.querySelector('[data-testid="items-footer"]');
        expect(footer).to.exist;
        expect(footer.textContent).to.include('2 URLs');
        expect(footer.textContent).to.include('1 error');
    });

    it('footer row shows URL count and Remove all button', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items .items=${[{ url: 'https://a', status: 'valid' }]} .urls=${'x'}></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const footer = el.shadowRoot.querySelector('[data-testid="items-footer"]');
        expect(footer.textContent).to.include('1 URL');
    });

    it('removeAll dispatches remove-all event', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        setTimeout(() => el.removeAll());
        const ev = await oneEvent(el, 'remove-all');
        expect(ev).to.exist;
    });

    it('Actions column header is present', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items .items=${[{ url: 'https://a', status: 'valid' }]} .urls=${'x'}></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const headers = el.shadowRoot.querySelectorAll('.items-table-header span');
        expect(headers[2].textContent.trim()).to.equal('Actions');
    });

    it('dispatches urls-change when sp-textfield input event fires', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        const textfield = el.shadowRoot.querySelector('sp-textfield[multiline]');
        setTimeout(() => {
            textfield.value = 'hello';
            textfield.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
        });
        const ev = await oneEvent(el, 'urls-change');
        expect(ev.detail).to.equal('hello');
    });

    it('handleChange dispatches validate-items event', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        setTimeout(() => el.handleChange());
        const ev = await oneEvent(el, 'validate-items');
        expect(ev).to.exist;
    });

    it('emitAddBySearch dispatches add-by-search event', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        setTimeout(() => el.emitAddBySearch());
        const ev = await oneEvent(el, 'add-by-search');
        expect(ev).to.exist;
    });

    it('removeUrl dispatches url-remove event with url detail', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        setTimeout(() => el.removeUrl('https://example.com'));
        const ev = await oneEvent(el, 'url-remove');
        expect(ev.detail).to.equal('https://example.com');
    });

    it('shows "Invalid URL" label for unknown reason', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items
                .items=${[{ url: 'https://bad', status: 'error', reason: 'invalid-url' }]}
                .urls=${'x'}
            ></mas-bulk-publish-items>
        `);
        await el.updateComplete;
        const cell = el.shadowRoot.querySelector('.status-error');
        expect(cell).to.exist;
        expect(cell.textContent).to.include('Invalid URL');
    });

    it('Add by search button applies light-grey background via Spectrum mod custom property', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        await el.updateComplete;
        const btn = el.shadowRoot.querySelector('sp-action-button.add-by-search');
        expect(btn).to.exist;
        const styles = getComputedStyle(btn);
        const bg = styles.getPropertyValue('--mod-actionbutton-background-color-default').trim();
        expect(bg).to.not.equal('');
    });

    it('Add by search button renders the plus icon', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        await el.updateComplete;
        const btn = el.shadowRoot.querySelector('sp-action-button.add-by-search');
        expect(btn.querySelector('sp-icon-add')).to.exist;
    });

    it('disables the Report button and explains why when the project is not complete', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        const btn = el.shadowRoot.querySelector('[data-testid="report-btn"]');
        expect(btn).to.exist;
        expect(btn.hasAttribute('disabled')).to.be.true;
        expect(el.shadowRoot.querySelector('[data-testid="report-hint"]')).to.be.null;
        expect(el.shadowRoot.querySelector('sp-tooltip').textContent).to.include(
            'Report available once the project is complete',
        );
        expect(btn.parentElement.tabIndex).to.equal(0);
    });

    it('enables the Report button and emits download-report when the project is complete', async () => {
        const el = await fixture(html`
            <mas-bulk-publish-items .items=${[]} .urls=${''} .canReport=${true}></mas-bulk-publish-items>
        `);
        const btn = el.shadowRoot.querySelector('[data-testid="report-btn"]');
        expect(btn.hasAttribute('disabled')).to.be.false;
        expect(el.shadowRoot.querySelector('[data-testid="report-hint"]')).to.be.null;
        setTimeout(() => btn.click());
        const ev = await oneEvent(el, 'download-report');
        expect(ev).to.exist;
    });

    it('toggleCollapse flips collapsed state', async () => {
        const el = await fixture(html` <mas-bulk-publish-items .items=${[]} .urls=${''}></mas-bulk-publish-items> `);
        expect(el.collapsed).to.equal(false);
        el.toggleCollapse();
        expect(el.collapsed).to.equal(true);
        el.toggleCollapse();
        expect(el.collapsed).to.equal(false);
    });
});
