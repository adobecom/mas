import {
    SELECTOR_MAS_INLINE_PRICE,
    TRIAL_ANALYTICS_IDS,
    HEADLESS_STYLE_CTA_VARIANTS,
    MERCH_CARD_LOAD_TIMEOUT,
    TRIAL_TO_BUY_CTA_ANALYTICS_IDS,
    EVENT_TYPE_RESOLVED,
} from './constants.js';
import { primaryPrice } from './plan-type-text.js';
import {
    UptLink,
    createTag,
    getService,
    getHeadlessCtaVariant,
    hydrateHeadlessCta,
    rewriteImageUrlsForProd,
    sanitizePictureMarkup,
} from './commerce.js';
import { COUNTDOWN_COLOR_CLASSES } from './merch-countdown.js';
import { isCountdownLinkText } from './countdown.js';
import { getFragmentMapping } from './variants/variants.js';
import {
    setForegroundTimeout,
    clearForegroundTimeout,
    swapAriaLabel,
} from './utils.js';

const DEFAULT_BADGE_COLOR = '#000000';
const DEFAULT_BADGE_BACKGROUND_COLOR = '#F8D904';
const DEFAULT_BORDER_COLOR = '#EAEAEA';
const DEFAULT_TRIAL_BADGE_BORDER_COLOR = '#31A547';
const CHECKOUT_STYLE_PATTERN = /(accent|primary|secondary)(-(outline|link))?/;
export const ANALYTICS_TAG = 'mas:product_code/';
export const ANALYTICS_LINK_ATTR = 'daa-ll';
export const ANALYTICS_SECTION_ATTR = 'daa-lh';

const SPECTRUM_BUTTON_SIZES = ['XL', 'L', 'M', 'S'];
const TEXT_TRUNCATE_SUFFIX = '...';

export function appendSlot(fieldName, fields, el, mapping) {
    const config = mapping[fieldName];
    if (fields[fieldName] && config) {
        const attributes = { slot: config?.slot, ...config?.attributes };
        let content = fields[fieldName];

        // Handle maxCount if specified in the config
        if (config.maxCount && typeof content === 'string') {
            const [truncatedContent, cleanContent] = getTruncatedTextData(
                content,
                config.maxCount,
                config.withSuffix,
            );
            if (truncatedContent !== content) {
                attributes.title = cleanContent; // Add full text as title attribute for tooltip
                content = truncatedContent;
            }
        }

        const tag = createTag(config.tag, attributes, content);
        el.append(tag);
        return tag;
    }
}

// Splits `<li>` items made only of `<p>` children into one `<li>` per paragraph.
export function splitParagraphListItems(root) {
    if (!root) return;
    root.querySelectorAll('li').forEach((li) => {
        const elements = [...li.children];
        if (!elements.length || elements.some((child) => child.tagName !== 'P'))
            return;
        const hasText = [...li.childNodes].some(
            (node) =>
                node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
        );
        if (hasText) return;
        const items = elements.map((p) => {
            const item = document.createElement('li');
            [...li.attributes].forEach(({ name, value }) =>
                item.setAttribute(name, value),
            );
            item.append(...p.childNodes);
            return item;
        });
        li.replaceWith(...items);
    });
}

export function processMnemonics(fields, merchCard, mnemonicsConfig) {
    // Filter out empty string sentinel values (indicates explicitly cleared)
    const icons = (fields.mnemonicIcon || []).filter((icon) => icon);

    const mnemonics = icons.map((icon, index) => ({
        icon,
        alt: fields.mnemonicAlt?.[index] ?? '',
        link: fields.mnemonicLink?.[index] ?? '',
    }));

    mnemonics?.forEach(({ icon: src, alt, link: href }) => {
        if (href && !/^https?:/.test(href)) {
            try {
                href = new URL(`https://${href}`).href.toString();
            } catch (e) {
                /* c8 ignore next 2 */
                href = '#';
            }
        }

        const attrs = {
            slot: 'icons',
            src,
            loading: merchCard.loading,
            size: mnemonicsConfig?.size ?? 'l',
        };
        if (alt) attrs.alt = alt;
        if (href) attrs.href = href;
        const merchIcon = createTag('merch-icon', attrs);
        merchCard.append(merchIcon);
    });

    const slotIcons = merchCard.shadowRoot.querySelector('slot[name="icons"]');
    if (slotIcons) {
        slotIcons.style.display = mnemonics?.length ? null : 'none';
    }
}

function isMerchBadgeContentEmpty(badgeHtml) {
    const el = new DOMParser()
        .parseFromString(badgeHtml, 'text/html')
        .querySelector('merch-badge');
    if (!el) return true;
    if (el.querySelector('span[is="inline-price"]')) return false;
    return !el.textContent?.trim();
}

export function processBadge(fields, merchCard, mapping) {
    if (mapping.badge?.slot) {
        const shouldRenderBadge = fields.badge?.length;
        if (shouldRenderBadge && !fields.badge?.startsWith('<merch-badge')) {
            let badgeDefaultBgColor = DEFAULT_BADGE_BACKGROUND_COLOR;
            let setBorderColorForBadge = false;

            if (mapping.allowedBadgeColors?.includes(mapping.badge?.default)) {
                badgeDefaultBgColor = mapping.badge?.default;
                if (!fields.borderColor) {
                    setBorderColorForBadge = true;
                }
            }

            const bgColorToUse =
                fields.badgeBackgroundColor || badgeDefaultBgColor;
            let borderColorToUse = fields.borderColor || '';
            if (setBorderColorForBadge) {
                borderColorToUse = mapping.badge?.default;
                fields.borderColor = mapping.badge?.default;
            }

            fields.badge = `<merch-badge variant="${fields.variant}" background-color="${bgColorToUse}" border-color="${borderColorToUse}">${fields.badge}</merch-badge>`;
        }
        if (
            fields.badge?.startsWith('<merch-badge') &&
            isMerchBadgeContentEmpty(fields.badge)
        ) {
            fields.badge = '';
        }
        appendSlot('badge', fields, merchCard, mapping);
        // Pro's black frame CSS keys off the border-color attribute.
        if (mapping.badge.keepBorderColorAttribute) {
            merchCard.setAttribute(
                'border-color',
                fields.borderColor || DEFAULT_BORDER_COLOR,
            );
        }
    } else {
        if (fields.badge) {
            merchCard.setAttribute('badge-text', fields.badge);

            // Only set badge-color if not disabled
            if (!mapping.disabledAttributes?.includes('badgeColor')) {
                merchCard.setAttribute(
                    'badge-color',
                    fields.badgeColor || DEFAULT_BADGE_COLOR,
                );
            }

            // Only set badge-background-color if not disabled
            if (!mapping.disabledAttributes?.includes('badgeBackgroundColor')) {
                merchCard.setAttribute(
                    'badge-background-color',
                    fields.badgeBackgroundColor ||
                        DEFAULT_BADGE_BACKGROUND_COLOR,
                );
            }

            merchCard.setAttribute(
                'border-color',
                fields.borderColor ||
                    fields.badgeBackgroundColor ||
                    DEFAULT_BADGE_BACKGROUND_COLOR,
            );
        } else {
            merchCard.setAttribute(
                'border-color',
                fields.borderColor || DEFAULT_BORDER_COLOR,
            );
        }
    }
}

export function processTrialBadge(fields, merchCard, mapping) {
    if (mapping.trialBadge && fields.trialBadge) {
        if (!fields.trialBadge.startsWith('<merch-badge')) {
            // Only use trialBadgeBorderColor if not disabled
            const borderColorToUse =
                (!mapping.disabledAttributes?.includes(
                    'trialBadgeBorderColor',
                ) &&
                    fields.trialBadgeBorderColor) ||
                DEFAULT_TRIAL_BADGE_BORDER_COLOR;
            fields.trialBadge = `<merch-badge variant="${fields.variant}" border-color="${borderColorToUse}">${fields.trialBadge}</merch-badge>`;
        }
        appendSlot('trialBadge', fields, merchCard, mapping);
    }
}

export function processSize(fields, merchCard, sizeConfig) {
    if (sizeConfig?.includes(fields.size)) {
        merchCard.setAttribute('size', fields.size);
    }
}

export function processCardName(fields, merchCard) {
    if (fields.cardName) {
        merchCard.setAttribute('name', fields.cardName);
    }
}

export function processTitle(fields, merchCard, titleConfig) {
    if (fields.cardTitle) {
        fields.cardTitle = processMnemonicElements(fields.cardTitle);
    }
    appendSlot('cardTitle', fields, merchCard, { cardTitle: titleConfig });
}

export function processSubtitle(fields, merchCard, mapping) {
    appendSlot('subtitle', fields, merchCard, mapping);
}

export function processBackgroundColor(
    fields,
    merchCard,
    allowedColors,
    backgroundColorConfig,
) {
    if (
        !fields.backgroundColor ||
        fields.backgroundColor.toLowerCase() === 'default'
    ) {
        merchCard.style.removeProperty('--merch-card-custom-background-color');
        merchCard.removeAttribute('background-color');
        return;
    }

    if (allowedColors?.[fields.backgroundColor]) {
        merchCard.style.setProperty(
            '--merch-card-custom-background-color',
            `var(${allowedColors[fields.backgroundColor]})`,
        );
        merchCard.setAttribute('background-color', fields.backgroundColor);
    } else if (backgroundColorConfig?.attribute && fields.backgroundColor) {
        merchCard.setAttribute(
            backgroundColorConfig.attribute,
            fields.backgroundColor,
        );
        merchCard.style.removeProperty('--merch-card-custom-background-color');
    }
}

export function processBorderColor(fields, merchCard, variantMapping) {
    const borderColorConfig = variantMapping?.borderColor;
    const customBorderColor = '--consonant-merch-card-border-color';

    if (fields.borderColor?.toLowerCase() === 'transparent') {
        merchCard.style.setProperty(customBorderColor, 'transparent');
    } else if (fields.borderColor && borderColorConfig) {
        // Check if it's a gradient using specialValues or pattern matching
        const specialValue =
            borderColorConfig?.specialValues?.[fields.borderColor];
        const isGradient =
            specialValue?.includes('gradient') ||
            /-gradient/.test(fields.borderColor);
        // Check if it's a spectrum color that needs attribute-based styling
        const isSpectrumColor = /^spectrum-.*-(plans|special-offers)$/.test(
            fields.borderColor,
        );

        if (isGradient) {
            // For gradients, set both attributes needed for CSS selectors
            merchCard.setAttribute('gradient-border', 'true');

            // Find the key name for this gradient value
            let borderColorKey = fields.borderColor;
            if (borderColorConfig?.specialValues) {
                // Reverse lookup: find which key maps to this value
                for (const [key, value] of Object.entries(
                    borderColorConfig.specialValues,
                )) {
                    if (value === fields.borderColor) {
                        borderColorKey = key;
                        break;
                    }
                }
            }

            merchCard.setAttribute('border-color', borderColorKey);
            merchCard.style.removeProperty(customBorderColor);
        } else if (isSpectrumColor) {
            // For spectrum colors (like spectrum-red-700-plans), set both attribute and CSS variable
            // Attribute enables CSS selectors like :host([border-color='spectrum-red-700-plans']) for drop-shadow
            // CSS variable is still needed for border color rendering
            merchCard.setAttribute('border-color', fields.borderColor);
            merchCard.style.setProperty(
                customBorderColor,
                `var(--${fields.borderColor})`,
            );
        } else {
            // For regular colors, use CSS variable
            merchCard.style.setProperty(
                customBorderColor,
                `var(--${fields.borderColor})`,
            );
        }
    } else {
        merchCard.style.removeProperty(customBorderColor);
    }
}

const DEFAULT_FIELD_SENTINELS = new Set(['', 'default']);

export function processWhatsIncludedDividerColor(
    fields,
    merchCard,
    variantMapping,
) {
    const config = variantMapping?.whatsIncludedDividerColor;
    const customVar = '--consonant-merch-card-whats-included-divider-color';

    if (!config) return;

    const wi =
        merchCard.querySelector('[slot="footer-rows"] merch-whats-included') ??
        merchCard.querySelector('merch-whats-included');
    const fromMarkup = wi?.getAttribute('whats-included-divider-color')?.trim();
    const fromField =
        fields.whatsIncludedDividerColor != null
            ? String(fields.whatsIncludedDividerColor).trim()
            : '';
    const raw = fromMarkup || fromField;

    if (
        raw == null ||
        DEFAULT_FIELD_SENTINELS.has(String(raw).trim().toLowerCase())
    ) {
        merchCard.removeAttribute('whats-included-divider-color');
        merchCard.style.removeProperty(customVar);
        return;
    }

    const value = String(raw).trim();

    if (value.toLowerCase() === 'transparent') {
        merchCard.removeAttribute('whats-included-divider-color');
        merchCard.style.setProperty(customVar, 'transparent');
        return;
    }

    const specialValue = config.specialValues?.[value];
    const isGradient =
        specialValue?.includes('gradient') ||
        /-gradient/.test(value) ||
        /^gradient-/.test(value);
    const isSpectrumColor = /^spectrum-.*-(plans|special-offers)$/.test(value);

    if (isGradient) {
        let dividerColorKey = value;
        if (config.specialValues) {
            for (const [key, v] of Object.entries(config.specialValues)) {
                if (v === value) {
                    dividerColorKey = key;
                    break;
                }
            }
        }
        merchCard.setAttribute('whats-included-divider-color', dividerColorKey);
        merchCard.style.removeProperty(customVar);
    } else if (isSpectrumColor) {
        merchCard.setAttribute('whats-included-divider-color', value);
        merchCard.style.setProperty(customVar, `var(--${value})`);
    } else {
        merchCard.removeAttribute('whats-included-divider-color');
        merchCard.style.setProperty(customVar, `var(--${value})`);
    }
}

export function processBackgroundImage(
    fields,
    merchCard,
    backgroundImageConfig,
) {
    if (fields.backgroundImage) {
        const imgAttributes = {
            loading: merchCard.loading ?? 'lazy',
            src: fields.backgroundImage,
        };
        if (fields.backgroundImageAltText) {
            imgAttributes.alt = fields.backgroundImageAltText;
        } else {
            imgAttributes.role = 'none';
        }
        if (!backgroundImageConfig) return;
        if (backgroundImageConfig?.attribute) {
            merchCard.setAttribute(
                backgroundImageConfig.attribute,
                fields.backgroundImage,
            );
            return;
        }
        merchCard.append(
            createTag(
                backgroundImageConfig.tag,
                { slot: backgroundImageConfig.slot },
                createTag('img', imgAttributes),
            ),
        );
    }
}

export function processImage(fields, merchCard, mapping) {
    if (!mapping.image?.slot) return;
    if (fields.image) {
        fields.image = rewriteImageUrlsForProd(
            sanitizePictureMarkup(fields.image),
        );
    }
    appendSlot('image', fields, merchCard, mapping);
}

export function processBackgrounds(fields, merchCard, mapping) {
    if (!mapping.backgrounds?.slot) return;
    if (fields.backgrounds) {
        fields.backgrounds = rewriteImageUrlsForProd(
            sanitizePictureMarkup(fields.backgrounds),
        );
    }
    appendSlot('backgrounds', fields, merchCard, mapping);
}

/**
 * Process mnemonic elements in HTML content
 * Ensures mas-mnemonic elements have proper structure
 */
function processMnemonicElements(htmlContent) {
    if (!htmlContent || typeof htmlContent !== 'string') return htmlContent;

    // This function ensures mas-mnemonic elements are properly formed
    // The actual parsing happens when the HTML is added to the DOM
    // and the mas-mnemonic web component initializes

    // Import mas-mnemonic to ensure it's loaded when mnemonics are used
    if (htmlContent.includes('<mas-mnemonic')) {
        import('./mas-mnemonic.js').catch(console.error);
    }

    return htmlContent;
}

export function processPrices(fields, merchCard, mapping) {
    if (fields.prices) {
        fields.prices = processMnemonicElements(fields.prices);
    }
    const container = appendSlot('prices', fields, merchCard, mapping);
    if (!merchCard.settings?.displayCancellationPolicy || !container) return;
    const price = primaryPrice(
        [...container.querySelectorAll(SELECTOR_MAS_INLINE_PRICE)].filter(
            (element) =>
                [undefined, 'price', 'optical', 'annual'].includes(
                    element.dataset.template,
                ),
        ),
    );
    if (!price) return;
    const removeCopy = (parent) => {
        for (const node of [...parent.childNodes]) {
            if (node.nodeType === Node.ELEMENT_NODE) {
                if (node.matches(SELECTOR_MAS_INLINE_PRICE)) continue;
                if (node.querySelector(SELECTOR_MAS_INLINE_PRICE)) {
                    removeCopy(node);
                    continue;
                }
            }
            node.remove();
        }
    };
    const policy = price.cloneNode(false);
    policy.removeAttribute('id');
    Object.assign(policy.dataset, {
        template: 'legal',
        displayCancellationPolicy: 'true',
    });
    if (mapping.cancellationPolicy?.slot && mapping.planType) {
        policy.dataset.displayPlanType = String(
            merchCard.settings?.displayPlanType ?? true,
        );
    } else if (!mapping.cancellationPolicy?.slot) {
        Object.assign(policy.dataset, {
            displayPlanType: 'false',
            displayPerUnit: 'false',
            displayTax: 'false',
        });
    }
    policy.addEventListener(EVENT_TYPE_RESOLVED, () => {
        if (
            container.parentNode !== merchCard ||
            !policy
                .querySelector('.price-cancellation-policy')
                ?.textContent.trim()
        )
            return;
        removeCopy(container);
        const shortDescriptionSlot = mapping.shortDescription?.slot;
        if (shortDescriptionSlot) {
            merchCard
                .querySelector(`[slot="${shortDescriptionSlot}"]`)
                ?.remove();
        }
        merchCard.removeAttribute('action-menu');
    });
    if (mapping.cancellationPolicy?.slot) {
        policy.slot = mapping.cancellationPolicy.slot;
        merchCard.append(policy);
    } else {
        container.append(policy);
    }
    return policy;
}

/**
 * Flattens `fields.features` from MAS IO / author payloads into HTML strings.
 * Handles strings, arrays, `{ value }` / `{ value: string[] }`, and richtext
 * `{ content }` / `{ html }` wrappers.
 */
function coerceMultivalueFeatureField(raw) {
    if (raw == null || raw === '') return [];
    if (typeof raw === 'string') return raw.trim() ? [raw] : [];
    if (Array.isArray(raw)) return raw.flatMap(coerceMultivalueFeatureField);
    if (typeof raw === 'object') {
        if (typeof raw.value === 'string') {
            return raw.value.trim() ? [raw.value] : [];
        }
        if (Array.isArray(raw.value)) {
            return raw.value.flatMap(coerceMultivalueFeatureField);
        }
        if (typeof raw.content === 'string') {
            return raw.content.trim() ? [raw.content] : [];
        }
        if (typeof raw.html === 'string') {
            return raw.html.trim() ? [raw.html] : [];
        }
    }
    return [];
}

export function processFeatures(fields, merchCard, mapping) {
    const values = coerceMultivalueFeatureField(fields.features).filter(
        (html) => html.trim(),
    );
    if (!values.length) return;
    const container = createTag('div', {
        slot: mapping?.features?.slot ?? 'features',
        hidden: '',
        'data-compare-chart-features': '',
    });
    values.forEach((value) => {
        let doc;
        try {
            doc = new DOMParser().parseFromString(value, 'text/html');
        } catch {
            return;
        }
        const p = doc.body.querySelector('p[name]');
        if (p) {
            container.append(p);
            return;
        }
        container.insertAdjacentHTML('beforeend', value);
    });
    if (container.children.length) merchCard.append(container);
    processFeaturesLinks(merchCard, mapping);
}

function transformLinkToButton(
    linkElement,
    merchCard,
    aemFragmentMapping,
    isCtaField = false,
) {
    const isCheckoutLink =
        linkElement.hasAttribute('data-wcs-osi') &&
        Boolean(linkElement.getAttribute('data-wcs-osi'));
    const originalClassName = linkElement.className || '';
    const isHeadlessCta =
        isCtaField && HEADLESS_STYLE_CTA_VARIANTS.includes(merchCard.variant);
    if (isHeadlessCta) {
        const variant = getHeadlessCtaVariant(linkElement);
        const button = hydrateHeadlessCta(linkElement);
        const label = createTag('span', {
            class: 'headless-cta-variant-label',
        });
        label.textContent = variant.endsWith('-link')
            ? 'Link'
            : variant.startsWith('accent') || variant.startsWith('primary')
              ? 'Primary'
              : 'Secondary';
        const item = createTag('span', { class: 'headless-cta-item' });
        item.append(button, label);
        item.source = button;
        return item;
    }
    const checkoutLinkStyle = originalClassName
        ? (CHECKOUT_STYLE_PATTERN.exec(originalClassName)?.[0] ?? 'accent')
        : 'accent';
    const isAccent = checkoutLinkStyle.includes('accent');
    const isPrimary = checkoutLinkStyle.includes('primary');
    const isSecondary = checkoutLinkStyle.includes('secondary');
    const isOutline = checkoutLinkStyle.includes('-outline');
    const isLinkStyle = checkoutLinkStyle.includes('-link');

    linkElement.classList.remove('accent', 'primary', 'secondary');

    let newButtonElement;

    if (merchCard.consonant) {
        newButtonElement = createConsonantButton(
            linkElement,
            isAccent,
            isCheckoutLink,
            isLinkStyle,
            isPrimary,
            isSecondary,
            aemFragmentMapping?.ctas?.size,
        );
    } else if (isLinkStyle) {
        newButtonElement = linkElement;
    } else {
        let variant;
        if (isAccent) {
            variant = 'accent';
        } else if (isPrimary) {
            variant = 'primary';
        } else if (isSecondary) {
            variant = 'secondary';
        }

        newButtonElement =
            merchCard.spectrum === 'swc'
                ? createSpectrumSwcButton(
                      linkElement,
                      aemFragmentMapping,
                      isOutline,
                      variant,
                      isCheckoutLink,
                  )
                : createSpectrumCssButton(
                      linkElement,
                      aemFragmentMapping,
                      isOutline,
                      variant,
                      isCheckoutLink,
                  );
    }

    return newButtonElement;
}

function processDescriptionLinks(merchCard, aemFragmentMapping) {
    const { slot } = aemFragmentMapping?.description;
    processLinks(merchCard, aemFragmentMapping, slot);
}

function processFeaturesLinks(merchCard, aemFragmentMapping) {
    const slot = aemFragmentMapping?.features?.slot;
    if (!slot) return;
    processLinks(merchCard, aemFragmentMapping, slot);
}

function processLinks(merchCard, aemFragmentMapping, slot) {
    const links = merchCard.querySelectorAll(
        `[slot="${slot}"] a[data-wcs-osi]`,
    );
    if (!links.length) return;
    links.forEach((link) => {
        const checkoutLink = transformLinkToButton(
            link,
            merchCard,
            aemFragmentMapping,
        );
        link.replaceWith(checkoutLink);
    });
}

export function processDescription(fields, merchCard, mapping, settings) {
    if (fields.description) {
        fields.description = processMnemonicElements(fields.description);
    }
    if (fields.promoText) {
        fields.promoText = processMnemonicElements(fields.promoText);
    }
    if (fields.shortDescription) {
        fields.shortDescription = processMnemonicElements(
            fields.shortDescription,
        );
    }

    appendSlot('promoText', fields, merchCard, mapping);
    appendSlot('description', fields, merchCard, mapping);
    appendSlot('shortDescription', fields, merchCard, mapping);

    if (fields.shortDescription) {
        merchCard.setAttribute('action-menu', 'true');
        if (!fields.actionMenuLabel) {
            merchCard.setAttribute('action-menu-label', 'More options');
        }
    }

    processDescriptionLinks(merchCard, mapping);
    appendSlot('callout', fields, merchCard, mapping);
    processQuantitySelect(fields, merchCard, mapping, settings);
    splitParagraphListItems(
        appendSlot('whatsIncluded', fields, merchCard, mapping),
    );
}

function processCountdown(merchCard, mapping, fragment) {
    const description = merchCard.querySelector(
        `[slot="${mapping.description?.slot}"]`,
    );
    const settings = getService()?.settings;
    for (const anchor of description?.querySelectorAll('a') ?? []) {
        if (!isCountdownLinkText(anchor.textContent)) continue;
        const timer = document.createElement('merch-countdown');
        timer.className = [...anchor.classList]
            .filter((name) => COUNTDOWN_COLOR_CLASSES.includes(name))
            .join(' ');
        timer.start = fragment.cdtStart;
        timer.end = fragment.cdtEnd;
        timer.locale = fragment.previewLocale ?? settings?.locale ?? 'en_US';
        timer.instant = settings?.instant;
        timer.template = fragment.placeholders?.countdownTimerText;
        anchor.replaceWith(timer);
    }
}

function processQuantitySelect(fields, merchCard, mapping, settings = {}) {
    if (!mapping.quantitySelect) return;
    if (!fields.quantitySelect) fields.quantitySelect = settings.quantitySelect;
    appendSlot('quantitySelect', fields, merchCard, mapping);
}

export function processAddon(fields, merchCard, mapping, settings = {}) {
    if (!mapping.addon) return;
    const addonSource = fields.addon ?? settings.addon;
    const addonField = addonSource?.replace(/[{}]/g, '');
    if (!addonField) return;
    if (/disabled/.test(addonField)) return;
    let background;
    let innerContent = addonField;
    const temp = document.createElement('div');
    temp.innerHTML = addonField;
    const firstEl = temp.firstElementChild;
    if (firstEl?.tagName?.toLowerCase() === 'merch-addon') {
        background = firstEl.getAttribute('background') || undefined;
        innerContent = firstEl.innerHTML;
    }
    const attrs = { slot: 'addon' };
    if (background) attrs.background = background;
    const addon = createTag('merch-addon', attrs, innerContent);
    [...addon.querySelectorAll(SELECTOR_MAS_INLINE_PRICE)].forEach((span) => {
        const parent = span.parentElement;
        if (parent?.nodeName !== 'P') return;
        // Preserve an author-authored plan type (e.g. to disambiguate
        // multiple plan-type blocks); only seed the placeholder if unset.
        if (!parent.hasAttribute('data-plan-type')) {
            parent.setAttribute('data-plan-type', '');
        }
    });
    merchCard.append(addon);
}

export function processAddonConfirmation(fields, merchCard, mapping) {
    if (fields.addonConfirmation) {
        appendSlot('addonConfirmation', fields, merchCard, mapping);
    }
}

export function processCustomFields(fields, merchCard, mapping) {
    const config = mapping?.customFields;
    if (!config) return;
    const values = Array.isArray(fields.customFields)
        ? fields.customFields
        : fields.customFields
          ? [fields.customFields]
          : [];
    const labels = Array.isArray(fields.customFieldLabels)
        ? fields.customFieldLabels
        : fields.customFieldLabels
          ? [fields.customFieldLabels]
          : [];
    values.filter(Boolean).forEach((html, i) => {
        const label = labels[i];
        const el = createTag(
            config.tag,
            { slot: `custom-field-${i}`, 'data-label': label || '' },
            html,
        );
        merchCard.append(el);
    });
}

function processSecureLabel(fields, merchCard, aemFragmentMapping, settings) {
    if (settings?.secureLabel && aemFragmentMapping?.secureLabel) {
        merchCard.setAttribute('secure-label', settings.secureLabel);
    }
}

export function getTruncatedTextData(text, limit, withSuffix = true) {
    try {
        const _text = typeof text !== 'string' ? '' : text;
        const cleanText = clearTags(_text);
        if (cleanText.length <= limit) return [_text, cleanText];

        let index = 0;
        let inTag = false;
        let remaining = withSuffix
            ? limit - TEXT_TRUNCATE_SUFFIX.length < 1
                ? 1
                : limit - TEXT_TRUNCATE_SUFFIX.length
            : limit;
        const openTags = [];

        for (const char of _text) {
            index++;
            if (char === '<') {
                inTag = true;
                // Check next character
                if (_text[index] === '/') {
                    openTags.pop();
                } else {
                    let tagName = '';
                    for (const tagChar of _text.substring(index)) {
                        if (tagChar === ' ' || tagChar === '>') break;
                        tagName += tagChar;
                    }
                    openTags.push(tagName);
                }
            }
            if (char === '/') {
                // Check next character
                if (_text[index] === '>') {
                    openTags.pop();
                }
            }
            if (char === '>') {
                inTag = false;
                continue;
            }
            if (inTag) continue;
            remaining--;
            if (remaining === 0) break;
        }

        let trimmedText = _text.substring(0, index).trim();
        if (openTags.length > 0) {
            if (openTags[0] === 'p') openTags.shift();
            for (const tag of openTags.reverse()) {
                trimmedText += `</${tag}>`;
            }
        }
        const truncatedText = `${trimmedText}${withSuffix ? TEXT_TRUNCATE_SUFFIX : ''}`;
        return [truncatedText, cleanText];
    } catch (error) {
        // Fallback to original text without truncation
        const fallbackText = typeof text === 'string' ? text : '';
        const cleanFallback = clearTags(fallbackText);
        return [fallbackText, cleanFallback];
    }
}

function clearTags(text) {
    if (!text) return '';

    let result = '';
    let inTag = false;
    for (const char of text) {
        if (char === '<') inTag = true;
        if (char === '>') {
            inTag = false;
            continue;
        }
        if (inTag) continue;
        result += char;
    }
    return result;
}

export function processUptLinks(fields, merchCard) {
    const placeholders = merchCard.querySelectorAll('a.upt-link');
    placeholders.forEach((placeholder) => {
        const uptLink = UptLink.createFrom(placeholder);
        placeholder.replaceWith(uptLink);
        uptLink.initializeWcsData(fields.osi, fields.promoCode);
    });
}

function createSpectrumCssButton(
    cta,
    aemFragmentMapping,
    isOutline,
    variant,
    isCheckout,
) {
    let button = cta;
    if (isCheckout) {
        const CheckoutButton = customElements.get('checkout-button');
        button = CheckoutButton.createCheckoutButton({}, cta.innerHTML);
    } else {
        button.innerHTML = `<span>${button.textContent}</span>`;
    }
    button.setAttribute('tabindex', 0);
    for (const attr of cta.attributes) {
        if (['class', 'is'].includes(attr.name)) continue;
        button.setAttribute(attr.name, attr.value);
    }
    button.firstElementChild?.classList.add('spectrum-Button-label');
    const size = aemFragmentMapping?.ctas?.size ?? 'M';
    const variantClass = `spectrum-Button--${variant}`;
    const sizeClass = SPECTRUM_BUTTON_SIZES.includes(size)
        ? `spectrum-Button--size${size}`
        : 'spectrum-Button--sizeM';
    const spectrumClass = ['spectrum-Button', variantClass, sizeClass];
    if (isOutline) {
        spectrumClass.push('spectrum-Button--outline');
    }

    button.classList.add(...spectrumClass);
    return button;
}

function createSpectrumSwcButton(
    cta,
    aemFragmentMapping,
    isOutline,
    variant,
    isCheckout,
) {
    let button = cta;
    if (isCheckout) {
        const CheckoutButton = customElements.get('checkout-button');
        button = CheckoutButton.createCheckoutButton(cta.dataset);
        button.connectedCallback();
        button.render();
    }

    let treatment = 'fill';

    if (isOutline) {
        treatment = 'outline';
    }
    const spectrumCta = createTag(
        'sp-button',
        {
            treatment,
            variant,
            tabIndex: 0,
            size: aemFragmentMapping?.ctas?.size ?? 'm',
            ...(cta.dataset.analyticsId && {
                'data-analytics-id': cta.dataset.analyticsId,
            }),
        },
        cta.innerHTML,
    );

    spectrumCta.source = button;
    (isCheckout ? button.onceSettled() : Promise.resolve(button)).then(
        (target) => {
            spectrumCta.setAttribute('data-navigation-url', target.href);
        },
    );

    spectrumCta.addEventListener('click', (e) => {
        if (e.defaultPrevented) return;
        button.click();
    });

    return spectrumCta;
}

function createConsonantButton(
    cta,
    isAccent,
    isCheckout,
    isLinkStyle,
    isPrimary,
    isSecondary,
    size,
) {
    let button = cta;
    if (isCheckout) {
        try {
            const CheckoutLink = customElements.get('checkout-link');
            if (CheckoutLink) {
                button =
                    CheckoutLink.createCheckoutLink(
                        cta.dataset,
                        cta.innerHTML,
                    ) ?? cta;
            }
        } catch {
            // Fall back to regular button if checkout-link creation fails
        }
        if (cta.hasAttribute('aria-label')) {
            button.setAttribute('aria-label', cta.getAttribute('aria-label'));
        }
        if (cta.hasAttribute('data-replaced-osi')) {
            button.setAttribute(
                'data-replaced-osi',
                cta.getAttribute('data-replaced-osi'),
            );
        }
    }
    if (!isLinkStyle) {
        button.classList.add('button', 'con-button');
        if (size && size !== 'm') {
            button.classList.add(`button-${size}`);
        }
        if (isAccent) {
            button.classList.add('blue');
        }
        if (isPrimary) {
            button.classList.add('primary');
        }
        if (isSecondary) {
            button.classList.add('secondary');
        }
    }
    return button;
}

// Filled (accent) CTA first, so Tab and screen-reader order match what is shown.
const isFilled = (cta) => cta.classList.contains('blue');
const filledFirst = (ctas) =>
    [...ctas].sort((a, b) => isFilled(b) - isFilled(a));
const getCtaSource = (cta) => cta.source ?? cta;

export async function processCTAs(
    fields,
    merchCard,
    aemFragmentMapping,
    variant,
    settings,
) {
    if (fields.ctas && aemFragmentMapping.ctas) {
        fields.ctas = processMnemonicElements(fields.ctas);

        const { slot } = aemFragmentMapping.ctas;
        const footer = createTag('div', { slot }, fields.ctas);
        const allCtaLinks = [...footer.querySelectorAll('a')];
        const filteredLinks = settings?.hideTrialCTAs
            ? allCtaLinks.filter(
                  (cta) =>
                      !TRIAL_ANALYTICS_IDS.has(cta.dataset.analyticsId) ||
                      cta.hasAttribute('data-replaced-osi'),
              )
            : allCtaLinks;
        const qualifyingCtaExists = filteredLinks.some((c) =>
            TRIAL_TO_BUY_CTA_ANALYTICS_IDS.includes(c.dataset.analyticsId),
        );
        const ctas = filteredLinks.map((cta) =>
            transformLinkToButton(cta, merchCard, aemFragmentMapping, true),
        );

        footer.textContent = '';
        footer.append(
            ...(['pro', 'product-pricing'].includes(merchCard.variant)
                ? filledFirst(ctas)
                : ctas),
        );
        merchCard.append(footer);

        if (settings?.hideTrialCTAs && filteredLinks.length > 0) {
            const trialCtaSwappedPromises = [];
            ctas.forEach((cta) => {
                let trialCtaSwapped;
                const promise = new Promise((resolve) => {
                    trialCtaSwapped = resolve;
                });
                trialCtaSwappedPromises.push(promise);
                const checkout = cta.source ?? cta;
                if (!checkout.onceSettled) {
                    trialCtaSwapped(false);
                    return;
                }
                cta.hidden = true;
                checkout
                    .onceSettled()
                    .then(() => {
                        const offerType = checkout.value?.[0]?.offerType;
                        if (offerType === 'TRIAL') {
                            const othersVisible = ctas.some(
                                (c) => c !== cta && !c.hidden,
                            );
                            if (othersVisible) {
                                cta.remove();
                            } else {
                                cta.hidden = false;
                            }
                            trialCtaSwapped(false);
                        } else if (
                            offerType === 'BASE' &&
                            TRIAL_ANALYTICS_IDS.has(
                                checkout.dataset.analyticsId,
                            ) &&
                            checkout.hasAttribute('data-replaced-osi')
                        ) {
                            if (qualifyingCtaExists) {
                                checkout.classList.remove('blue');
                                checkout.removeAttribute('data-analytics-id');
                                cta.remove();
                                trialCtaSwapped(true);
                            } else if (
                                merchCard.priceLiterals?.buyNow &&
                                merchCard.priceLiterals.buyNow !== 'buy-now'
                            ) {
                                checkout.setAttribute(
                                    'data-analytics-id',
                                    'buy-now',
                                );
                                const ariaLabel = swapAriaLabel(
                                    checkout.getAttribute('aria-label'),
                                    checkout.textContent,
                                    merchCard.priceLiterals.buyNow,
                                );
                                if (ariaLabel !== null)
                                    checkout.setAttribute(
                                        'aria-label',
                                        ariaLabel,
                                    );
                                else checkout.removeAttribute('aria-label');
                                if (checkout.hasAttribute('data-modal'))
                                    checkout.setAttribute('data-modal', 'crm');
                                const daall = checkout.getAttribute('daa-ll');
                                if (daall) {
                                    checkout.setAttribute(
                                        'daa-ll',
                                        daall.replaceAll(
                                            'free-trial',
                                            'buy-now',
                                        ),
                                    );
                                }
                                checkout.textContent =
                                    merchCard.priceLiterals.buyNow;
                                cta.hidden = false;
                                trialCtaSwapped(true);
                            } else {
                                cta.remove();
                                trialCtaSwapped(false);
                            }
                        } else {
                            cta.hidden = false;
                            trialCtaSwapped(false);
                        }
                    })
                    .catch(() => {
                        cta.hidden = false;
                        trialCtaSwapped(false);
                    });
            });
            const settleAll = Promise.all(trialCtaSwappedPromises);
            let timeoutId;
            const timeout = new Promise((resolve) => {
                timeoutId = setForegroundTimeout(
                    () => resolve([]),
                    MERCH_CARD_LOAD_TIMEOUT,
                );
            });
            const trialCtaSwappedResults = await Promise.race([
                settleAll,
                timeout,
            ]);
            clearForegroundTimeout(timeoutId);

            if (trialCtaSwappedResults.some((c) => c === true)) {
                const hasBlueCta = ctas.some((c) => {
                    const checkout = getCtaSource(c);
                    return (
                        footer.contains(c) &&
                        checkout.classList.contains('blue')
                    );
                });
                const buyNowCta = ctas.find((c) => {
                    const checkout = getCtaSource(c);
                    return TRIAL_TO_BUY_CTA_ANALYTICS_IDS.includes(
                        checkout.dataset.analyticsId,
                    );
                });
                if (!hasBlueCta && buyNowCta) {
                    const checkout = getCtaSource(buyNowCta);
                    checkout.classList.remove('primary');
                    checkout.classList.add('blue');
                }
            }
        }
    }
}

export function processAnalytics(fields, merchCard) {
    const { tags } = fields;
    const cardAnalyticsId = tags
        ?.find(
            (tag) => typeof tag === 'string' && tag.startsWith(ANALYTICS_TAG),
        )
        ?.split('/')
        .pop();
    if (!cardAnalyticsId) return;
    merchCard.setAttribute(ANALYTICS_SECTION_ATTR, cardAnalyticsId);
    const elements = [
        ...merchCard.shadowRoot.querySelectorAll(
            `a[data-analytics-id],button[data-analytics-id]`,
        ),
        ...merchCard.querySelectorAll(
            `a[data-analytics-id],button[data-analytics-id]`,
        ),
    ];
    elements.forEach((el, index) => {
        el.setAttribute(
            ANALYTICS_LINK_ATTR,
            `${el.dataset.analyticsId}-${index + 1}`,
        );
    });
}

export function updateLinksCSS(merchCard) {
    if (merchCard.spectrum !== 'css') return;
    [
        ['primary-link', 'primary'],
        ['secondary-link', 'secondary'],
    ].forEach(([className, variant]) => {
        merchCard.querySelectorAll(`a.${className}`).forEach((link) => {
            link.classList.remove(className);
            link.classList.add('spectrum-Link', `spectrum-Link--${variant}`);
        });
    });
}

export function cleanup(merchCard) {
    // remove all previous slotted content except the default slot
    merchCard.querySelectorAll('[slot]').forEach((el) => {
        el.remove();
    });
    merchCard.variant = undefined;
    const attributesToRemove = [
        'checkbox-label',
        'stock-offer-osis',
        'secure-label',
        'background-image',
        'background-color',
        'border-color',
        'whats-included-divider-color',
        'badge-background-color',
        'badge-color',
        'badge-text',
        'gradient-border',
        'size',
        ANALYTICS_SECTION_ATTR,
    ];
    attributesToRemove.forEach((attr) => merchCard.removeAttribute(attr));
    const classesToRemove = ['wide-strip', 'thin-strip'];
    merchCard.classList.remove(...classesToRemove);
}

export async function hydrate(fragment, merchCard) {
    // Guard against missing fragment or fragment.fields
    if (!fragment) {
        const cardIdForError = merchCard?.id || 'unknown';
        console.error(
            `hydrate: Fragment is undefined. Cannot hydrate card (merchCard id: ${cardIdForError}).`,
        );
        throw new Error(
            `hydrate: Fragment is undefined for card (merchCard id: ${cardIdForError}).`,
        );
    }
    if (!fragment.fields) {
        const problemId = fragment.id || 'unknown';
        const cardIdForError = merchCard?.id || 'unknown';
        console.error(
            `hydrate: Fragment for card ID '${problemId}' (merchCard id: ${cardIdForError}) is missing 'fields'. Cannot hydrate.`,
        );
        throw new Error(
            `hydrate: Fragment for card ID '${problemId}' (merchCard id: ${cardIdForError}) is missing 'fields'.`,
        );
    }

    const { id, fields, settings = {}, priceLiterals, placeholders } = fragment;
    if (fields.variant === 'bizpro') fields.variant = 'pro'; // TODO(MWPW-200587): remove after content migration
    const { variant } = fields;
    if (!variant)
        throw new Error(`hydrate: no template found in payload ${id}`);
    cleanup(merchCard);
    merchCard.compatVersion = fields.compatVersion;
    merchCard.contextPromotionCode = fields.promoCode;
    merchCard.cardOsi = fields.osi;
    merchCard.settings = settings;
    if (priceLiterals) merchCard.priceLiterals = priceLiterals;
    if (placeholders) merchCard.placeholders = placeholders;
    merchCard.id ??= fragment.id;
    if (fragment.variationId)
        merchCard.setAttribute('variation-id', fragment.variationId);
    if (fragment.maskId) merchCard.setAttribute('mask-id', fragment.maskId);
    if (fragment.promoProject)
        merchCard.setAttribute('data-promotion-project', fragment.promoProject);
    if (fragment.promoVariationProject)
        merchCard.setAttribute(
            'data-promotion-variation-project',
            fragment.promoVariationProject,
        );
    merchCard.variant = variant;
    await merchCard.updateComplete;

    const mapping =
        merchCard.variantLayout?.aemFragmentMapping ??
        getFragmentMapping(variant);
    if (!mapping)
        throw new Error(`hydrate: variant mapping not found for ${id}`);

    // A consumer-declared `consonant` or `spectrum` wins; otherwise the variant metadata decides.
    if (
        mapping.style === 'consonant' &&
        !merchCard.hasAttribute('consonant') &&
        !merchCard.hasAttribute('spectrum')
    ) {
        merchCard.setAttribute('consonant', true);
    }
    processMnemonics(fields, merchCard, mapping.mnemonics);
    processTrialBadge(fields, merchCard, mapping);
    processSize(fields, merchCard, mapping.size);
    processCardName(fields, merchCard);
    processTitle(fields, merchCard, mapping.title);
    processBadge(fields, merchCard, mapping);
    processSubtitle(fields, merchCard, mapping);
    processPrices(fields, merchCard, mapping);
    processBackgroundImage(fields, merchCard, mapping.backgroundImage);
    processImage(fields, merchCard, mapping);
    processBackgrounds(fields, merchCard, mapping);
    processBackgroundColor(
        fields,
        merchCard,
        mapping.allowedColors,
        mapping.backgroundColor,
    );
    processBorderColor(fields, merchCard, mapping);
    processDescription(fields, merchCard, mapping, settings);
    processCountdown(merchCard, mapping, fragment);
    processFeatures(fields, merchCard, mapping);
    processWhatsIncludedDividerColor(fields, merchCard, mapping);
    processAddon(fields, merchCard, mapping, settings);
    processAddonConfirmation(fields, merchCard, mapping);
    processCustomFields(fields, merchCard, mapping);
    processSecureLabel(fields, merchCard, mapping, settings);
    try {
        processUptLinks(fields, merchCard);
    } catch {
        // UptLink construction may fail (customized built-in element timing);
        // must not block remaining hydration steps.
    }
    await processCTAs(fields, merchCard, mapping, variant, settings);
    processAnalytics(fields, merchCard);
    updateLinksCSS(merchCard);
}
