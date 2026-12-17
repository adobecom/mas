import {
    AHTryBuyWidget,
    AH_TRY_BUY_WIDGET_AEM_FRAGMENT_MAPPING,
} from '../variants/ah-try-buy-widget.js';
import {
    AHPromotedPlans,
    AH_PROMOTED_PLANS_AEM_FRAGMENT_MAPPING,
} from '../variants/ah-promoted-plans.js';
import { Mini, MINI_AEM_FRAGMENT_MAPPING } from '../variants/mini.js';
import { registerTemplates } from './register.js';

registerTemplates([
    [
        'ah-try-buy-widget',
        AHTryBuyWidget,
        AH_TRY_BUY_WIDGET_AEM_FRAGMENT_MAPPING,
        AHTryBuyWidget.variantStyle,
    ],
    [
        'ah-promoted-plans',
        AHPromotedPlans,
        AH_PROMOTED_PLANS_AEM_FRAGMENT_MAPPING,
        AHPromotedPlans.variantStyle,
    ],
    ['mini', Mini, MINI_AEM_FRAGMENT_MAPPING, Mini.variantStyle],
]);
