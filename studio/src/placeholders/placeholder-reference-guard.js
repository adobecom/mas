import { findPlaceholderReferences } from './placeholder-references.js';
import { showToast } from '../utils.js';

export const PLACEHOLDER_REFERENCES_MODAL_TAG_NAME = 'mas-placeholder-references-modal';

/**
 * Runs the author-side placeholder reference check and, if needed, shows the reference modal.
 * Resolves `true` only when the user presses Proceed; `mode: 'remove'` never offers Proceed
 * when references are found, so a blocked removal always resolves `false`.
 * @param {{ aem: import('../aem/aem.js').AEM, key: string, surface: string, locale: string,
 *   mode: 'remove', excludePath?: string }} params
 * @returns {Promise<boolean>}
 */
export async function confirmPlaceholderReferences({ aem, key, mode, excludePath, surface, locale }) {
    let references;
    try {
        ({ references } = await findPlaceholderReferences(aem, { key, excludePath, surface, locale }));
    } catch (error) {
        if (error?.name === 'AbortError') return false;
        showToast('Could not check placeholder references.', 'negative');
        return false;
    }

    references.sort((a, b) => a.model.id.localeCompare(b.model.id));
    const { MasPlaceholderReferencesModal } = await import('./mas-placeholder-references-modal.js');
    const result = await MasPlaceholderReferencesModal.show(key, references, false, mode);
    return result.confirmed;
}
