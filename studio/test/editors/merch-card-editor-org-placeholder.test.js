import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { CARD_MODEL_PATH } from '../../src/constants.js';

describe('merch-card-editor Org placeholder', () => {
    it('hints the usual org values on the Org field', async () => {
        const editor = document.createElement('merch-card-editor');
        editor.isVariation = false;
        editor.fragmentStore = generateFragmentStore(
            new Fragment({
                id: 'org-placeholder-test',
                path: '/content/dam/mas/acom/en_US/org-placeholder-test',
                model: { path: CARD_MODEL_PATH },
                tags: [],
                fields: [
                    { name: 'variant', values: ['catalog'] },
                    ...[
                        'size',
                        'cardName',
                        'osi',
                        'cardTitle',
                        'description',
                        'ctas',
                        'prices',
                        'subtitle',
                        'backgroundImage',
                        'backgroundImageAltText',
                    ].map((name) => ({ name, values: [] })),
                ],
            }),
            null,
            { lazy: true },
        );
        editor.baselinesController.hostUpdate = () => {};
        document.body.append(editor);
        await editor.updateComplete;

        const placeholder = editor.querySelector('#fragment-org').getAttribute('placeholder');
        expect(placeholder).to.equal('i.e. MERCH, OPT, EDU, HOMEPAGE');

        editor.remove();
        editor.fragmentStore.previewStore.dispose();
    });
});
