import { expect } from '@esm-bundle/chai';
import { html } from 'lit';
import { fixture, fixtureCleanup, waitUntil } from '@open-wc/testing-helpers/pure';
import sinon from 'sinon';
import { PAGE_NAMES, ROOT_PATH } from '../../src/constants.js';
import { MasRepository } from '../../src/mas-repository.js';
import Store from '../../src/store.js';
import { Fragment } from '../../src/aem/fragment.js';
import { FragmentStore } from '../../src/reactivity/fragment-store.js';
import { UserFriendlyError } from '../../src/utils.js';
import Events from '../../src/events.js';
import '../../src/swc.js';
import '../../src/translation/mas-translation.js';

describe('MasTranslation', () => {
    let sandbox;

    const createMockTranslationProject = (id, title, fullName = 'John Doe', submissionDate = null, status = null) => {
        const fields = [];
        if (submissionDate !== null && submissionDate !== undefined) {
            fields.push({ name: 'submissionDate', type: 'long', values: [submissionDate] });
        }
        if (status !== null && status !== undefined) {
            fields.push({ name: 'status', type: 'text', values: [status] });
        }
        const fragment = new Fragment({
            id,
            title,
            path: `/content/dam/mas/translations/${id}`,
            modified: { fullName },
            fields,
        });
        return new FragmentStore(fragment);
    };

    const createSurfaceProject = (surface, id) => {
        const fragment = new Fragment({
            id,
            title: id,
            path: `${ROOT_PATH}/${surface}/translations/${id}`,
            modified: { fullName: 'John Doe' },
            fields: [],
        });
        return new FragmentStore(fragment);
    };

    const createDeferred = () => {
        const deferred = {};
        deferred.promise = new Promise((resolve, reject) => {
            deferred.resolve = resolve;
            deferred.reject = reject;
        });
        return deferred;
    };

    const rowIds = (el) => [...el.shadowRoot.querySelectorAll('sp-table-row[data-id]')].map((row) => row.dataset.id);

    let savedSearch;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        savedSearch = Store.search.get();
        Store.translationProjects.list.data.value = [];
        Store.translationProjects.list.data.removeMeta('pendingProjects');
        Store.translationProjects.list.loading.value = false;
        Store.translationProjects.inEdit.value = null;
        Store.translationProjects.translationProjectId.value = null;
    });

    afterEach(() => {
        fixtureCleanup();
        sandbox.restore();
        Store.search.set(savedSearch);
        Store.translationProjects.list.data.value = [];
        Store.translationProjects.list.data.removeMeta('pendingProjects');
        Store.translationProjects.list.loading.value = true;
        Store.translationProjects.inEdit.value = null;
        Store.translationProjects.translationProjectId.value = null;
    });

    describe('initialization', () => {
        it('should initialize with default values', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            expect(el.isDialogOpen).to.be.false;
            expect(el.confirmDialogConfig).to.be.null;
        });

        it('should set page to TRANSLATIONS on connectedCallback', async () => {
            Store.page.value = PAGE_NAMES.WELCOME;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            expect(Store.page.get()).to.equal(PAGE_NAMES.TRANSLATIONS);
        });
    });

    describe('column resizing', () => {
        it('applies a resized width to the header and to the row cells', async () => {
            Store.translationProjects.list.data.value = [createMockTranslationProject('1', 'Project 1')];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const handle = el.shadowRoot.querySelector('.column-resize-handle[data-column="status"]');
            handle.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true, cancelable: true }),
            );
            await el.updateComplete;
            const width = `${el.columnResize.widths.get('status')}px`;
            expect(getComputedStyle(el.shadowRoot.querySelectorAll('sp-table-head-cell')[1]).width).to.equal(width);
            expect(getComputedStyle(el.shadowRoot.querySelectorAll('sp-table-cell')[1]).width).to.equal(width);
        });
    });

    describe('translationProjectsData getter', () => {
        it('should return empty array when no data', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            expect(el.translationProjectsData).to.deep.equal([]);
        });

        it('should return translation projects data', async () => {
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1'),
                createMockTranslationProject('2', 'Project 2'),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            expect(el.translationProjectsData).to.deep.equal(mockProjects);
        });

        it('should filter projects by a case-insensitive substring match on title', async () => {
            const springProject = createMockTranslationProject('1', 'Spring Campaign');
            const summerProject = createMockTranslationProject('2', 'summer promo');
            const winterProject = createMockTranslationProject('3', 'Winter Refresh');
            Store.translationProjects.list.data.value = [springProject, summerProject, winterProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);

            el.searchQuery = 'summer';
            await el.updateComplete;
            expect(el.translationProjectsData).to.deep.equal([summerProject]);

            el.searchQuery = 'SUMMER';
            await el.updateComplete;
            expect(el.translationProjectsData).to.deep.equal([summerProject]);

            el.searchQuery = 'ring';
            await el.updateComplete;
            expect(el.translationProjectsData).to.deep.equal([springProject]);

            el.searchQuery = 'zzz';
            await el.updateComplete;
            expect(el.translationProjectsData).to.deep.equal([]);

            el.searchQuery = '';
            await el.updateComplete;
            expect(el.translationProjectsData).to.deep.equal([springProject, summerProject, winterProject]);
        });

        it('should not truncate the store when sorting while a search filter is active', async () => {
            const date1 = new Date('2024-01-15').getTime();
            const date2 = new Date('2024-03-20').getTime();
            const date3 = new Date('2024-02-10').getTime();
            const mockProjects = [
                createMockTranslationProject('1', 'Spring Campaign', 'User 1', date2),
                createMockTranslationProject('2', 'summer promo', 'User 2', date1),
                createMockTranslationProject('3', 'Winter Refresh', 'User 3', date3),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            el.searchQuery = 'summer';
            await el.updateComplete;
            const headerCell = el.shadowRoot.querySelector('sp-table-head-cell.sentOn');
            headerCell.dispatchEvent(new CustomEvent('sorted', { detail: { sortKey: 'sentOn', sortDirection: 'asc' } }));
            await el.updateComplete;
            expect(Store.translationProjects.list.data.get().length).to.equal(3);
        });
    });

    describe('repository getter', () => {
        it('should return null when mas-repository is not found', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            expect(el.repository).to.be.null;
        });
    });

    describe('rendering', () => {
        it('renders translation editor links on the project title and row overlay', async () => {
            Store.translationProjects.list.data.set([createMockTranslationProject('translation-1', 'Translation')]);
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const row = el.shadowRoot.querySelector('sp-table-row[data-id="translation-1"]');
            for (const selector of ['a.fragment-editor-link', 'a.row-link-overlay']) {
                const link = row.querySelector(selector);
                expect(link).to.exist;
                const params = new URLSearchParams(new URL(link.href).hash.slice(1));
                expect(params.get('page')).to.equal(PAGE_NAMES.TRANSLATION_EDITOR);
                expect(params.get('translationProjectId')).to.equal('translation-1');
            }
        });

        it('initializes the translation editor when a title link is activated with Enter', async () => {
            const project = createMockTranslationProject('translation-1', 'Translation');
            Store.translationProjects.list.data.set([project]);
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 });

            el.shadowRoot.querySelector('a.fragment-editor-link').dispatchEvent(event);

            expect(event.defaultPrevented).to.be.true;
            expect(Store.translationProjects.inEdit.get()).to.equal(project);
            expect(Store.translationProjects.translationProjectId.get()).to.equal('translation-1');
        });

        it('should render translation container', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const container = el.shadowRoot.querySelector('.translation-container');
            expect(container).to.exist;
        });

        it('should render header with title', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const header = el.shadowRoot.querySelector('.translation-header h2');
            expect(header).to.exist;
            expect(header.textContent).to.equal('Translations');
        });

        it('should render create button', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const createButton = el.shadowRoot.querySelector('.create-button');
            expect(createButton).to.exist;
            expect(createButton.textContent.trim()).to.include('Create project');
        });

        it('should render an enabled search field', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const search = el.shadowRoot.querySelector('sp-search');
            expect(search).to.exist;
            expect(search.disabled).to.be.false;
        });

        it('should filter rendered rows when typing in the search field', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1'), createMockTranslationProject('2', 'Other')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const search = el.shadowRoot.querySelector('sp-search');
            search.value = 'Other';
            search.dispatchEvent(new Event('input'));
            await el.updateComplete;
            expect(el.searchQuery).to.equal('Other');
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(1);
            expect(rows[0].textContent).to.include('Other');
        });

        it('should restore the full project list when the search field is cleared', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1'), createMockTranslationProject('2', 'Other')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            el.searchQuery = 'Other';
            await el.updateComplete;
            const search = el.shadowRoot.querySelector('sp-search');
            search.value = '';
            search.dispatchEvent(new Event('change'));
            await el.updateComplete;
            expect(el.searchQuery).to.equal('');
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(2);
        });

        it('should render result count', async () => {
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1'),
                createMockTranslationProject('2', 'Project 2'),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const toolbar = el.shadowRoot.querySelector('.translation-toolbar');
            expect(toolbar.textContent).to.include('2 result(s)');
        });
    });

    describe('loading state', () => {
        it('should render the spinner instead of skeleton rows when loading and no data is present', async () => {
            Store.translationProjects.list.loading.value = true;
            Store.translationProjects.list.data.value = [];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            expect(el.shadowRoot.querySelector('.loading-container sp-progress-circle')).to.exist;
            expect(el.shadowRoot.querySelectorAll('.skeleton-row').length).to.equal(0);
        });

        it('should not render skeleton rows when not loading', async () => {
            Store.translationProjects.list.loading.value = false;
            Store.translationProjects.list.data.value = [];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const skeletonRows = el.shadowRoot.querySelectorAll('.skeleton-row');
            expect(skeletonRows.length).to.equal(0);
        });
    });

    describe('surface switching', () => {
        const surfaceProjects = {
            sandbox: ['sb-1', 'sb-2'],
            'acom-cc': ['cc-1'],
            'acom-dc': ['dc-1'],
        };
        let repository;
        let deferreds;

        const createRepository = () => {
            const repo = new MasRepository();
            repo.search = Store.search;
            deferreds = {};
            repo.searchFragmentList = sandbox.stub().callsFake((options) => {
                const surface = options.path.split('/').slice(-2)[0];
                deferreds[surface] = createDeferred();
                return deferreds[surface].promise;
            });
            return repo;
        };

        const resolveSurface = (surface) =>
            deferreds[surface].resolve(surfaceProjects[surface].map((id) => createSurfaceProject(surface, id).get()));

        const switchSurface = async (path) => {
            Store.search.set({ path });
            const loading = repository.loadTranslationProjects();
            return loading;
        };

        const showSandbox = async () => {
            Store.search.set({ path: 'sandbox' });
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const loading = repository.loadTranslationProjects();
            resolveSurface('sandbox');
            await loading;
            await el.updateComplete;
            return el;
        };

        beforeEach(() => {
            repository = createRepository();
        });

        it('hides previous surface projects immediately when surface changes', async () => {
            const el = await showSandbox();
            expect(rowIds(el)).to.deep.equal(['sb-1', 'sb-2']);

            Store.search.set({ path: 'acom-cc' });
            await el.updateComplete;

            expect(rowIds(el)).to.deep.equal([]);
        });

        it('shows spinner from surface change until new surface data has loaded', async () => {
            const el = await showSandbox();

            const loading = switchSurface('acom-cc');
            await el.updateComplete;
            const spinner = el.shadowRoot.querySelector('.loading-container sp-progress-circle');
            expect(spinner).to.exist;
            expect(spinner.getAttribute('label')).to.equal('Loading translation projects');

            resolveSurface('acom-cc');
            await loading;
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('sp-progress-circle')).to.be.null;
        });

        it('hides spinner and lists only selected surface projects after load', async () => {
            const el = await showSandbox();
            const loading = switchSurface('acom-cc');
            resolveSurface('acom-cc');
            await loading;
            await el.updateComplete;

            expect(rowIds(el)).to.deep.equal(['cc-1']);
            expect(Store.translationProjects.list.loading.get()).to.be.false;
        });

        it('lists only acom-cc projects after switching from sandbox to acom-cc and only acom-dc projects after switching to acom-dc', async () => {
            const el = await showSandbox();

            let loading = switchSurface('acom-cc');
            resolveSurface('acom-cc');
            await loading;
            await el.updateComplete;
            expect(rowIds(el)).to.deep.equal(['cc-1']);

            loading = switchSurface('acom-dc');
            await el.updateComplete;
            expect(rowIds(el)).to.deep.equal([]);
            resolveSurface('acom-dc');
            await loading;
            await el.updateComplete;
            expect(rowIds(el)).to.deep.equal(['dc-1']);
        });

        it('ignores stale response from earlier surface under rapid switching and keeps spinner until latest surface loads', async () => {
            const el = await showSandbox();

            const ccLoading = switchSurface('acom-cc');
            const dcLoading = switchSurface('acom-dc');
            resolveSurface('acom-cc');
            await ccLoading;
            await el.updateComplete;

            expect(rowIds(el)).to.deep.equal([]);
            expect(el.shadowRoot.querySelector('.loading-container sp-progress-circle')).to.exist;
            expect(Store.translationProjects.list.loading.get()).to.be.true;

            resolveSurface('acom-dc');
            await dcLoading;
            await el.updateComplete;
            expect(rowIds(el)).to.deep.equal(['dc-1']);
            expect(Store.translationProjects.list.loading.get()).to.be.false;
        });

        it('does not show previous surface projects or a stuck spinner when loading the selected surface fails', async () => {
            const toast = sandbox.stub(Events.toast, 'emit');
            const el = await showSandbox();

            const loading = switchSurface('acom-cc');
            deferreds['acom-cc'].reject(new Error('boom'));
            await loading;
            await el.updateComplete;

            expect(rowIds(el)).to.deep.equal([]);
            expect(el.shadowRoot.querySelector('sp-progress-circle')).to.be.null;
            expect(el.shadowRoot.querySelector('.translation-empty-state').textContent).to.equal(
                'No translation projects found.',
            );
            const errorToasts = toast.args.filter(
                ([{ variant, content }]) => variant === 'negative' && content === 'Could not load translation projects.',
            );
            expect(errorToasts.length).to.equal(1);
        });

        it('exposes an accessible label on the loading spinner and removes previous projects from the DOM', async () => {
            const el = await showSandbox();
            Store.search.set({ path: 'acom-dc' });
            await el.updateComplete;

            expect(el.shadowRoot.querySelector('sp-progress-circle').getAttribute('label')).to.equal(
                'Loading translation projects',
            );
            expect(el.shadowRoot.querySelectorAll('sp-table-row').length).to.equal(0);
        });
    });

    describe('no translation projects state', () => {
        it('should render empty state when no translation projects', async () => {
            Store.translationProjects.list.data.value = [];
            Store.translationProjects.list.loading.value = false;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const emptyState = el.shadowRoot.querySelector('.translation-empty-state');
            expect(emptyState).to.exist;
            expect(emptyState.textContent).to.equal('No translation projects found.');
        });
    });

    describe('translation projects table', () => {
        it('should render table when projects exist', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const table = el.shadowRoot.querySelector('.item-table');
            expect(table).to.exist;
        });

        it('should render table headers', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const headers = el.shadowRoot.querySelectorAll('sp-table-head-cell');
            expect(headers.length).to.equal(5);
            expect(headers[0].textContent.trim()).to.equal('Translation Project');
            expect(headers[1].textContent.trim()).to.equal('Status');
            expect(headers[2].textContent.trim()).to.equal('Last updated by');
            expect(headers[3].textContent.trim()).to.equal('Sent on');
            expect(headers[4].textContent.trim()).to.equal('Actions');
        });

        it('should render table rows for each project', async () => {
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1', 'User 1'),
                createMockTranslationProject('2', 'Project 2', 'User 2'),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows.length).to.equal(2);
        });

        it('should display project title in table row', async () => {
            const mockProjects = [createMockTranslationProject('1', 'My Translation Project')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[0].querySelector('.title-clamp').textContent.trim()).to.equal('My Translation Project');
        });

        it('should display last updated by in table row', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project', 'Jane Smith')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[2].textContent).to.equal('Jane Smith');
        });

        it('should render action menu for each row', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const actionMenu = el.shadowRoot.querySelector('sp-action-menu');
            expect(actionMenu).to.exist;
        });

        it('should display the mapped coarse project status in the table row', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', null, 'RUNNING')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[1].textContent).to.equal('Running');
        });

        it('should display N/A when the coarse project status is missing', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[1].textContent).to.equal('N/A');
        });

        it('should render Edit menu item', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const editItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Edit'));
            expect(editItem).to.exist;
        });

        it('should render Delete menu item', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            expect(deleteItem).to.exist;
        });

        it('should enable Duplicate menu item for a Draft project (no status)', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            expect(duplicateItem).to.exist;
            expect(duplicateItem.disabled).to.be.false;
        });

        it('should enable Duplicate menu item for a project Sent to loc', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', null, 'ASYNC_PROCESSING')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            expect(duplicateItem).to.exist;
            expect(duplicateItem.disabled).to.be.false;
        });

        it('should enable Duplicate menu item for a Failed project', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', null, 'FAILED')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            expect(duplicateItem).to.exist;
            expect(duplicateItem.disabled).to.be.false;
        });

        it('should disable Duplicate menu item for a project in progress (QUEUED or RUNNING)', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', null, 'QUEUED')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            expect(duplicateItem).to.exist;
            expect(duplicateItem.disabled).to.be.true;
        });

        it('should disable Duplicate menu item for a project that is Running', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', null, 'RUNNING')];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            expect(duplicateItem).to.exist;
            expect(duplicateItem.disabled).to.be.true;
        });

        for (const { status, allowed } of [
            { status: 'COMPLETED', allowed: true },
            { status: 'CANCELLED', allowed: true },
            { status: 'UNKNOWN', allowed: false },
        ]) {
            it(`should ${allowed ? 'enable' : 'disable'} Duplicate menu item for a project with status ${status}`, async () => {
                Store.translationProjects.list.data.value = [
                    createMockTranslationProject('1', 'Project 1', 'John Doe', null, status),
                ];
                const el = await fixture(html`<mas-translation></mas-translation>`);
                const duplicateItem = Array.from(el.shadowRoot.querySelectorAll('sp-menu-item')).find((item) =>
                    item.textContent.trim().includes('Duplicate'),
                );
                expect(duplicateItem.disabled).to.equal(!allowed);
            });
        }
    });

    describe('formatSubmissionDate', () => {
        it('should display N/A when submission date is null', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', null)];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[3].textContent).to.equal('N/A');
        });

        it('should display N/A when submission date is undefined', async () => {
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', undefined)];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[3].textContent).to.equal('N/A');
        });

        it('should format date correctly when submission date exists', async () => {
            const testDate = new Date('2024-03-15T10:00:00Z').getTime();
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', testDate)];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[3].textContent).to.equal('Mar 15, 2024');
        });

        it('should format different dates correctly', async () => {
            const testDate = new Date('2025-12-25T00:00:00Z').getTime();
            const mockProjects = [createMockTranslationProject('1', 'Project 1', 'John Doe', testDate)];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const cells = el.shadowRoot.querySelectorAll('sp-table-cell');
            expect(cells[3].textContent).to.equal('Dec 25, 2025');
        });
    });

    describe('sortBySentOn', () => {
        it('should sort projects by submission date ascending', async () => {
            const date1 = new Date('2024-01-15').getTime();
            const date2 = new Date('2024-03-20').getTime();
            const date3 = new Date('2024-02-10').getTime();
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1', 'User 1', date2),
                createMockTranslationProject('2', 'Project 2', 'User 2', date1),
                createMockTranslationProject('3', 'Project 3', 'User 3', date3),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const headerCell = el.shadowRoot.querySelector('sp-table-head-cell.sentOn');
            headerCell.dispatchEvent(new CustomEvent('sorted', { detail: { sortKey: 'sentOn', sortDirection: 'asc' } }));
            await el.updateComplete;
            const sortedData = Store.translationProjects.list.data.get();
            expect(sortedData[0].get().id).to.equal('2');
            expect(sortedData[1].get().id).to.equal('3');
            expect(sortedData[2].get().id).to.equal('1');
        });

        it('should sort projects by submission date descending', async () => {
            const date1 = new Date('2024-01-15').getTime();
            const date2 = new Date('2024-03-20').getTime();
            const date3 = new Date('2024-02-10').getTime();
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1', 'User 1', date1),
                createMockTranslationProject('2', 'Project 2', 'User 2', date3),
                createMockTranslationProject('3', 'Project 3', 'User 3', date2),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const headerCell = el.shadowRoot.querySelector('sp-table-head-cell.sentOn');
            headerCell.dispatchEvent(new CustomEvent('sorted', { detail: { sortKey: 'sentOn', sortDirection: 'desc' } }));
            await el.updateComplete;
            const sortedData = Store.translationProjects.list.data.get();
            expect(sortedData[0].get().id).to.equal('3');
            expect(sortedData[1].get().id).to.equal('2');
            expect(sortedData[2].get().id).to.equal('1');
        });

        it('should place null dates at the end when sorting ascending', async () => {
            const date1 = new Date('2024-01-15').getTime();
            const date2 = new Date('2024-03-20').getTime();
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1', 'User 1', null),
                createMockTranslationProject('2', 'Project 2', 'User 2', date2),
                createMockTranslationProject('3', 'Project 3', 'User 3', date1),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const headerCell = el.shadowRoot.querySelector('sp-table-head-cell.sentOn');
            headerCell.dispatchEvent(new CustomEvent('sorted', { detail: { sortKey: 'sentOn', sortDirection: 'asc' } }));
            await el.updateComplete;
            const sortedData = Store.translationProjects.list.data.get();
            expect(sortedData[0].get().id).to.equal('1');
            expect(sortedData[1].get().id).to.equal('3');
            expect(sortedData[2].get().id).to.equal('2');
        });

        it('should place null dates at the beginning when sorting descending', async () => {
            const date1 = new Date('2024-01-15').getTime();
            const date2 = new Date('2024-03-20').getTime();
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1', 'User 1', date1),
                createMockTranslationProject('2', 'Project 2', 'User 2', null),
                createMockTranslationProject('3', 'Project 3', 'User 3', date2),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const headerCell = el.shadowRoot.querySelector('sp-table-head-cell.sentOn');
            headerCell.dispatchEvent(new CustomEvent('sorted', { detail: { sortKey: 'sentOn', sortDirection: 'desc' } }));
            await el.updateComplete;
            const sortedData = Store.translationProjects.list.data.get();
            expect(sortedData[0].get().id).to.equal('3');
            expect(sortedData[1].get().id).to.equal('1');
            expect(sortedData[2].get().id).to.equal('2');
        });

        it('should maintain relative order when both dates are null', async () => {
            const date1 = new Date('2024-01-15').getTime();
            const mockProjects = [
                createMockTranslationProject('1', 'Project 1', 'User 1', null),
                createMockTranslationProject('2', 'Project 2', 'User 2', date1),
                createMockTranslationProject('3', 'Project 3', 'User 3', null),
            ];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const headerCell = el.shadowRoot.querySelector('sp-table-head-cell.sentOn');
            headerCell.dispatchEvent(new CustomEvent('sorted', { detail: { sortKey: 'sentOn', sortDirection: 'asc' } }));
            await el.updateComplete;
            const sortedData = Store.translationProjects.list.data.get();
            expect(sortedData[0].get().id).to.equal('1');
            const nullProjects = sortedData.filter((p) => p.get().getFieldValue('submissionDate') == null);
            expect(nullProjects.length).to.equal(2);
        });
    });

    describe('add translation project', () => {
        it('should navigate to translation editor when create button is clicked', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const createButton = el.shadowRoot.querySelector('.create-button');
            createButton.click();
            await el.updateComplete;
            expect(Store.page.get()).to.equal(PAGE_NAMES.TRANSLATION_EDITOR);
            expect(Store.translationProjects.inEdit.get()).to.be.null;
            expect(Store.translationProjects.translationProjectId.get()).to.equal('');
        });
    });

    describe('edit translation project', () => {
        it('should navigate to translation editor with project data when edit is clicked', async () => {
            const mockProject = createMockTranslationProject('123', 'Test Project');
            const mockProjects = [mockProject];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const editItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Edit'));
            editItem.click();
            await el.updateComplete;
            expect(Store.page.get()).to.equal(PAGE_NAMES.TRANSLATION_EDITOR);
            expect(Store.translationProjects.inEdit.get()).to.equal(mockProject);
            expect(Store.translationProjects.translationProjectId.get()).to.equal('123');
        });
    });

    describe('confirmation dialog', () => {
        it('should not render confirmation dialog when config is null', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const dialog = el.shadowRoot.querySelector('.confirm-dialog-overlay');
            expect(dialog).to.be.null;
        });

        it('should render confirmation dialog when config is set', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            el.confirmDialogConfig = {
                title: 'Test Title',
                message: 'Test Message',
                confirmText: 'OK',
                cancelText: 'Cancel',
                variant: 'primary',
                onConfirm: () => {},
                onCancel: () => {},
            };
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('.confirm-dialog-overlay');
            expect(dialog).to.exist;
        });

        it('should render dialog with correct title', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            el.confirmDialogConfig = {
                title: 'Delete Project',
                message: 'Are you sure?',
                confirmText: 'Delete',
                cancelText: 'Cancel',
                variant: 'negative',
                onConfirm: () => {},
                onCancel: () => {},
            };
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            expect(dialogWrapper.headline).to.equal('Delete Project');
        });

        it('should close dialog on confirm', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            let confirmed = false;
            el.confirmDialogConfig = {
                title: 'Test',
                message: 'Test',
                confirmText: 'OK',
                cancelText: 'Cancel',
                variant: 'primary',
                onConfirm: () => {
                    confirmed = true;
                },
                onCancel: () => {},
            };
            el.isDialogOpen = true;
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('confirm'));
            await el.updateComplete;
            expect(confirmed).to.be.true;
            expect(el.confirmDialogConfig).to.be.null;
            expect(el.isDialogOpen).to.be.false;
        });

        it('should close dialog on cancel', async () => {
            const el = await fixture(html`<mas-translation></mas-translation>`);
            let cancelled = false;
            el.confirmDialogConfig = {
                title: 'Test',
                message: 'Test',
                confirmText: 'OK',
                cancelText: 'Cancel',
                variant: 'primary',
                onConfirm: () => {},
                onCancel: () => {
                    cancelled = true;
                },
            };
            el.isDialogOpen = true;
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('cancel'));
            await el.updateComplete;
            expect(cancelled).to.be.true;
            expect(el.confirmDialogConfig).to.be.null;
            expect(el.isDialogOpen).to.be.false;
        });
    });

    describe('delete translation project', () => {
        it('should show confirmation dialog when delete is clicked', async () => {
            const mockProject = createMockTranslationProject('123', 'Test Project');
            const mockProjects = [mockProject];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            expect(el.isDialogOpen).to.be.true;
            expect(el.confirmDialogConfig).to.not.be.null;
            expect(el.confirmDialogConfig.title).to.equal('Delete Translation Project');
        });

        it('should not open dialog if already open', async () => {
            const mockProject = createMockTranslationProject('123', 'Test Project');
            const mockProjects = [mockProject];
            Store.translationProjects.list.data.value = mockProjects;
            const el = await fixture(html`<mas-translation></mas-translation>`);
            el.isDialogOpen = true;
            el.confirmDialogConfig = { title: 'Existing' };
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            expect(el.confirmDialogConfig.title).to.equal('Existing');
        });
    });

    describe('connectedCallback error handling', () => {
        it('should set error when repository is not found', async () => {
            const originalQuerySelector = document.querySelector.bind(document);
            const querySelectorStub = sinon.stub(document, 'querySelector').callsFake((selector) => {
                if (selector === 'mas-repository') {
                    return null;
                }
                return originalQuerySelector(selector);
            });
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            expect(el.error).to.equal('Repository component not found');
            querySelectorStub.restore();
        });
    });

    describe('create new project store reset', () => {
        it('should reset all translation project store values when creating new project', async () => {
            Store.translationProjects.selectedCards.set(['card1', 'card2']);
            Store.translationProjects.selectedCollections.set(['collection1']);
            Store.translationProjects.selectedPlaceholders.set(['placeholder1']);
            Store.translationProjects.targetLocales.set(['en_US', 'fr_FR']);
            Store.translationProjects.showSelected.set(true);
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const createButton = el.shadowRoot.querySelector('.create-button');
            createButton.click();
            await el.updateComplete;
            expect(Store.translationProjects.selectedCards.get()).to.deep.equal([]);
            expect(Store.translationProjects.selectedCollections.get()).to.deep.equal([]);
            expect(Store.translationProjects.selectedPlaceholders.get()).to.deep.equal([]);
            expect(Store.translationProjects.targetLocales.get()).to.deep.equal([]);
            expect(Store.translationProjects.showSelected.get()).to.be.false;
        });
    });

    describe('double-click table row', () => {
        it('should navigate to editor on row double-click', async () => {
            const mockProject = createMockTranslationProject('456', 'Double Click Project');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const row = el.shadowRoot.querySelector('sp-table-row');
            row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
            await el.updateComplete;
            expect(Store.page.get()).to.equal(PAGE_NAMES.TRANSLATION_EDITOR);
            expect(Store.translationProjects.inEdit.get()).to.equal(mockProject);
            expect(Store.translationProjects.translationProjectId.get()).to.equal('456');
        });
    });

    describe('delete translation project execution', () => {
        let toastEmitStub;
        let querySelectorStub;
        let originalQuerySelector;
        let deleteFragmentStub;

        beforeEach(() => {
            toastEmitStub = sinon.stub(Events.toast, 'emit');
            deleteFragmentStub = sinon.stub().resolves();
            originalQuerySelector = document.querySelector.bind(document);
            querySelectorStub = sinon.stub(document, 'querySelector').callsFake((selector) => {
                if (selector === 'mas-repository') {
                    return { deleteFragment: deleteFragmentStub };
                }
                return originalQuerySelector(selector);
            });
        });

        afterEach(() => {
            toastEmitStub.restore();
            querySelectorStub.restore();
        });

        it('should successfully delete translation project', async () => {
            const mockProject = createMockTranslationProject('del-123', 'Project to Delete');
            Store.translationProjects.list.data.value = [mockProject];
            Store.translationProjects.list.data.setMeta('pendingProjects', new Map([['del-123', mockProject]]));
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('confirm'));
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(deleteFragmentStub.calledOnce).to.be.true;
            expect(deleteFragmentStub.firstCall.args[1]).to.deep.equal({ startToast: false, endToast: false });
            expect(Store.translationProjects.list.data.getMeta('pendingProjects').has('del-123')).to.be.false;
        });

        it('should handle delete error gracefully', async () => {
            deleteFragmentStub.rejects(new Error('Delete failed'));
            const consoleErrorStub = sinon.stub(console, 'error');
            const mockProject = createMockTranslationProject('err-123', 'Error Project');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('confirm'));
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 0));
            const errorToastCalled = toastEmitStub.calledWith({
                variant: 'negative',
                content: 'Failed to delete translation project.',
            });
            expect(errorToastCalled).to.be.true;
            expect(consoleErrorStub.called).to.be.true;
            consoleErrorStub.restore();
        });

        it('should show deleting toast before deletion', async () => {
            const mockProject = createMockTranslationProject('toast-123', 'Toast Project');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('confirm'));
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(toastEmitStub.calledWith({ variant: 'info', content: 'Deleting translation project...' })).to.be.true;
        });

        it('should not delete when dialog is cancelled', async () => {
            const mockProject = createMockTranslationProject('cancel-123', 'Cancel Project');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('cancel'));
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(deleteFragmentStub.called).to.be.false;
        });

        it('should set loading state during deletion', async () => {
            const mockProject = createMockTranslationProject('load-123', 'Loading Project');
            Store.translationProjects.list.data.value = [mockProject];
            let loadingDuringDelete = false;
            deleteFragmentStub.callsFake(() => {
                loadingDuringDelete = Store.translationProjects.list.loading.get();
                return Promise.resolve();
            });
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const deleteItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Delete'));
            deleteItem.click();
            await el.updateComplete;
            const dialogWrapper = el.shadowRoot.querySelector('sp-dialog-wrapper');
            dialogWrapper.dispatchEvent(new CustomEvent('confirm'));
            await el.updateComplete;
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(loadingDuringDelete).to.be.true;
            expect(Store.translationProjects.list.loading.get()).to.be.false;
        });
    });

    describe('duplicate translation project execution', () => {
        let toastEmitStub;
        let querySelectorStub;
        let originalQuerySelector;
        let createFragmentStub;
        let loadTranslationProjectsStub;
        let getByIdStub;

        beforeEach(() => {
            toastEmitStub = sinon.stub(Events.toast, 'emit');
            createFragmentStub = sinon.stub().resolves(createMockTranslationProject('new-1', 'Project-1-copy').get());
            loadTranslationProjectsStub = sinon.stub().resolves();
            getByIdStub = sinon.stub().callsFake(async (id) =>
                Store.translationProjects.list.data
                    .get()
                    .find((project) => project.id === id)
                    .get(),
            );
            originalQuerySelector = document.querySelector.bind(document);
            querySelectorStub = sinon.stub(document, 'querySelector').callsFake((selector) => {
                if (selector === 'mas-repository') {
                    return {
                        aem: { sites: { cf: { fragments: { getById: getByIdStub } } } },
                        createFragment: createFragmentStub,
                        getTranslationsPath: () => '/content/dam/mas/acom/translations',
                        loadTranslationProjects: loadTranslationProjectsStub,
                    };
                }
                return originalQuerySelector(selector);
            });
        });

        afterEach(() => {
            toastEmitStub.restore();
            querySelectorStub.restore();
        });

        it('opens the duplicate dialog with a valid proposed "<title>-copy" title', async () => {
            const mockProject = createMockTranslationProject('dup-1', 'Project-1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            expect(dialog.open).to.be.true;
            expect(dialog.proposedTitle).to.equal('Project-1-copy');
            expect(dialog.isTitleInvalid).to.be.false;
        });

        it('renders the duplicate immediately alongside the original without reloading the list', async () => {
            const mockProject = createMockTranslationProject('dup-1', 'Project-1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            await dialog.updateComplete;
            dialog.shadowRoot.querySelector('sp-dialog-wrapper').dispatchEvent(new CustomEvent('confirm'));
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            await el.updateComplete;
            expect(createFragmentStub.calledOnce).to.be.true;
            expect(createFragmentStub.firstCall.args[0].title).to.equal('Project-1-copy');
            const rows = el.shadowRoot.querySelectorAll('sp-table-row[data-id]');
            expect(Array.from(rows, (row) => row.dataset.id)).to.deep.equal(['new-1', 'dup-1']);
            expect(rows[0].querySelector('.title-clamp').textContent.trim()).to.equal('Project-1-copy');
            expect(Store.translationProjects.list.data.get()[1]).to.equal(mockProject);
            expect(loadTranslationProjectsStub.called).to.be.false;
            expect(el.duplicateDialogOpen).to.be.false;
            expect(el.duplicating).to.be.false;
        });

        it('does not render a second row when the created project is already in the list', async () => {
            const mockProject = createMockTranslationProject('dup-1', 'Project-1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const duplicateItem = Array.from(el.shadowRoot.querySelectorAll('sp-menu-item')).find((item) =>
                item.textContent.trim().includes('Duplicate'),
            );
            duplicateItem.click();
            await el.updateComplete;
            const newProject = createMockTranslationProject('new-1', 'Project-1-copy');
            createFragmentStub.callsFake(async () => {
                Store.translationProjects.list.data.set([mockProject, newProject]);
                return newProject.get();
            });
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            await dialog.updateComplete;

            dialog.shadowRoot.querySelector('sp-dialog-wrapper').dispatchEvent(new CustomEvent('confirm'));
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            await el.updateComplete;

            const rows = el.shadowRoot.querySelectorAll('sp-table-row[data-id]');
            expect(Array.from(rows, (row) => row.dataset.id)).to.deep.equal(['new-1', 'dup-1']);
        });

        for (const status of ['QUEUED', 'RUNNING']) {
            it(`blocks confirmation when the source became ${status} after opening the dialog`, async () => {
                sandbox.stub(console, 'error');
                Store.translationProjects.list.data.value = [createMockTranslationProject('dup-1', 'Project-1')];
                const el = await fixture(html`<mas-translation></mas-translation>`);
                const duplicateItem = Array.from(el.shadowRoot.querySelectorAll('sp-menu-item')).find((item) =>
                    item.textContent.trim().includes('Duplicate'),
                );
                duplicateItem.click();
                await el.updateComplete;
                getByIdStub.resolves(createMockTranslationProject('dup-1', 'Project-1', 'John Doe', null, status).get());
                const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');

                dialog.dispatchEvent(
                    new CustomEvent('duplicate-confirmed', {
                        detail: { title: 'Project-1-copy' },
                        bubbles: true,
                        composed: true,
                    }),
                );
                await waitUntil(() => !el.duplicating, 'duplication should finish');

                expect(createFragmentStub.called).to.be.false;
                expect(
                    toastEmitStub.calledWith({
                        variant: 'negative',
                        content: 'This project cannot be duplicated in its current status.',
                    }),
                ).to.be.true;
            });
        }

        it('shows a single error toast and does not reload the list when duplication fails', async () => {
            createFragmentStub.rejects(new Error('Failed to duplicate project.'));
            const consoleErrorStub = sandbox.stub(console, 'error');
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(
                new CustomEvent('duplicate-confirmed', { detail: { title: 'Project 1 copy' }, bubbles: true, composed: true }),
            );
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            expect(loadTranslationProjectsStub.called).to.be.false;
            expect(el.duplicating).to.be.false;
            const negativeToasts = toastEmitStub.getCalls().filter((call) => call.args[0].variant === 'negative');
            expect(negativeToasts).to.have.lengthOf(1);
            expect(negativeToasts[0].args[0].content).to.equal('Failed to create project.');
            consoleErrorStub.restore();
        });

        it('shows a duplicate-name error when AEM rejects a title that passes dialog validation', async () => {
            createFragmentStub.rejects(new Error('Failed to create fragment: 409 Conflict'));
            sandbox.stub(console, 'error');
            Store.translationProjects.list.data.value = [
                createMockTranslationProject('dup-1', 'Project-1'),
                createMockTranslationProject('Project-1-copy', 'Renamed-Project'),
            ];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            const duplicateItem = Array.from(el.shadowRoot.querySelectorAll('sp-menu-item')).find((item) =>
                item.textContent.trim().includes('Duplicate'),
            );
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            await dialog.updateComplete;
            expect(dialog.isTitleInvalid).to.be.false;

            dialog.shadowRoot.querySelector('sp-dialog-wrapper').dispatchEvent(new CustomEvent('confirm'));
            await waitUntil(() => !el.duplicating, 'duplication should finish');

            const negativeToasts = toastEmitStub.getCalls().filter((call) => call.args[0].variant === 'negative');
            expect(negativeToasts).to.have.lengthOf(1);
            expect(negativeToasts[0].args[0].content).to.equal('Project with this name already exists.');
        });

        it('does not show a second toast when the repository already toasted the failure', async () => {
            // createFragment resolving falsy simulates repository.processError having already shown a negative toast.
            createFragmentStub.resolves(null);
            const consoleErrorStub = sinon.stub(console, 'error');
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(
                new CustomEvent('duplicate-confirmed', { detail: { title: 'Project 1 copy' }, bubbles: true, composed: true }),
            );
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            expect(loadTranslationProjectsStub.called).to.be.false;
            const negativeToasts = toastEmitStub.getCalls().filter((call) => call.args[0].variant === 'negative');
            expect(negativeToasts).to.have.lengthOf(0);
            consoleErrorStub.restore();
        });

        it('shows the UserFriendlyError message when duplication fails with one', async () => {
            createFragmentStub.rejects(new UserFriendlyError('That title is already taken.'));
            const consoleErrorStub = sinon.stub(console, 'error');
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(
                new CustomEvent('duplicate-confirmed', { detail: { title: 'Project 1 copy' }, bubbles: true, composed: true }),
            );
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            const negativeToasts = toastEmitStub.getCalls().filter((call) => call.args[0].variant === 'negative');
            expect(negativeToasts).to.have.lengthOf(1);
            expect(negativeToasts[0].args[0].content).to.equal('That title is already taken.');
            consoleErrorStub.restore();
        });

        it('shows the duplicating overlay while a duplication is in progress', async () => {
            let resolveCreate;
            createFragmentStub.callsFake(
                () =>
                    new Promise((resolve) => {
                        resolveCreate = resolve;
                    }),
            );
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(
                new CustomEvent('duplicate-confirmed', { detail: { title: 'Project 1 copy' }, bubbles: true, composed: true }),
            );
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('.duplicating-overlay')).to.exist;
            resolveCreate(createMockTranslationProject('new-1', 'Project 1 copy').get());
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('.duplicating-overlay')).to.not.exist;
        });

        it('disables the Duplicate menu item while a duplication is in progress', async () => {
            let resolveCreate;
            createFragmentStub.callsFake(
                () =>
                    new Promise((resolve) => {
                        resolveCreate = resolve;
                    }),
            );
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            expect(duplicateItem.disabled).to.be.false;
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(
                new CustomEvent('duplicate-confirmed', { detail: { title: 'Project 1 copy' }, bubbles: true, composed: true }),
            );
            await el.updateComplete;
            expect(duplicateItem.disabled).to.be.true;
            resolveCreate(createMockTranslationProject('new-1', 'Project 1 copy').get());
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            await el.updateComplete;
            expect(duplicateItem.disabled).to.be.false;
        });

        it('closes the duplicate dialog without duplicating when cancelled', async () => {
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(new CustomEvent('duplicate-cancelled', { bubbles: true, composed: true }));
            await el.updateComplete;
            expect(el.duplicateDialogOpen).to.be.false;
            expect(createFragmentStub.called).to.be.false;
        });

        it('ignores duplicate clicks while a duplication is already in progress', async () => {
            let resolveCreate;
            createFragmentStub.callsFake(
                () =>
                    new Promise((resolve) => {
                        resolveCreate = resolve;
                    }),
            );
            const mockProject = createMockTranslationProject('dup-1', 'Project 1');
            Store.translationProjects.list.data.value = [mockProject];
            const el = await fixture(html`<mas-translation></mas-translation>`);
            await el.updateComplete;
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');
            const duplicateItem = Array.from(menuItems).find((item) => item.textContent.trim().includes('Duplicate'));
            duplicateItem.click();
            await el.updateComplete;
            const dialog = el.shadowRoot.querySelector('mas-translation-duplicate-dialog');
            dialog.dispatchEvent(
                new CustomEvent('duplicate-confirmed', { detail: { title: 'Project 1 copy' }, bubbles: true, composed: true }),
            );
            await el.updateComplete;
            expect(el.duplicating).to.be.true;

            duplicateItem.click();
            await el.updateComplete;
            expect(el.duplicateDialogOpen).to.be.false;

            resolveCreate(createMockTranslationProject('new-1', 'Project 1 copy').get());
            await waitUntil(() => !el.duplicating, 'duplication should finish');
            expect(createFragmentStub.calledOnce).to.be.true;
        });
    });
});
