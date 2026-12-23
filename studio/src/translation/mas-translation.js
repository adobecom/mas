import { LitElement, html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { styleMap } from 'lit/directives/style-map.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { ColumnResizeController, columnResizeStyles } from '../common/column-resize-controller.js';
import { styles } from './mas-translation.css.js';
import router from '../router.js';
import Store from '../store.js';
import ReactiveController from '../reactivity/reactive-controller.js';
import { PAGE_NAMES } from '../constants.js';
import { showToast, getCreateProjectErrorMessage, UserFriendlyError } from '../utils.js';
import { handleSearchInput, filterBySearchQuery } from '../common/utils/selectable-list.js';
import {
    canDuplicateTranslationProject,
    duplicateTranslationProject,
    getTranslationProjectTitles,
} from './translation-utils.js';
import './mas-translation-duplicate-dialog.js';
import { renderEditorLink, renderRowLinkOverlay } from '../common/utils/editor-link.js';
import { untrackPendingProject } from '../common/utils/project-list-utils.js';

const translationSkeletonRow = () =>
    html`<sp-table-row class="skeleton-row">
        <sp-table-cell class="title"><div class="skeleton-element skeleton-table-cell"></div></sp-table-cell>
        <sp-table-cell class="lastUpdatedBy"><div class="skeleton-element skeleton-table-cell"></div></sp-table-cell>
        <sp-table-cell class="sentOn"><div class="skeleton-element skeleton-table-cell"></div></sp-table-cell>
        <sp-table-cell class="actions"></sp-table-cell>
    </sp-table-row>`;

const TRANSLATION_COLUMNS = [
    { key: 'title', label: 'Translation Project' },
    { key: 'status', label: 'Status' },
    { key: 'lastUpdatedBy', label: 'Last updated by' },
    { key: 'sentOn', label: 'Sent on' },
    { key: 'actions', label: 'Actions', align: 'right' },
];

class MasTranslation extends LitElement {
    static styles = [...styles, columnResizeStyles(TRANSLATION_COLUMNS, { match: 'index' })];

    columnResize = new ColumnResizeController(this);

    static properties = {
        isDialogOpen: { type: Boolean, state: true },
        confirmDialogConfig: { type: Object, state: true },
        columns: { type: Set, state: true },
        searchQuery: { type: String, state: true },
        duplicateDialogOpen: { type: Boolean, state: true },
        duplicating: { type: Boolean, state: true },
    };

    #duplicateProposedTitle = '';
    #duplicateExistingTitles = [];
    #duplicateProject = null;

    constructor() {
        super();
        this.reactiveController = new ReactiveController(this, [
            Store.translationProjects?.list?.data,
            Store.translationProjects?.list?.loading,
        ]);
        this.isDialogOpen = false;
        this.confirmDialogConfig = null;
        this.searchQuery = '';
        this.duplicateDialogOpen = false;
        this.duplicating = false;
        this.columns = new Set(TRANSLATION_COLUMNS);
    }

    /** @type {MasRepository} */
    get repository() {
        return document.querySelector('mas-repository');
    }

    get #allTranslationProjectsData() {
        return Store.translationProjects?.list?.data?.get() || [];
    }

    get translationProjectsData() {
        return filterBySearchQuery(
            this.#allTranslationProjectsData,
            this.searchQuery?.trim(),
            (translationProject) => translationProject.get().title || '',
        );
    }

    handleSearch(e) {
        this.searchQuery = handleSearchInput(e);
    }

    get confirmDialog() {
        if (!this.confirmDialogConfig) return nothing;
        const { title, message, onConfirm, onCancel, confirmText, cancelText, variant } = this.confirmDialogConfig;
        return html`
            <div class="confirm-dialog-overlay">
                <sp-dialog-wrapper
                    open
                    underlay
                    id="promotion-delete-confirm-dialog"
                    .headline=${title}
                    .variant=${variant || 'negative'}
                    .confirmLabel=${confirmText}
                    .cancelLabel=${cancelText}
                    @confirm=${() => {
                        this.confirmDialogConfig = null;
                        this.isDialogOpen = false;
                        onConfirm && onConfirm();
                    }}
                    @cancel=${() => {
                        this.confirmDialogConfig = null;
                        this.isDialogOpen = false;
                        onCancel && onCancel();
                    }}
                >
                    <div>${message}</div>
                </sp-dialog-wrapper>
            </div>
        `;
    }

    get translationProjectsTableHead() {
        return html`<sp-table-head>
            ${[...this.columns].map(
                ({ key, label, align }) => html`
                    <sp-table-head-cell
                        class="${key}${align === 'right' ? ' align-right' : ''}"
                        .sortable=${key === 'sentOn'}
                        sort-direction="asc"
                        sort-key="sentOn"
                        @sorted=${this.#sortBySentOn}
                    >
                        ${label} ${this.columnResize.handle(key, label)}
                    </sp-table-head-cell>
                `,
            )}
        </sp-table-head>`;
    }

    get translationsProjectsContent() {
        const isLoading = Store.translationProjects?.list?.loading?.get();
        if (
            isLoading &&
            !this.#allTranslationProjectsData.length &&
            Store.translationProjects.list.data.getMeta('surfaceSwitch')
        ) {
            return html` <sp-table
                emphasized
                .scroller=${true}
                class="item-table"
                style=${styleMap(this.columnResize.tableStyle())}
                data-resized-columns=${ifDefined(this.columnResize.resizedColumns)}
            >
                ${this.translationProjectsTableHead}
                <sp-table-body>
                    <div
                        class="surface-loading"
                        style=${styleMap({
                            display: 'flex',
                            justifyContent: 'center',
                            alignItems: 'center',
                            padding: '48px 0',
                        })}
                    >
                        <sp-progress-circle label="Loading translation projects" indeterminate size="l"></sp-progress-circle>
                    </div>
                </sp-table-body>
            </sp-table>`;
        }
        if (isLoading && !this.translationProjectsData.length) {
            return html` <sp-table
                emphasized
                .scroller=${true}
                class="item-table"
                style=${styleMap(this.columnResize.tableStyle())}
                data-resized-columns=${ifDefined(this.columnResize.resizedColumns)}
            >
                ${this.translationProjectsTableHead}
                <sp-table-body> ${Array.from({ length: 5 }, translationSkeletonRow)} </sp-table-body>
            </sp-table>`;
        }
        if (this.translationProjectsData.length) {
            return html` <sp-table
                emphasized
                .scroller=${true}
                class="item-table"
                style=${styleMap(this.columnResize.tableStyle())}
                data-resized-columns=${ifDefined(this.columnResize.resizedColumns)}
            >
                ${this.translationProjectsTableHead}
                <sp-table-body>
                    ${repeat(
                        this.translationProjectsData,
                        (translationProject) => translationProject.get().id,
                        (translationProject) => html`
                            <sp-table-row
                                @dblclick=${() => this.#goToEditorExistingProject(translationProject)}
                                value=${translationProject.get().path}
                                data-id=${translationProject.get().id}
                            >
                                ${renderRowLinkOverlay(translationProject.get(), { page: PAGE_NAMES.TRANSLATION_EDITOR })}
                                <sp-table-cell class="title">
                                    <overlay-trigger triggered-by="hover">
                                        <div slot="trigger" class="title-clamp">
                                            ${renderEditorLink(translationProject.get(), translationProject.get().title, {
                                                page: PAGE_NAMES.TRANSLATION_EDITOR,
                                            })}
                                        </div>
                                        <sp-tooltip slot="hover-content" placement="bottom"
                                            >${translationProject.get().title}</sp-tooltip
                                        >
                                    </overlay-trigger>
                                </sp-table-cell>
                                <sp-table-cell>${this.#formatProjectStatus(translationProject)}</sp-table-cell>
                                <sp-table-cell>${translationProject.get().modified.fullName}</sp-table-cell>
                                <sp-table-cell>${this.#formatSubmissionDate(translationProject)}</sp-table-cell>
                                <sp-table-cell class="action-cell">
                                    <sp-action-menu size="m">
                                        ${html`
                                            <sp-menu-item @click=${() => this.#goToEditorExistingProject(translationProject)}>
                                                <sp-icon-edit slot="icon"></sp-icon-edit>
                                                Edit
                                            </sp-menu-item>
                                            <sp-menu-item
                                                ?disabled=${this.duplicating ||
                                                !canDuplicateTranslationProject(
                                                    translationProject.get().getFieldValue('status'),
                                                )}
                                                @click=${() =>
                                                    this.#handleDuplicateTranslationProjectFromList(translationProject)}
                                            >
                                                <sp-icon-duplicate slot="icon"></sp-icon-duplicate>
                                                Duplicate
                                            </sp-menu-item>
                                            <sp-menu-item disabled>
                                                <sp-icon-archive slot="icon"></sp-icon-archive>
                                                Archive
                                            </sp-menu-item>
                                            <sp-menu-item @click=${() => this.#deleteTranslationProject(translationProject)}>
                                                <sp-icon-delete slot="icon"></sp-icon-delete>
                                                Delete
                                            </sp-menu-item>
                                            <sp-menu-item disabled>
                                                <sp-icon-cancel slot="icon"></sp-icon-cancel>
                                                Cancel
                                            </sp-menu-item>
                                        `}
                                    </sp-action-menu>
                                </sp-table-cell>
                            </sp-table-row>
                        `,
                    )}
                </sp-table-body>
            </sp-table>`;
        } else {
            return html`<div class="translation-empty-state">No translation projects found.</div>`;
        }
    }

    async connectedCallback() {
        super.connectedCallback();

        const currentPage = Store.page.get();
        if (currentPage !== PAGE_NAMES.TRANSLATIONS) {
            router.navigateToPage(PAGE_NAMES.TRANSLATIONS)();
        }

        const masRepository = this.repository;
        if (!masRepository) {
            this.error = 'Repository component not found';
            return;
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
    }

    async #showDialog(title, message, options = {}) {
        if (this.isDialogOpen) return false;

        this.isDialogOpen = true;
        const { confirmText = 'OK', cancelText = 'Cancel', variant = 'primary' } = options;

        return new Promise((resolve) => {
            this.confirmDialogConfig = {
                title,
                message,
                confirmText,
                cancelText,
                variant,
                onConfirm: () => {
                    resolve(true);
                },
                onCancel: () => {
                    resolve(false);
                },
            };
        });
    }

    #goToEditorNewProject() {
        Store.translationProjects.inEdit.set(null);
        Store.translationProjects.translationProjectId.set('');
        Store.translationProjects.selectedCards.set([]);
        Store.translationProjects.selectedCollections.set([]);
        Store.translationProjects.selectedPlaceholders.set([]);
        Store.translationProjects.targetLocales.set([]);
        Store.translationProjects.showSelected.set(false);
        router.navigateToPage(PAGE_NAMES.TRANSLATION_EDITOR)();
    }

    #goToEditorExistingProject(translationProject) {
        Store.translationProjects.inEdit.set(translationProject);
        Store.translationProjects.translationProjectId.set(translationProject.get().id);
        router.navigateToPage(PAGE_NAMES.TRANSLATION_EDITOR)();
    }

    async #deleteTranslationProject(translationProject) {
        if (this.isDialogOpen) return;
        const confirmed = await this.#showDialog(
            'Delete Translation Project',
            `Are you sure you want to delete the translation project "${translationProject.get().title}"? This action cannot be undone.`,
            {
                confirmText: 'Delete',
                cancelText: 'Cancel',
                variant: 'confirmation',
            },
        );
        if (!confirmed) return;
        try {
            Store.translationProjects.list.loading.set(true);
            showToast('Deleting translation project...');
            await this.repository.deleteFragment(translationProject, { startToast: false, endToast: false });
            untrackPendingProject(Store.translationProjects.list.data, translationProject.id);
            const updatedTranslationProjects = this.#allTranslationProjectsData.filter(
                (project) => project.get().id !== translationProject.get().id,
            );
            Store.translationProjects.list.data.set(updatedTranslationProjects);
            showToast('Translation project successfully deleted.', 'positive');
        } catch (error) {
            console.error('Error deleting translation project:', error);
            showToast('Failed to delete translation project.', 'negative');
        } finally {
            Store.translationProjects.list.loading.set(false);
        }
    }

    #formatSubmissionDate(translationProject) {
        const date = translationProject.get().getFieldValue('submissionDate');
        if (!date) return 'N/A';
        return new Date(date).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
        });
    }

    #handleDuplicateTranslationProjectFromList(translationProject) {
        if (this.duplicating) return;
        const fragment = translationProject.get();
        this.#duplicateProposedTitle = `${fragment.title}-copy`;
        this.#duplicateProject = fragment;
        this.#duplicateExistingTitles = getTranslationProjectTitles(
            this.#allTranslationProjectsData.map((project) => project.get()),
        );
        this.duplicateDialogOpen = true;
    }

    #onDuplicateConfirmed = async ({ detail: { title } }) => {
        const sourceProject = this.#duplicateProject;
        if (!sourceProject) return;
        this.duplicateDialogOpen = false;
        this.duplicating = true;
        try {
            await duplicateTranslationProject(this.repository, sourceProject, title);
            showToast('Project successfully duplicated.', 'positive');
        } catch (error) {
            console.error('Error duplicating translation project:', error);
            if (!error.alreadyToasted) {
                showToast(error instanceof UserFriendlyError ? error.message : getCreateProjectErrorMessage(error), 'negative');
            }
        } finally {
            this.duplicating = false;
        }
    };

    #formatProjectStatus(translationProject) {
        const status = translationProject.get().getFieldValue('status');
        switch (status) {
            case 'QUEUED':
                return 'Pending';
            case 'RUNNING':
                return 'Running';
            case 'ASYNC_PROCESSING':
                return 'Sent to loc';
            case 'FAILED':
                return 'Failed';
            default:
                return 'N/A';
        }
    }

    #sortBySentOn({ detail: { sortKey, sortDirection } }) {
        const translationProjects = [...this.#allTranslationProjectsData].sort((a, b) => {
            const dateA = a.get().getFieldValue('submissionDate');
            const dateB = b.get().getFieldValue('submissionDate');
            if (!dateA && !dateB) return 0;
            if (!dateA) return sortDirection === 'desc' ? 1 : -1;
            if (!dateB) return sortDirection === 'desc' ? -1 : 1;
            const timestampA = new Date(dateA).getTime();
            const timestampB = new Date(dateB).getTime();
            if (sortDirection === 'desc') return timestampB - timestampA;
            return timestampA - timestampB;
        });
        Store.translationProjects.list.data.set(translationProjects);
    }

    render() {
        return html`
            <div class="translation-container">
                <div class="translation-header">
                    <h2>Translations</h2>
                    <sp-button variant="accent" class="create-button" @click=${() => this.#goToEditorNewProject()}>
                        <sp-icon-add slot="icon"></sp-icon-add>
                        Create project
                    </sp-button>
                </div>
                <div class="translation-toolbar">
                    <sp-search
                        size="m"
                        placeholder="Search"
                        .value=${this.searchQuery}
                        @input=${this.handleSearch}
                        @change=${this.handleSearch}
                    ></sp-search>
                    <div>${this.translationProjectsData.length} result(s)</div>
                </div>
                ${this.confirmDialog}
                ${this.duplicating
                    ? html`<div class="duplicating-overlay">
                          <sp-progress-circle label="Duplicating project" indeterminate size="l"></sp-progress-circle>
                      </div>`
                    : nothing}
                <mas-translation-duplicate-dialog
                    .open=${this.duplicateDialogOpen}
                    .proposedTitle=${this.#duplicateProposedTitle}
                    .existingTitles=${this.#duplicateExistingTitles}
                    @duplicate-confirmed=${this.#onDuplicateConfirmed}
                    @duplicate-cancelled=${() => {
                        this.duplicateDialogOpen = false;
                    }}
                ></mas-translation-duplicate-dialog>
                <div class="translation-content">${this.translationsProjectsContent}</div>
            </div>
        `;
    }
}

customElements.define('mas-translation', MasTranslation);
