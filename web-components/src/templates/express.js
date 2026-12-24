import {
    SimplifiedPricingExpress,
    SIMPLIFIED_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
} from '../variants/simplified-pricing-express.js';
import {
    FullPricingExpress,
    FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
} from '../variants/full-pricing-express.js';
import {
    CompareChartColumn,
    COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
} from '../variants/compare-chart-column.js';
import { registerTemplates } from './register.js';

registerTemplates([
    [
        'simplified-pricing-express',
        SimplifiedPricingExpress,
        SIMPLIFIED_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        SimplifiedPricingExpress.variantStyle,
    ],
    [
        'full-pricing-express',
        FullPricingExpress,
        FULL_PRICING_EXPRESS_AEM_FRAGMENT_MAPPING,
        FullPricingExpress.variantStyle,
    ],
    [
        'compare-chart-column',
        CompareChartColumn,
        COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
        CompareChartColumn.variantStyle,
    ],
]);
