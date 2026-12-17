import {
    BrandConciergeProduct,
    BRAND_CONCIERGE_PRODUCT_AEM_FRAGMENT_MAPPING,
} from '../variants/brand-concierge-product.js';
import { registerTemplates } from './register.js';

registerTemplates([
    [
        'brand-concierge-product',
        BrandConciergeProduct,
        BRAND_CONCIERGE_PRODUCT_AEM_FRAGMENT_MAPPING,
        BrandConciergeProduct.variantStyle,
    ],
]);
