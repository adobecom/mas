import { runTests } from '@web/test-runner-mocha';
import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { elementUpdated } from '@open-wc/testing-helpers';

// Import Store first - component imports it directly
import Store from '../../src/store.js';
// Import the component being tested
import '../../src/placeholders/mas-placeholders.js';
// Import necessary dependencies potentially used by the component or tests
import '../../src/mas-repository.js';
import '../../src/rte/rte-field.js';
import '../../src/mas-fragment-status.js';
import '../../src/placeholders/mas-placeholders-item.js';
import { Placeholder } from '../../src/aem/placeholder.js';
import { FragmentStore } from '../../src/reactivity/fragment-store.js';
import { render } from 'lit';
import { PAGE_NAMES } from '../../src/constants.js';

runTests(async () => {
    describe('mas-placeholders component - UI Tests', () => {
        let element;
        let fetchStub;
        let parent;
        let originalProfile;
        let originalUsers;
        let originalLoaded;

        beforeEach(async function () {
            originalProfile = Store.profile.get();
            originalUsers = Store.users.get();
            originalLoaded = Store.users.getMeta('loaded');
            // Ensure clean DOM
            const existing = document.body.querySelector('mas-placeholders');
            if (existing) existing.remove();
            const repoExisting = document.body.querySelector('mas-repository');
            if (repoExisting) repoExisting.remove();

            // Mock fetch used by dependencies with realistic responses
            fetchStub = sinon.stub(window, 'fetch').callsFake((url) => {
                const urlStr = typeof url === 'string' ? url : '';
                // AEM QueryBuilder call used by listFolders
                if (urlStr.includes('/bin/querybuilder.json') && urlStr.includes('type=sling:Folder')) {
                    return Promise.resolve({
                        ok: true,
                        json: async () => ({
                            hits: [
                                { name: 'images', title: 'Images' },
                                { name: 'test-folder', title: 'Test Folder' },
                            ],
                        }),
                        text: async () => '',
                    });
                }
                // CSRF token endpoint (in case code touches it)
                if (urlStr.includes('/libs/granite/csrf/token.json')) {
                    return Promise.resolve({ ok: true, json: async () => ({ token: 'fake-token' }), text: async () => '' });
                }
                // Default response for any other calls used in these UI tests
                return Promise.resolve({ ok: true, json: async () => ({}), text: async () => '' });
            });
            Store.profile.set({ email: 'editor@adobe.com' });
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-ACOM-EDITORS'] }]);
            Store.users.setMeta('loaded', true);
            Store.search.set({ path: 'test-folder' });
            Store.filters.set({ locale: 'en_US' });
            Store.page.set(PAGE_NAMES.PLACEHOLDERS);
            Store.folders.data.set(['test-folder']);
            Store.folders.loaded.set(true);
            Store.sort.set({ sortBy: 'key', sortDirection: 'asc' });
            Store.placeholders.list.data.set([]);
            Store.placeholders.list.loading.set(false);
            Store.placeholders.selection.set([]);
            Store.placeholders.search.set('');
            Store.placeholders.index.set(null);

            // Create element manually for more control
            parent = document.createElement('div');
            element = document.createElement('mas-placeholders');
            parent.appendChild(element);
            document.body.appendChild(parent);
            await new Promise((r) => setTimeout(r, 10));
        });

        afterEach(function () {
            sinon.restore(); // Restore all stubs/spies
            parent?.remove();
            Store.profile.set(originalProfile);
            Store.users.set(originalUsers);
            Store.users.setMeta('loaded', originalLoaded);
        });

        // Basic render test
        it('should render correctly with initial data', async function () {
            expect(element).to.exist;
            expect(element.shadowRoot).to.exist;
        });

        it('should display skeleton rows when loading', async function () {
            Store.placeholders.list.loading.set(true);
            await elementUpdated(element);
            await new Promise((r) => setTimeout(r, 50));
            const skeletonRows = element.shadowRoot.querySelectorAll('.skeleton-row');
            expect(skeletonRows.length).to.be.greaterThan(0);

            Store.placeholders.list.loading.set(false);
            await elementUpdated(element);
            await new Promise((r) => setTimeout(r, 50));
            const skeletonAfter = element.shadowRoot.querySelectorAll('.skeleton-row');
            expect(skeletonAfter.length).to.equal(0);
        });

        // Error display test
        it('should display error message when error property is set', async function () {
            element.error = 'Test Error';
            await elementUpdated(element);
            // Check for error message
            const errorElement = element.shadowRoot.querySelector('.error-message');

            expect(errorElement).to.exist;
            expect(errorElement.textContent).to.include('Test Error');
        });

        // Test search functionality
        it('should update search query on input', async function () {
            // Find search input
            const searchInput = element.shadowRoot.querySelector('sp-search');
            // Set value and dispatch event
            searchInput.value = 'test';
            searchInput.dispatchEvent(new Event('input', { bubbles: true }));
            await elementUpdated(element);

            // Check Store was updated
            expect(Store.placeholders.search.get()).to.equal('test');
        });

        // Save placeholder use case: open creation modal
        it('should open creation modal when Create New Placeholder is clicked', async function () {
            expect(element.shadowRoot.querySelector('mas-placeholders-creation-modal')).to.not.exist;

            const createButton = element.shadowRoot.querySelector('.create-button');
            expect(createButton).to.exist;
            createButton.click();
            await elementUpdated(element);

            const modal = element.shadowRoot.querySelector('mas-placeholders-creation-modal');
            expect(modal).to.exist;
        });

        // Save placeholder use case: onSave runs (clearCaches + refresh) when modal dispatches save
        it('should run onSave and refresh when modal dispatches save event', async function () {
            const refreshSpy = sinon.spy(element, 'refresh');

            const createButton = element.shadowRoot.querySelector('.create-button');
            createButton.click();
            await elementUpdated(element);

            const modal = element.shadowRoot.querySelector('mas-placeholders-creation-modal');
            expect(modal).to.exist;
            modal.dispatchEvent(new CustomEvent('save'));
            await elementUpdated(element);

            expect(refreshSpy.calledOnce).to.be.true;
        });

        // Save placeholder use case: onSave() clears caches and refreshes list
        it('should refresh when onSave is called', async function () {
            const refreshSpy = sinon.spy(element, 'refresh');
            element.onSave();
            await elementUpdated(element);
            expect(refreshSpy.calledOnce).to.be.true;
        });

        it('renders the rich-text placeholder editor as an rte-field with the icon (tooltip) action enabled', function () {
            const placeholder = new Placeholder({
                fields: [
                    { name: 'key', values: ['legal-disclaimer'] },
                    { name: 'value', values: [] },
                    { name: 'richTextValue', values: ['<p>disclaimer</p>'] },
                ],
            });
            const item = document.createElement('mas-placeholders-item');
            item.placeholderStore = new FragmentStore(placeholder);
            item.editing = true;
            // Render only the value cell into a detached container (no connect, no Store row deps).
            const container = document.createElement('div');
            render(item.valueCell, container);
            const rte = container.querySelector('rte-field');
            expect(rte, 'rich-text placeholder uses an rte-field when editing').to.exist;
            expect(rte.hasAttribute('icon'), 'icon (tooltip) action enabled').to.be.true;
            expect(rte.hasAttribute('link'), 'link action still enabled').to.be.true;
        });

        it('allows entering a value for a placeholder with an empty value field', async function () {
            const placeholder = new Placeholder({
                fields: [
                    { name: 'key', values: ['coll-search-text'] },
                    { name: 'value', values: [] },
                    { name: 'richTextValue', values: [] },
                ],
            });
            const item = document.createElement('mas-placeholders-item');
            item.placeholderStore = new FragmentStore(placeholder);
            item.editing = true;
            parent.appendChild(item);
            await elementUpdated(item);

            const field = item.querySelector('.value sp-textfield');
            await elementUpdated(field);
            const input = field.shadowRoot.querySelector('input');
            expect(input, 'empty placeholder has an editable input').to.exist;
            expect(input.value).to.equal('');
            expect(item.querySelector('[aria-label="Save changes"]').disabled).to.be.true;

            input.value = 'Search';
            input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
            await elementUpdated(item);

            expect(placeholder.value).to.equal('Search');
            expect(item.querySelector('[aria-label="Save changes"]').disabled).to.be.false;
        });

        it('normalizes the key on inline edit so it matches the coll-tag-filter dictionary lookup', function () {
            const placeholder = new Placeholder({
                fields: [
                    { name: 'key', values: [''] },
                    { name: 'value', values: [''] },
                ],
            });
            const item = document.createElement('mas-placeholders-item');
            item.placeholderStore = new FragmentStore(placeholder);
            item.handleKeyChange({
                target: { value: 'Coll-Tag-Filter-Market_Segments' },
            });
            expect(item.placeholder.key).to.equal('coll-tag-filter-marketsegments');
        });

        // MWPW-203852: creating a placeholder freshly (rich text) must also expose the icon (tooltip) action.
        it('renders the creation modal rich-text editor as an rte-field with the icon (tooltip) action enabled', function () {
            const modal = document.createElement('mas-placeholders-creation-modal');
            modal.placeholder = { key: '', isRichText: true, value: '' };
            // Render the template into a detached container (no connect, no dialog/locale-picker side effects).
            const container = document.createElement('div');
            render(modal.render(), container);
            const rte = container.querySelector('rte-field');
            expect(rte, 'rich-text creation editor uses an rte-field').to.exist;
            expect(rte.hasAttribute('icon'), 'icon (tooltip) action enabled').to.be.true;
            expect(rte.hasAttribute('link'), 'link action still enabled').to.be.true;
        });
    });
});
