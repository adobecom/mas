import { normalizeVariantName, VARIANT_NAMES } from '../editors/variant-picker.js';
import { hasUnsupportedProIcon, parseProWhatsIncluded, serializeProWhatsIncluded } from './pro-whats-included.js';

/**
 * One item list shared by every template that has What's included:
 * `{ title, divider, items: [{ type: 'icon' | 'logo', icon, text, link, bullets: [] }] }`.
 *
 * - List format (`merch-whats-included`): `contentBullets` rows are icon items, `content` rows are logo items.
 * - Pro format (sections): each section is an icon item, its heading is `text` and its rows are `bullets`.
 */

const LIST_SUPPORT = { format: 'list', iconItems: true, logoItems: true, bullets: false, title: true };
const MINI_COMPARE_CHART_SUPPORT = { format: 'list', iconItems: false, logoItems: true, bullets: false, title: false };
const PRO_SUPPORT = { format: 'pro', iconItems: true, logoItems: false, bullets: true, title: true };

/** What each template supports; it decides the saved format and which What's included fields the editor shows. */
export const WHATS_INCLUDED_SUPPORT = {
    [VARIANT_NAMES.PLANS]: LIST_SUPPORT,
    [VARIANT_NAMES.PLANS_V2]: LIST_SUPPORT,
    [VARIANT_NAMES.PRODUCT]: LIST_SUPPORT,
    [VARIANT_NAMES.FRIES]: LIST_SUPPORT,
    [VARIANT_NAMES.HEADLESS]: LIST_SUPPORT,
    [VARIANT_NAMES.MINI_COMPARE_CHART]: MINI_COMPARE_CHART_SUPPORT,
    [VARIANT_NAMES.PRO]: PRO_SUPPORT,
};

const REMOVED_NONE = { bullets: 0, title: false, iconItems: 0, logoItems: 0 };

const parseHtml = (html) => new DOMParser().parseFromString(html || '', 'text/html');

/**
 * Returns what a template supports, or `null` for a template without What's included.
 * @param {string} variant
 */
export function getWhatsIncludedSupport(variant) {
    return WHATS_INCLUDED_SUPPORT[normalizeVariantName(variant)] ?? null;
}

/**
 * Like getWhatsIncludedSupport, but templates the editor does not know keep the List behavior they always had.
 * @param {string} variant
 */
export function resolveWhatsIncludedSupport(variant) {
    return getWhatsIncludedSupport(variant) ?? LIST_SUPPORT;
}

/**
 * Detects how What's included markup is stored.
 * @param {string} html
 * @returns {'empty' | 'list' | 'pro' | 'unknown'}
 */
export function detectWhatsIncludedFormat(html) {
    if (!html?.trim()) return 'empty';
    const doc = parseHtml(html);
    if (doc.querySelector('div.section, p.whats-included-label')) return 'pro';
    if (doc.querySelector('merch-whats-included')) return 'list';
    return 'unknown';
}

/**
 * Reads one `merch-mnemonic-list` row as `{ icon, alt, link }`.
 * Mini compare chart keeps rich descriptions as `<p>` markup, the other List templates keep plain text.
 */
export function getListRowProps(el, fallback, isMiniChart) {
    const descParent = el.querySelector('[slot="description"]');
    const desc = descParent?.querySelector(':scope > span') ?? descParent ?? undefined;
    const descHtml = desc?.innerHTML?.trim() ?? '';
    const altWrapped = descHtml ? `<p>${descHtml}</p>` : '';
    const textAlt = desc?.textContent?.trim() ?? '';
    const alt = isMiniChart ? altWrapped : textAlt;

    const iconEl = el.querySelector('merch-icon');
    if (iconEl) {
        const link = el.querySelector('[slot="icon"] a')?.getAttribute('href') || '';
        return { icon: iconEl.getAttribute('src') || '', alt, link };
    }
    const spIcon = el.querySelector('.sp-icon');
    if (spIcon && fallback) return { icon: spIcon.tagName.toLowerCase(), alt, link: '' };
    const link = el.querySelector('[slot="icon"] a')?.getAttribute('href') || '';
    return { icon: '', alt, link };
}

function listBulletRowProps(listEl, isMiniChart) {
    const props = getListRowProps(listEl, false, isMiniChart);
    if (props.icon) return props;
    const icon = listEl.querySelector('.sp-icon')?.tagName.toLowerCase() || '';
    const desc = listEl.querySelector('[slot="description"] > span');
    const text = listEl.querySelector('[slot="description"]')?.textContent || '';
    if (desc?.innerHTML == text) return { icon, alt: text, link: '' };
    return { icon, alt: desc?.innerHTML ? `<p>${desc.innerHTML}</p>` : '', link: '' };
}

function parseListModel(html, isMiniChart) {
    const element = parseHtml(html).querySelector('merch-whats-included');
    const divider = element?.getAttribute('whats-included-divider-color')?.trim() ?? '';
    const toItem = (type, { icon, alt, link }) => ({ type, icon, text: alt, link, bullets: [] });
    const items = [];
    element?.querySelectorAll('[slot="contentBullets"] merch-mnemonic-list').forEach((listEl) => {
        items.push(toItem('icon', listBulletRowProps(listEl, isMiniChart)));
    });
    element?.querySelectorAll('[slot="content"] merch-mnemonic-list').forEach((listEl) => {
        items.push(toItem('logo', getListRowProps(listEl, true, isMiniChart)));
    });
    return {
        title: element?.querySelector('[slot="heading"]')?.textContent || '',
        divider: divider.toLowerCase() === 'default' ? '' : divider,
        items,
    };
}

function parseProModel(html) {
    const { label, bullets } = parseProWhatsIncluded(html);
    const items = bullets.map(({ icon, alt }) => {
        const [heading, ...rows] = Array.from(parseHtml(alt).querySelectorAll('p'));
        return {
            type: 'icon',
            icon,
            text: `<p>${heading?.innerHTML ?? ''}</p>`,
            link: '',
            bullets: rows.map((row) => row.innerHTML),
        };
    });
    return { title: label, divider: '', items };
}

/**
 * Parses stored markup of the given format into the shared model.
 * `readable` is false when the markup would lose content if it were saved again.
 * @param {string} html
 * @param {'list' | 'pro'} format format to parse the markup as
 * @param {{ variant?: string }} [options]
 */
export function parseWhatsIncluded(html, format, { variant } = {}) {
    const detected = detectWhatsIncludedFormat(html);
    const readable = detected !== 'unknown' && !(format === 'pro' && hasUnsupportedProIcon(html));
    const isMiniChart = normalizeVariantName(variant) === VARIANT_NAMES.MINI_COMPARE_CHART;
    const model = format === 'pro' ? parseProModel(html) : parseListModel(html, isMiniChart);
    return { model, readable };
}

function proAlt({ text, bullets }) {
    const heading = text.startsWith('<p>') ? text : Object.assign(document.createElement('p'), { textContent: text }).outerHTML;
    return `${heading}${bullets.map((row) => `<p>${row}</p>`).join('')}`;
}

/**
 * Maps the model to the `{ label, values, bullets }` rows the editor fields work with.
 * Icon items are `bullets`, logo items are `values`.
 */
export function toEditorLists(model, format) {
    const rowOf = (item) => ({ icon: item.icon, alt: format === 'pro' ? proAlt(item) : item.text, link: item.link });
    return {
        label: model.title,
        values: model.items.filter(({ type }) => type === 'logo').map(rowOf),
        bullets: model.items.filter(({ type }) => type === 'icon').map(rowOf),
    };
}

/** Inverse of toEditorLists. */
export function fromEditorLists({ label, values, bullets }, format, { divider = '' } = {}) {
    const iconItem = ({ icon, alt, link }) => {
        if (format !== 'pro') return { type: 'icon', icon, text: alt, link, bullets: [] };
        const [heading, ...rows] = Array.from(parseHtml(alt).querySelectorAll('p'));
        return {
            type: 'icon',
            icon,
            text: `<p>${heading?.innerHTML ?? ''}</p>`,
            link: '',
            bullets: rows.map((row) => row.innerHTML),
        };
    };
    const logoItem = ({ icon, alt, link }) => ({ type: 'logo', icon, text: alt, link, bullets: [] });
    return {
        title: label,
        divider,
        items: [...(bullets ?? []).map(iconItem), ...(values ?? []).map(logoItem)],
    };
}

function listRowIsEmpty(value) {
    const icon = String(value?.icon ?? '').trim();
    const link = String(value?.link ?? '').trim();
    if (icon || link) return false;

    let alt = value?.alt;
    if (alt == null || alt === '') return true;
    alt = String(alt).trim();
    if (!alt) return true;
    if (!alt.startsWith('<p>')) return false;

    const p = parseHtml(alt).querySelector('p');
    const text = p?.textContent.replace(/ /g, ' ').trim();
    if (text) return false;
    return !p?.querySelector('.icon-button');
}

/** Builds one `merch-mnemonic-list` row of a `merch-whats-included` element. */
export function createMnemonicList(value, isBullet) {
    let merchIcon;
    const list = document.createElement('merch-mnemonic-list');
    const iconSlot = document.createElement('div');
    iconSlot.setAttribute('slot', 'icon');
    if (value.icon?.startsWith('sp-icon-')) {
        const icon = document.createElement(value.icon);
        icon.setAttribute('class', 'sp-icon');
        iconSlot.append(icon);
    } else if (value.icon) {
        merchIcon = document.createElement('merch-icon');
        merchIcon.setAttribute('size', isBullet ? 'xs' : 's');
        merchIcon.setAttribute('src', value.icon);
        merchIcon.setAttribute('alt', value.alt || '');
        if (value.link) {
            const anchor = document.createElement('a');
            anchor.setAttribute('href', value.link);
            anchor.append(merchIcon);
            iconSlot.append(anchor);
        } else {
            iconSlot.append(merchIcon);
        }
    }
    const descriptionEl = document.createElement('p');
    descriptionEl.setAttribute('slot', 'description');
    const text = value.alt || '';
    const span = document.createElement('span');
    if (text.startsWith('<p>')) {
        const paragraph = parseHtml(text).querySelector('p');
        span.innerHTML = paragraph.innerHTML;
        if (merchIcon) merchIcon.setAttribute('alt', paragraph.textContent || '');
    } else {
        span.textContent = text;
    }
    descriptionEl.append(span);
    list.append(iconSlot);
    list.append(descriptionEl);
    return list;
}

/** Builds the `merch-whats-included` element, or `undefined` when there is nothing to store. */
export function createIncludedElement(label, values, bullets, dividerAttr) {
    const valueItems = (values ?? []).filter((v) => !listRowIsEmpty(v));
    const bulletItems = (bullets ?? []).filter((v) => !listRowIsEmpty(v));
    if (!label && !valueItems.length && !bulletItems.length) return undefined;

    const element = document.createElement('merch-whats-included');
    const divider = dividerAttr == null ? '' : String(dividerAttr).trim();
    if (divider && divider.toLowerCase() !== 'default') {
        element.setAttribute('whats-included-divider-color', divider);
    }
    const heading = document.createElement('div');
    heading.setAttribute('slot', 'heading');
    heading.textContent = label || '';
    element.append(heading);
    const contentBullets = document.createElement('div');
    contentBullets.setAttribute('slot', 'contentBullets');
    element.append(contentBullets);
    if (bulletItems.length) element.setAttribute('has-bullets', 'true');
    bulletItems.forEach((value) => contentBullets.append(createMnemonicList(value, true)));
    const content = document.createElement('div');
    content.setAttribute('slot', 'content');
    element.append(content);
    valueItems.forEach((value) => content.append(createMnemonicList(value)));
    return element;
}

/**
 * Serializes the model into the stored markup of `format`.
 * Returns `original` untouched when the model equals what was parsed from it, so opening and saving
 * without changes stores exactly the same content.
 * @param {object} model
 * @param {'list' | 'pro'} format
 * @param {{ variant?: string, original?: string, originalVariant?: string, richLabel?: boolean }} [options]
 */
export function serializeWhatsIncluded(model, format, { variant, original, originalVariant, richLabel = false } = {}) {
    if (original != null) {
        const parsed = parseWhatsIncluded(original, format, { variant: originalVariant ?? variant });
        if (parsed.readable && JSON.stringify(parsed.model) === JSON.stringify(model)) return original;
    }
    const { label, values, bullets } = toEditorLists(model, format);
    if (format === 'pro') {
        const plainLabel = richLabel ? label : parseHtml(label).body.textContent.trim();
        return serializeProWhatsIncluded(bullets, plainLabel, richLabel);
    }
    return createIncludedElement(label, values, bullets, model.divider)?.outerHTML || '';
}

/**
 * Converts the model from one template to another, dropping what the new template does not support.
 * Templates with the same declaration keep the model as is.
 * @returns {{ model: object, removed: { bullets: number, title: boolean, iconItems: number, logoItems: number }, unchanged: boolean }}
 */
export function convertWhatsIncluded(model, fromVariant, toVariant) {
    const from = getWhatsIncludedSupport(fromVariant);
    const to = getWhatsIncludedSupport(toVariant);
    if (!from || !to || from === to) return { model, removed: { ...REMOVED_NONE }, unchanged: true };

    const removed = { ...REMOVED_NONE };
    const items = [];
    for (const item of model.items) {
        const kind = item.type === 'icon' ? 'iconItems' : 'logoItems';
        if (!to[kind]) {
            removed[kind] += 1;
            continue;
        }
        if (!to.bullets && item.bullets.length) {
            removed.bullets += item.bullets.length;
            items.push({ ...item, bullets: [] });
            continue;
        }
        items.push(item);
    }
    removed.title = !to.title && Boolean(model.title);
    return { model: { ...model, title: to.title ? model.title : '', items }, removed, unchanged: false };
}

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * Message listing what a Template change removed, or an empty string when nothing was removed.
 * @param {{ bullets: number, title: boolean, iconItems: number, logoItems: number }} removed
 */
export function formatRemovedMessage({ bullets, title, iconItems, logoItems }) {
    const parts = [];
    if (bullets) parts.push(plural(bullets, 'bullet point'));
    if (title) parts.push('the section title');
    if (iconItems) parts.push(plural(iconItems, 'icon item'));
    if (logoItems) parts.push(plural(logoItems, 'logo item'));
    return parts.length ? `Removed when changing the Template: ${parts.join(', ')}.` : '';
}

/**
 * Tells whether stored content can't be edited with the template (unknown, lossy or in another template's format)
 * and returns its items as rows to show read-only instead.
 * @param {string} html
 * @param {string} variant
 */
export function getWhatsIncludedReadOnly(html, variant) {
    const support = resolveWhatsIncludedSupport(variant);
    const format = detectWhatsIncludedFormat(html);
    const lossy = format === 'pro' && hasUnsupportedProIcon(html);
    const readOnly = format === 'unknown' || lossy || (format !== 'empty' && format !== support.format);
    if (!readOnly) return { readOnly, items: [] };
    if (format === 'unknown') return { readOnly, items: [] };
    const { model } = parseWhatsIncluded(html, format, { variant });
    return { readOnly, items: model.items.map(({ icon, text, link }) => ({ icon, alt: text, link })) };
}
