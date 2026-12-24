import {
    Plans,
    PLANS_AEM_FRAGMENT_MAPPING,
    PLANS_EDUCATION_AEM_FRAGMENT_MAPPING,
    PLANS_STUDENTS_AEM_FRAGMENT_MAPPING,
} from '../variants/plans.js';
import {
    PlansV2,
    PLANS_V2_AEM_FRAGMENT_MAPPING,
} from '../variants/plans-v2.js';
import { Pro, PRO_AEM_FRAGMENT_MAPPING } from '../variants/pro.js';
import { Segment, SEGMENT_AEM_FRAGMENT_MAPPING } from '../variants/segment.js';
import {
    SpecialOffer,
    SPECIAL_OFFERS_AEM_FRAGMENT_MAPPING,
} from '../variants/special-offer.js';
import { Product, PRODUCT_AEM_FRAGMENT_MAPPING } from '../variants/product.js';
import {
    ProductC2,
    PRODUCT_C2_AEM_FRAGMENT_MAPPING,
} from '../variants/product-c2.js';
import {
    ProductPricing,
    PRODUCT_PRICING_AEM_FRAGMENT_MAPPING,
} from '../variants/product-pricing.js';
import {
    MiniCompareChart,
    MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
} from '../variants/mini-compare-chart.js';
import {
    MiniCompareChartMweb,
    MINI_COMPARE_CHART_MWEB_AEM_FRAGMENT_MAPPING,
} from '../variants/mini-compare-chart-mweb.js';
import { Image, IMAGE_AEM_FRAGMENT_MAPPING } from '../variants/image.js';
import { Media, MEDIA_AEM_FRAGMENT_MAPPING } from '../variants/media.js';
import {
    CompareChartColumn,
    COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
} from '../variants/compare-chart-column.js';
import { InlineHeading } from '../variants/inline-heading.js';
import { registerTemplates } from './register.js';

registerTemplates([
    [
        'plans',
        Plans,
        PLANS_AEM_FRAGMENT_MAPPING,
        Plans.variantStyle,
        Plans.collectionOptions,
    ],
    [
        'plans-students',
        Plans,
        PLANS_STUDENTS_AEM_FRAGMENT_MAPPING,
        Plans.variantStyle,
        Plans.collectionOptions,
    ],
    [
        'plans-education',
        Plans,
        PLANS_EDUCATION_AEM_FRAGMENT_MAPPING,
        Plans.variantStyle,
        Plans.collectionOptions,
    ],
    [
        'plans-v2',
        PlansV2,
        PLANS_V2_AEM_FRAGMENT_MAPPING,
        PlansV2.variantStyle,
        PlansV2.collectionOptions,
    ],
    ['pro', Pro, PRO_AEM_FRAGMENT_MAPPING, Pro.variantStyle],
    ['segment', Segment, SEGMENT_AEM_FRAGMENT_MAPPING, Segment.variantStyle],
    [
        'special-offers',
        SpecialOffer,
        SPECIAL_OFFERS_AEM_FRAGMENT_MAPPING,
        SpecialOffer.variantStyle,
    ],
    ['product', Product, PRODUCT_AEM_FRAGMENT_MAPPING, Product.variantStyle],
    [
        'product-c2',
        ProductC2,
        PRODUCT_C2_AEM_FRAGMENT_MAPPING,
        ProductC2.variantStyle,
    ],
    [
        'product-pricing',
        ProductPricing,
        PRODUCT_PRICING_AEM_FRAGMENT_MAPPING,
        ProductPricing.variantStyle,
    ],
    [
        'mini-compare-chart',
        MiniCompareChart,
        MINI_COMPARE_CHART_AEM_FRAGMENT_MAPPING,
        MiniCompareChart.variantStyle,
    ],
    [
        'mini-compare-chart-mweb',
        MiniCompareChartMweb,
        MINI_COMPARE_CHART_MWEB_AEM_FRAGMENT_MAPPING,
        MiniCompareChartMweb.variantStyle,
    ],
    ['image', Image, IMAGE_AEM_FRAGMENT_MAPPING, Image.variantStyle],
    ['media', Media, MEDIA_AEM_FRAGMENT_MAPPING, Media.variantStyle],
    [
        'compare-chart-column',
        CompareChartColumn,
        COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
        CompareChartColumn.variantStyle,
    ],
    ['inline-heading', InlineHeading],
]);
