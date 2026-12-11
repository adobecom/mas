import { Catalog, CATALOG_AEM_FRAGMENT_MAPPING } from '../variants/catalog.js';
import { registerTemplates } from './register.js';

registerTemplates([
    ['catalog', Catalog, CATALOG_AEM_FRAGMENT_MAPPING, Catalog.variantStyle],
]);
