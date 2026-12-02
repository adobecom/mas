import { COMPAT_VERSION_GLOBAL_PROMO_CODE } from '../../web-components/src/compat-version.js';
import { CARD_MODEL_ID, COLLECTION_MODEL_ID } from '../../web-components/src/constants.js';

export const CHECKOUT_CTA_TEXTS = {
    'buy-now': 'Buy now',
    'free-trial': 'Free trial',
    'start-free-trial': 'Start free trial',
    'save-now': 'Save now',
    'get-started': 'Get started',
    'choose-a-plan': 'Choose a plan',
    'learn-more': 'Learn more',
    'change-plan-team-plans': 'Change Plan Team Plans',
    upgrade: 'Upgrade',
    'change-plan-team-payment': 'Change Plan Team Payment',
    'take-the-quiz': 'Take the quiz',
    'see-more': 'See more',
    'upgrade-now': 'Upgrade now',
    'get-offer': 'Get offer',
    select: 'Select',
    'see-all-plans-and-pricing': 'See all plans & pricing details',
    'see-plans-and-pricing': 'See plans and pricing',
    'get-for-free': 'Get for free',
    'seven-day-trial': 'Start 7-day free trial',
    'fourteen-day-trial': 'Start 14-day free trial',
    'thirty-day-trial': 'Start 30-day free trial',
    'six-month-free': 'Get 6-months Premium free',
    'save-today': 'Save today',
};
export const WCS_LANDSCAPE_PUBLISHED = 'PUBLISHED';
export const WCS_LANDSCAPE_DRAFT = 'DRAFT';
export const WCS_ENV_PROD = 'prod';
export const WCS_ENV_STAGE = 'stage';

export const ANALYTICS_LINK_IDS = [
    'buy-now',
    'change-plan-team-payment',
    'change-plan-team-plans',
    'free-trial',
    'get-offer',
    'learn-more',
    'register-now',
    'see-all-plans-and-pricing',
    'see-more',
    'see-plans-and-pricing',
    'see-terms',
    'select',
    'start-free-trial',
    'take-the-quiz',
    'upgrade-now',
    'what-is-included',
    'get-for-free',
    'seven-day-trial',
    'fourteen-day-trial',
    'thirty-day-trial',
    'six-month-free',
    'save-today',
];

export const CONSUMER_FEATURE_FLAGS = {
    'adobe-home': {
        'mas-ff-defaults': 'off',
    },
};

// TODO remove these?
export const EVENT_CHANGE = 'change';
export const EVENT_INPUT = 'input';

export const KEY_ENTER = 'Enter';
export const EVENT_KEYDOWN = 'keydown';
export const EVENT_KEYUP = 'keyup';

export const EVENT_FRAGMENT_CHANGE = 'fragment:change';

// Avoids event name collision with ost-app.js ('ost-select').
export const EVENT_OST_SELECT = 'mas-ost-select';
export const EVENT_OST_OFFER_SELECT = 'ost-offer-select';
export const EVENT_OST_CLOSE = 'ost-close';
export const EVENT_OST_MULTI_OFFER_SELECT = 'ost-multi-offer-select';

export const OPERATIONS = {
    CREATE: 'create',
    DELETE: 'delete',
    DISCARD: 'discard',
    PUBLISH: 'publish',
    SAVE: 'save',
    CLONE: 'clone',
    UNPUBLISH: 'unpublish',
};

export const EnvColorCode = {
    proxy: 'gray',
    prod: 'negative',
    stage: 'notice',
    qa: 'positive',
};

export const ENVS = {
    stage: {
        name: 'stage',
        ims: 'stg1',
        adobeIO: 'cc-collab-stage.adobe.io',
        adminconsole: 'stage.adminconsole.adobe.com',
        account: 'stage.account.adobe.com',
        edgeConfigId: 'e065836d-be57-47ef-b8d1-999e1657e8fd',
        pdfViewerClientId: 'a76f1668fd3244d98b3838e189900a5e',
    },
    prod: {
        name: 'prod',
        ims: 'prod',
        adobeIO: 'cc-collab.adobe.io',
        adminconsole: 'adminconsole.adobe.com',
        account: 'account.adobe.com',
        edgeConfigId: '913eac4d-900b-45e8-9ee7-306216765cd2',
        pdfViewerClientId: '3c0a5ddf2cc04d3198d9e48efc390fa9',
    },
};

export const STATUS_PUBLISHED = 'PUBLISHED';
export const STATUS_DRAFT = 'DRAFT';
export const STATUS_MODIFIED = 'MODIFIED';

export const PICKERS = {
    FOLDER: 'folder',
    LOCALE: 'locale',
    LANDSCAPE: 'landscape',
};

export const PAGE_NAMES = {
    WELCOME: 'welcome',
    PLACEHOLDERS: 'placeholders',
    SETTINGS: 'settings',
    SETTINGS_EDITOR: 'settings-editor',
    CONTENT: 'content',
    VERSION: 'version',
    FRAGMENT_EDITOR: 'fragment-editor',
    PROMOTIONS: 'promotions',
    PROMOTIONS_EDITOR: 'promotions-editor',
    PROMOTIONS_HISTORY: 'promotions-history',
    TRANSLATIONS: 'translations',
    TRANSLATION_EDITOR: 'translation-editor',
    AI_ASSISTANT: 'ai-assistant',
    PRODUCT_CATALOG: 'product-catalog',
    PRODUCT_DETAIL: 'product-detail',
    BULK_PUBLISH: 'bulkPublish',
    BULK_PUBLISH_EDITOR: 'bulkPublishEditor',
    BULK_EDIT: 'bulkEdit',
    BULK_EDIT_EDITOR: 'bulkEditEditor',
    ADVANCED_TOOLS: 'advanced-tools',
    MASKS: 'masks',
    MASKS_EDITOR: 'masks-editor',
    OFFER_MAPPING: 'offer-mapping',
    BASELINES: 'baselines',
    USAGE_ANALYTICS: 'usage-analytics',
};

/**
 * Used only when the io-base-url meta tag is absent (tests, or a page that did
 * not run studio.html's bootstrap). studio.html is the real source of the
 * namespace, so point a developer workspace at it with ?io.studio.env=
 * rather than editing this.
 *
 * One namespace serves the assistant: MerchAtScaleStudio (ai-chat,
 * ost-products-read) and MerchAtScaleOperations must both be deployed to it, and both
 * URLs are derived from this one base. MerchAtScaleKnowledge is not fetched
 * over HTTP at all — the corpus ships inside the ai-chat action.
 */
export const IO_FALLBACK_NAMESPACE = '14257-masstudio';

export const TAG_STATUS_PUBLISHED = 'mas:status/published';
export const TAG_STATUS_PUBLISHED_PATH = '/content/cq:tags/mas/status/published';
export const TAG_STATUS_DRAFT = 'mas:status/draft';

export const ROOT_PATH = '/content/dam/mas';
export const DICTIONARY_ENTRY_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2RpY3Rpb25uYXJ5';
export const DICTIONARY_INDEX_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2RpY3Rpb25hcnk';

export const PROMOTION_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL3Byb21vdGlvbg==';
export const TRANSLATION_PROJECT_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL3RyYW5zbGF0aW9uLXByb2plY3Q=';

// Add the card-related constants from incoming changes
export const CARD_MODEL_PATH = '/conf/mas/settings/dam/cfm/models/card';
export const COLLECTION_MODEL_PATH = '/conf/mas/settings/dam/cfm/models/collection';
export const DICTIONARY_MODEL_PATH = '/conf/mas/settings/dam/cfm/models/dictionnary';

const TITLE_DESCRIPTION_PRICES_CTAS = ['cardTitle', 'description', 'prices', 'ctas'];

/**
 * Editor fields each card template requires, among the ones it has. On a card inheriting from baselines, a cleared required
 * field stays empty & blocks saving; elsewhere, it stores `''` and inherits.
 */
export const TEMPLATE_REQUIRED_FIELDS = {
    'plans-v2': TITLE_DESCRIPTION_PRICES_CTAS,
    pro: TITLE_DESCRIPTION_PRICES_CTAS,
    product: TITLE_DESCRIPTION_PRICES_CTAS,
    'brand-concierge-product': TITLE_DESCRIPTION_PRICES_CTAS,
    'product-pricing': TITLE_DESCRIPTION_PRICES_CTAS,
    'product-c2': ['description', 'prices', 'ctas'],
    segment: TITLE_DESCRIPTION_PRICES_CTAS,
    image: TITLE_DESCRIPTION_PRICES_CTAS,
    'mini-compare-chart': TITLE_DESCRIPTION_PRICES_CTAS,
    'mini-compare-chart-mweb': TITLE_DESCRIPTION_PRICES_CTAS,
    'full-pricing-express': TITLE_DESCRIPTION_PRICES_CTAS,
    headless: TITLE_DESCRIPTION_PRICES_CTAS,
    media: ['cardTitle', 'description', 'ctas'],
    'compare-chart-column': TITLE_DESCRIPTION_PRICES_CTAS,
    marquee: TITLE_DESCRIPTION_PRICES_CTAS,
    faq: ['description', 'prices'],
    'banner-blade': ['cardTitle', 'description', 'ctas'],
    plans: ['cardTitle', 'prices', 'ctas'],
    'plans-students': ['cardTitle', 'prices', 'ctas'],
    'plans-education': ['cardTitle', 'prices', 'ctas'],
    fries: ['cardTitle', 'description', 'ctas'],
    mini: ['cardTitle', 'ctas'],
    'ccd-slice': ['description', 'ctas'],
    'ccd-suggested': ['cardTitle', 'ctas'],
    'special-offers': ['cardTitle', 'prices', 'ctas'],
    catalog: ['cardTitle', 'description', 'ctas'],
    'ah-try-buy-widget': ['cardTitle', 'description', 'ctas'],
    'ah-promoted-plans': ['cardTitle', 'description', 'ctas'],
    'simplified-pricing-express': ['cardTitle', 'description', 'prices', 'ctas'],
};
// Plain model paths for the project types. The *_MODEL_ID constants above are the base64 of these
// same paths (the form the fragment-model API uses), but the referencedBy endpoint returns
// model.path as the plain path — so reference classification matches on these, like cards/collections.
export const PROMOTION_MODEL_PATH = '/conf/mas/settings/dam/cfm/models/promotion';
export const BULK_PUBLISH_PROJECT_MODEL_PATH = '/conf/mas/settings/dam/cfm/models/bulk-publish-project';
export const TRANSLATION_PROJECT_MODEL_PATH = '/conf/mas/settings/dam/cfm/models/translation-project';
export const COMPARE_CHART_CREATE_TYPE = 'compare-chart';
export const BASELINE_CREATE_TYPE = 'baseline';
export const BASELINE_NAME = 'baseline';
export const COMPARE_CHART_FIELD = 'compareChart';

export const COLLECTION_GROUPED_VARIATION_PAC = 'merch-card-collection';

export const FIELD_MODEL_MAPPING = {
    [CARD_MODEL_PATH]: 'cards',
    [COLLECTION_MODEL_PATH]: 'collections',
};

export const TAG_STUDIO_CONTENT_TYPE = 'mas:studio/content-type';
export const TAG_PROMOTION_PREFIX = 'mas:promotion/';
export const TAG_LOCALE_PREFIX = 'mas:locale/';
export const TAG_MERCH_CARD_COLLECTION = `${TAG_STUDIO_CONTENT_TYPE}/merch-card-collection`;
export const TAG_MERCH_CARD = `${TAG_STUDIO_CONTENT_TYPE}/merch-card`;
export const TAG_COMPARE_CHART = `${TAG_STUDIO_CONTENT_TYPE}/${COMPARE_CHART_CREATE_TYPE}`;
export const TAG_COMPARE_CHART_PATH = `/content/cq:tags/${TAG_COMPARE_CHART.replace(':', '/')}`;

/** Masks: card fragments stored under <surface>/<locale>/masks and tagged in the masks namespace. */
export const MASKS_FOLDER = 'masks';
export const TAG_MASKS_NAMESPACE_PATH = '/content/cq:tags/mas/masks';
export const MAS_MASKS_PREFIX = 'mas:masks/';

/** Full AEM content path for product_code */
export const AEM_TAG_PATH_PRODUCT_CODE_ROOT = '/content/cq:tags/mas/product_code';

/** Tag id prefix in short form */
export const MAS_PRODUCT_CODE_PREFIX = 'mas:product_code/';

export const TAG_WORKFLOW_STEP = 'mas:workflow-step';

export const WORKFLOW_STEP = {
    EMAIL: 'email',
    COMMITMENT: 'commitment',
    RECOMMENDATION: 'recommendation',
    SEGMENTATION: 'segmentation',
    BUNDLE: 'bundle',
    PAYMENT: 'payment',
    CHANGE_PLAN_TEAM_PLANS: 'change_plan_team_plans',
    CHANGE_PLAN_TEAM_PAYMENT: 'change_plan_team_payment',
};

export const WORKFLOW_STEP_OPTIONS = [
    { id: WORKFLOW_STEP.EMAIL, title: 'Email' },
    { id: WORKFLOW_STEP.COMMITMENT, title: 'Commitment' },
    { id: WORKFLOW_STEP.RECOMMENDATION, title: 'Recommendation' },
    { id: WORKFLOW_STEP.SEGMENTATION, title: 'Segmentation' },
    { id: WORKFLOW_STEP.BUNDLE, title: 'Bundle' },
    { id: WORKFLOW_STEP.PAYMENT, title: 'Payment' },
    { id: WORKFLOW_STEP.CHANGE_PLAN_TEAM_PLANS, title: 'Change Plan Team Plans' },
    { id: WORKFLOW_STEP.CHANGE_PLAN_TEAM_PAYMENT, title: 'Change Plan Team Payment' },
];

export const TAG_MODEL_ID_MAPPING = {
    [TAG_MERCH_CARD_COLLECTION]: COLLECTION_MODEL_ID,
    [TAG_MERCH_CARD]: CARD_MODEL_ID,
};

export const EDITABLE_FRAGMENT_MODEL_IDS = Object.values(TAG_MODEL_ID_MAPPING);

// The first value in the array should be the default value
export const SORT_COLUMNS = {
    placeholders: ['key', 'value', 'status', 'locale', 'updatedBy', 'updatedAt'],
};

// Variant capabilities configuration
export const VARIANT_CAPABILITIES = {
    defaultCard: {
        supported: ['simplified-pricing-express'],
        label: 'Default Card',
        helpText: 'Drag a card here to set as default',
    },
};

export const PATH_TOKENS = /\/content\/dam\/mas\/(?<surface>[\w-_]+)\/(?<parsedLocale>[\w-_]+)\/(?<fragmentPath>.+)/;

export const VARIATION_TYPES = {
    LOCALE: 'Locale',
    GROUPED: 'Grouped variation',
};

export const PZN_FOLDER = 'pzn';

export const BASELINES_FOLDER = 'baselines';
export const MAS_OFFERS_URL = 'https://www.adobe.com/mas/io/offers?api_key=CreativeCloud_v6_9&locale=en_US&id';
export const BASELINE_SOURCE_LOCALE = 'en_US';

export const PROMOTIONS_PATH_PREFIX = 'promotions/';

/** CQ tag path for the country root under pzn (exception: not “personalization-only” for filters). */
export const PZN_COUNTRY_TAG_PATH_PREFIX = '/content/cq:tags/mas/pzn/country';

export const SURFACES = {
    ACOM: {
        label: 'Adobe.com',
        name: 'acom',
    },
    ACOM_CC: {
        label: 'ACOM CC',
        name: 'acom-cc',
    },
    ACOM_DC: {
        label: 'ACOM DC',
        name: 'acom-dc',
    },
    ACOM_EDU: {
        label: 'ACOM EDU',
        name: 'acom-edu',
    },
    ADOBE_HOME: {
        label: 'Adobe Home',
        name: 'adobe-home',
    },
    BRAND_CONCIERGE: {
        label: 'Brand Concierge',
        name: 'brand-concierge',
    },
    CCD: {
        label: 'CCD',
        name: 'ccd',
    },
    COMMERCE: {
        label: 'Commerce',
        name: 'commerce',
    },
    DALP: {
        label: 'DALP',
        name: 'dalp',
    },
    ELEMENTS: {
        label: 'Elements',
        name: 'elements',
    },
    EXPRESS: {
        label: 'Express',
        name: 'express',
    },
    GENUINE: {
        label: 'Genuine',
        name: 'genuine',
    },
    NALA: {
        label: 'Nala',
        name: 'nala',
    },
    SANDBOX: {
        label: 'Sandbox',
        name: 'sandbox',
    },
};

export const QUICK_ACTION = {
    SAVE: 'save',
    DUPLICATE: 'duplicate',
    PUBLISH: 'publish',
    UNPUBLISH: 'unpublish',
    CANCEL: 'cancel',
    COPY: 'copy',
    LOCK: 'lock',
    DISCARD: 'discard',
    DELETE: 'delete',
    LOC: 'loc',
    VALIDATE: 'validate',
    LINK: 'link',
    REVERT: 'revert',
    CHECK_MODIFICATIONS: 'check-modifications',
    CREATE_VARIATION: 'create-variation',
    PREVIEW: 'preview',
    HISTORY: 'history',
};

export const FILTER_TYPE = {
    TEMPLATE: 'template',
    MARKET_SEGMENT: 'marketSegment',
    CUSTOMER_SEGMENT: 'customerSegment',
    PRODUCT: 'product',
    OFFER_TYPE: 'offerType',
    PLAN_TYPE: 'planType',
    WORKFLOW_STEP: 'workflowStep',
    PZN: 'pzn',
    TAG: 'tag',
    STATUS: 'status',
    PRODUCT_ARRANGEMENT_CODE: 'productArrangementCode',
    CREATED_BY: 'createdBy',
};

export const FRAGMENT_STATUS = {
    PUBLISHED: 'PUBLISHED',
    DRAFT: 'DRAFT',
    MODIFIED: 'MODIFIED',
    NEW: 'NEW',
    UNPUBLISHED: 'UNPUBLISHED',
};

export const FRAGMENT_STATUS_OPTIONS = [
    { id: FRAGMENT_STATUS.PUBLISHED, title: 'Published' },
    { id: FRAGMENT_STATUS.DRAFT, title: 'Draft' },
    { id: FRAGMENT_STATUS.NEW, title: 'New' },
    { id: FRAGMENT_STATUS.MODIFIED, title: 'Modified' },
    { id: FRAGMENT_STATUS.UNPUBLISHED, title: 'Unpublished' },
];

export const TABLE_TYPE = {
    OFFERS: 'offers',
    CARDS: 'cards',
    COLLECTIONS: 'collections',
    PLACEHOLDERS: 'placeholders',
    BASELINES: 'baselines',
};

export const PLACEHOLDER_CTA_SURFACES = ['acom', 'acom-cc', 'acom-dc', 'express', 'sandbox', 'nala', 'brand-concierge'];

/** Plain preview origin — use for direct `.json` lookups (e.g. fil_PH placeholder fallback). */
export const ODIN_PREVIEW_ORIGIN = 'https://odinpreview.corp.adobe.com';

export const BULK_PUBLISH_PROJECT_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2J1bGstcHVibGlzaC1wcm9qZWN0';

// Contract: every value except LOCKED must match PROJECT_STATUS in
// io/studio/src/bulk-publish/project.js (IO side). LOCKED is client-side only — no IO writer sets it.
export const BULK_PUBLISH_STATUS = {
    DRAFT: 'Draft',
    PUBLISHING: 'Publishing',
    PUBLISHED: 'Published',
    PARTIALLY_PUBLISHED: 'Partially published',
    FAILED: 'Failed',
    LOCKED: 'Locked',
    REVERTING: 'Reverting',
    REVERTED: 'Reverted',
};

export const BULK_PUBLISH_PROJECTS_FOLDER = 'bulk-publish-projects';

export const BULK_EDIT_PROJECTS_FOLDER = 'bulk-edit-projects';

export const BULK_EDIT_PROJECT_MODEL_ID = 'L2NvbmYvbWFzL3NldHRpbmdzL2RhbS9jZm0vbW9kZWxzL2J1bGstZWRpdC1wcm9qZWN0';

export const BULK_EDIT_STATUS = {
    DRAFT: 'Draft',
    APPLYING: 'Applying',
    APPLIED: 'Applied',
    PARTIALLY_APPLIED: 'Partially applied',
    FAILED: 'Failed',
    REVERTING: 'Reverting',
    REVERTED: 'Reverted',
    LOCKED: 'Locked',
};

/**
 * Compat version of the card.
 * 0: assumed version for fragments before compat version was introduced.
 * see web-components/src/compat-version.js for more details.
 */
export const COMPAT_VERSION = COMPAT_VERSION_GLOBAL_PROMO_CODE;

/** Freyja fragments API root on the preview origin — use as `preview.url` in pipeline contexts. */
export const ODIN_PREVIEW_FRAGMENTS_URL = `${ODIN_PREVIEW_ORIGIN}/adobe/contentFragments`;

export const VARIATION_TAB_NAME = {
    LOCALE: 'locale',
    PROMOTION: 'promotion',
    GROUPED: 'grouped',
};

export const BASELINE_VARIATION = {
    TEXT: 'Baseline variation',
    TOOLTIP_TEXT:
        'This variation is the baseline for the project and inherits all geos tagged in the project. Any additional variations tagged with specific geos will override the baseline.',
};

export const STAGED = {
    NAME: 'staged',
    TAG: 'mas:studio/internal/staged',
    DIALOG_CONFIRM_TEXT:
        'This fragment is currently flagged as Staged. It may contain incomplete or unverified updates. Review the content carefully before publishing to production.',
    DIALOG_CONFIRM_MULTIPLE_TEXT:
        'Some of the selected fragments are currently flagged as Staged. It may contain incomplete or unverified updates. Review the content carefully before publishing to production.',
    DIALOG_TITLE: 'Staged content warning',
};
