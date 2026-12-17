import { Pro, PRO_AEM_FRAGMENT_MAPPING } from '../variants/pro.js';
import {
    CompareChartColumn,
    COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
} from '../variants/compare-chart-column.js';
import { registerTemplates } from './register.js';

registerTemplates([
    ['pro', Pro, PRO_AEM_FRAGMENT_MAPPING, Pro.variantStyle],
    [
        'compare-chart-column',
        CompareChartColumn,
        COMPARE_CHART_COLUMN_AEM_FRAGMENT_MAPPING,
        CompareChartColumn.variantStyle,
    ],
]);
