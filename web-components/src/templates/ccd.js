import {
    CCDSlice,
    CCD_SLICE_AEM_FRAGMENT_MAPPING,
} from '../variants/ccd-slice.js';
import {
    CCDSuggested,
    CCD_SUGGESTED_AEM_FRAGMENT_MAPPING,
} from '../variants/ccd-suggested.js';
import { Mini, MINI_AEM_FRAGMENT_MAPPING } from '../variants/mini.js';
import { registerTemplates } from './register.js';

registerTemplates([
    [
        'ccd-slice',
        CCDSlice,
        CCD_SLICE_AEM_FRAGMENT_MAPPING,
        CCDSlice.variantStyle,
    ],
    [
        'ccd-suggested',
        CCDSuggested,
        CCD_SUGGESTED_AEM_FRAGMENT_MAPPING,
        CCDSuggested.variantStyle,
    ],
    ['mini', Mini, MINI_AEM_FRAGMENT_MAPPING, Mini.variantStyle],
]);
