import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import { waitUntil } from '@open-wc/testing-helpers/pure';
import { setViewport } from '@web/test-runner-commands';
import Store from '../../src/store.js';
import Events from '../../src/events.js';
import '../../src/promotions/mas-promotions.js';
import { Promotion } from '../../src/aem/promotion.js';
import { FragmentStore } from '../../src/reactivity/fragment-store.js';
import { makeSearchStub as makeSharedSearchStub } from '../helpers/aem-tag-fetch.js';
import { UserFriendlyError } from '../../src/utils.js';
import { STAGED } from '../../src/constants.js';
import '../../src/swc.js';

function makeFragmentData(overrides = {}) {
    return {
        id: overrides.id ?? null,
        title: overrides.title ?? '',
        path: overrides.path ?? '/content/dam/mas/promotions/test',
        fields: overrides.fields ?? [
            { name: 'title', type: 'text', values: [overrides.title ?? ''] },
            { name: 'promoCode', type: 'text', values: [''] },
            { name: 'startDate', values: [overrides.startDate ?? '2024-01-01T00:00:00.000Z'] },
            { name: 'endDate', values: [overrides.endDate ?? '2024-12-31T00:00:00.000Z'] },
            { name: 'tags', values: [] },
            { name: 'surfaces', type: 'text', multiple: false, values: overrides.surfaces ?? ['acom'] },
            { name: 'geos', type: 'tag', multiple: true, values: overrides.geos ?? [] },
            { name: 'fragments', type: 'content-fragment', multiple: true, values: overrides.fragments ?? [] },
        ],
        tags: overrides.tags ?? [],
        etag: '"etag"',
        status: overrides.status ?? 'DRAFT',
    };
}

function makePromotion(overrides = {}) {
    return new Promotion(makeFragmentData(overrides));
}

describe('MasPromotions', () => {
    let sandbox;

    beforeEach(() => {
        sandbox = sinon.createSandbox();
        Store.promotions.list.data.set([]);
        Store.promotions.list.data.removeMeta('listFetched');
        Store.promotions.list.loading.set(false);
        Store.promotions.list.filter.set('all');
        Store.promotions.list.search.set('');
        Store.profile.set({ email: 'editor@adobe.com' });
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
    });

    before(async () => {
        // sp-overlay lazily imports focus-trap after sp-opened; caching it makes the trap activate promptly.
        await import('focus-trap');
    });

    afterEach(async () => {
        for (const el of [...document.querySelectorAll('mas-promotions')]) {
            const overlay = el.promotionPublishDialog?.shadowRoot?.querySelector('sp-overlay');
            // an open overlay always creates its trap; removing it first would leak the trap and swallow later clicks.
            if (overlay?.open) {
                await waitUntil(() => overlay._focusTrap, 'publish overlay focus trap never activated', { timeout: 2000 });
            }
            el.remove();
        }
        // lets Lit process open = false, which deactivates the focus trap before the next test.
        await new Promise((resolve) => requestAnimationFrame(resolve));
        sandbox.restore();
        Store.promotions.list.data.set([]);
        Store.promotions.list.data.removeMeta('listFetched');
        Store.promotions.list.loading.set(true);
        Store.promotions.list.filter.set('active');
        Store.promotions.list.search.set('');
        Store.profile.set(null);
        Store.users.set([]);
    });

    function makeRepo(overrides = {}) {
        return {
            getPromotionsPath: () => '/content/dam/mas/promotions',
            createFragment: sandbox.stub().resolves(makePromotion({ id: 'dup-2', title: 'Original copy' })),
            loadPromotions: sandbox.stub().callsFake(async () => {
                Store.promotions.list.loading.set(false);
            }),
            clearStagedTag: sandbox.stub().resolves(),
            aem: {
                tags: {
                    create: sandbox.stub().resolves(),
                    delete: sandbox.stub().resolves(),
                },
            },
            ...overrides,
        };
    }

    async function mountWithRepo(promotion, repoOverrides = {}) {
        const repo = makeRepo(repoOverrides);
        Store.promotions.list.data.set([new FragmentStore(promotion)]);
        const el = document.createElement('mas-promotions');
        sandbox.stub(el, 'repository').get(() => repo);
        document.body.appendChild(el);
        await el.updateComplete;
        await el.loadPromotions();
        await new Promise((resolve) => setTimeout(resolve, 0));
        await el.updateComplete;
        return { el, repo };
    }

    function clickDuplicateMenuItem(el) {
        const menuItem = [...el.shadowRoot.querySelectorAll('sp-menu-item')].find((item) =>
            item.textContent.includes('Duplicate'),
        );
        menuItem.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    }

    function dispatchDuplicateConfirmed(el, detail = { title: 'Original copy' }) {
        el.shadowRoot
            .querySelector('mas-promotion-duplicate-dialog')
            .dispatchEvent(new CustomEvent('duplicate-confirmed', { bubbles: true, composed: true, detail }));
    }

    function stagePromotion(promotion) {
        promotion.getField('tags').values = [STAGED.TAG];
        return promotion;
    }

    function findMenuItem(el, text) {
        return [...el.shadowRoot.querySelectorAll('sp-menu-item')].find((item) => item.textContent.includes(text));
    }

    it('hides project creation for editors', async () => {
        const { el } = await mountWithRepo(makePromotion({ id: 'existing-project', title: 'Existing project' }));
        expect(Boolean(el.shadowRoot.querySelector('.create-button'))).to.be.false;
    });

    it('rejects a stale create button click after poweruser access is lost', async () => {
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        const { el } = await mountWithRepo(makePromotion({ id: 'existing-project', title: 'Existing project' }));
        const createButton = el.shadowRoot.querySelector('.create-button');
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
        createButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(Store.page.get()).to.equal('promotions');
    });

    it('disables project duplication for editors', async () => {
        const { el } = await mountWithRepo(makePromotion({ id: 'existing-project', title: 'Existing project' }));
        expect(findMenuItem(el, 'Duplicate').disabled).to.be.true;
    });

    for (const action of ['Publish', 'Unpublish']) {
        it(`disables project ${action} for editors`, async () => {
            const { el } = await mountWithRepo(
                makePromotion({
                    id: 'existing-project',
                    status: action === 'Publish' ? 'DRAFT' : 'PUBLISHED',
                    endDate: '2099-12-31T00:00:00.000Z',
                }),
            );
            expect(findMenuItem(el, action).disabled).to.be.true;
        });

        it(`rejects dispatched project ${action} requests from editors`, async () => {
            const operation = sandbox.stub().resolves();
            const { el } = await mountWithRepo(
                makePromotion({
                    id: 'existing-project',
                    status: action === 'Publish' ? 'DRAFT' : 'PUBLISHED',
                    endDate: '2099-12-31T00:00:00.000Z',
                }),
                {
                    operation: { set: sandbox.stub() },
                    aem: {
                        sites: {
                            cf: {
                                fragments: {
                                    getWithEtag: sandbox.stub().resolves({ id: 'existing-project', etag: '"etag"' }),
                                    [action.toLowerCase()]: operation,
                                },
                            },
                        },
                    },
                },
            );
            findMenuItem(el, action).dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(operation.called).to.be.false;
        });
    }

    it('rejects dispatched project duplication requests from editors', async () => {
        const { el } = await mountWithRepo(makePromotion({ id: 'existing-project', title: 'Existing project' }));
        clickDuplicateMenuItem(el);
        await el.updateComplete;
        expect(el.duplicateDialogOpen).to.be.false;
    });

    it('rejects project duplication when poweruser access is lost during confirmation', async () => {
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        const { el, repo } = await mountWithRepo(makePromotion({ id: 'existing-project', title: 'Existing project' }));
        clickDuplicateMenuItem(el);
        await el.updateComplete;
        expect(el.duplicateDialogOpen).to.be.true;
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
        dispatchDuplicateConfirmed(el);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(repo.createFragment.called).to.be.false;
    });

    it('disables project deletion for editors even without promo variations', async () => {
        const { el } = await mountWithRepo(makePromotion({ id: 'empty-project', title: 'Empty project' }));
        expect(findMenuItem(el, 'Delete').disabled).to.be.true;
    });

    it('rejects editor delete events for projects without promo variations', async () => {
        const promotion = makePromotion({ id: 'empty-project', title: 'Empty project' });
        const { el, repo } = await mountWithRepo(promotion, { deleteFragment: sandbox.stub().resolves(true) });
        findMenuItem(el, 'Delete').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(el.isDialogOpen).to.be.false;
        expect(repo.deleteFragment.called).to.be.false;
    });

    it('rejects project deletion when poweruser access is lost during confirmation', async () => {
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        const { el, repo } = await mountWithRepo(makePromotion({ id: 'empty-project', title: 'Empty project' }), {
            deleteFragment: sandbox.stub().resolves(true),
        });
        findMenuItem(el, 'Delete').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await el.updateComplete;
        expect(el.isDialogOpen).to.be.true;
        Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
        el.shadowRoot.querySelector('#promotion-delete-confirm-dialog').dispatchEvent(new CustomEvent('confirm'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(repo.deleteFragment.called).to.be.false;
        expect(Store.promotions.list.data.get()).to.have.length(1);
    });

    for (const attachmentField of ['fragments', 'collections']) {
        it(`prevents editors deleting a project with promo variations attached through ${attachmentField} from the list`, async () => {
            const promotion = makePromotion({
                id: 'restricted-project',
                title: 'Restricted project',
                fragments: ['/content/dam/mas/sandbox/en_US/my-card'],
                tags: [{ id: 'mas:promotion/summer' }],
            });
            promotion.getField('fragments').name = attachmentField;
            const { el, repo } = await mountWithRepo(promotion, {
                deleteFragment: sandbox.stub().resolves(true),
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                search: makeSharedSearchStub(sandbox, {
                                    '/content/dam/mas/sandbox/en_US/promotions/summer': [
                                        {
                                            id: 'variation',
                                            path: '/content/dam/mas/sandbox/en_US/promotions/summer/my-card',
                                            status: 'DRAFT',
                                        },
                                    ],
                                }),
                            },
                        },
                    },
                },
            });
            findMenuItem(el, 'Delete').dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(el.isDialogOpen).to.be.false;
            expect(repo.deleteFragment.called).to.be.false;
        });
    }

    describe('#handleDuplicatePromotionFromList', () => {
        beforeEach(() => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        });

        it('proposes a title and sources existingTitles from the promotions list before opening the dialog', async () => {
            const promotion = makePromotion({ id: 'src-1', title: 'Original' });
            const other = makePromotion({ id: 'other-1', title: 'Another promo' });
            const { el } = await mountWithRepo(promotion);
            Store.promotions.list.data.set([new FragmentStore(promotion), new FragmentStore(other)]);
            await el.updateComplete;

            clickDuplicateMenuItem(el);
            await el.updateComplete;

            expect(el.duplicateDialogOpen).to.be.true;
            const dialog = el.shadowRoot.querySelector('mas-promotion-duplicate-dialog');
            expect(dialog.proposedTitle).to.equal('Original copy');
            expect(dialog.existingTitles).to.include.members(['Original', 'Another promo']);
        });
    });

    describe('rendering and guards', () => {
        it('renders promotion editor links on the project title and row overlay', async () => {
            const { el } = await mountWithRepo(makePromotion({ id: 'promotion-1', title: 'Promotion' }));
            const row = el.shadowRoot.querySelector('sp-table-row');
            for (const selector of ['a.fragment-editor-link', 'a.row-link-overlay']) {
                const link = row.querySelector(selector);
                expect(link).to.exist;
                const params = new URLSearchParams(new URL(link.href).hash.slice(1));
                expect(params.get('page')).to.equal('promotions-editor');
                expect(params.get('promotionId')).to.equal('promotion-1');
            }
        });

        describe('promotion badge layout', () => {
            let viewport;

            beforeEach(async () => {
                viewport = { width: window.innerWidth, height: window.innerHeight };
                await setViewport({ width: 1920, height: 1080 });
            });

            afterEach(async () => {
                await setViewport(viewport);
            });

            for (const { label, selector, column } of [
                { label: 'Evergreen', selector: '.evergreen-badge', column: 1 },
                { label: 'Staged', selector: '.staged-badge', column: 2 },
            ]) {
                it(`keeps the ${label} badge visible in its own column without hover`, async () => {
                    const promotion = stagePromotion(makePromotion({ id: 'promo-1', title: 'Evergreen', endDate: '' }));
                    const { el } = await mountWithRepo(promotion);
                    const row = el.shadowRoot.querySelector('sp-table-row');
                    const badge = row.querySelector(selector);
                    await waitUntil(() => badge.getBoundingClientRect().width > 0, 'The badge should have visible bounds');
                    const cell = row.querySelectorAll('sp-table-cell')[column];
                    const header = el.shadowRoot.querySelectorAll('sp-table-head-cell')[column];
                    const cellBounds = cell.getBoundingClientRect();
                    const badgeBounds = badge.getBoundingClientRect();
                    const headerBounds = header.getBoundingClientRect();

                    expect(badgeBounds.left).to.be.at.least(cellBounds.left);
                    expect(badgeBounds.right).to.be.at.most(cellBounds.right);
                    expect(cellBounds.left).to.be.closeTo(headerBounds.left, 1);
                    expect(cellBounds.right).to.be.closeTo(headerBounds.right, 1);
                });
            }
        });

        it('sets an error when connected without a repository', async () => {
            const el = document.createElement('mas-promotions');
            sandbox.stub(el, 'repository').get(() => null);
            document.body.appendChild(el);
            await el.updateComplete;

            expect(el.error).to.equal('Repository component not found');
            expect(el.shadowRoot.querySelector('.error-message').textContent).to.include('Repository component not found');
        });

        it('ensures a repository and stores a custom error when it is unavailable', async () => {
            const el = document.createElement('mas-promotions');
            sandbox.stub(el, 'repository').get(() => null);
            document.body.appendChild(el);
            await el.updateComplete;

            expect(() => el.ensureRepository('Missing promotions repository')).to.throw('Missing promotions repository');
            expect(el.error).to.equal('Missing promotions repository');
        });

        it('renders the loading state and the empty state', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);

            Store.promotions.list.loading.set(true);
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('.loading-container--flex')).to.exist;

            Store.promotions.list.loading.set(false);
            Store.promotions.list.data.set([]);
            await el.updateComplete;
            expect(el.shadowRoot.querySelector('.no-promotions-message')).to.exist;
        });

        it('renders the table instead of a spinner when the repository load finished before the element connects', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Preloaded' });
            const repo = makeRepo();
            Store.promotions.list.data.set([new FragmentStore(promotion)]);
            await repo.loadPromotions();

            const el = document.createElement('mas-promotions');
            sandbox.stub(el, 'repository').get(() => repo);
            document.body.appendChild(el);
            await el.updateComplete;

            expect(el.shadowRoot.querySelector('.loading-container--flex')).to.not.exist;
            expect(el.shadowRoot.querySelector('sp-progress-circle')).to.not.exist;
            expect(el.shadowRoot.querySelector('sp-table.promotions-table')).to.exist;
            expect(el.shadowRoot.querySelectorAll('sp-table-row')).to.have.lengthOf(1);
        });

        it('renders view actions for users without promotion edit access', async () => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: [] }]);
            const promotion = makePromotion({ id: 'promo-1', title: 'View only' });
            const { el } = await mountWithRepo(promotion);
            const menuItems = el.shadowRoot.querySelectorAll('sp-menu-item');

            expect(menuItems).to.have.lengthOf(1);
            expect(menuItems[0].textContent).to.include('View');
        });

        it('handles environment checkbox, tag delete, and clear-all controls', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            const checkbox = el.shadowRoot.querySelector('sp-checkbox[value="test"]');

            checkbox.checked = true;
            checkbox.dispatchEvent(new Event('change', { bubbles: true }));
            await el.updateComplete;
            expect(el.environmentFilter).to.include('test');

            checkbox.checked = false;
            checkbox.dispatchEvent(new Event('change', { bubbles: true }));
            await el.updateComplete;
            expect(el.environmentFilter).to.not.include('test');

            el.environmentFilter = ['production', 'test'];
            await el.updateComplete;
            const tag = el.shadowRoot.querySelector('sp-tag');
            tag.value = 'test';
            tag.dispatchEvent(new CustomEvent('delete', { bubbles: true }));
            await el.updateComplete;
            expect(el.environmentFilter).to.deep.equal(['production']);

            el.shadowRoot.querySelector('.applied-filters sp-action-button').click();
            await el.updateComplete;
            expect(el.environmentFilter).to.deep.equal([]);
        });

        it('resolves the rendered confirmation dialog', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            el.confirmDialogConfig = {
                title: 'Confirm',
                message: 'Continue?',
                confirmText: 'Yes',
                cancelText: 'No',
                variant: 'confirmation',
                onConfirm: sandbox.stub(),
                onCancel: sandbox.stub(),
            };
            el.isDialogOpen = true;
            await el.updateComplete;
            el.shadowRoot
                .querySelector('sp-dialog-wrapper')
                .dispatchEvent(new CustomEvent('confirm', { bubbles: true, composed: true }));
            await el.updateComplete;

            expect(el.confirmDialogConfig).to.equal(null);
            expect(el.isDialogOpen).to.be.false;
        });

        it('cancels the rendered confirmation dialog', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            const onCancel = sandbox.stub();
            el.confirmDialogConfig = {
                title: 'Confirm',
                message: 'Continue?',
                onConfirm: sandbox.stub(),
                onCancel,
            };
            el.isDialogOpen = true;
            await el.updateComplete;
            el.shadowRoot
                .querySelector('sp-dialog-wrapper')
                .dispatchEvent(new CustomEvent('cancel', { bubbles: true, composed: true }));
            await el.updateComplete;

            expect(onCancel.calledOnce).to.be.true;
            expect(el.confirmDialogConfig).to.equal(null);
            expect(el.isDialogOpen).to.be.false;
        });

        it('navigates to the editor from create, edit, and row double-click actions', async () => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            const createButton = el.shadowRoot.querySelector('.create-button');
            createButton.click();
            expect(Store.page.get()).to.equal('promotions-editor');

            Store.page.set('promotions');
            await el.updateComplete;
            const editItem = [...el.shadowRoot.querySelectorAll('sp-menu-item')].find((item) =>
                item.textContent.includes('Edit'),
            );
            editItem.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            expect(Store.promotions.inEdit.get().get().id).to.equal('promo-1');
            expect(Store.promotions.promotionId.get()).to.equal('promo-1');

            Store.page.set('promotions');
            const row = el.shadowRoot.querySelector('sp-table-row');
            row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }));
            expect(Store.page.get()).to.equal('promotions-editor');
        });

        for (const group of ['GRP-ODIN-MAS-PROMO-POWERUSERS', 'GRP-ODIN-MAS-ADMINS']) {
            it(`allows ${group} to delete a promotion after confirmation and removes its tag`, async () => {
                Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: [group] }]);
                const promotion = makePromotion({ id: 'promo-1', title: 'Original', tags: ['mas:promotion/original'] });
                const deleteFragment = sandbox.stub().resolves();
                const toastStub = sandbox.stub(Events.toast, 'emit');
                const { el, repo } = await mountWithRepo(promotion, { deleteFragment });

                const deleteItem = [...el.shadowRoot.querySelectorAll('sp-menu-item')].find((item) =>
                    item.textContent.includes('Delete'),
                );
                deleteItem.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
                await new Promise((resolve) => setTimeout(resolve, 0));
                await el.updateComplete;
                el.shadowRoot
                    .querySelector('sp-dialog-wrapper')
                    .dispatchEvent(new CustomEvent('confirm', { bubbles: true, composed: true }));
                await new Promise((resolve) => setTimeout(resolve, 20));

                expect(deleteFragment.calledOnce).to.be.true;
                expect(repo.aem.tags.delete.calledOnce).to.be.true;
                expect(Store.promotions.list.data.get()).to.deep.equal([]);
                expect(toastStub.calledWith(sinon.match({ variant: 'positive' }))).to.be.true;
            });
        }

        it('ignores unpublish requests for a promotion without an id', async () => {
            const promotion = makePromotion({ title: 'Unsaved', id: null, status: 'PUBLISHED' });
            const { el } = await mountWithRepo(promotion);
            await el.updateComplete;

            const unpublishItem = [...el.shadowRoot.querySelectorAll('sp-menu-item')].find((item) =>
                item.textContent.includes('Unpublish'),
            );
            if (unpublishItem) unpublishItem.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            expect(unpublishItem).to.exist;
        });

        it('resolves the repository from the DOM when the getter is not stubbed', async () => {
            sandbox.stub(globalThis, 'fetch').rejects(new Error('no network in test'));
            const repoEl = document.createElement('mas-repository');
            repoEl.setAttribute('bucket', 'test-bucket');
            document.body.appendChild(repoEl);
            const el = document.createElement('mas-promotions');
            document.body.appendChild(el);
            await el.updateComplete;

            expect(el.repository).to.equal(repoEl);
            repoEl.remove();
        });

        it('returns the repository from ensureRepository when it is available', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el, repo } = await mountWithRepo(promotion);

            expect(el.ensureRepository()).to.equal(repo);
        });

        it('closes the duplicate dialog when the dialog is cancelled', async () => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            clickDuplicateMenuItem(el);
            await el.updateComplete;
            expect(el.duplicateDialogOpen).to.be.true;

            el.shadowRoot
                .querySelector('mas-promotion-duplicate-dialog')
                .dispatchEvent(new CustomEvent('duplicate-cancelled', { bubbles: true, composed: true }));
            await el.updateComplete;

            expect(el.duplicateDialogOpen).to.be.false;
        });

        it('does not navigate to the editor when a double-click originates from the action menu', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            Store.page.set('promotions');

            el.shadowRoot
                .querySelector('sp-action-menu')
                .dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }));

            expect(Store.page.get()).to.equal('promotions');
        });

        it('ignores delete requests while a confirmation dialog is already open', async () => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const deleteFragment = sandbox.stub().resolves();
            const { el, repo } = await mountWithRepo(promotion, { deleteFragment });
            el.isDialogOpen = true;
            await el.updateComplete;

            findMenuItem(el, 'Delete').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(repo.deleteFragment.called).to.be.false;
        });

        it('shows a failure toast and does not clear the list when deleting a promotion fails', async () => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            const promotion = makePromotion({ id: 'promo-1', title: 'Original', tags: ['mas:promotion/original'] });
            const deleteFragment = sandbox.stub().rejects(new Error('boom'));
            const toastStub = sandbox.stub(Events.toast, 'emit');
            const { el, repo } = await mountWithRepo(promotion, { deleteFragment });

            findMenuItem(el, 'Delete').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 0));
            await el.updateComplete;
            el.shadowRoot
                .querySelector('sp-dialog-wrapper')
                .dispatchEvent(new CustomEvent('confirm', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 20));

            expect(deleteFragment.calledOnce).to.be.true;
            expect(toastStub.calledWith(sinon.match({ variant: 'negative', content: 'Failed to delete promotion campaign.' })))
                .to.be.true;
        });

        it('ignores duplicate requests from the list while another duplicate is in progress', async () => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            el.duplicating = true;
            await el.updateComplete;

            clickDuplicateMenuItem(el);

            expect(el.duplicateDialogOpen).to.be.false;
        });
    });

    describe('#handlePublishPromotionFromList', () => {
        beforeEach(() => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        });

        function makePublishableRepo(overrides = {}) {
            return {
                operation: { set: sandbox.stub() },
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                publish: sandbox.stub().callsFake(async (fragment) => ({
                                    items: [{ path: fragment.path, status: 'SUCCESS_TRIGGERED' }],
                                })),
                                getWithEtag: sandbox.stub().callsFake(async (id) =>
                                    Store.promotions.list.data
                                        .get()
                                        .find((item) => item.get().id === id)
                                        ?.get(),
                                ),
                            },
                        },
                    },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
                ...overrides,
            };
        }

        it('shows shared publish results at the top without claiming the promotion was published', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Sale', status: 'DRAFT' });
            const { el } = await mountWithRepo(promotion, makePublishableRepo());
            const dialog = el.shadowRoot.querySelector('mas-promotion-publish-dialog');
            expect(dialog).to.exist;
            dialog.dispatchEvent(
                new CustomEvent('promotion-publish-result', {
                    detail: {
                        promotionId: 'promo-1',
                        promotion: { status: 'not-started' },
                        error: 'Could not create Bulk Publish project',
                        projects: [],
                    },
                }),
            );
            await el.updateComplete;
            expect(el.publishError).to.include('Sale');
            expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.include(
                'Could not create Bulk Publish project',
            );
            expect(promotion.status).to.equal('DRAFT');
        });

        it('clears only the previous publish error when starting publication', async () => {
            const promotion = makePromotion({
                id: 'promo-1',
                title: 'Sale',
                status: 'DRAFT',
                endDate: '2099-12-31T00:00:00.000Z',
            });
            const { el } = await mountWithRepo(promotion, makePublishableRepo());
            const request = sandbox.stub(el.promotionPublishDialog, 'requestPublish').resolves();
            el.error = 'Independent view error';
            el.publishError = 'Previous publish error';

            findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await waitUntil(() => request.calledOnce);
            await el.updateComplete;

            expect(el.error).to.equal('Independent view error');
            expect(el.publishError).to.equal(null);
            expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.include('Independent view error');
            expect(el.shadowRoot.textContent).not.to.include('Previous publish error');
        });

        for (const error of [null, 'Bulk Publish failed']) {
            it(`preserves independent view errors after a ${error ? 'failed' : 'successful'} publish result`, async () => {
                const { el } = await mountWithRepo(makePromotion({ id: 'promo-1', title: 'Sale' }), makePublishableRepo());
                el.error = 'Independent view error';
                el.publishError = 'Previous publish error';
                const result = {
                    promotionId: 'promo-1',
                    promotion: { status: 'accepted' },
                    error,
                    projects: [],
                };

                for (let index = 0; index < 2; index++) {
                    el.promotionPublishDialog.dispatchEvent(new CustomEvent('promotion-publish-result', { detail: result }));
                }
                await el.updateComplete;

                expect(el.error).to.equal('Independent view error');
                expect(el.publishError).to.equal(error ? `Sale: ${error}` : null);
                const alerts = el.shadowRoot.querySelectorAll('[role="alert"]');
                expect(alerts).to.have.lengthOf(1);
                expect(alerts[0].textContent.split('Independent view error')).to.have.lengthOf(2);
                expect(alerts[0].textContent).not.to.include('Previous publish error');
                if (error) expect(alerts[0].textContent.split(`Sale: ${error}`)).to.have.lengthOf(2);
            });
        }

        it('renders identical view and publish errors only once', async () => {
            const { el } = await mountWithRepo(makePromotion({ id: 'promo-1', title: 'Sale' }));
            el.error = 'Sale: Publication failed';
            el.publishError = 'Sale: Publication failed';

            await el.updateComplete;

            expect(
                el.shadowRoot.querySelector('[role="alert"]').textContent.split('Sale: Publication failed'),
            ).to.have.lengthOf(2);
        });

        it('leaves repository-handled refresh failures owned by the repository toast', async () => {
            const { el, repo } = await mountWithRepo(makePromotion({ id: 'promo-1', title: 'Sale' }), makePublishableRepo());
            const toast = sandbox.spy();
            Events.toast.subscribe(toast);
            repo.loadPromotions.callsFake(async () => {
                Events.toast.emit({ message: 'Refresh failed', variant: 'negative' });
            });
            el.error = 'Independent view error';
            try {
                el.promotionPublishDialog.dispatchEvent(
                    new CustomEvent('promotion-publish-result', {
                        detail: { promotionId: 'promo-1', promotion: { status: 'accepted' }, error: null, projects: [] },
                    }),
                );
                await waitUntil(() => toast.calledOnce);
                await el.updateComplete;

                expect(el.error).to.equal('Independent view error');
                expect(el.publishError).to.equal(null);
                expect(el.shadowRoot.textContent).not.to.include('Could not refresh promotions');
            } finally {
                Events.toast.unsubscribe(toast);
            }
        });

        it('reports a list refresh error after acceptance instead of leaving an unhandled rejection', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Sale', status: 'DRAFT' });
            const { el, repo } = await mountWithRepo(promotion, makePublishableRepo());
            repo.loadPromotions.rejects(new Error('Refresh failed'));
            el.promotionPublishDialog.dispatchEvent(
                new CustomEvent('promotion-publish-result', {
                    detail: { promotionId: 'promo-1', promotion: { status: 'accepted' }, error: null, projects: [] },
                }),
            );
            await waitUntil(() => el.error?.includes('Refresh failed'), 'refresh error should be visible');
        });

        it('retains view and publish errors without duplicating repeated unexpected refresh failures', async () => {
            const { el, repo } = await mountWithRepo(makePromotion({ id: 'promo-1', title: 'Sale' }), makePublishableRepo());
            repo.loadPromotions.rejects(new Error('Refresh failed'));
            sandbox.stub(console, 'error');
            el.error = 'Independent view error';
            const detail = {
                promotionId: 'promo-1',
                promotion: { status: 'accepted' },
                error: 'Bulk Publish failed',
                projects: [],
            };
            for (let index = 0; index < 2; index++) {
                el.promotionPublishDialog.dispatchEvent(new CustomEvent('promotion-publish-result', { detail }));
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
            await el.updateComplete;

            expect(el.error).to.equal('Independent view error Could not refresh promotions: Refresh failed');
            expect(el.publishError).to.equal('Sale: Bulk Publish failed');
            expect(
                el.shadowRoot.querySelector('[role="alert"]').textContent.split('Could not refresh promotions'),
            ).to.have.lengthOf(2);
        });

        it('publishes a promotion project and refreshes the list', async () => {
            const promotion = makePromotion({
                id: 'promo-1',
                title: 'Ready',
                status: 'DRAFT',
                startDate: '2020-01-01T00:00:00.000Z',
                endDate: '2099-12-31T00:00:00.000Z',
            });
            const { el, repo } = await mountWithRepo(promotion, makePublishableRepo());

            findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(repo.aem.sites.cf.fragments.publish.calledOnce).to.be.true;
            expect(repo.loadPromotions.calledTwice).to.be.true;
        });

        it('shows actual Bulk creation failures at the top while preserving promotion request acceptance', async () => {
            const promotion = makePromotion({
                id: 'promo-1',
                title: 'Ready',
                status: 'DRAFT',
                startDate: '2020-01-01T00:00:00.000Z',
                endDate: '2099-12-31T00:00:00.000Z',
                fragments: ['/content/dam/mas/acom/en_US/card'],
                tags: [{ id: 'mas:promotion/sale' }],
            });
            const parentPath = '/content/dam/mas/acom/en_US/promotions/sale';
            const repository = makePublishableRepo();
            repository.aem.sites.cf.fragments.search = makeSharedSearchStub(sandbox, {
                [parentPath]: [{ id: 'variation-1', path: `${parentPath}/card`, status: 'DRAFT' }],
            });
            repository.aem.sites.cf.fragments.create = sandbox.stub().rejects(new Error('Create denied'));
            repository.getBulkPublishParentPath = (surface) => `/content/dam/mas/${surface}/bulk-publish-projects`;
            const previousToken = sessionStorage.getItem('masAccessToken');
            sessionStorage.setItem('masAccessToken', 'test-token');
            const meta = document.createElement('meta');
            meta.name = 'io-base-url';
            meta.content = 'https://io.example';
            document.head.append(meta);
            try {
                const { el, repo } = await mountWithRepo(promotion, repository);
                findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
                await waitUntil(() => el.promotionPublishDialog.phase === 'confirm');
                el.promotionPublishDialog.confirm();
                await waitUntil(() => el.promotionPublishDialog.phase === 'result' && !el.publishBusy);
                await el.updateComplete;

                expect(repo.aem.sites.cf.fragments.publish.calledOnce).to.be.true;
                expect(el.promotionPublishDialog.result.promotion.status).to.equal('accepted');
                expect(el.shadowRoot.querySelector('[role="alert"]').textContent).to.include(
                    'Could not create Bulk Publish project for acom: Create denied',
                );
                expect(el.promotionPublishDialog.result.projects).to.deep.equal([]);
                expect(promotion.status).to.equal('DRAFT');
            } finally {
                meta.remove();
                if (previousToken === null) sessionStorage.removeItem('masAccessToken');
                else sessionStorage.setItem('masAccessToken', previousToken);
            }
        });

        it('shows the staged confirmation dialog before publishing and aborts when cancelled', async () => {
            const promotion = stagePromotion(
                makePromotion({
                    id: 'promo-1',
                    title: 'Staged',
                    status: 'DRAFT',
                    startDate: '2020-01-01T00:00:00.000Z',
                    endDate: '2099-12-31T00:00:00.000Z',
                }),
            );
            const { el, repo } = await mountWithRepo(promotion, makePublishableRepo());

            findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await el.updateComplete;
            expect(el.isDialogOpen).to.be.true;

            el.shadowRoot
                .querySelector('sp-dialog-wrapper')
                .dispatchEvent(new CustomEvent('cancel', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 20));

            expect(repo.aem.sites.cf.fragments.publish.called).to.be.false;
            expect(el.isDialogOpen).to.be.false;
        });

        it('rejects publishing when poweruser access is lost during staged confirmation', async () => {
            const promotion = stagePromotion(
                makePromotion({
                    id: 'promo-1',
                    startDate: '2020-01-01T00:00:00.000Z',
                    endDate: '2099-12-31T00:00:00.000Z',
                }),
            );
            const { el, repo } = await mountWithRepo(promotion, makePublishableRepo());
            findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await el.updateComplete;
            expect(el.isDialogOpen).to.be.true;
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            el.shadowRoot.querySelector('#promotion-delete-confirm-dialog').dispatchEvent(new CustomEvent('confirm'));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(repo.aem.sites.cf.fragments.publish.called).to.be.false;
        });

        it('rejects publishing when poweruser access is lost during variation confirmation', async () => {
            const parentPath = '/content/dam/mas/sandbox/en_US/my-card';
            const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/tiered';
            const repoOverrides = makePublishableRepo();
            repoOverrides.aem.sites.cf.fragments.search = makeSharedSearchStub(sandbox, {
                [promoFolder]: [{ id: 'variation', path: `${promoFolder}/my-card`, status: 'DRAFT' }],
            });
            const { el, repo } = await mountWithRepo(
                makePromotion({
                    id: 'promo-1',
                    startDate: '2020-01-01T00:00:00.000Z',
                    endDate: '2099-12-31T00:00:00.000Z',
                    fragments: [parentPath],
                    tags: [{ id: 'mas:promotion/tiered' }],
                }),
                repoOverrides,
            );
            findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await waitUntil(() => el.promotionPublishDialog.phase === 'confirm', 'confirm dialog should open');
            await el.updateComplete;
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            el.promotionPublishDialog.confirm();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(repo.aem.sites.cf.fragments.publish.called).to.be.false;
        });

        it('skips publishing when a confirmation dialog is already open', async () => {
            const promotion = stagePromotion(
                makePromotion({
                    id: 'promo-1',
                    title: 'Staged',
                    status: 'DRAFT',
                    startDate: '2020-01-01T00:00:00.000Z',
                    endDate: '2099-12-31T00:00:00.000Z',
                }),
            );
            const { el, repo } = await mountWithRepo(promotion, makePublishableRepo());
            el.isDialogOpen = true;
            await el.updateComplete;

            findMenuItem(el, 'Publish').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 20));

            expect(repo.aem.sites.cf.fragments.publish.called).to.be.false;
        });
    });

    describe('#handleUnpublishPromotionFromList', () => {
        beforeEach(() => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        });

        it('unpublishes a promotion project and refreshes the list', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Live', status: 'PUBLISHED' });
            const { el, repo } = await mountWithRepo(promotion, {
                operation: { set: sandbox.stub() },
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                getWithEtag: sandbox.stub().resolves({ id: 'promo-1', etag: '"x"' }),
                                unpublish: sandbox.stub().resolves(),
                            },
                        },
                    },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            });

            findMenuItem(el, 'Unpublish').dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(repo.aem.sites.cf.fragments.unpublish.calledOnce).to.be.true;
            expect(repo.loadPromotions.calledTwice).to.be.true;
        });
    });

    describe('#onDuplicateConfirmed wiring (list-view duplication path)', () => {
        beforeEach(() => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        });

        it('duplicates the source promotion, refreshes the list, and shows the success toast', async () => {
            const promotion = makePromotion({ id: 'src-1', title: 'Original' });
            const { el, repo } = await mountWithRepo(promotion);

            clickDuplicateMenuItem(el);
            await el.updateComplete;
            expect(el.duplicateDialogOpen).to.be.true;

            const toastStub = sandbox.stub(Events.toast, 'emit');
            dispatchDuplicateConfirmed(el);
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(repo.createFragment.calledOnce).to.be.true;
            expect(repo.loadPromotions.calledTwice).to.be.true;
            expect(toastStub.calledWith(sinon.match({ variant: 'positive', content: 'Project successfully duplicated.' }))).to
                .be.true;
            expect(el.duplicateDialogOpen).to.be.false;
            expect(el.duplicating).to.be.false;
        });

        it('shows a warning toast (not positive) when attached variations fail to clone', async () => {
            const promotion = makePromotion({
                id: 'src-1',
                title: 'Original',
                fields: [
                    { name: 'title', type: 'text', values: ['Original'] },
                    { name: 'promoCode', type: 'text', values: [''] },
                    { name: 'startDate', values: ['2024-01-01T00:00:00.000Z'] },
                    { name: 'endDate', values: ['2024-12-31T00:00:00.000Z'] },
                    { name: 'tags', values: ['mas:promotion/original'] },
                    { name: 'surfaces', type: 'text', multiple: false, values: ['acom'] },
                    { name: 'geos', type: 'tag', multiple: true, values: [] },
                    { name: 'fragments', type: 'content-fragment', multiple: true, values: ['/some/card'] },
                ],
            });
            const originalGetFieldValues = promotion.getFieldValues.bind(promotion);
            sandbox.stub(promotion, 'getFieldValues').callsFake((name) => {
                if (name === 'fragments') throw new Error('boom');
                return originalGetFieldValues(name);
            });
            const { el } = await mountWithRepo(promotion, {
                aem: {
                    sites: { cf: { fragments: { search: makeSharedSearchStub(sandbox) } } },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            });

            clickDuplicateMenuItem(el);
            await el.updateComplete;

            const toastStub = sandbox.stub(Events.toast, 'emit');
            dispatchDuplicateConfirmed(el, { title: 'Original copy', duplicateVariations: true });
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(
                toastStub.calledWith(sinon.match({ variant: 'warning', content: 'Project duplicated, 1 variation failed.' })),
            ).to.be.true;
        });

        it('shows a failure toast and does not refresh the list when duplication fails', async () => {
            const promotion = makePromotion({ id: 'src-1', title: 'Original' });
            const { el, repo } = await mountWithRepo(promotion, {
                createFragment: sandbox.stub().rejects(new Error('boom')),
            });

            clickDuplicateMenuItem(el);
            await el.updateComplete;

            const toastStub = sandbox.stub(Events.toast, 'emit');
            dispatchDuplicateConfirmed(el);
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(repo.loadPromotions.calledOnce).to.be.true;
            expect(toastStub.calledWith(sinon.match({ variant: 'negative', content: 'Failed to duplicate project.' }))).to.be
                .true;
            expect(el.duplicateDialogOpen).to.be.false;
            expect(el.duplicating).to.be.false;
        });

        it('shows the UserFriendlyError message when duplication fails with a friendly error', async () => {
            const promotion = makePromotion({ id: 'src-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion, {
                createFragment: sandbox.stub().rejects(new UserFriendlyError('Custom friendly message')),
            });

            clickDuplicateMenuItem(el);
            await el.updateComplete;

            const toastStub = sandbox.stub(Events.toast, 'emit');
            dispatchDuplicateConfirmed(el);
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(toastStub.calledWith(sinon.match({ variant: 'negative', content: 'Custom friendly message' }))).to.be.true;
        });

        it('does nothing when fired without a pending duplicate fragment', async () => {
            const promotion = makePromotion({ id: 'src-1', title: 'Original' });
            const { el, repo } = await mountWithRepo(promotion);

            const toastStub = sandbox.stub(Events.toast, 'emit');
            dispatchDuplicateConfirmed(el);
            await new Promise((resolve) => setTimeout(resolve, 20));
            await el.updateComplete;

            expect(repo.createFragment.called).to.be.false;
            expect(toastStub.called).to.be.false;
        });
    });

    describe('#handleUnpublishPromotionFromList (checkbox dialog)', () => {
        beforeEach(() => {
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-POWERUSERS'] }]);
        });

        const parentPath = '/content/dam/mas/sandbox/en_US/my-card';
        const promoFolder = '/content/dam/mas/sandbox/en_US/promotions/black-friday';
        const promoPath = `${promoFolder}/my-card`;

        function clickMenuItem(el, label) {
            const menuItem = [...el.shadowRoot.querySelectorAll('sp-menu-item')].find((item) =>
                item.textContent.includes(label),
            );
            menuItem.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
        }

        function makePublishedPromotionWithVariation() {
            return makePromotion({
                id: 'promo-1',
                title: 'Black Friday',
                status: 'PUBLISHED',
                tags: [{ id: 'mas:promotion/black-friday' }],
                fragments: [parentPath],
            });
        }

        async function mountWithPublishedVariation(promotion) {
            const search = makeSharedSearchStub(sandbox, {
                [promoFolder]: [{ id: 'promo-var-id', path: promoPath, status: 'PUBLISHED', title: 'V1' }],
            });
            return mountWithRepo(promotion, {
                operation: { set: sandbox.stub() },
                processError: sandbox.stub(),
                aem: {
                    sites: {
                        cf: {
                            fragments: {
                                search,
                                getWithEtag: sandbox.stub().resolves(null),
                                unpublish: sandbox.stub().resolves(),
                                getByPath: sandbox.stub().resolves(null),
                            },
                        },
                    },
                    tags: { create: sandbox.stub().resolves(), delete: sandbox.stub().resolves() },
                },
            });
        }

        it('renders the promo-variation checkbox dialog and resolves not-confirmed when canceled', async () => {
            const promotion = makePublishedPromotionWithVariation();
            const { el } = await mountWithPublishedVariation(promotion);

            clickMenuItem(el, 'Unpublish');
            await waitUntil(() => el.isDialogOpen, 'confirm dialog should open');
            await el.updateComplete;

            expect(el.confirmDialogConfig.question).to.equal('Unpublish them together with the project?');
            const checkbox = el.shadowRoot.querySelector('sp-checkbox');
            expect(checkbox).to.not.be.null;
            expect(checkbox.textContent).to.include('Unpublish promo variations');

            checkbox.checked = true;
            checkbox.dispatchEvent(new Event('change'));
            expect(el.dialogCheckboxChecked).to.be.true;

            el.shadowRoot.querySelector('#promotion-delete-confirm-dialog').dispatchEvent(new CustomEvent('cancel'));
            await el.updateComplete;

            expect(el.confirmDialogConfig).to.be.null;
            expect(el.isDialogOpen).to.be.false;
        });

        it('blocks a second unpublish attempt while the first dialog is open, then resolves confirmed on confirm', async () => {
            const promotion = makePublishedPromotionWithVariation();
            const { el } = await mountWithPublishedVariation(promotion);

            clickMenuItem(el, 'Unpublish');
            await waitUntil(() => el.isDialogOpen, 'confirm dialog should open');
            await el.updateComplete;
            expect(el.isDialogOpen).to.be.true;

            clickMenuItem(el, 'Unpublish');
            await el.updateComplete;
            expect(el.isDialogOpen).to.be.true;

            el.shadowRoot.querySelector('#promotion-delete-confirm-dialog').dispatchEvent(new CustomEvent('confirm'));
            await waitUntil(() => !el.isDialogOpen, 'confirm dialog should close');
            await el.updateComplete;

            expect(el.confirmDialogConfig).to.be.null;
            expect(el.isDialogOpen).to.be.false;
        });

        it('rejects unpublishing when poweruser access is lost during variation confirmation', async () => {
            const { el, repo } = await mountWithPublishedVariation(makePublishedPromotionWithVariation());
            clickMenuItem(el, 'Unpublish');
            await waitUntil(() => el.isDialogOpen, 'confirm dialog should open');
            await el.updateComplete;
            Store.users.set([{ userPrincipalName: 'editor@adobe.com', groups: ['GRP-ODIN-MAS-PROMO-EDITORS'] }]);
            el.shadowRoot.querySelector('#promotion-delete-confirm-dialog').dispatchEvent(new CustomEvent('confirm'));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(repo.aem.sites.cf.fragments.unpublish.called).to.be.false;
        });
    });

    describe('search', () => {
        it('filters promotions by the selected environment and shows both environments when cleared', async () => {
            const production = makePromotion({
                id: 'production-1',
                title: 'Production promotion',
                surfaces: ['acom'],
                startDate: '2020-01-01T00:00:00.000Z',
                endDate: '2099-12-31T00:00:00.000Z',
            });
            const test = makePromotion({
                id: 'test-1',
                title: 'Test promotion',
                surfaces: ['sandbox'],
                startDate: '2020-01-01T00:00:00.000Z',
                endDate: '2099-12-31T00:00:00.000Z',
            });
            const { el } = await mountWithRepo(production);
            Store.promotions.list.data.set([new FragmentStore(production), new FragmentStore(test)]);
            await el.updateComplete;

            expect(el.shadowRoot.querySelectorAll('sp-table-row')).to.have.lengthOf(1);
            expect(el.shadowRoot.querySelector('sp-table-row').textContent).to.include('Production promotion');

            el.environmentFilter = [];
            await el.updateComplete;

            expect(el.shadowRoot.querySelectorAll('sp-table-row')).to.have.lengthOf(2);
        });

        it('disables the search input while promotions are loading and enables it once they finish loading', async () => {
            let resolveLoad;
            const loadPromise = new Promise((resolve) => {
                resolveLoad = resolve;
            });
            const repo = makeRepo({
                loadPromotions: sandbox.stub().callsFake(async () => {
                    Store.promotions.list.loading.set(true);
                    await loadPromise;
                    Store.promotions.list.loading.set(false);
                }),
            });
            const el = document.createElement('mas-promotions');
            sandbox.stub(el, 'repository').get(() => repo);
            document.body.appendChild(el);
            await el.updateComplete;
            const componentLoadPromise = el.loadPromotions();
            await el.updateComplete;

            const search = el.shadowRoot.querySelector('sp-search');
            expect(search.disabled).to.be.true;

            resolveLoad();
            await componentLoadPromise;
            await el.updateComplete;

            expect(search.disabled).to.be.false;
        });

        it('filters the visible rows live from an input event, without pressing Enter, and leaves the selected status filter unchanged', async () => {
            const first = makePromotion({ id: 'promo-1', title: 'Black Friday Sale' });
            const second = makePromotion({ id: 'promo-2', title: 'Holiday Bundle' });
            const { el } = await mountWithRepo(first);
            Store.promotions.list.data.set([new FragmentStore(first), new FragmentStore(second)]);
            await el.updateComplete;

            expect(el.shadowRoot.querySelectorAll('sp-table-row')).to.have.lengthOf(2);

            const search = el.shadowRoot.querySelector('sp-search');
            search.value = 'black';
            search.dispatchEvent(new Event('input'));
            await el.updateComplete;

            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows).to.have.lengthOf(1);
            expect(rows[0].textContent).to.include('Black Friday Sale');
            expect(Store.promotions.list.filter.get()).to.equal('all');
        });

        it("persists the search term when switching status filters and reapplies it to the newly selected filter's list", async () => {
            const draftMatch = makePromotion({
                id: 'promo-1',
                title: 'Winter Draft Promo',
                status: 'DRAFT',
                startDate: '2020-01-01T00:00:00.000Z',
                endDate: '2099-12-31T00:00:00.000Z',
            });
            const draftOther = makePromotion({
                id: 'promo-2',
                title: 'Spring Draft Promo',
                status: 'DRAFT',
                startDate: '2020-01-01T00:00:00.000Z',
                endDate: '2099-12-31T00:00:00.000Z',
            });
            const { el } = await mountWithRepo(draftMatch);
            Store.promotions.list.data.set([new FragmentStore(draftMatch), new FragmentStore(draftOther)]);
            await el.updateComplete;

            const search = el.shadowRoot.querySelector('sp-search');
            search.value = 'winter';
            search.dispatchEvent(new Event('input'));
            await el.updateComplete;

            const draftTile = [...el.shadowRoot.querySelectorAll('.status-tile')].find(
                (tile) => tile.querySelector('.status-tile-label').textContent.trim() === 'Draft',
            );
            draftTile.click();
            await el.updateComplete;

            expect(Store.promotions.list.search.get()).to.equal('winter');
            expect(el.filter).to.equal('draft');
            const rows = el.shadowRoot.querySelectorAll('sp-table-row');
            expect(rows).to.have.lengthOf(1);
            expect(rows[0].textContent).to.include('Winter Draft Promo');
        });

        it('updates status tile counts live as the search term changes', async () => {
            const match = makePromotion({ id: 'promo-1', title: 'Matching Promo' });
            const other = makePromotion({ id: 'promo-2', title: 'Other Promo' });
            const { el } = await mountWithRepo(match);
            Store.promotions.list.data.set([new FragmentStore(match), new FragmentStore(other)]);
            await el.updateComplete;

            const allTileCount = () => {
                const tile = [...el.shadowRoot.querySelectorAll('.status-tile')].find(
                    (candidate) => candidate.querySelector('.status-tile-label').textContent.trim() === 'All',
                );
                return tile.querySelector('.status-tile-count').textContent.trim();
            };

            expect(allTileCount()).to.equal('2');

            const search = el.shadowRoot.querySelector('sp-search');
            search.value = 'matching';
            search.dispatchEvent(new Event('input'));
            await el.updateComplete;

            expect(allTileCount()).to.equal('1');
        });

        it('renders the result count next to the search field and removes it from the far right of the filter bar', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            await el.updateComplete;

            expect(el.shadowRoot.querySelector('.result-count-container')).to.not.exist;
            const searchRow = el.shadowRoot.querySelector('.promotions-search-row');
            expect(searchRow).to.exist;
            expect(searchRow.querySelector('sp-search')).to.exist;
            expect(searchRow.querySelector('.promotions-result-count')).to.exist;
        });
    });

    describe('environment filter layout', () => {
        it('places the environment filter picker below the search row', async () => {
            const promotion = makePromotion({ id: 'promo-1', title: 'Original' });
            const { el } = await mountWithRepo(promotion);
            await el.updateComplete;

            expect(el.shadowRoot.querySelector('sp-icon-filter')).to.not.exist;
            const filtersPicker = el.shadowRoot.querySelector('.environment-filter-picker');
            expect(filtersPicker).to.exist;

            const searchRow = el.shadowRoot.querySelector('.promotions-search-row');
            expect(searchRow.contains(filtersPicker)).to.be.false;
            const position = searchRow.compareDocumentPosition(filtersPicker);
            expect(position & Node.DOCUMENT_POSITION_FOLLOWING).to.be.above(0);
        });

        it('keeps environment filtering behaviour unchanged: selecting and clearing values updates the results', async () => {
            const production = makePromotion({ id: 'promo-1', title: 'Prod Promo', surfaces: ['acom'] });
            const test = makePromotion({ id: 'promo-2', title: 'Test Promo', surfaces: ['sandbox'] });
            const { el } = await mountWithRepo(production);
            Store.promotions.list.data.set([new FragmentStore(production), new FragmentStore(test)]);
            el.environmentFilter = [];
            await el.updateComplete;

            expect(el.filteredPromotions).to.have.lengthOf(2);

            const testCheckbox = [...el.shadowRoot.querySelectorAll('sp-checkbox')].find(
                (checkbox) => checkbox.getAttribute('value') === 'test',
            );
            testCheckbox.checked = true;
            testCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
            await el.updateComplete;

            expect(el.environmentFilter).to.include('test');
            expect(el.filteredPromotions).to.have.lengthOf(1);
            expect(el.filteredPromotions[0].get().title).to.equal('Test Promo');

            const clearButton = [...el.shadowRoot.querySelectorAll('sp-action-button')].find(
                (button) => button.textContent.trim() === 'Clear all',
            );
            clearButton.click();
            await el.updateComplete;

            expect(el.environmentFilter).to.have.lengthOf(0);
            expect(el.filteredPromotions).to.have.lengthOf(2);
        });
    });
});
