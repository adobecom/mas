import { FriesCard, FRIES_AEM_FRAGMENT_MAPPING } from '../variants/fries.js';
import { registerTemplates } from './register.js';

registerTemplates([
    ['fries', FriesCard, FRIES_AEM_FRAGMENT_MAPPING, FriesCard.variantStyle],
]);
