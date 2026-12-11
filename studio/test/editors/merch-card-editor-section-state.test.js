import { expect } from '@open-wc/testing';
import '../../src/swc.js';
import { SECTION_FIELD_NAMES, OPTIONAL_SECTIONS, computeSectionState } from '../../src/editors/merch-card-editor.js';
import { Fragment } from '../../src/aem/fragment.js';
import generateFragmentStore from '../../src/reactivity/source-fragment-store.js';
import { buildBaselineParent } from '../../src/baselines/baseline-model.js';

const compute = (title, states, options = {}) =>
    computeSectionState(SECTION_FIELD_NAMES[title], {
        getFieldState: (name) => states[name] ?? 'no-parent',
        ...options,
    });

const layer = (id, fields) => ({
    id,
    fields: Object.entries(fields).map(([name, value]) => ({ name, values: [value] })),
});

describe('merch-card-editor section state', () => {
    it('every section has a field list', () => {
        for (const title of ['Card framework', 'Card header', 'Price and Promo', 'Product description', 'Call to action']) {
            expect(SECTION_FIELD_NAMES[title], title).to.be.an('array').that.is.not.empty;
        }
        for (const section of OPTIONAL_SECTIONS) {
            expect(SECTION_FIELD_NAMES[section.title]).to.deep.equal(section.fields);
        }
    });

    describe('state and count', () => {
        it('is inherited when fields are inherited or same as parent', () => {
            const result = compute('Card header', { cardTitle: 'inherited', mnemonicIcon: 'same-as-parent' });
            expect(result.state).to.equal('inherited');
            expect(result.count).to.deep.equal({ overridden: 0, total: 2 });
        });

        it('is partly overridden when some fields are overridden', () => {
            const result = compute('Card header', { cardTitle: 'overridden', mnemonicIcon: 'inherited' });
            expect(result.state).to.equal('partly overridden');
            expect(result.count).to.deep.equal({ overridden: 1, total: 2 });
        });

        it('counts a field without parent value in the total', () => {
            const result = compute('Card header', { cardTitle: 'overridden' });
            expect(result.state).to.equal('partly overridden');
            expect(result.count).to.deep.equal({ overridden: 1, total: 2 });
        });

        it('is all overridden when every field is overridden', () => {
            const result = compute('Card header', { cardTitle: 'overridden', mnemonicIcon: 'overridden' });
            expect(result.state).to.equal('all overridden');
            expect(result.count).to.deep.equal({ overridden: 2, total: 2 });
        });

        it('is none when no field has a parent', () => {
            const result = compute('Card header', {});
            expect(result).to.deep.equal({ state: 'none', count: { overridden: 0, total: 2 }, source: '', layers: [] });
        });
    });

    describe('layers', () => {
        it('lists the layers of counted inherited fields lowest first', () => {
            const two = compute(
                'Card header',
                { cardTitle: 'inherited', mnemonicIcon: 'inherited' },
                { sources: { cardTitle: 'segment', mnemonicIcon: 'offer' } },
            );
            expect(two.layers).to.deep.equal(['offer', 'segment']);
            expect(two.source).to.equal('market segment');

            const three = compute(
                'FAQs',
                { description: 'inherited', shortDescription: 'inherited', callout: 'inherited' },
                { sources: { description: 'segment', shortDescription: 'template', callout: 'offer' } },
            );
            expect(three.layers).to.deep.equal(['offer', 'template', 'segment']);
        });

        it('leaves overridden fields out of the layers', () => {
            const result = compute(
                'Card header',
                { cardTitle: 'overridden', mnemonicIcon: 'inherited' },
                { sources: { cardTitle: 'segment', mnemonicIcon: 'offer' } },
            );
            expect(result.layers).to.deep.equal(['offer']);
        });

        it('leaves no-parent and overridden fields out of the layers', () => {
            const result = compute(
                'FAQs',
                { description: 'overridden', shortDescription: 'inherited' },
                { sources: { description: 'segment', shortDescription: 'template', callout: 'offer' } },
            );
            expect(result.layers).to.deep.equal(['template']);
            expect(result.source).to.equal('market segment');
            expect(result.count).to.deep.equal({ overridden: 1, total: 3 });
        });

        it('has no layers for a variation', () => {
            const result = compute(
                'Card header',
                { cardTitle: 'inherited', mnemonicIcon: 'inherited' },
                { sources: { cardTitle: 'segment', mnemonicIcon: 'offer' }, isVariation: true },
            );
            expect(result.layers).to.deep.equal([]);
            expect(result.source).to.equal('default fragment');
        });
    });

    describe('source', () => {
        const states = { cardTitle: 'inherited', mnemonicIcon: 'inherited' };
        const sourcesOf = (baselines) => buildBaselineParent(baselines, null).sources;

        it('is product for an offer baseline', () => {
            const sources = sourcesOf({ offerBaseline: layer('o', { cardTitle: 'A', mnemonicIcon: 'i' }) });
            expect(compute('Card header', states, { sources }).source).to.equal('product');
        });

        it('is template for a fragment baseline', () => {
            const sources = sourcesOf({ fragmentBaseline: layer('t', { cardTitle: 'A', mnemonicIcon: 'i' }) });
            expect(compute('Card header', states, { sources }).source).to.equal('template');
        });

        it('is market segment for a segment baseline', () => {
            const sources = sourcesOf({ fragmentSegmentBaseline: layer('s', { cardTitle: 'A', mnemonicIcon: 'i' }) });
            expect(compute('Card header', states, { sources }).source).to.equal('market segment');
        });

        it('picks the most specific layer when layers are mixed', () => {
            const sources = sourcesOf({
                offerBaseline: layer('o', { cardTitle: 'A' }),
                fragmentSegmentBaseline: layer('s', { mnemonicIcon: 'i' }),
            });
            expect(compute('Card header', states, { sources }).source).to.equal('market segment');
        });

        it('keeps the baseline source when every field is overridden', () => {
            const sources = sourcesOf({ fragmentBaseline: layer('t', { cardTitle: 'A', mnemonicIcon: 'i' }) });
            const result = compute('Card header', { cardTitle: 'overridden', mnemonicIcon: 'overridden' }, { sources });
            expect(result.state).to.equal('all overridden');
            expect(result.source).to.equal('template');
        });

        it('is default fragment for a variation even when values came from a baseline', () => {
            const sources = { cardTitle: 'offer', mnemonicIcon: 'offer' };
            expect(compute('Card header', states, { sources, isVariation: true }).source).to.equal('default fragment');
        });
    });

    describe('editor', () => {
        const stores = [];
        const makeEditor = (fields, isVariation = false) => {
            const editor = document.createElement('merch-card-editor');
            editor.isVariation = isVariation;
            const store = generateFragmentStore(
                new Fragment({
                    id: 'section-state-card',
                    path: '/content/dam/mas/nala/en_US/section-state-card',
                    model: { path: '/conf/mas/settings/dam/cfm/models/card' },
                    tags: [],
                    fields: [{ name: 'variant', values: ['catalog'] }, ...fields],
                }),
                null,
                { lazy: true },
            );
            stores.push(store);
            editor.fragmentStore = store;
            return editor;
        };

        after(() => stores.forEach((store) => store.dispose?.()));

        it('computes the section state of a fragment from its baselines', () => {
            const editor = makeEditor([
                { name: 'cardTitle', values: ['Own title'] },
                { name: 'mnemonicIcon', values: [''] },
            ]);
            const { fragment, sources } = buildBaselineParent(
                { fragmentBaseline: layer('t', { cardTitle: 'Base title', mnemonicIcon: 'icon.svg' }) },
                editor.fragment,
            );
            editor.baselinesController.parent = fragment;
            expect(editor.sectionState('Card header', sources)).to.deep.equal({
                state: 'partly overridden',
                count: { overridden: 1, total: 2 },
                source: 'template',
                layers: ['template'],
            });
        });

        const makeBaselineEditor = () => {
            const editor = makeEditor([
                { name: 'cardTitle', values: ['Own title'] },
                { name: 'mnemonicIcon', values: [''] },
            ]);
            const { fragment, sources } = buildBaselineParent(
                { fragmentBaseline: layer('t', { cardTitle: 'Base title', mnemonicIcon: 'icon.svg' }) },
                editor.fragment,
            );
            editor.baselinesController.parent = fragment;
            editor.baselinesController.sources = sources;
            return editor;
        };

        it('uses the baselines controller sources by default', () => {
            expect(makeBaselineEditor().sectionState('Card header')).to.deep.equal({
                state: 'partly overridden',
                count: { overridden: 1, total: 2 },
                source: 'template',
                layers: ['template'],
            });
        });

        it('lets the sources argument override the controller sources', () => {
            const result = makeBaselineEditor().sectionState('Card header', { cardTitle: 'offer', mnemonicIcon: 'offer' });
            expect(result.source).to.equal('product');
        });

        it('reports the default fragment as the source of a variation whatever the controller holds', () => {
            const editor = makeEditor([{ name: 'cardTitle', values: ['Own title'] }], true);
            editor.localeDefaultFragment = new Fragment({
                fields: [
                    { name: 'cardTitle', values: ['Default title'] },
                    { name: 'mnemonicIcon', values: ['icon.svg'] },
                ],
            });
            editor.baselinesController.sources = { cardTitle: 'template', mnemonicIcon: 'template' };
            expect(editor.sectionState('Card header').source).to.equal('default fragment');
        });

        it('reports the default fragment as the source of a variation', () => {
            const editor = makeEditor([{ name: 'cardTitle', values: ['Own title'] }], true);
            editor.localeDefaultFragment = new Fragment({
                fields: [
                    { name: 'cardTitle', values: ['Default title'] },
                    { name: 'mnemonicIcon', values: ['icon.svg'] },
                ],
            });
            const result = editor.sectionState('Card header', { cardTitle: 'offer' });
            expect(result.source).to.equal('default fragment');
            expect(result.state).to.equal('partly overridden');
        });

        it('counts every section field on a variation', () => {
            const editor = makeEditor([{ name: 'cardTitle', values: ['Own title'] }], true);
            editor.localeDefaultFragment = new Fragment({ fields: [{ name: 'cardTitle', values: ['Default title'] }] });
            const result = editor.sectionState('Card header');
            expect(editor.getFieldState('mnemonicIcon')).to.not.equal('no-parent');
            expect(result.count).to.deep.equal({ overridden: 1, total: 2 });
            expect(result.state).to.equal('partly overridden');
        });

        it('leaves settings out of the section count', () => {
            const editor = makeEditor([{ name: 'showSecureLabel', values: ['false'] }], true);
            editor.localeDefaultFragment = new Fragment({ fields: [{ name: 'showSecureLabel', values: ['true'] }] });
            expect(editor.getFieldState('showSecureLabel')).to.equal('overridden');
            const result = editor.sectionState('Call to action');
            expect(result.count).to.deep.equal({ overridden: 0, total: 1 });
            expect(result.state).to.equal('inherited');
        });

        it('offers no Edit for sections with nothing to inherit', () => {
            const editor = makeBaselineEditor();
            expect(editor.canEditSection('Price and Promo')).to.be.false;
            expect(editor.canEditSection('Meta data')).to.be.false;
            expect(editor.canEditSection('Product description')).to.be.false;
            expect(editor.isSectionReadOnly('Price and Promo')).to.be.false;
            expect(editor.canEditSection('Card header')).to.be.true;
        });
    });
});
