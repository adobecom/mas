import { PRICE_PATTERN, DOCS_GALLERY_PATH } from '../../../utils/commerce.js';

export const FeatureName = 'Merch Acom Cards Feature';
export const features = [
    // PLANS CARDS
    {
        tcid: '0',
        name: '@MAS-Plans',
        path: DOCS_GALLERY_PATH.PLANS.US,
        data: {
            id: '5a5ca143-a417-4087-b466-5b72ac68a830',
            title: 'Acrobat Pro',
            promoText: 'Save over 30% with an annual plan.',
            description: 'Create, edit, sign, and manage your PDFs — quickly, easily, anywhere.',
            planTypeText: 'Annual, billed monthly',
            price: PRICE_PATTERN.US.mo,
            cta: 'Buy now',
            ctaOsi: 'yIcVsmjmQCHKQ-TvUJxH3-kop4ifvwoMBBzVg3qfaTg',
            iconUrl: 'https://www.adobe.com/cc-shared/assets/img/product-icons/svg/acrobat-pro.svg',
            seeAllPlansText: 'See all plans & pricing details',
            stockCheckboxLabel: 'Add a 30-day free trial of Adobe Stock.*',
        },
        browserParams: '?theme=darkest',
        tags: '@mas-docs @mas-acom @mas-plans-card @commerce @smoke @regression @milo',
    },
    {
        tcid: '1',
        name: '@MAS-Plans-CSS',
        path: DOCS_GALLERY_PATH.PLANS.US,
        data: { id: '8373b5c2-69e6-4e9c-befc-b424dd33469b' },
        browserParams: '?theme=darkest',
        tags: '@mas-docs @mas-acom @mas-plans-card @commerce @smoke @regression @milo',
    },
    {
        tcid: '2',
        name: '@MAS-Plans-Students-CSS',
        path: DOCS_GALLERY_PATH.PLANS.US,
        data: { id: 'dfc2eede-7e88-4ed3-b96c-f5214472dfcf' },
        browserParams: '?theme=darkest',
        tags: '@mas-docs @mas-acom @mas-plans-card @commerce @smoke @regression @milo',
    },
    {
        tcid: '3',
        name: '@MAS-Plans-CA-Visitor',
        path: DOCS_GALLERY_PATH.PLANS.CA_VISITOR,
        data: { id: '5a5ca143-a417-4087-b466-5b72ac68a830', badgeText: 'CANADA', price: PRICE_PATTERN.CA.mo },
        browserParams: '?theme=darkest',
        tags: '@mas-docs @mas-acom @mas-plans-card @commerce @smoke @regression @milo @regional-variation',
    },
    {
        tcid: '4',
        name: '@MAS-Plans-Row-Height-Sync',
        path: DOCS_GALLERY_PATH.PLANS.US,
        data: {},
        browserParams: '?theme=darkest',
        tags: '@mas-docs @mas-acom @mas-plans-card @regression @milo',
    },
];
