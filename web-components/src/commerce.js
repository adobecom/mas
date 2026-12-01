import './mas-commerce-service.js';
import './checkout-link.js';
import './checkout-button.js';
import './upt-link.js';
import './inline-price.js';
import './aem-fragment.js';
import './mas-field.js';

import { CheckoutWorkflow, CheckoutWorkflowStep } from './constants.js';
import { Defaults } from './defaults.js';
import { Log } from './log.js';
import { resolvePriceTaxFlags } from './inline-price.js';

import { applyPlanType } from './wcs.js';
import { injectJsonLd } from './json-ld.js';
export {
    CheckoutWorkflow,
    CheckoutWorkflowStep,
    Defaults,
    Log,
    applyPlanType,
    injectJsonLd,
    resolvePriceTaxFlags,
};

// Shared runtime exports imported by merch-card.js via external ./commerce.js
// (along with Log above). Because commerce.js and merch-card.js are cached
// independently (2h TTL), do not rename or remove these exports without a
// two-phase rollout: stop importing them in merch-card.js, deploy, and wait
// past the cache window first.
export {
    createTag,
    getHeadlessCtaVariant,
    getService,
    hydrateHeadlessCta,
    printMeasure,
} from './utils.js';
export { createMasElement } from './mas-element.js';
export { toPromotionCodes } from './utilities.js';
export { UptLink } from './upt-link.js';
export {
    extractBackgroundUrl,
    rewriteImageUrlsForProd,
    sanitizePictureMarkup,
} from './image-markup.js';
export { hostOsi } from './plan-type-text.js';
export {
    applyContextPromotionCode,
    applyDisplayAnnualDefault,
    applyHideStPriceLabels,
    mergePriceLiterals,
    registerContextOptionsProviders,
} from './mas-context.js';
