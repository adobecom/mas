import { fixture, html, expect, waitUntil } from '@open-wc/testing';
import sinon from 'sinon';
import Store from '../../src/store.js';
import router from '../../src/router.js';
import {
    BULK_EDIT_PROJECT_MODEL_ID,
    BULK_EDIT_STATUS,
    BULK_PUBLISH_PROJECT_MODEL_ID,
    PAGE_NAMES,
    QUICK_ACTION,
} from '../../src/constants.js';
import { FragmentStore } from '../../src/reactivity/fragment-store.js';
import { Fragment } from '../../src/aem/fragment.js';
import { __tagCacheStores } from '../../src/aem/tag-cache.js';
import Events from '../../src/events.js';
import { confirmation } from '../../src/mas-confirm-dialog.js';
import { prepopulateFragmentCache, removeFromFragmentCache } from '../../src/mas-repository.js';
import {
    getBulkEditProjectsPath,
    isBulkEditProjectTitleTaken,
    loadBulkEditProjects,
} from '../../src/bulk-edit/bulk-edit-repository.js';
import { buildSearchRow } from '../../src/bulk-edit/bulk-edit-search.js';
import '@adobecom/mas';
import '../../src/bulk-edit/mas-bulk-edit-editor.js';

const rawProject = (title = 'Existing') => ({
    id: 'p1',
    path: '/content/dam/mas/sandbox/bulk-edit-projects/existing',
    fields: [
        { name: 'title', type: 'text', values: [title] },
        { name: 'status', type: 'text', values: [BULK_EDIT_STATUS.DRAFT] },
    ],
});

const stubRepository = (el, repo) =>
    Object.defineProperty(el, 'repository', {
        value: {
            searchFragmentList: sinon.stub().resolves([]),
            processError: sinon.stub(),
            aem: {
                sites: {
                    cf: {
                        fragments: {
                            getVersions: sinon.stub().callsFake(async (id) => ({ items: [{ id: `${id}-saved-version` }] })),
                            createVersion: sinon.stub(),
                            getById: sinon.stub().callsFake(async (id) => ({
                                id,
                                path: `/content/dam/mas/acom/en_US/${id}`,
                                modified: { at: '2026-12-01T10:00:00Z' },
                            })),
                        },
                    },
                },
            },
            ...repo,
        },
    });

const setSearchCheckbox = async (el, selector, checked) => {
    const checkbox = el.shadowRoot.querySelector(selector);
    checkbox.checked = checked;
    checkbox.dispatchEvent(new Event('change'));
    await el.updateComplete;
};

const openNamingDialog = async (el) => {
    el.hasChanges = true;
    el.openSaveDialog();
    await el.updateComplete;
};

describe('mas-bulk-edit-editor', () => {
    let navigate;
    let repositoryQuery;
    let previousTagCache;
    const connected = [];

    const connectEditor = (repo) => {
        const el = document.createElement('mas-bulk-edit-editor');
        stubRepository(el, repo);
        connected.push(el);
        return el;
    };

    const savedApplyEditor = async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject('School-MWPW-191345'))));
        const saveFragment = sinon.stub().resolves(true);
        stubRepository(el, { saveFragment });
        el.projectTitle = 'School-MWPW-191345';
        el.findText = 'school';
        el.replaceText = 'university';
        el.searchFields = ['subtitle'];
        const fragment = {
            id: 'chosen',
            path: '/content/dam/mas/acom/en_US/chosen',
            title: 'School offer',
            fields: [{ name: 'subtitle', values: ['school offer'] }],
        };
        el.updateSelection(new Map([[fragment.id, fragment]]));
        await el.updateComplete;
        await el.save();
        await el.updateComplete;
        saveFragment.resetHistory();
        return el;
    };

    const replacementRequests = (el, status = 'REPLACED', reason) => {
        const response = (body) => new Response(JSON.stringify(body));
        const ready = (name) => ({
            status: 'DONE',
            done: true,
            exportReady: true,
            exports: { json: `https://files.example.com/${name}.json` },
        });
        const fetch = sinon.stub(window, 'fetch');
        fetch.onCall(0).resolves(response({ jobId: 'find-job' }));
        fetch.onCall(1).resolves(response(ready('find')));
        fetch.onCall(2).resolves(
            response({
                items: [
                    {
                        ...el.selectedFragments.get('chosen'),
                        locale: 'en_US',
                        etag: '"e1"',
                        matches: [{ field: 'subtitle', value: 'school offer' }],
                    },
                ],
            }),
        );
        fetch.onCall(3).resolves(response({ total: 1 }));
        fetch.onCall(4).resolves(response({ jobId: 'replace-job' }));
        fetch.onCall(5).resolves(response(ready('replace')));
        fetch.onCall(6).resolves(
            response({
                dryRun: false,
                items: [{ id: 'chosen', status, reason }],
                report: { processed: 1, finishedAt: '2026-12-01T10:00:00Z' },
            }),
        );
        return fetch;
    };

    beforeEach(() => {
        previousTagCache = __tagCacheStores.data.get('/content/cq:tags/mas');
        __tagCacheStores.data.set('/content/cq:tags/mas', new Map());
        navigate = sinon.stub(router, 'navigateToPage').returns(() => {});
        repositoryQuery = sinon.stub(document, 'querySelector').callThrough();
        repositoryQuery.withArgs('mas-repository').returns({
            searchFragmentList: sinon.stub().resolves([]),
            processError: sinon.stub(),
        });
    });

    afterEach(() => {
        for (const el of connected.splice(0)) el.disconnectedCallback();
        Store.bulkEditProjects.projectId.set(null);
        Store.bulkEditProjects.inEdit.set(null);
        Store.bulkEditProjects.list.data.set([]);
        Store.bulkEditProjects.list.data.removeMeta('pendingProjects');
        if (previousTagCache) __tagCacheStores.data.set('/content/cq:tags/mas', previousTagCache);
        else __tagCacheStores.data.delete('/content/cq:tags/mas');
        sinon.restore();
    });

    describe('Apply to preview, Undo, and Publish', () => {
        let meta;

        beforeEach(() => {
            meta = document.createElement('meta');
            meta.name = 'io-base-url';
            meta.content = 'https://io.example.com/studio';
            document.head.append(meta);
            sinon.stub(sessionStorage, 'getItem').withArgs('masAccessToken').returns('test-token');
        });

        afterEach(() => meta.remove());

        const undoEditor = async (withSecondFragment = false) => {
            const el = await savedApplyEditor();
            if (withSecondFragment) {
                el.updateSelection(
                    new Map([
                        ...el.selectedFragments,
                        ['second', { id: 'second', path: '/content/dam/mas/acom/en_US/second', fields: [] }],
                    ]),
                );
                await el.updateComplete;
                await el.save();
            }
            replacementRequests(el);
            await el.applyToPreview();
            await el.updateComplete;
            const getVersions = sinon.stub().resolves({ items: [{ id: 'later-unrelated-version' }] });
            const restoreVersion = sinon.stub().resolves();
            const getById = sinon.stub().callsFake(async (id) => ({
                id,
                title: `${id} offer`,
                path: `/content/dam/mas/acom/en_US/${id}`,
                modified: { at: '2026-12-01T10:00:00Z', by: 'apply-service' },
            }));
            el.repository.aem = { sites: { cf: { fragments: { getVersions, restoreVersion, getById } } } };
            el.repository.getFragmentById = sinon.stub().callsFake(async (id) => ({
                id,
                path: `/content/dam/mas/acom/en_US/${id}`,
                fields: [{ name: 'subtitle', values: ['Restored school offer'] }],
            }));
            return { el, getVersions, restoreVersion, getById };
        };

        it('offers Undo only after Apply and warns before making any restoration requests', async () => {
            const { el, getVersions, restoreVersion } = await undoEditor();
            const actions = el.shadowRoot.querySelector('mas-quick-actions');
            expect(actions.actions).to.include(QUICK_ACTION.REVERT);
            expect(actions.iconOverrides[QUICK_ACTION.REVERT].title).to.equal('Undo');
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = el.confirmUndo();
            await waitUntil(() => Store.confirmDialogOptions.get());
            await dialog.updateComplete;
            expect(Store.confirmDialogOptions.get().title).to.equal('Revert changes?');
            expect(Store.confirmDialogOptions.get().confirmLabel).to.equal('Revert changes');
            expect(dialog.shadowRoot.textContent).to.include('The project-saved content will be restored in 1');
            expect(dialog.shadowRoot.textContent).to.include('Changes will be applied immediately.');
            expect(dialog.shadowRoot.textContent).to.include('No fragments were modified after Apply to preview.');
            expect(dialog.shadowRoot.querySelector('.warning-panel')).to.be.null;
            expect(el.canPublish).to.be.false;
            expect(el.canUndo).to.be.false;
            expect(getVersions.called).to.be.false;
            dialog.handleDialogAction(false);
            await pending;
            expect(restoreVersion.called).to.be.false;
            expect(el.execution.phase).to.equal('applied');
            expect(el.canPublish).to.be.true;
        });

        it('restores the project-saved versions even when newer history exists, refreshes the list, and unlocks the project', async () => {
            const { el, getVersions, restoreVersion } = await undoEditor();
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = el.confirmUndo();
            await waitUntil(() => Store.confirmDialogOptions.get());
            dialog.handleDialogAction(true);
            await pending;
            await el.updateComplete;
            expect(restoreVersion.calledOnceWithExactly('chosen', 'chosen-saved-version')).to.be.true;
            expect(getVersions.called).to.be.false;
            expect(el.selectedFragments.get('chosen').fields[0].values).to.deep.equal(['Restored school offer']);
            expect(el.execution).to.be.null;
            expect(el.project.get().getFieldValue('status')).to.equal(BULK_EDIT_STATUS.DRAFT);
            expect(JSON.parse(el.project.get().getFieldValue('items'))).to.not.have.property('execution');
            expect(el.editLocked).to.be.false;
            expect(el.hasChanges).to.be.false;
            expect(el.canPublish).to.be.false;
            expect(el.canApply).to.be.true;
            expect(el.shadowRoot.querySelector('#find-text').disabled).to.be.false;
            expect(el.shadowRoot.querySelector('mas-quick-actions').actions).to.not.include(QUICK_ACTION.REVERT);
        });

        it('lists fresh post-Apply edits with fragment identity, modified date, and author before Undo', async () => {
            const { el, getById, restoreVersion } = await undoEditor(true);
            getById.withArgs('second').resolves({
                id: 'second',
                title: 'Updated hidden variation',
                path: '/content/dam/mas/acom/en_US/second',
                modified: { at: '2026-12-01T10:05:00Z', fullName: 'Test Author', by: 'author-id' },
            });
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = el.confirmUndo();
            await waitUntil(() => Store.confirmDialogOptions.get());
            await dialog.updateComplete;
            const rows = dialog.shadowRoot.querySelectorAll('.warning-fragment');
            expect(rows.length).to.equal(1);
            expect(rows[0].textContent).to.include('Updated hidden variation');
            expect(rows[0].querySelector('.warning-fragment-title').title).to.equal('/content/dam/mas/acom/en_US/second');
            expect(rows[0].textContent).to.include('Test Author');
            expect(rows[0].querySelector('time').dateTime).to.equal('2026-12-01T10:05:00Z');
            expect(rows[0].querySelector('time').title).to.equal(new Date('2026-12-01T10:05:00Z').toLocaleString());
            const link = rows[0].querySelector('sp-link');
            const params = new URLSearchParams(link.getAttribute('href').slice(1));
            expect(params.get('fragmentId')).to.equal('second');
            expect(params.get('page')).to.equal(PAGE_NAMES.FRAGMENT_EDITOR);
            expect(link.getAttribute('target')).to.equal('_blank');
            expect(link.getAttribute('rel')).to.equal('noopener noreferrer');
            expect(dialog.shadowRoot.textContent).to.include('fragment was edited after');
            expect(dialog.shadowRoot.textContent).to.include('Their newer edits will be overwritten');
            const buttons = dialog.shadowRoot.querySelectorAll('sp-button');
            expect(buttons[0].textContent.trim()).to.equal('Cancel');
            expect(buttons[1].textContent.trim()).to.equal('Revert changes');
            expect(buttons[1].getAttribute('variant')).to.equal('primary');
            expect(getById.callCount).to.equal(2);
            expect(getById.secondCall.args[2]).to.deep.equal({ references: null });
            expect(restoreVersion.called).to.be.false;
            dialog.handleDialogAction(false);
            await pending;
            expect(restoreVersion.called).to.be.false;
            expect(el.execution.phase).to.equal('applied');
        });

        it('does not open confirmation or restore if a fresh modification check fails', async () => {
            const { el, getById, restoreVersion } = await undoEditor();
            const error = new Error('Fragment unavailable');
            getById.rejects(error);
            await el.confirmUndo();
            expect(Store.confirmDialogOptions.get()).to.be.null;
            expect(restoreVersion.called).to.be.false;
            expect(el.repository.processError.calledWith(error)).to.be.true;
            expect(el.execution.phase).to.equal('applied');
            expect(el.undoConfirming).to.be.false;
        });

        it('cancels Undo when the warning modal is dismissed', async () => {
            const { el, restoreVersion } = await undoEditor();
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = el.confirmUndo();
            await waitUntil(() => Store.confirmDialogOptions.get());
            await dialog.updateComplete;
            dialog.shadowRoot.querySelector('sp-overlay').dispatchEvent(new Event('sp-closed'));
            await pending;
            expect(Store.confirmDialogOptions.get()).to.be.null;
            expect(restoreVersion.called).to.be.false;
            expect(el.undoConfirming).to.be.false;
            expect(el.execution.phase).to.equal('applied');
        });

        it('preserves the existing layout and actions for other confirmations', async () => {
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = confirmation({ title: 'Existing confirmation', content: 'Keep the default dialog.' });
            await dialog.updateComplete;
            const wrapper = dialog.shadowRoot.querySelector('sp-dialog-wrapper');
            expect(wrapper.headline).to.equal('Existing confirmation');
            expect(wrapper.confirmLabel).to.equal('Confirm');
            expect(wrapper.cancelLabel).to.equal('Cancel');
            expect(dialog.shadowRoot.querySelector('sp-overlay')).to.be.null;
            wrapper.dispatchEvent(new Event('cancel'));
            expect(await pending).to.be.false;
        });

        it('restores nothing when any selected fragment lacks a project-saved version', async () => {
            const { el, restoreVersion } = await undoEditor(true);
            el.fragmentVersions = new Map([['chosen', el.fragmentVersions.get('chosen')]]);
            await el.undo();
            expect(restoreVersion.called).to.be.false;
            expect(el.editLocked).to.be.true;
            expect(el.canPublish).to.be.false;
            expect(el.execution.error).to.include('second has no version saved with this project');
            expect(el.repository.processError.calledOnce).to.be.true;
        });

        it('resumes a partial Undo after reopening with the same targets, without reverting successful fragments again', async () => {
            const { el, getVersions, restoreVersion } = await undoEditor(true);
            restoreVersion.withArgs('second').onFirstCall().rejects(new Error('Restore unavailable'));
            await el.undo();
            expect(el.execution.phase).to.equal('undo-failed');
            expect(el.canPublish).to.be.false;
            const raw = { ...el.project.get().initialValue, model: { id: BULK_EDIT_PROJECT_MODEL_ID } };
            expect(JSON.parse(raw.fields.find(({ name }) => name === 'items').values[0]).execution.undoTargets).to.deep.equal([
                { id: 'chosen', path: '/content/dam/mas/acom/en_US/chosen', versionId: 'chosen-saved-version', restored: true },
                {
                    id: 'second',
                    path: '/content/dam/mas/acom/en_US/second',
                    versionId: 'second-saved-version',
                    restored: false,
                },
            ]);
            await removeFromFragmentCache('p1');
            Store.bulkEditProjects.projectId.set('p1');
            const reopened = connectEditor({
                ...el.repository,
                getFragmentById: sinon.stub().callsFake(async (id) => (id === 'p1' ? raw : el.repository.getFragmentById(id))),
            });
            await reopened.connectedCallback();
            expect(reopened.editLocked).to.be.true;
            expect(reopened.canPublish).to.be.false;
            await reopened.undo();
            expect(reopened.editLocked).to.be.false;
            expect(getVersions.called).to.be.false;
            expect(restoreVersion.withArgs('chosen').calledOnce).to.be.true;
            expect(restoreVersion.withArgs('second').calledTwice).to.be.true;
        });

        it('does not restore content if the Undo targets cannot be saved', async () => {
            const { el, restoreVersion } = await undoEditor();
            el.repository.saveFragment.resolves(false);
            await el.undo();
            expect(restoreVersion.called).to.be.false;
            expect(el.editLocked).to.be.true;
            expect(el.canPublish).to.be.false;
            expect(el.repository.processError.calledOnce).to.be.true;
        });

        it('records the latest existing version on every Save without creating history entries', async () => {
            const el = await savedApplyEditor();
            const versions = el.repository.aem.sites.cf.fragments.getVersions;
            expect(el.fragmentVersions.get('chosen').versionId).to.equal('chosen-saved-version');
            versions.onSecondCall().resolves({ items: [{ id: 'chosen-resaved-version' }] });
            el.replaceText = 'college';
            await el.updateComplete;
            await el.save();
            const stored = JSON.parse(el.project.get().getFieldValue('items'));
            expect(stored.fragmentVersions).to.deep.equal([
                { id: 'chosen', path: '/content/dam/mas/acom/en_US/chosen', versionId: 'chosen-resaved-version' },
            ]);
            expect(versions.secondCall.calledBefore(el.repository.saveFragment.firstCall)).to.be.true;
            expect(el.repository.aem.sites.cf.fragments.createVersion.called).to.be.false;
            expect(el.hasChanges).to.be.false;
            expect(el.canApply).to.be.true;
        });

        it('retains the saved project and old baseline when history lookup fails', async () => {
            const el = await savedApplyEditor();
            const original = JSON.stringify(el.project.get().initialValue);
            el.repository.aem.sites.cf.fragments.getVersions.rejects(new Error('Version service unavailable'));
            el.replaceText = 'college';
            await el.updateComplete;
            await el.save();
            expect(el.repository.saveFragment.called).to.be.false;
            expect(JSON.stringify(el.project.get().initialValue)).to.equal(original);
            expect(el.fragmentVersions.get('chosen').versionId).to.equal('chosen-saved-version');
            expect(el.hasChanges).to.be.true;
            expect(el.canApply).to.be.false;
        });

        it('saves an unversioned content snapshot without creating an AEM version and enables Apply', async () => {
            const el = await savedApplyEditor();
            el.repository.aem.sites.cf.fragments.getVersions.resolves({ items: [] });
            const fragment = {
                id: 'chosen',
                path: '/content/dam/mas/acom/en_US/chosen',
                title: 'Unversioned fragment',
                fields: [{ name: 'description', values: ['School offer'] }],
            };
            el.repository.aem.sites.cf.fragments.getById = sinon.stub().resolves(fragment);
            el.replaceText = 'college';
            await el.updateComplete;
            await el.save();
            expect(el.repository.saveFragment.calledOnce).to.be.true;
            expect(el.repository.aem.sites.cf.fragments.createVersion.called).to.be.false;
            expect(el.fragmentVersions.get('chosen').snapshot.fields).to.deep.equal(fragment.fields);
            expect(el.hasChanges).to.be.false;
            expect(el.canApply).to.be.true;
        });

        it('restores an unversioned snapshot without calling version restoration and unlocks the project', async () => {
            const { el, getById, restoreVersion } = await undoEditor();
            const snapshot = { title: 'Saved content', fields: [{ name: 'description', values: ['School offer'] }] };
            const path = '/content/dam/mas/acom/en_US/chosen';
            el.fragmentVersions = new Map([['chosen', { id: 'chosen', path, snapshot }]]);
            getById.resolves({ id: 'chosen', path, etag: '"fresh"', fields: [] });
            const save = sinon.stub().resolves();
            el.repository.aem.sites.cf.fragments.save = save;
            await el.undo();
            expect(save.firstCall.args).to.deep.equal([
                { id: 'chosen', path, etag: '"fresh"', ...snapshot },
                { refetchEtag: false },
            ]);
            expect(restoreVersion.called).to.be.false;
            expect(el.editLocked).to.be.false;
        });

        it('does not replace the active baseline when project saving fails after history lookup', async () => {
            const el = await savedApplyEditor();
            el.repository.aem.sites.cf.fragments.getVersions.resolves({ items: [{ id: 'uncommitted-version' }] });
            el.repository.saveFragment.resolves(false);
            el.replaceText = 'college';
            await el.updateComplete;
            await el.save();
            expect(el.fragmentVersions.get('chosen').versionId).to.equal('chosen-saved-version');
            expect(JSON.parse(el.project.get().getFieldValue('items')).fragmentVersions[0].versionId).to.equal(
                'chosen-saved-version',
            );
            expect(el.hasChanges).to.be.true;
        });

        it('offers Save for an unchanged older project and blocks Apply until existing versions are recorded', async () => {
            const el = await savedApplyEditor();
            const raw = { ...el.project.get().initialValue, model: { id: BULK_EDIT_PROJECT_MODEL_ID } };
            const items = JSON.parse(raw.fields.find(({ name }) => name === 'items').values[0]);
            delete items.fragmentVersions;
            raw.fields = raw.fields.map((field) =>
                field.name === 'items' ? { ...field, values: [JSON.stringify(items)] } : field,
            );
            await removeFromFragmentCache('p1');
            Store.bulkEditProjects.projectId.set('p1');
            const reopened = connectEditor({
                getFragmentById: sinon.stub().callsFake(async (id) => (id === 'p1' ? raw : el.selectedFragments.get(id))),
                saveFragment: sinon.stub().resolves(true),
                searchBulkEditFragmentPages: async function* () {
                    yield [];
                },
            });
            await reopened.connectedCallback();
            await reopened.updateComplete;
            expect(reopened.hasChanges).to.be.false;
            expect(reopened.canApply).to.be.false;
            expect(reopened.disabledActions.has(QUICK_ACTION.SAVE)).to.be.false;
            reopened.openSaveDialog();
            expect(reopened.saveDialogOpen).to.be.true;
            await reopened.save();
            await reopened.updateComplete;
            expect(reopened.canApply).to.be.true;
            expect(reopened.hasChanges).to.be.false;
        });

        it('keeps selection changes made during history lookup unsaved rather than attaching the wrong baseline', async () => {
            const el = await savedApplyEditor();
            const versions = el.repository.aem.sites.cf.fragments.getVersions;
            versions.resetHistory();
            let finishCapture;
            versions.callsFake(
                () =>
                    new Promise((resolve) => {
                        finishCapture = resolve;
                    }),
            );
            el.replaceText = 'college';
            await el.updateComplete;
            const saving = el.save();
            await waitUntil(() => versions.called);
            el.updateSelection(
                new Map([
                    ...el.selectedFragments,
                    ['later', { id: 'later', path: '/content/dam/mas/acom/en_US/later', fields: [] }],
                ]),
            );
            await el.updateComplete;
            finishCapture({ items: [{ id: 'chosen-existing-version' }] });
            await saving;
            await el.updateComplete;
            const stored = JSON.parse(el.project.get().getFieldValue('items'));
            expect(stored.selection.map(({ id }) => id)).to.deep.equal(['chosen']);
            expect(stored.fragmentVersions.map(({ versionId }) => versionId)).to.deep.equal(['chosen-existing-version']);
            expect(el.selectedFragments.has('later')).to.be.true;
            expect(el.hasChanges).to.be.true;
            expect(el.canApply).to.be.false;
        });

        it('requires a clean saved project and keeps typing a local-only preview', async () => {
            const el = await savedApplyEditor();
            const fetch = sinon.stub(window, 'fetch');
            expect(el.canApply).to.be.true;
            el.replaceText = 'college';
            await el.updateComplete;
            expect(el.canApply).to.be.false;
            expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.false;
            expect(el.canPublish).to.be.false;
            expect(fetch.called).to.be.false;
            await el.applyToPreview();
            expect(fetch.called).to.be.false;
            await el.save();
            await el.updateComplete;
            expect(el.canApply).to.be.true;
        });

        it('persists the lock before writing, verifies results, then publishes exactly the saved selection', async () => {
            const el = await savedApplyEditor();
            const fetch = replacementRequests(el);
            await el.applyToPreview();
            await el.updateComplete;
            const saves = el.repository.saveFragment.getCalls().map(({ args }) => args[0].get());
            expect(saves.map((project) => JSON.parse(project.getFieldValue('items')).execution.phase)).to.deep.equal([
                'preparing',
                'applying',
                'applying',
                'applied',
            ]);
            expect(el.repository.saveFragment.firstCall.calledBefore(fetch.firstCall)).to.be.true;
            expect(JSON.parse(fetch.getCall(4).args[1].body)).to.deep.equal({ findJobId: 'find-job', dryRun: false });
            expect(el.execution.phase).to.equal('applied');
            expect(el.canPublish).to.be.true;
            expect(el.hasChanges).to.be.false;
            for (const selector of [
                '#project-title',
                '#find-text',
                '#search-in',
                '#replace-text',
                '[data-testid="find-fragments"]',
            ]) {
                expect(el.shadowRoot.querySelector(selector)).to.be.null;
            }
            expect(el.shadowRoot.querySelector('.project-title-value').textContent).to.equal('School-MWPW-191345');
            expect(el.shadowRoot.querySelector('.replacement-details')).to.exist;
            el.handleTitleInput({ target: { value: 'Changed-MWPW-1' } });
            el.removeFragment({ id: 'chosen' });
            el.handleSearchFieldChange({ target: { checked: false } }, 'subtitle');
            await el.save();
            expect(el.projectTitle).to.equal('School-MWPW-191345');
            expect(el.selectedFragments.has('chosen')).to.be.true;
            expect(el.searchFields).to.deep.equal(['subtitle']);
            expect(el.repository.saveFragment.callCount).to.equal(4);
            expect(saves[3].getFieldValues('fragments')).to.deep.equal(['/content/dam/mas/acom/en_US/chosen']);
            expect(saves[3].getFieldValues('locales')).to.deep.equal([]);
            fetch.onCall(7).resolves(
                new Response(
                    JSON.stringify({
                        entries: [
                            JSON.stringify({
                                path: '/content/dam/mas/acom/en_US/chosen',
                                versionId: 'original-version',
                                wasPublished: true,
                            }),
                        ],
                    }),
                ),
            );
            fetch.onCall(8).resolves(new Response(JSON.stringify({ accepted: true })));
            el.repository.getBulkPublishParentPath = sinon.stub().returns('/content/dam/mas/acom/bulk-publish-projects');
            el.repository.createFragment = sinon.stub().callsFake(async (payload) => ({
                id: 'bulk-publish-project',
                path: `${payload.parentPath}/${payload.name}`,
                model: { id: payload.modelId },
                fields: payload.fields,
            }));
            el.repository.refreshFragment = sinon.stub().callsFake(async (store) => {
                store.refreshFrom({
                    ...store.get().initialValue,
                    fields: store
                        .get()
                        .fields.map((field) => (field.name === 'status' ? { ...field, values: ['Published'] } : field)),
                });
            });
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = el.publish();
            await waitUntil(() => Store.confirmDialogOptions.get());
            await dialog.updateComplete;
            const checkbox = dialog.shadowRoot.querySelector('sp-checkbox');
            const publishButton = dialog.shadowRoot.querySelector('sp-button[variant="accent"]');
            expect(Store.confirmDialogOptions.get().title).to.equal('Publish changes?');
            expect(checkbox.textContent.trim()).to.equal('Project has been approved by QA');
            expect(checkbox.checked).to.be.false;
            expect(publishButton.disabled).to.be.true;
            dialog.handleDialogAction(true);
            expect(el.repository.createFragment.called).to.be.false;
            expect(fetch.callCount).to.equal(7);
            expect(el.canUndo).to.be.false;
            checkbox.checked = true;
            checkbox.dispatchEvent(new Event('change'));
            await dialog.updateComplete;
            expect(publishButton.disabled).to.be.false;
            publishButton.click();
            await pending;
            expect(fetch.lastCall.args[0]).to.equal(`${meta.content}/bulk-publish`);
            expect(JSON.parse(fetch.lastCall.args[1].body)).to.include({
                projectId: 'bulk-publish-project',
                includeVariations: false,
                includeCards: false,
            });
            expect(el.execution.phase).to.equal('published');
            expect(el.execution.bulkPublishProjectId).to.equal('bulk-publish-project');
            const payload = el.repository.createFragment.firstCall.args[0];
            expect(payload.modelId).to.equal(BULK_PUBLISH_PROJECT_MODEL_ID);
            expect(payload.title).to.equal('School-MWPW-191345');
            expect(payload.fields.find(({ name }) => name === 'fragments').values).to.deep.equal([
                '/content/dam/mas/acom/en_US/chosen',
            ]);
            expect(el.repository.refreshFragment.firstCall.args[0].id).to.equal('bulk-publish-project');
            const linkedState = el.repository.saveFragment
                .getCalls()
                .find(({ args }) => JSON.parse(args[0].get().getFieldValue('items')).execution.bulkPublishProjectId);
            expect(linkedState.calledBefore(fetch.getCall(7))).to.be.true;
            expect(el.project.get().getFieldValue('status')).to.equal('Published');
            expect(el.editLocked).to.be.true;
            expect(el.canPublish).to.be.false;
            expect(el.showUndo).to.be.false;
            expect(el.canUndo).to.be.false;
            const requests = fetch.callCount;
            await el.undo();
            expect(fetch.callCount).to.equal(requests);
        });

        it('does not contact publication APIs if the linked Bulk Publish project cannot be recorded', async () => {
            const el = await savedApplyEditor();
            const fetch = replacementRequests(el);
            await el.applyToPreview();
            el.repository.getBulkPublishParentPath = sinon.stub().returns('/content/dam/mas/acom/bulk-publish-projects');
            el.repository.createFragment = sinon.stub().callsFake(async (payload) => ({
                id: 'bulk-publish-project',
                path: `${payload.parentPath}/${payload.name}`,
                fields: payload.fields,
            }));
            el.repository.saveFragment.onCall(5).resolves(false);
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            const pending = el.publish();
            await waitUntil(() => Store.confirmDialogOptions.get());
            await dialog.updateComplete;
            const checkbox = dialog.shadowRoot.querySelector('sp-checkbox');
            checkbox.checked = true;
            checkbox.dispatchEvent(new Event('change'));
            await dialog.updateComplete;
            dialog.handleDialogAction(true);
            await pending;
            expect(el.repository.createFragment.calledOnce).to.be.true;
            expect(fetch.callCount).to.equal(7);
            expect(el.execution.phase).to.equal('publish-failed');
            expect(el.repository.processError.calledOnce).to.be.true;
        });

        it('resets QA approval each time Publish opens and Cancel never creates or publishes a project', async () => {
            const el = await savedApplyEditor();
            const fetch = replacementRequests(el);
            await el.applyToPreview();
            const dialog = await fixture(html`<mas-confirm-dialog></mas-confirm-dialog>`);
            for (let attempt = 0; attempt < 2; attempt++) {
                const pending = el.publish();
                await waitUntil(() => Store.confirmDialogOptions.get());
                await dialog.updateComplete;
                const checkbox = dialog.shadowRoot.querySelector('sp-checkbox');
                expect(checkbox.checked).to.be.false;
                expect(dialog.shadowRoot.querySelector('sp-button[variant="accent"]').disabled).to.be.true;
                checkbox.checked = true;
                checkbox.dispatchEvent(new Event('change'));
                await dialog.updateComplete;
                expect(dialog.shadowRoot.querySelector('sp-button[variant="accent"]').disabled).to.be.false;
                dialog.handleDialogAction(false);
                await pending;
                expect(el.execution.phase).to.equal('applied');
                expect(el.canUndo).to.be.true;
                expect(fetch.callCount).to.equal(7);
            }
        });

        it('verifies a linked Bulk Publish project after reopening without dispatching publication again', async () => {
            const el = await savedApplyEditor();
            el.execution = {
                phase: 'publish-failed',
                bulkPublishProjectId: 'linked-publish',
                bulkPublishProjectPath: '/content/dam/mas/acom/bulk-publish-projects/school',
            };
            const raw = { ...el.project.get().initialValue, model: { id: BULK_EDIT_PROJECT_MODEL_ID } };
            raw.fields = raw.fields.map((field) =>
                field.name === 'items'
                    ? {
                          ...field,
                          values: [
                              JSON.stringify({
                                  selection: [...el.selectedFragments.values()].map(({ id, path }) => ({ id, path })),
                                  execution: el.execution,
                              }),
                          ],
                      }
                    : field,
            );
            const publishRaw = { id: 'linked-publish', fields: [{ name: 'status', values: ['Publishing'] }] };
            const getFragmentById = sinon
                .stub()
                .callsFake(async (id) =>
                    id === 'p1' ? raw : id === 'linked-publish' ? publishRaw : el.selectedFragments.get(id),
                );
            const refreshFragment = sinon
                .stub()
                .callsFake(async (store) =>
                    store.refreshFrom({ ...publishRaw, fields: [{ name: 'status', values: ['Published'] }] }),
                );
            await removeFromFragmentCache('p1');
            Store.bulkEditProjects.projectId.set('p1');
            const reopened = connectEditor({ getFragmentById, refreshFragment, saveFragment: sinon.stub().resolves(true) });
            await reopened.connectedCallback();
            const fetch = sinon.stub(window, 'fetch');
            await reopened.checkPublication();
            expect(getFragmentById.calledWith('linked-publish')).to.be.true;
            expect(refreshFragment.firstCall.args[0].id).to.equal('linked-publish');
            expect(reopened.execution.phase).to.equal('published');
            expect(fetch.called).to.be.false;
        });

        it('keeps stale fragments locked, persists their outcome, and blocks Publish', async () => {
            const el = await savedApplyEditor();
            const fetch = replacementRequests(el, 'SKIPPED', 'etag_mismatch');
            await el.applyToPreview();
            await el.updateComplete;
            expect(el.execution.phase).to.equal('failed');
            expect(el.execution.outcomes[0].reason).to.equal('etag_mismatch');
            expect(el.editLocked).to.be.true;
            expect(el.canPublish).to.be.false;
            expect(JSON.parse(el.project.get().getFieldValue('items')).execution.phase).to.equal('failed');
            expect(el.repository.processError.calledOnce).to.be.true;
            await el.publish();
            expect(fetch.callCount).to.equal(7);
        });

        it('does not contact the replacement API if persisting the initial lock fails', async () => {
            const el = await savedApplyEditor();
            el.repository.saveFragment.resolves(false);
            const fetch = sinon.stub(window, 'fetch');
            await el.applyToPreview();
            expect(fetch.called).to.be.false;
            expect(el.canPublish).to.be.false;
            expect(el.repository.processError.calledOnce).to.be.true;
        });

        it('restores a saved execution as locked without rerunning Find or reapplying content', async () => {
            const el = await savedApplyEditor();
            replacementRequests(el);
            await el.applyToPreview();
            const raw = { ...el.project.get().initialValue, model: { id: BULK_EDIT_PROJECT_MODEL_ID } };
            const fragment = el.selectedFragments.get('chosen');
            await removeFromFragmentCache('p1');
            Store.bulkEditProjects.projectId.set('p1');
            const find = sinon.stub();
            const reopened = connectEditor({
                getFragmentById: sinon.stub().callsFake(async (id) => (id === 'p1' ? raw : fragment)),
                searchBulkEditFragmentPages: find,
            });
            await reopened.connectedCallback();
            await reopened.updateComplete;
            expect(reopened.editLocked).to.be.true;
            expect(reopened.hasChanges).to.be.false;
            expect(reopened.canPublish).to.be.true;
            expect(find.called).to.be.false;
        });
    });

    it('renders an empty create form when no project id is set', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        expect(el.isNewProject).to.be.true;
        expect(el.shadowRoot.querySelector('h1').textContent).to.equal('Create new find and replace project');
        expect(el.disabledActions.has(QUICK_ACTION.DELETE)).to.be.true;
        expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.true;
        expect(el.shadowRoot.querySelector('#project-title').value).to.equal('');
        expect(el.shadowRoot.querySelector('sp-overlay')).to.be.null;
    });

    it('renders the new-project empty state with Replace disabled and no search modal', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        expect(el.shadowRoot.querySelector('#find-text')).to.exist;
        expect(el.shadowRoot.querySelector('#replace-text')).to.exist;
        expect(el.shadowRoot.querySelector('#search-in').textContent).to.include('Everywhere');
        expect(el.shadowRoot.querySelector('sp-checkbox').checked).to.be.false;
        expect(el.shadowRoot.querySelector('.selected-empty strong').textContent).to.equal('No fragments added yet');
        expect(el.shadowRoot.querySelector('#replace-text').disabled).to.be.true;
        expect(el.shadowRoot.querySelector('.fragment-picker')).to.be.null;
        expect(el.shadowRoot.querySelectorAll('sp-table-row')).to.have.lengthOf(0);
        expect(el.shadowRoot.querySelector('.download-report').disabled).to.be.true;
    });

    it('lists Everywhere above a divider and all nine checked fields in design order', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const popover = el.shadowRoot.querySelector('.search-in-popover');
        expect([...popover.children].map((child) => child.localName)).to.deep.equal([
            'sp-checkbox',
            'sp-divider',
            'sp-field-group',
        ]);
        const fields = [...popover.querySelectorAll('sp-field-group sp-checkbox')];
        expect(fields.map((field) => field.textContent.trim())).to.deep.equal([
            'Prices',
            'Button labels',
            'Callout text',
            'Fragment description',
            'Fragment title',
            'Product description',
            'Promo text',
            'Subtitle',
            'Tags',
        ]);
        expect([...popover.querySelectorAll('sp-checkbox')].every((field) => field.checked)).to.be.true;
        expect(el.searchEverywhere).to.be.true;
    });

    it('clears every field when Everywhere is unchecked, then permits multiple individual fields', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await setSearchCheckbox(el, '[data-testid="search-everywhere"]', false);
        expect(el.searchFields).to.deep.equal([]);
        expect(el.searchInLabel).to.equal('Select fields');
        expect([...el.shadowRoot.querySelectorAll('.search-in-popover sp-checkbox')].every((field) => !field.checked)).to.be
            .true;
        await setSearchCheckbox(el, 'sp-checkbox[value="prices"]', true);
        expect(el.searchInLabel).to.equal('Prices');
        await setSearchCheckbox(el, 'sp-checkbox[value="ctas"]', true);
        expect(el.searchFields).to.deep.equal(['prices', 'ctas']);
        expect(el.searchInLabel).to.equal('Prices, +1');
        expect(el.searchEverywhere).to.be.false;
        expect(el.hasChanges).to.be.true;
    });

    it('unchecks Everywhere when one field is deselected and restores all fields when Everywhere is checked', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await setSearchCheckbox(el, 'sp-checkbox[value="tags"]', false);
        expect(el.searchFields).to.have.lengthOf(8);
        expect(el.searchEverywhere).to.be.false;
        expect(el.shadowRoot.querySelector('[data-testid="search-everywhere"]').checked).to.be.false;
        await setSearchCheckbox(el, '[data-testid="search-everywhere"]', true);
        expect(el.searchFields).to.have.lengthOf(9);
        expect(el.searchInLabel).to.equal('Everywhere');
        expect([...el.shadowRoot.querySelectorAll('.search-in-popover sp-checkbox')].every((field) => field.checked)).to.be
            .true;
    });

    it('selects Everywhere automatically when the last unchecked field is selected', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await setSearchCheckbox(el, 'sp-checkbox[value="subtitle"]', false);
        await setSearchCheckbox(el, 'sp-checkbox[value="subtitle"]', true);
        expect(el.searchEverywhere).to.be.true;
        expect(el.searchInLabel).to.equal('Everywhere');
    });

    it('enables project save on form edits but requires Enter to search', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const find = el.shadowRoot.querySelector('#find-text');
        find.value = 'school';
        find.dispatchEvent(new Event('input'));
        const replace = el.shadowRoot.querySelector('#replace-text');
        replace.value = 'university';
        replace.dispatchEvent(new Event('input'));
        const checkbox = el.shadowRoot.querySelector('sp-checkbox');
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
        await el.updateComplete;
        expect(el.findText).to.equal('school');
        expect(el.replaceText).to.equal('university');
        expect(el.matchCase).to.be.true;
        expect(el.hasChanges).to.be.true;
        expect(el.shadowRoot.querySelector('.selected-empty strong').textContent).to.equal('No fragments added yet');
        expect(el.shadowRoot.querySelectorAll('sp-table-row')).to.have.lengthOf(0);
        expect(el.shadowRoot.querySelector('.fragment-picker')).to.be.null;
    });

    it('orders General info, editable Replacement details, and selected fragments below the project header', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const root = el.shadowRoot;
        expect([...root.querySelectorAll('h2')].map((heading) => heading.textContent)).to.deep.equal([
            'General info',
            'Replacement details',
            'Find',
            'Replace',
            'Selected fragments (0)',
        ]);
        expect(root.querySelector('.general-info #project-title')).to.exist;
        expect(root.querySelector('.find-panel #find-text')).to.exist;
        expect(root.querySelector('.replace-panel #replace-text')).to.exist;
        expect(root.querySelector('header .download-report')).to.exist;
        expect(root.querySelector('[data-testid="find-fragments"]').disabled).to.be.true;
    });

    it('uses the saved project name and Draft status while keeping replacement controls editable', async () => {
        const el = await savedApplyEditor();
        const root = el.shadowRoot;
        expect(root.querySelector('h1').textContent).to.equal('School-MWPW-191345');
        expect(root.querySelector('header sp-status-light').textContent).to.equal('Draft');
        expect(root.querySelector('.execution-notice')).to.be.null;
        expect(root.querySelector('.general-info #project-title').disabled).to.be.false;
        expect(root.querySelector('.replacement-section #find-text').disabled).to.be.false;
        expect(root.querySelector('.replacement-section #replace-text').disabled).to.be.false;
        expect(root.querySelector('.replacement-details')).to.be.null;
    });

    for (const [phase, status, notice] of [
        ['applied', 'Applied', 'Changes applied to preview'],
        ['published', 'Published', 'Project published successfully'],
        ['failed', 'Failed', 'Replacement results could not be verified'],
    ]) {
        it(`shows the ordered read-only ${status} project view with replacement metadata and recovery details`, async () => {
            const el = await savedApplyEditor();
            const raw = rawProject('School-MWPW-191345');
            raw.modified = { at: '2026-12-01T21:00:00Z', fullName: 'Example author' };
            raw.fields.find(({ name }) => name === 'status').values = [status];
            Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(raw)));
            el.execution = {
                phase,
                findJobId: 'find-job',
                replaceJobId: 'replace-job',
                ...(phase === 'failed' ? { error: 'The replacement report could not be verified.' } : {}),
                ...(phase === 'published'
                    ? {
                          bulkPublishProjectId: 'publish-project',
                          bulkPublishProjectPath: '/content/dam/mas/acom/bulk-publish-projects/school',
                      }
                    : {}),
            };
            await el.updateComplete;
            const root = el.shadowRoot;
            const selectors = ['.execution-notice', 'header', '.general-info', '.replacement-details', '.selected-fragments'];
            const sections = [...root.children].filter((element) => element.matches(selectors.join(', ')));
            expect(sections).to.have.lengthOf(selectors.length);
            for (const [index, section] of sections.entries()) expect(section.matches(selectors[index])).to.be.true;
            const variant = phase === 'failed' ? 'negative' : 'positive';
            expect(sections[0].classList.contains(variant)).to.be.true;
            expect(root.querySelector('.execution-heading').textContent).to.include(notice);
            expect(root.querySelector('h1').textContent).to.equal('School-MWPW-191345');
            expect(root.querySelector('header sp-status-light').textContent).to.equal(status);
            expect(root.querySelector('header sp-status-light').variant).to.equal(variant);
            expect(root.querySelector('.project-title-value').textContent).to.equal('School-MWPW-191345');
            expect(root.querySelector('#project-title')).to.be.null;
            expect(root.querySelector('#find-text')).to.be.null;
            const cells = root.querySelectorAll('.replacement-details sp-table-cell');
            expect(cells[0].textContent).to.match(/school\s+\u2192\s+university/);
            expect(cells[1].textContent.trim()).to.equal('1');
            expect(cells[2].textContent).to.include('2026');
            expect(cells[2].textContent).to.include('Example author');
            const details = root.querySelector('.execution-details');
            expect(details.open).to.be.false;
            expect(details.textContent).to.include('Find job: find-job');
            expect(details.textContent).to.include('Replacement job: replace-job');
            if (phase === 'published') {
                expect(details.querySelector('sp-link').textContent).to.equal('Open Bulk Publish project');
                expect(root.querySelector('.execution-summary').textContent).to.include('selected fragment.');
            } else if (phase === 'applied') {
                expect(root.querySelector('.execution-summary').textContent).to.include('not published');
            } else {
                expect(root.querySelector('.execution-summary').textContent).to.include(
                    'The replacement report could not be verified.',
                );
                expect(
                    [...root.querySelectorAll('sp-button')].some((button) =>
                        button.textContent.includes('Check replacement status'),
                    ),
                ).to.be.true;
            }
        });
    }

    it('retains an inline title edit in Save edits and tracks title-only changes when form edits are undone', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const title = el.shadowRoot.querySelector('#project-title');
        title.value = 'School-MWPW-1';
        title.dispatchEvent(new Event('input'));
        el.replaceText = 'university';
        await el.updateComplete;
        el.replaceText = '';
        await el.updateComplete;
        expect(el.hasChanges).to.be.true;
        el.openSaveDialog();
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[data-testid="title-input"]').value).to.equal('School-MWPW-1');
        el.closeSaveDialog();
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('#project-title').value).to.equal('School-MWPW-1');
    });

    it('exposes the title format hint as a labelled button with a focusable tooltip', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await openNamingDialog(el);
        const info = el.shadowRoot.querySelector('[data-testid="title-info"]');
        expect(info.localName).to.equal('sp-action-button');
        expect(info.getAttribute('label')).to.equal('Project name format');
        expect(info.querySelector('sp-tooltip').hasAttribute('self-managed')).to.be.true;
    });

    it('enables save in quick actions when Find changes without requiring a title', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        el.findText = 'school';
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('mas-quick-actions').disabled.has(QUICK_ACTION.SAVE)).to.be.false;
    });

    it('opens Save edits from the quick action without creating a project', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const createFragment = sinon.stub();
        stubRepository(el, { createFragment });
        el.replaceText = 'university';
        await el.updateComplete;
        el.shadowRoot.querySelector('mas-quick-actions').dispatchEvent(new CustomEvent(QUICK_ACTION.SAVE));
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('sp-dialog-wrapper').headline).to.equal('Save edits');
        expect(el.shadowRoot.querySelector('[data-testid="title-input"]').value).to.equal('');
        expect(el.shadowRoot.querySelector('[data-testid="confirm-save"]').disabled).to.be.true;
        expect(createFragment.called).to.be.false;
    });

    it('prefills the saved name and cancels without renaming or losing form edits', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject('Existing-MWPW-1'))));
        el.findText = 'school';
        await el.updateComplete;
        el.openSaveDialog();
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[data-testid="title-input"]').value).to.equal('Existing-MWPW-1');
        el.handleTitleInput({ target: { value: 'Renamed-MWPW-1' } });
        el.shadowRoot.querySelector('.save-dialog-actions sp-button').click();
        await el.updateComplete;
        expect(el.saveDialogOpen).to.be.false;
        expect(el.project.get().getFieldValue('title')).to.equal('Existing-MWPW-1');
        expect(el.findText).to.equal('school');
        expect(el.hasChanges).to.be.true;
        el.openSaveDialog();
        expect(el.projectTitle).to.equal('Renamed-MWPW-1');
    });

    it('ignores a nested overlay closing but dismisses Save edits when its own overlay closes', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await openNamingDialog(el);
        const overlay = el.shadowRoot.querySelector('sp-overlay');
        overlay.querySelector('sp-textfield').dispatchEvent(new Event('sp-closed', { bubbles: true }));
        expect(el.saveDialogOpen).to.be.true;
        overlay.dispatchEvent(new Event('sp-closed'));
        expect(el.saveDialogOpen).to.be.false;
        expect(el.hasChanges).to.be.true;
    });

    it('opens the delete dialog from the quick actions delete event', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        el.shadowRoot.querySelector('mas-quick-actions').dispatchEvent(new CustomEvent(QUICK_ACTION.DELETE));
        expect(el.deleteDialogOpen).to.be.true;
    });

    for (const [property, value] of [
        ['findText', 'school'],
        ['replaceText', 'university'],
        ['searchFields', ['prices']],
        ['matchCase', true],
        ['resultFilters', { tagPaths: {}, tags: [], statuses: ['DRAFT'], locales: [] }],
        ['selectedFragments', new Map([['locale-child', { id: 'locale-child', path: '/content/dam/mas/acom/en_AU/offer' }]])],
    ]) {
        it(`enables Save for ${property} and disables it again when the edit is undone`, async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            const original = el[property];
            el[property] = value;
            await el.updateComplete;
            expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.false;
            el[property] = original;
            await el.updateComplete;
            expect(el.hasChanges).to.be.false;
            expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.true;
        });
    }

    it('does not dirty the project when results arrive or variation display changes', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        el.searchResults = [
            buildSearchRow({ id: 'parent', path: '/content/dam/mas/acom/en_US/offer', title: 'Offer', fields: [] }),
        ];
        el.expandedRows = new Set(['parent']);
        el.variationStates = new Map([
            ['parent', { tab: 'locale', loading: false, rows: { locale: [], promotion: [], grouped: [] } }],
        ]);
        await el.updateComplete;
        expect(el.hasChanges).to.be.false;
    });

    it('round-trips the form and hidden selections and immediately searches with saved settings on reopen', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        let persisted;
        const createFragment = sinon.stub().callsFake(async (payload) => {
            persisted = {
                id: 'saved-config',
                path: `${payload.parentPath}/${payload.name}`,
                model: { id: payload.modelId },
                fields: payload.fields,
            };
            return persisted;
        });
        stubRepository(el, { createFragment });
        el.findText = 'school';
        el.replaceText = 'university';
        el.searchFields = ['prices', 'ctas'];
        el.matchCase = true;
        el.resultFilters = {
            tagPaths: { product: ['/content/cq:tags/mas/product_code/photoshop'] },
            tags: ['mas:product_code/photoshop'],
            statuses: ['PUBLISHED'],
            locales: ['en_AU'],
        };
        const selection = [
            { id: 'parent', path: '/content/dam/mas/acom/en_US/offer' },
            { id: 'child', path: '/content/dam/mas/acom/en_AU/offer' },
        ];
        el.updateSelection(new Map(selection.map((fragment) => [fragment.id, fragment])));
        await el.updateComplete;
        el.openSaveDialog();
        el.handleTitleInput({ target: { value: 'School-MWPW-191345' } });
        await el.save();
        expect(el.hasChanges).to.be.false;
        expect(el.saveDialogOpen).to.be.false;
        const project = el.project.get();
        expect(project.getFieldValue('searchTerm')).to.equal('school');
        expect(project.getFieldValue('replaceTerm')).to.equal('university');
        expect(project.getFieldValues('fieldNames')).to.deep.equal(['prices', 'ctas']);
        expect(project.getFieldValues('fragments')).to.deep.equal(selection.map(({ path }) => path));
        expect(JSON.parse(project.getFieldValue('items'))).to.deep.equal({
            matchCase: true,
            resultFilters: el.resultFilters,
            selection,
            fragmentVersions: selection.map(({ id, path }) => ({ id, path, versionId: `${id}-saved-version` })),
        });
        const searchBulkEditFragmentPages = sinon.stub().callsFake(async function* () {
            yield [{ ...selection[0], title: 'School offer', fields: [{ name: 'prices', values: ['school'] }] }];
        });
        const selectedContent = selection.map((fragment) => ({ ...fragment, title: fragment.id, fields: [] }));
        const reopened = connectEditor({
            getFragmentById: sinon
                .stub()
                .callsFake(async (id) =>
                    id === persisted.id ? persisted : selectedContent.find((fragment) => fragment.id === id),
                ),
            searchBulkEditFragmentPages,
        });
        await reopened.connectedCallback();
        await reopened.updateComplete;
        expect(reopened.findText).to.equal('school');
        expect(reopened.replaceText).to.equal('university');
        expect(reopened.searchFields).to.deep.equal(['prices', 'ctas']);
        expect(reopened.matchCase).to.be.true;
        expect(reopened.resultFilters).to.deep.equal(el.resultFilters);
        expect([...reopened.selectedFragments.values()]).to.deep.equal(selectedContent);
        expect(reopened.fragmentPickerOpen).to.be.false;
        expect(reopened.shadowRoot.querySelector('.selected-results sp-table').items.map(({ id }) => id)).to.deep.equal(
            selection.map(({ id }) => id),
        );
        expect(reopened.hasChanges).to.be.false;
        expect(reopened.hasSavedFragmentVersions).to.be.true;
        expect(reopened.searchedQuery).to.equal('school');
        expect(searchBulkEditFragmentPages.calledOnce).to.be.true;
        expect(searchBulkEditFragmentPages.firstCall.args[0]).to.include({ query: 'school' });
        expect(searchBulkEditFragmentPages.firstCall.args[0].tags).to.deep.equal(el.resultFilters.tags);
        expect(searchBulkEditFragmentPages.firstCall.args[0].status).to.deep.equal(el.resultFilters.statuses);
        expect(reopened.searchResults.map(({ id }) => id)).to.deep.equal(['parent']);
    });

    it('shows the editor while its saved search is pending without dirtying the project', async () => {
        const projectId = 'opening-search';
        Store.bulkEditProjects.projectId.set(projectId);
        let resolvePage;
        const next = sinon.stub();
        next.onFirstCall().returns(new Promise((resolve) => (resolvePage = resolve)));
        next.onSecondCall().resolves({ done: true });
        const el = connectEditor({
            getFragmentById: sinon.stub().resolves({
                ...rawProject('School-MWPW-1'),
                id: projectId,
                model: { id: BULK_EDIT_PROJECT_MODEL_ID },
                fields: [...rawProject('School-MWPW-1').fields, { name: 'searchTerm', values: ['school'] }],
            }),
            searchBulkEditFragmentPages: sinon.stub().returns({ next }),
        });
        const opening = el.connectedCallback();
        await waitUntil(() => resolvePage);
        await el.updateComplete;
        expect(el.loading).to.be.false;
        expect(el.searching).to.be.true;
        expect(el.searchedQuery).to.equal('school');
        expect(el.hasChanges).to.be.false;
        expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.true;
        resolvePage({ value: [], done: false });
        await opening;
        expect(el.searching).to.be.false;
        expect(el.hasChanges).to.be.false;
    });

    it('reports an automatic search failure as a retryable search error, not a project load failure', async () => {
        Store.bulkEditProjects.projectId.set('opening-search-error');
        const error = new Error('Search unavailable');
        const el = connectEditor({
            getFragmentById: sinon.stub().resolves({
                ...rawProject('School-MWPW-1'),
                id: 'opening-search-error',
                model: { id: BULK_EDIT_PROJECT_MODEL_ID },
                fields: [...rawProject('School-MWPW-1').fields, { name: 'searchTerm', values: ['school'] }],
            }),
            searchBulkEditFragmentPages: sinon.stub().callsFake(async function* () {
                throw error;
            }),
        });
        await el.connectedCallback();
        expect(el.loadFailed).to.be.false;
        expect(el.fragmentsFailed).to.be.true;
        expect(el.hasChanges).to.be.false;
        expect(el.repository.processError.calledOnceWithExactly(error, 'Could not load fragments for text search.')).to.be.true;
    });

    it('saves configuration with the existing name and clears previously saved selections and scopes', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const original = new FragmentStore(
            new Fragment({
                ...rawProject('Existing-MWPW-1'),
                fields: [
                    ...rawProject('Existing-MWPW-1').fields,
                    { name: 'fragments', type: 'content-fragment', multiple: true, values: ['/old-selection'] },
                    { name: 'fieldNames', type: 'text', multiple: true, values: ['prices'] },
                ],
            }),
        );
        Store.bulkEditProjects.inEdit.set(original);
        const saveFragment = sinon.stub().callsFake(async (draft) => {
            expect(original.get().getFieldValues('fragments')).to.deep.equal(['/old-selection']);
            expect(draft.get().getFieldValues('fragments')).to.deep.equal([]);
            expect(draft.get().getFieldValues('fieldNames')).to.deep.equal([]);
            return true;
        });
        stubRepository(el, { saveFragment });
        el.searchFields = [];
        await el.updateComplete;
        el.openSaveDialog();
        await el.save();
        expect(saveFragment.calledOnce).to.be.true;
        expect(original.get().getFieldValue('title')).to.equal('Existing-MWPW-1');
        expect(original.get().getFieldValues('fragments')).to.deep.equal([]);
        expect(el.hasChanges).to.be.false;
    });

    it('preserves edits made after dismissing an in-flight save and ignores duplicate submissions', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        let resolve;
        const createFragment = sinon.stub().callsFake(
            (payload) =>
                new Promise((done) => {
                    resolve = () => done({ ...rawProject(payload.title), fields: payload.fields });
                }),
        );
        stubRepository(el, { createFragment });
        el.findText = 'school';
        await el.updateComplete;
        el.openSaveDialog();
        el.handleTitleInput({ target: { value: 'School-MWPW-1' } });
        const saving = el.save();
        await waitUntil(() => createFragment.called);
        await el.save();
        expect(createFragment.calledOnce).to.be.true;
        el.closeSaveDialog();
        el.findText = 'college';
        await el.updateComplete;
        resolve();
        await saving;
        await el.updateComplete;
        expect(el.project.get().getFieldValue('searchTerm')).to.equal('school');
        expect(el.findText).to.equal('college');
        expect(el.hasChanges).to.be.true;
        expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.false;
    });

    it('creates a draft project on save and stores its id', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const createFragment = sinon.stub().resolves(rawProject('New one-MWPW-123456'));
        stubRepository(el, { createFragment });
        el.handleTitleInput({ target: { value: 'New one-MWPW-123456' } });
        await el.save();
        const [payload] = createFragment.firstCall.args;
        expect(payload.title).to.equal('New one-MWPW-123456');
        expect(payload.fields.find((f) => f.name === 'status').values).to.deep.equal([BULK_EDIT_STATUS.DRAFT]);
        expect(payload.parentPath).to.match(/^\/content\/dam\/mas\/bulk-edit-projects\/[^/]+$/);
        expect(Store.bulkEditProjects.projectId.get()).to.equal('p1');
        expect(el.hasChanges).to.be.false;
    });

    it('updates the title of an existing project on save', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const saveFragment = sinon.stub().resolves(true);
        stubRepository(el, { saveFragment });
        Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject())));
        el.handleTitleInput({ target: { value: 'Renamed-MWPW-42' } });
        await el.save();
        expect(saveFragment.calledOnce).to.be.true;
        expect(el.project.get().getFieldValue('title')).to.equal('Renamed-MWPW-42');
    });

    it('disables the title field while saving', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await openNamingDialog(el);
        let resolve;
        const createFragment = sinon.stub().callsFake(() => new Promise((r) => (resolve = r)));
        stubRepository(el, { createFragment });
        el.handleTitleInput({ target: { value: 'New one-MWPW-123456' } });
        const saving = el.save();
        await waitUntil(() => createFragment.called);
        await el.updateComplete;
        const input = el.shadowRoot.querySelector('[data-testid="title-input"]');
        expect(input.hasAttribute('disabled')).to.be.true;
        expect(el.shadowRoot.querySelector('.save-dialog-actions sp-button').disabled).to.be.true;
        expect(el.shadowRoot.querySelector('[data-testid="confirm-save"]').disabled).to.be.true;
        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        input.dispatchEvent(escape);
        expect(escape.defaultPrevented).to.be.true;
        expect(el.saveDialogOpen).to.be.true;
        resolve(rawProject('New one-MWPW-123456'));
        await saving;
        await el.updateComplete;
        expect(el.saveDialogOpen).to.be.false;
    });

    it('blocks saving a title already used by another project', async () => {
        Store.bulkEditProjects.list.data.set([new FragmentStore(new Fragment({ ...rawProject('Taken-MWPW-1'), id: 'other' }))]);
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const createFragment = sinon.stub();
        stubRepository(el, { createFragment });
        await openNamingDialog(el);
        el.handleTitleInput({ target: { value: 'Taken-MWPW-1' } });
        await el.updateComplete;
        await el.save();
        expect(createFragment.called).to.be.false;
        expect(el.shadowRoot.querySelector('[data-testid="title-error"]').textContent).to.include('already exists');
    });

    it('flags a taken title once the project list finishes loading', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        await openNamingDialog(el);
        el.handleTitleInput({ target: { value: 'Taken-MWPW-1' } });
        await el.updateComplete;
        Store.bulkEditProjects.list.data.set([new FragmentStore(new Fragment({ ...rawProject('Taken-MWPW-1'), id: 'other' }))]);
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[data-testid="title-error"]').textContent).to.include('already exists');
        expect(el.shadowRoot.querySelector('mas-quick-actions').disabled.has(QUICK_ACTION.SAVE)).to.be.true;
    });

    it('does not save and flags the field when the title format is invalid', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const createFragment = sinon.stub();
        stubRepository(el, { createFragment });
        await openNamingDialog(el);
        el.handleTitleInput({ target: { value: 'Spring sale' } });
        await el.updateComplete;
        await el.save();
        expect(createFragment.called).to.be.false;
        expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.true;
        expect(el.shadowRoot.querySelector('[data-testid="title-input"]').hasAttribute('invalid')).to.be.true;
    });

    it('navigates back to the list after deleting', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        stubRepository(el, { deleteFragment: sinon.stub().resolves(true) });
        Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject())));
        await el.handleDeleteConfirmed();
        expect(navigate.calledWith(PAGE_NAMES.BULK_EDIT)).to.be.true;
    });

    it('shares one store between the editor and the list for a created project', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const created = { ...rawProject('New one-MWPW-123456'), path: `${getBulkEditProjectsPath()}/new-one-mwpw-123456` };
        stubRepository(el, { createFragment: sinon.stub().resolves(created), saveFragment: sinon.stub().resolves(true) });
        el.handleTitleInput({ target: { value: 'New one-MWPW-123456' } });
        await el.save();
        await loadBulkEditProjects(el.repository);
        const [listed] = Store.bulkEditProjects.list.data.get();
        expect(listed).to.equal(el.project);

        el.handleTitleInput({ target: { value: 'Renamed-MWPW-123456' } });
        await el.save();
        expect(listed.get().getFieldValue('title')).to.equal('Renamed-MWPW-123456');
        expect(isBulkEditProjectTitleTaken('New one-MWPW-123456')).to.be.false;
    });

    it('loads a fragment with the bulk edit project model', async () => {
        Store.bulkEditProjects.projectId.set('p1');
        const el = connectEditor({
            getFragmentById: sinon.stub().resolves({ ...rawProject(), model: { id: BULK_EDIT_PROJECT_MODEL_ID } }),
        });
        await el.connectedCallback();
        expect(el.project.get().id).to.equal('p1');
        expect(el.projectTitle).to.equal('Existing');
    });

    it('defaults the title to an empty string when the loaded project has none', async () => {
        Store.bulkEditProjects.projectId.set('p1');
        const el = connectEditor({
            getFragmentById: sinon.stub().resolves({ id: 'p1', fields: [], model: { id: BULK_EDIT_PROJECT_MODEL_ID } }),
        });
        await el.connectedCallback();
        expect(el.project.get().id).to.equal('p1');
        expect(el.projectTitle).to.equal('');
    });

    it('resolves the repository from the document', async () => {
        const repository = {};
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        repositoryQuery.withArgs('mas-repository').returns(repository);
        expect(el.repository).to.equal(repository);
    });

    it('loads a cached project without fetching it from the repository', async () => {
        const projectId = 'cached-project';
        await prepopulateFragmentCache(projectId, {
            ...rawProject(),
            id: projectId,
            model: { id: BULK_EDIT_PROJECT_MODEL_ID },
        });
        Store.bulkEditProjects.projectId.set(projectId);
        const getFragmentById = sinon.stub();
        const el = connectEditor({ getFragmentById });

        try {
            await el.connectedCallback();
            expect(el.project.get().id).to.equal(projectId);
            expect(getFragmentById.called).to.be.false;
        } finally {
            await removeFromFragmentCache(projectId);
        }
    });

    it('refuses to load a fragment that is not a bulk edit project', async () => {
        Store.bulkEditProjects.projectId.set('card1');
        sinon.stub(console, 'error');
        const el = connectEditor({
            getFragmentById: sinon.stub().resolves({ ...rawProject(), id: 'card1', model: { id: 'card-model' } }),
        });
        await el.connectedCallback();
        expect(el.project).to.be.null;
        expect(el.loadFailed).to.be.true;
    });

    it('shows a load error instead of the create form when the project cannot be loaded', async () => {
        Store.bulkEditProjects.projectId.set('missing');
        sinon.stub(console, 'error');
        const el = connectEditor({ getFragmentById: sinon.stub().rejects(new Error('404')) });
        await el.connectedCallback();
        await el.updateComplete;
        expect(el.shadowRoot.querySelector('[data-testid="load-error"]')).to.exist;
        expect(el.shadowRoot.querySelector('sp-textfield')).to.be.null;
        expect(el.shadowRoot.querySelector('mas-quick-actions')).to.be.null;
    });

    it('returns to the project list from the load error view', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        Store.bulkEditProjects.projectId.set('missing');
        el.loadFailed = true;
        await el.updateComplete;
        el.shadowRoot.querySelector('[data-testid="load-error"] sp-button').click();
        expect(Store.bulkEditProjects.projectId.get()).to.be.null;
        expect(navigate.calledWith(PAGE_NAMES.BULK_EDIT)).to.be.true;
    });

    it('resolves discard prompt immediately when there are no changes', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        expect(await el.promptDiscardChanges()).to.be.true;
        expect(Store.confirmDialogOptions.get()).to.be.null;
    });

    it('asks the global confirm dialog when there are unsaved changes', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        el.hasChanges = true;
        el.promptDiscardChanges();
        expect(Store.confirmDialogOptions.get().title).to.equal('Unsaved changes');
        Store.confirmDialogOptions.set(null);
    });

    describe('error handling', () => {
        let toast;

        beforeEach(() => {
            toast = sinon.stub(Events.toast, 'emit');
            sinon.stub(console, 'error');
        });

        const editorWithTitle = async (repo, title = 'New one-MWPW-123456') => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            stubRepository(el, repo);
            await openNamingDialog(el);
            el.handleTitleInput({ target: { value: title } });
            return el;
        };

        it('shows no extra toast and keeps changes when create returns an empty response', async () => {
            const el = await editorWithTitle({ createFragment: sinon.stub().resolves(null) });
            await el.save();
            expect(toast.called).to.be.false;
            expect(Store.bulkEditProjects.projectId.get()).to.be.null;
            expect(el.hasChanges).to.be.true;
            expect(el.saving).to.be.false;
            expect(el.saveDialogOpen).to.be.true;
        });

        it('reports a title conflict when create fails with 409', async () => {
            const el = await editorWithTitle({
                createFragment: sinon.stub().rejects(new Error('Failed to create fragment: 409')),
            });
            await el.save();
            expect(toast.calledWithMatch({ variant: 'negative', content: 'A project with this title already exists.' })).to.be
                .true;
            expect(el.hasChanges).to.be.true;
        });

        it('blocks renaming to a title another project took after the list was loaded', async () => {
            const searchFragmentList = sinon.stub().resolves([{ ...rawProject('Taken-MWPW-1'), id: 'other' }]);
            const saveFragment = sinon.stub().resolves(true);
            const el = await editorWithTitle({ searchFragmentList, saveFragment }, 'Taken-MWPW-1');
            Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject())));
            await el.save();
            expect(searchFragmentList.firstCall.args[0].path).to.match(/^\/content\/dam\/mas\/bulk-edit-projects\/[^/]+$/);
            expect(saveFragment.called).to.be.false;
            expect(toast.calledWithMatch({ variant: 'negative', content: 'A project with this title already exists.' })).to.be
                .true;
            expect(el.hasChanges).to.be.true;
            expect(el.saving).to.be.false;
            expect(el.project.get().getFieldValue('title')).to.equal('Existing');
            expect(el.saveDialogOpen).to.be.true;
        });

        it('blocks creating a project whose title another project took after the list was loaded', async () => {
            const createFragment = sinon.stub();
            const el = await editorWithTitle(
                {
                    searchFragmentList: sinon.stub().resolves([{ ...rawProject('Taken-MWPW-1'), id: 'other' }]),
                    createFragment,
                },
                'Taken-MWPW-1',
            );
            await el.save();
            expect(createFragment.called).to.be.false;
            expect(toast.calledWithMatch({ variant: 'negative', content: 'A project with this title already exists.' })).to.be
                .true;
        });

        it('stops saving when reloading the project list fails', async () => {
            const error = new Error('Network down');
            const createFragment = sinon.stub();
            const el = await editorWithTitle({ searchFragmentList: sinon.stub().rejects(error), createFragment });
            await el.save();
            expect(el.repository.processError.calledWith(error, 'Could not load bulk edit projects.')).to.be.true;
            expect(createFragment.called).to.be.false;
            expect(toast.called).to.be.false;
            expect(el.hasChanges).to.be.true;
            expect(el.saving).to.be.false;
        });

        it('cancels the project list reload when the editor is disconnected', async () => {
            const createFragment = sinon.stub();
            const searchFragmentList = sinon
                .stub()
                .callsFake(
                    (options, limit, controller) =>
                        new Promise((resolve, reject) =>
                            controller.signal.addEventListener('abort', () =>
                                reject(new DOMException('aborted', 'AbortError')),
                            ),
                        ),
                );
            const el = await editorWithTitle({ searchFragmentList, createFragment });
            const saving = el.save();
            await waitUntil(() => searchFragmentList.called);
            el.disconnectedCallback();
            await saving;
            expect(el.repository.processError.called).to.be.false;
            expect(createFragment.called).to.be.false;
            expect(toast.called).to.be.false;
        });

        it('shows a generic failure toast when create rejects', async () => {
            const el = await editorWithTitle({ createFragment: sinon.stub().rejects(new Error('Network down')) });
            await el.save();
            expect(toast.calledWithMatch({ variant: 'negative', content: 'Failed to save the project.' })).to.be.true;
            expect(el.saving).to.be.false;
        });

        it('keeps changes and skips the success toast when saving an existing project fails', async () => {
            const saveFragment = sinon.stub().resolves(false);
            const el = await editorWithTitle({ saveFragment }, 'Renamed-MWPW-42');
            Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject())));
            await el.save();
            expect(saveFragment.calledOnce).to.be.true;
            expect(toast.calledWithMatch({ variant: 'positive' })).to.be.false;
            expect(el.hasChanges).to.be.true;
            expect(el.saving).to.be.false;
            expect(el.project.get().getFieldValue('title')).to.equal('Existing');
            expect(el.saveDialogOpen).to.be.true;
        });

        it('stays on the editor when deleting fails', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            stubRepository(el, { deleteFragment: sinon.stub().resolves(false) });
            Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject())));
            Store.bulkEditProjects.projectId.set('p1');
            await el.handleDeleteConfirmed();
            expect(navigate.called).to.be.false;
            expect(Store.bulkEditProjects.projectId.get()).to.equal('p1');
        });

        it('ignores a load that resolves after the editor is disconnected', async () => {
            Store.bulkEditProjects.projectId.set('p1');
            let resolve;
            const el = connectEditor({ getFragmentById: () => new Promise((r) => (resolve = r)) });
            const loading = el.connectedCallback();
            await Promise.resolve();
            await Promise.resolve();
            el.disconnectedCallback();
            resolve({ ...rawProject(), model: { id: BULK_EDIT_PROJECT_MODEL_ID } });
            await loading;
            expect(el.project).to.be.null;
            expect(el.projectTitle).to.equal('');
        });

        it('ignores a load failure after the editor is disconnected', async () => {
            Store.bulkEditProjects.projectId.set('p1');
            let reject;
            const el = connectEditor({ getFragmentById: () => new Promise((r, j) => (reject = j)) });
            const loading = el.connectedCallback();
            await Promise.resolve();
            await Promise.resolve();
            el.disconnectedCallback();
            reject(new Error('aborted'));
            await loading;
            expect(el.loadFailed).to.be.false;
        });

        it('confirms a created project with a toast but does not publish it after the editor is disconnected', async () => {
            let resolve;
            const createFragment = sinon.stub().callsFake(() => new Promise((r) => (resolve = r)));
            const el = connectEditor({ createFragment });
            await el.connectedCallback();
            el.handleTitleInput({ target: { value: 'New one-MWPW-123456' } });
            const saving = el.save();
            await waitUntil(() => createFragment.called);
            el.disconnectedCallback();
            const projectB = new FragmentStore(new Fragment({ ...rawProject('Project B-MWPW-2'), id: 'p2' }));
            Store.bulkEditProjects.projectId.set('p2');
            Store.bulkEditProjects.inEdit.set(projectB);
            resolve(rawProject('New one-MWPW-123456'));
            await saving;
            expect(Store.bulkEditProjects.projectId.get()).to.equal('p2');
            expect(Store.bulkEditProjects.inEdit.get()).to.equal(projectB);
            expect(toast.calledOnceWithMatch({ variant: 'positive', content: 'Project "New one-MWPW-123456" was created.' })).to
                .be.true;
        });
    });

    it('deletes an unsaved project without calling the repository', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        const deleteFragment = sinon.stub();
        stubRepository(el, { deleteFragment });
        await el.handleDeleteConfirmed();
        expect(deleteFragment.called).to.be.false;
        expect(navigate.calledWith(PAGE_NAMES.BULK_EDIT)).to.be.true;
    });

    it('closes the delete dialog when deletion is cancelled', async () => {
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        el.deleteDialogOpen = true;
        await el.updateComplete;
        el.shadowRoot.querySelector('mas-bulk-publish-delete-dialog').dispatchEvent(new CustomEvent('delete-cancelled'));
        await el.updateComplete;
        expect(el.deleteDialogOpen).to.be.false;
        expect(el.shadowRoot.querySelector('mas-bulk-publish-delete-dialog')).to.be.null;
    });

    it('disables save and delete while a save is in flight', async () => {
        Store.bulkEditProjects.inEdit.set(new FragmentStore(new Fragment(rawProject())));
        const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
        el.handleTitleInput({ target: { value: 'Renamed-MWPW-42' } });
        el.saving = true;
        expect(el.disabledActions.has(QUICK_ACTION.SAVE)).to.be.true;
        expect(el.disabledActions.has(QUICK_ACTION.DELETE)).to.be.true;
    });

    describe('accessibility', () => {
        it('associates the field label with the title input', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            await openNamingDialog(el);
            const label = el.shadowRoot.querySelector('sp-field-label[for="save-project-title"]');
            const input = el.shadowRoot.querySelector('[data-testid="title-input"]');
            expect(label.getAttribute('for')).to.equal(input.id);
            expect(label.textContent.trim()).to.equal('Title');
        });

        it('renders a single level-one heading', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            expect(el.shadowRoot.querySelectorAll('h1')).to.have.length(1);
        });

        it('gives the loading indicator an accessible label', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            el.loading = true;
            await el.updateComplete;
            const progress = el.shadowRoot.querySelector('sp-progress-circle');
            expect(progress.getAttribute('label')).to.equal('Loading project');
            expect(progress.hasAttribute('indeterminate')).to.be.true;
        });

        it('exposes the title error through the negative help text slot', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            await openNamingDialog(el);
            el.handleTitleInput({ target: { value: 'Spring sale' } });
            await el.updateComplete;
            const help = el.shadowRoot.querySelector('[data-testid="title-error"]');
            expect(help.getAttribute('slot')).to.equal('negative-help-text');
            expect(help.textContent).to.include('MWPW|DOTCOM-[Jira number]');
        });

        it('does not mark a pristine title field as invalid', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            await openNamingDialog(el);
            expect(el.shadowRoot.querySelector('[data-testid="title-input"]').hasAttribute('invalid')).to.be.false;
        });

        it('offers a keyboard-reachable button to recover from a load error', async () => {
            const el = await fixture(html`<mas-bulk-edit-editor></mas-bulk-edit-editor>`);
            el.loadFailed = true;
            await el.updateComplete;
            const button = el.shadowRoot.querySelector('[data-testid="load-error"] sp-button');
            expect(button.textContent.trim()).to.equal('Back to projects');
        });
    });
});
