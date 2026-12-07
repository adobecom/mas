export { Commitment, Term } from '../../price/src/constants.js';

/**
 * Common namespace prefix for CSS classes and DOM event types.
 * @see https://git.corp.adobe.com/wcms/team/discussions/27
 */
export const NAMESPACE = 'merch';
export const MERCH_CARD_LOAD_TIMEOUT = 20000;
export const TEMPLATE_LOAD_TIMEOUT = 5000;
export const CARD_MODEL_ID =
    'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NhcmQ';
export const COLLECTION_MODEL_ID =
    'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2NvbGxlY3Rpb24';
/**
 * This CSS class name is used to:
 * - show only selected offer on a card connected to a subscription panel
 * - TBD
 */
export const CLASS_NAME_HIDDEN = 'hidden';
/**
 * Event type dispatched by the commenrce service whenever it is ready.
 * Should be in sync with `packages/commerce/src/constants.js`.
 */
export const EVENT_TYPE_READY = 'wcms:commerce:ready';
/**
 * Tag name of the commerce service component.
 * Should be in sync with `packages/commerce/src/constants.js`.
 */
export const TAG_NAME_SERVICE = 'mas-commerce-service';

export const SELECTOR_MAS_INLINE_PRICE =
    'span[is="inline-price"][data-wcs-osi]';
export const SELECTOR_MAS_CHECKOUT_LINK =
    'a[is="checkout-link"][data-wcs-osi],button[is="checkout-button"][data-wcs-osi]';
export const SELECTOR_MAS_SP_BUTTON = 'sp-button[data-wcs-osi]';
export const SELECTOR_MAS_UPT_LINK = 'a[is="upt-link"]';
export const SELECTOR_MAS_ELEMENT = `${SELECTOR_MAS_INLINE_PRICE},${SELECTOR_MAS_CHECKOUT_LINK},${SELECTOR_MAS_UPT_LINK}`;

/** Analytics ids marking a CTA as a trial offer, suppressed by the hideTrialCTAs setting. */
export const TRIAL_ANALYTICS_IDS = new Set([
    'free-trial',
    'start-free-trial',
    'seven-day-trial',
    'fourteen-day-trial',
    'thirty-day-trial',
]);

/** Templates whose persisted CTA variants hydrate as headless Consonant links. */
export const HEADLESS_STYLE_CTA_VARIANTS = [
    'headless',
    'marquee',
    'banner-blade',
];

/** Event to dispatch when a merch-offer is ready */
export const EVENT_MERCH_OFFER_READY = 'merch-offer:ready';

/** Event to dispatch when all the offers of a merch-offer-select sont ready */
export const EVENT_MERCH_OFFER_SELECT_READY = 'merch-offer-select:ready';

export const EVENT_MERCH_CARD_ACTION_MENU_TOGGLE =
    'merch-card:action-menu-toggle';

export const EVENT_OFFER_SELECTED = 'merch-offer:selected';

export const EVENT_MERCH_STOCK_CHANGE = 'merch-stock:change';

export const EVENT_MERCH_STORAGE_CHANGE = 'merch-storage:change';

export const EVENT_MERCH_QUANTITY_SELECTOR_CHANGE =
    'merch-quantity-selector:change';

export const EVENT_MERCH_CARD_QUANTITY_CHANGE = 'merch-card-quantity:change';

export const EVENT_MERCH_ADDON_AND_QUANTITY_UPDATE =
    'merch-modal:addon-and-quantity-update';

export const EVENT_MERCH_SEARCH_CHANGE = 'merch-search:change';

export const EVENT_MERCH_CARD_COLLECTION_SORT = 'merch-card-collection:sort';

export const EVENT_MERCH_CARD_COLLECTION_LITERALS_CHANGED =
    'merch-card-collection:literals-changed';

export const EVENT_MERCH_CARD_COLLECTION_SIDENAV_ATTACHED =
    'merch-card-collection:sidenav-attached';

export const EVENT_MERCH_CARD_COLLECTION_SHOWMORE =
    'merch-card-collection:showmore';

export const EVENT_MERCH_SIDENAV_SELECT = 'merch-sidenav:select';

export const EVENT_AEM_LOAD = 'aem:load';
export const EVENT_AEM_ERROR = 'aem:error';
export const EVENT_MAS_READY = 'mas:ready';
export const EVENT_MAS_ERROR = 'mas:error';
export const EVENT_COMPARE_CHART_REHYDRATE = 'mas-compare-chart:rehydrate';
export const EVENT_EXPANDED_GROUPS_CHANGE = 'expanded-groups-change';

export const CLASS_NAME_FAILED = 'placeholder-failed';
export const CLASS_NAME_PENDING = 'placeholder-pending';
export const CLASS_NAME_RESOLVED = 'placeholder-resolved';

export const ERROR_MESSAGE_BAD_REQUEST = 'Bad WCS request';
export const ERROR_MESSAGE_OFFER_NOT_FOUND = 'Commerce offer not found';
export const ERROR_MESSAGE_MISSING_LITERALS_URL = 'Literals URL not provided';

export const EVENT_TYPE_FAILED = 'mas:failed';
export const EVENT_TYPE_RESOLVED = 'mas:resolved';

export const LOG_NAMESPACE = 'mas/commerce';

export const PARAM_MAS_PREVIEW = 'mas.preview';
export const PARAM_ENV = 'commerce.env';
export const PARAM_LANDSCAPE = 'commerce.landscape';
export const PARAM_AOS_API_KEY = 'commerce.aosKey';
export const PARAM_WCS_API_KEY = 'commerce.wcsKey';

export const WCS_PROD_URL = 'https://www.adobe.com/web_commerce_artifact';
export const WCS_STAGE_URL =
    'https://www.stage.adobe.com/web_commerce_artifact_stage';

export const STATE_FAILED = 'failed';
export const STATE_PENDING = 'pending';
export const STATE_RESOLVED = 'resolved';

export {
    Landscape,
    CheckoutWorkflowStep,
    PROVIDER_ENVIRONMENT,
    MODAL_TYPE_3_IN_1,
} from '../../checkout/src/constants.js';

export const HEADER_X_REQUEST_ID = 'X-Request-Id';

export const CheckoutWorkflow = 'UCv3';

export const Env = Object.freeze({
    STAGE: 'STAGE',
    PRODUCTION: 'PRODUCTION',
    LOCAL: 'LOCAL',
});

export const AUP_CHECKOUT_CLIENT_IDS = new Set([
    'creative',
    'mini_plans',
    'doc_cloud',
    'acom_bc',
]);

export const MARK_START_SUFFIX = ':start';
export const MARK_DURATION_SUFFIX = ':duration';

export const TEMPLATE_PRICE = 'price';
export const TEMPLATE_PRICE_STRIKETHROUGH = 'price-strikethrough';
export const TEMPLATE_PRICE_ANNUAL = 'annual';
export const TEMPLATE_PRICE_LEGAL = 'legal';

export const PLACEHOLDER_PLAN_TYPE_TEXT = 'plan-type-text';

export const FF_DEFAULTS = 'mas-ff-defaults';
export const FF_ANNUAL_PRICE = 'mas-ff-annual-price';

export const SORT_ORDER = {
    alphabetical: 'alphabetical',
    authored: 'authored',
};

export const TRIAL_TO_BUY_CTA_ANALYTICS_IDS = [
    'buy-now',
    'select',
    'save-now',
    'get-offer',
    'save-today',
];

export const SUPPORTED_COUNTRIES = [
    'AE',
    'AM',
    'AR',
    'AT',
    'AU',
    'AZ',
    'BB',
    'BD',
    'BE',
    'BG',
    'BH',
    'BO',
    'BR',
    'BS',
    'BY',
    'CA',
    'CH',
    'CL',
    'CN',
    'CO',
    'CR',
    'CY',
    'CZ',
    'DE',
    'DK',
    'DO',
    'DZ',
    'EC',
    'EE',
    'EG',
    'ES',
    'FI',
    'FR',
    'GB',
    'GE',
    'GH',
    'GR',
    'GT',
    'HK',
    'HN',
    'HR',
    'HU',
    'ID',
    'IE',
    'IL',
    'IN',
    'IQ',
    'IS',
    'IT',
    'JM',
    'JO',
    'JP',
    'KE',
    'KG',
    'KR',
    'KW',
    'KZ',
    'LA',
    'LB',
    'LK',
    'LT',
    'LU',
    'LV',
    'MA',
    'MD',
    'MO',
    'MT',
    'MU',
    'MX',
    'MY',
    'NG',
    'NI',
    'NL',
    'NO',
    'NP',
    'NZ',
    'OM',
    'PA',
    'PE',
    'PH',
    'PK',
    'PL',
    'PR',
    'PT',
    'PY',
    'QA',
    'RO',
    'RS',
    'RU',
    'SA',
    'SE',
    'SG',
    'SI',
    'SK',
    'SV',
    'TH',
    'TJ',
    'TM',
    'TN',
    'TR',
    'TT',
    'TW',
    'TZ',
    'UA',
    'US',
    'UY',
    'UZ',
    'VE',
    'VN',
    'YE',
    'ZA',
];

// Media queries shared by CSS (*.css.js) and matchMedia (media.js).
export const SPECTRUM_MOBILE_LANDSCAPE = '(max-width: 700px)';
export const MOBILE_LANDSCAPE = '(max-width: 767px)';
export const TABLET_DOWN = '(max-width: 1199px)';
export const TABLET_UP = '(min-width: 768px)';
export const DESKTOP_UP = '(min-width: 1200px)';
export const LARGE_DESKTOP = '(min-width: 1600px)';
export const C2_DESKTOP_UP = '(min-width: 1280px)';
export const XL_DESKTOP_UP = '(min-width: 1440px)';

// Row heights pro.js publishes on pro cards and its shadow CSS consumes.
export const PRO_TOP_CARD_HEIGHT_PROP =
    '--consonant-merch-card-pro-top-card-height';
export const PRO_MNEMONIC_HEIGHT_PROP =
    '--consonant-merch-card-pro-mnemonic-height';
export const PRO_NAME_DESCRIPTION_HEIGHT_PROP =
    '--consonant-merch-card-pro-name-description-height';
