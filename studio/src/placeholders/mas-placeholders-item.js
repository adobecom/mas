import { LitElement, html, nothing } from 'lit';
import { STATUS_PUBLISHED, TAG_STATUS_DRAFT } from '../constants.js';
import Store from '../store.js';
import ReactiveController from '../reactivity/reactive-controller.js';
import { MasRepository } from '../mas-repository.js';
import { removeFromIndexFragment, publishPlaceholder } from './mas-placeholders-repository.js';
import { confirmPlaceholderReferences } from './placeholder-reference-guard.js';
import { showToast, normalizeKey, extractLocaleFromPath, extractSurfaceFromPath } from '../utils.js';
import { canEditPlaceholders } from '../groups.js';
import { FragmentStore } from '../reactivity/fragment-store.js';
import { Placeholder } from '../aem/placeholder.js';
import '../rte/rte-field.js';

class MasPlaceholdersItem extends LitElement {
    static properties = {
        placeholderStore: { type: Object, reflect: false },
        editing: { type: Boolean, attribute: true },
        disabled: { type: Boolean, attribute: true },
        activeDropdown: { type: Boolean, attribute: 'active-dropdown' },
        toggleEditing: { type: Function, reflect: false },
        toggleDropdown: { type: Function, reflect: false },
        updatePending: { type: Function, reflect: false },
        onCopyStudioLinks: { type: Function, reflect: false },
    };

    createRenderRoot() {
        return this;
    }

    constructor() {
        super();
        /** @type {FragmentStore} */
        this.placeholderStore = null;
        this.editing = false;
        this.disabled = false;
        this.activeDropdown = false;
        this.toggleEditing = null;
        this.toggleDropdown = null;
        this.updatePending = null;
        this.onCopyStudioLinks = null;

        this.handleRteValueChange = this.handleRteValueChange.bind(this);
    }

    connectedCallback() {
        super.connectedCallback();
        this.reactiveController = new ReactiveController(this, [this.placeholderStore, Store.profile, Store.users]);
    }

    updated(changedProps) {
        super.updated(changedProps);
        // Needed to avoid using "unsafeHtml" in the rte-field
        if (this.editing && this.placeholder.isRichText) this.initializeRteField();
    }

    initializeRteField() {
        const rteField = this.querySelector('rte-field');
        if (!rteField) return;
        if (!rteField.initialized) {
            rteField.innerHTML = this.placeholder.getFieldValue('richTextValue');
            rteField.initialized = true;
        }
    }

    /** @type {MasRepository} */
    get repository() {
        return document.querySelector('mas-repository');
    }

    /** @type {Placeholder} */
    get placeholder() {
        // Return null if placeholderStore is not initialized
        if (!this.placeholderStore) {
            return null;
        }
        return this.placeholderStore.get();
    }

    get canEdit() {
        return canEditPlaceholders(extractSurfaceFromPath(this.placeholder.path));
    }

    checkEditingAccess() {
        if (this.canEdit) return true;
        showToast('You do not have access to edit this placeholder.', 'negative');
        return false;
    }

    // #region Handlers

    handleKeyChange(event) {
        this.placeholderStore.updateField('key', [normalizeKey(event.target.value)]);
    }

    handleValueChange(event) {
        this.placeholderStore.updateField('value', [event.target.value || '']);
    }

    handleRteValueChange(event) {
        this.placeholderStore.updateField('richTextValue', [event.target.value || '']);
    }

    async onSave(event) {
        event.stopPropagation();
        if (!this.checkEditingAccess()) return;
        this.updatePending(true);
        this.placeholderStore.updateField('tags', [TAG_STATUS_DRAFT]);
        const saved = await this.repository.saveFragment(this.placeholderStore, { refetchEtag: false });
        if (saved) this.toggleEditing(this.placeholder.key);
        this.updatePending(false);
    }

    onCancel(event) {
        this.placeholderStore.discardChanges();
        this.toggleEditing(this.placeholder.key, event);
    }

    async onDelete(event) {
        if (!this.checkEditingAccess()) return;
        this.updatePending(true);
        this.toggleDropdown(this.placeholder.key, event);
        const shouldProceed = await confirmPlaceholderReferences({
            aem: this.repository.aem,
            key: this.placeholder.key,
            surface: extractSurfaceFromPath(this.placeholder.path),
            locale: extractLocaleFromPath(this.placeholder.path),
            excludePath: this.placeholder.path,
            mode: 'remove',
        });
        if (!shouldProceed) {
            this.updatePending(false);
            return;
        }
        showToast('Deleting placeholder...');
        if (!(await removeFromIndexFragment(this.placeholder))) {
            this.updatePending(false);
            return;
        }
        try {
            await this.repository.deleteFragment(this.placeholder, {
                startToast: false,
                endToast: false,
            });
        } catch (error) {
            showToast('Failed to delete placeholder.', 'negative');
        } finally {
            this.updatePending(false);
        }
    }

    async onPublish(event) {
        if (!this.checkEditingAccess()) return;
        if (this.placeholder.status === STATUS_PUBLISHED) return;
        this.toggleDropdown(this.placeholder.key, event);
        const shouldProceed = await confirmPlaceholderReferences({
            aem: this.repository.aem,
            key: this.placeholder.key,
            surface: extractSurfaceFromPath(this.placeholder.path),
            locale: extractLocaleFromPath(this.placeholder.path),
            excludePath: this.placeholder.path,
            mode: 'publish',
        });
        if (!shouldProceed) return;
        showToast('Publishing placeholder...');
        const success = await publishPlaceholder(this.placeholder);
        if (success) {
            const updatedPlaceholder = {
                ...this.placeholder,
                status: STATUS_PUBLISHED,
            };
            this.placeholderStore.refreshFrom(updatedPlaceholder);
        }
    }

    onCopyLink(event) {
        this.toggleDropdown(this.placeholder.key, event);
        this.onCopyStudioLinks([this.placeholder.key]);
    }

    preventSelection(event) {
        event.stopPropagation();
    }

    // #endregion

    render() {
        // Guard clause: Don't render if placeholderStore is not initialized
        if (!this.placeholderStore) {
            return html``;
        }

        return html`
            <sp-table-row value=${this.placeholder.key}>
                ${this.keyCell} ${this.valueCell} ${this.statusCell}
                ${this.renderTableCell(this.placeholder.publishedBy, '', 'published-by', true)}
                ${this.renderTableCell(Store.localeOrRegion(), 'right')}
                ${this.renderTableCell(this.placeholder.updatedBy, 'right', 'updated-by', true)}
                ${this.renderTableCell(this.placeholder.updatedAt, 'right')} ${this.actionCell}
            </sp-table-row>
        `;
    }

    /**
     * Renders a table cell with optional tooltip
     * @param {string} content - Cell content
     * @returns {TemplateResult} - HTML template
     */
    renderTableCell(content = '', align = '', className = '', forceTooltip = false) {
        const needsTooltip = forceTooltip || content.length > 50;
        const value = content.length > 50 ? `${content.substring(0, 47)}...` : content;
        return html`
            <sp-table-cell class="${className} ${align === 'right' ? 'align-right' : ''}"
                >${html`<overlay-trigger placement="top"
                    ><div class="cell-content" slot="trigger">${value}</div>
                    ${needsTooltip
                        ? html`<sp-tooltip slot="hover-content" placement="top">${content}</sp-tooltip>`
                        : nothing}</overlay-trigger
                >`}
            </sp-table-cell>
        `;
    }

    get keyCell() {
        if (this.editing && this.canEdit) {
            return html`
                <sp-table-cell class="editing-cell key">
                    <div class="edit-field-container">
                        <sp-textfield
                            placeholder="Key"
                            .value=${this.placeholder.key}
                            @input=${this.handleKeyChange}
                            @click=${this.preventSelection}
                            ?disabled=${this.disabled}
                        ></sp-textfield>
                    </div>
                </sp-table-cell>
            `;
        }
        return this.renderTableCell(this.placeholder.key, '', 'key');
    }

    get valueCell() {
        if (this.editing && this.canEdit) {
            return html`
                <sp-table-cell class="editing-cell value">
                    <div class="edit-field-container">
                        ${this.placeholder.isRichText
                            ? html`
                                  <div class="rte-container">
                                      <rte-field
                                          link
                                          icon
                                          .maxLength=${500}
                                          @change=${this.handleRteValueChange}
                                          @click=${this.preventSelection}
                                      ></rte-field>
                                  </div>
                              `
                            : html`<sp-textfield
                                  placeholder="Value"
                                  .value=${this.placeholder.value ?? ''}
                                  @input=${this.handleValueChange}
                                  @click=${this.preventSelection}
                                  ?disabled=${this.disabled}
                              ></sp-textfield>`}
                    </div>
                </sp-table-cell>
            `;
        }

        if (this.placeholder.isRichText) {
            return html`
                <sp-table-cell class="value">
                    <div class="rich-text-cell" .innerHTML=${this.placeholder.value}></div>
                </sp-table-cell>
            `;
        }

        return this.renderTableCell(this.placeholder.value, '', 'value');
    }

    get statusCell() {
        return html`
            <sp-table-cell>
                <div class="status-cell">
                    <mas-fragment-status variant="${this.placeholder.statusVariant}"></mas-fragment-status>
                </div>
            </sp-table-cell>
        `;
    }

    get actionCell() {
        if (!this.canEdit) {
            return html`<sp-table-cell class="action-cell"></sp-table-cell>`;
        }
        if (this.editing) {
            return html`
                <sp-table-cell class="action-cell">
                    <div class="action-buttons">
                        <button
                            class="action-button approve-button"
                            @click=${this.onSave}
                            aria-label="Save changes"
                            ?disabled=${!this.placeholder.hasChanges || this.disabled}
                        >
                            <sp-icon-checkmark size="m"></sp-icon-checkmark>
                        </button>
                        <button
                            class="action-button reject-button"
                            @click=${this.onCancel}
                            aria-label="Cancel editing"
                            ?disabled=${this.disabled}
                        >
                            <sp-icon-close size="m"></sp-icon-close>
                        </button>
                    </div>
                </sp-table-cell>
            `;
        }

        return html`
            <sp-table-cell class="action-cell">
                <div class="action-buttons">
                    <button
                        class="action-button approve-button"
                        @click=${(event) => this.toggleEditing(this.placeholder.key, event)}
                        aria-label="Edit placeholder"
                        ?disabled=${this.disabled}
                    >
                        <sp-icon-edit size="m"></sp-icon-edit>
                    </button>
                    <div class="dropdown-menu-container">
                        <button
                            class="action-button action-menu-button"
                            @click=${(event) => this.toggleDropdown(this.placeholder.key, event)}
                            @mousedown=${this.preventSelection}
                            aria-label="More options"
                            ?disabled=${this.disabled}
                        >
                            <sp-icon-more size="m"></sp-icon-more>
                        </button>
                        ${this.activeDropdown
                            ? html`
                                  <div class="dropdown-menu">
                                      <div
                                          class="dropdown-item ${this.placeholder.status === STATUS_PUBLISHED
                                              ? 'disabled'
                                              : ''}"
                                          @click=${this.onPublish}
                                      >
                                          <sp-icon-publish size="m"></sp-icon-publish>
                                          <span>Publish</span>
                                      </div>
                                      <div class="dropdown-item" @click=${this.onCopyLink}>
                                          <sp-icon-link size="m"></sp-icon-link>
                                          <span>Copy Link</span>
                                      </div>
                                      <div class="dropdown-item" @click="${this.onDelete}">
                                          <sp-icon-delete size="m"></sp-icon-delete>
                                          <span>Delete</span>
                                      </div>
                                  </div>
                              `
                            : nothing}
                    </div>
                </div>
            </sp-table-cell>
        `;
    }
}

customElements.define('mas-placeholders-item', MasPlaceholdersItem);
