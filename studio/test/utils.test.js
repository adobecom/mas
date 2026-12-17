import { expect } from '@open-wc/testing';
import sinon from 'sinon';
import {
    buildCardsDeepLink,
    buildProjectDeepLink,
    formatAuthorPath,
    generateLinkToUse,
    generateFieldLink,
    getFragmentPartsToUse,
    camelToTitle,
    stripHtml,
    previewValue,
    scrubUrls,
    logError,
    parseStudioDeepLinksFromText,
    hasNonEmptyCompareChart,
    matchesContentTypeFilter,
    resolveContentTypeFilters,
    createKeyedAsyncLoader,
    getCreateProjectErrorMessage,
    classifyVariationsToDelete,
    extractImageUrl,
    getFragmentEditorUrl,
    resolvePromoVariationDefaultCard,
    previewFragmentOnPage,
} from '../src/utils.js';
import { buildPictureInnerMarkup } from '../../web-components/src/image-markup.js';
import {
    CARD_MODEL_PATH,
    COLLECTION_MODEL_PATH,
    COMPARE_CHART_FIELD,
    TAG_MERCH_CARD,
    TAG_COMPARE_CHART,
    TAG_MERCH_CARD_COLLECTION,
    TAG_MODEL_ID_MAPPING,
    STATUS_PUBLISHED,
} from '../src/constants.js';

describe('previewFragmentOnPage', () => {
    let open;
    const fragment = {
        id: '0ef2a804-e788-4959-abb8-b4d96a18b0ef',
        path: '/content/dam/mas/acom/en_US/card',
        model: { path: CARD_MODEL_PATH },
        status: STATUS_PUBLISHED,
    };

    beforeEach(() => {
        open = sinon.stub(window, 'open');
    });

    afterEach(() => {
        sinon.restore();
    });

    it('keeps published acom cards on Milo', () => {
        previewFragmentOnPage(fragment);
        expect(open.firstCall.args).to.deep.equal([
            `https://milo.adobe.com/merch/mas/preview?fragment-id=${fragment.id}&content-type=merch-card&locale=en_US&mas.preview=on`,
            '_blank',
        ]);
    });

    it('keeps unpublished acom cards on the Milo preview host', () => {
        previewFragmentOnPage({ ...fragment, status: 'DRAFT' });
        expect(new URL(open.firstCall.args[0]).hostname).to.equal('main--milo--adobecom.aem.page');
    });

    for (const surface of ['ccd', 'adobe-home', 'commerce']) {
        it(`opens published ${surface} cards in the same-origin preview with the light theme`, () => {
            previewFragmentOnPage({ ...fragment, path: `/content/dam/mas/${surface}/fr_FR/card` });
            const url = new URL(open.firstCall.args[0]);
            expect(url.origin).to.equal(window.location.origin);
            expect(url.pathname).to.equal('/web-components/docs/mas-preview.html');
            expect(Object.fromEntries(url.searchParams)).to.deep.equal({
                'fragment-id': fragment.id,
                'content-type': 'merch-card',
                locale: 'fr_FR',
                theme: 'light',
            });
        });
    }

    it('enables unpublished content for non-Milo collections', () => {
        previewFragmentOnPage({
            ...fragment,
            path: '/content/dam/mas/ccd/en_US/collection',
            model: { path: COLLECTION_MODEL_PATH },
            status: 'DRAFT',
        });
        const params = new URL(open.firstCall.args[0]).searchParams;
        expect(params.get('content-type')).to.equal('merch-card-collection');
        expect(params.get('mas.preview')).to.equal('on');
        expect(params.get('theme')).to.equal('light');
    });

    it('does not change routing for surfaces outside this ticket', () => {
        previewFragmentOnPage({ ...fragment, path: '/content/dam/mas/express/en_US/card' });
        expect(new URL(open.firstCall.args[0]).hostname).to.equal('milo.adobe.com');
    });

    it('does not open a window without a fragment id', () => {
        previewFragmentOnPage({});
        expect(open.called).to.be.false;
    });
});

function mockFragmentForCode(modelPath, id = 'frag-123', title = 'CC Plans Merch Card: CC Pro: Business') {
    return {
        id,
        model: { path: modelPath },
        title,
        getField: (name) => {
            const fields = {
                name: { values: ['card-name'] },
                cardTitle: { values: ['Creative Cloud'] },
                variant: { values: ['plans'] },
            };
            return fields[name] || null;
        },
        getTagTitle: () => null,
    };
}

describe('getFragmentEditorUrl', () => {
    let originalHash;

    beforeEach(() => {
        originalHash = window.location.hash;
        window.location.hash = '';
    });

    afterEach(() => {
        window.location.hash = originalHash;
    });

    it('returns the fragment editor URL without a path', () => {
        expect(getFragmentEditorUrl('test-id')).to.equal('#page=fragment-editor&fragmentId=test-id');
    });

    it('encodes fragment ids and preserves special characters in the current path', () => {
        window.location.hash = '#page=content&path=acom%2Ffolder%20%26%20name';
        expect(getFragmentEditorUrl('id&other=value')).to.equal(
            '#page=fragment-editor&fragmentId=id%26other%3Dvalue&path=acom%2Ffolder%20%26%20name',
        );
    });
});

describe('formatAuthorPath', () => {
    it('inserts the content type right after the surface', () => {
        expect(formatAuthorPath('merch-card', 'ACOM / Catalog / Teams')).to.equal('ACOM / merch-card / Catalog / Teams');
    });

    it('returns the parts unchanged without a content type', () => {
        expect(formatAuthorPath('', 'ACOM / Catalog')).to.equal('ACOM / Catalog');
    });

    it('returns an empty string for empty parts', () => {
        expect(formatAuthorPath('merch-card', '')).to.equal('');
    });

    it('keeps separators inside a title', () => {
        expect(formatAuthorPath('merch-card-collection', 'ACOM / A / B')).to.equal('ACOM / merch-card-collection / A / B');
    });
});

describe('generateLinkToUse', () => {
    it('builds the path as surface / content type / parts', () => {
        const { authorPath } = generateLinkToUse(mockFragmentForCode(CARD_MODEL_PATH), 'acom', 'content');
        expect(authorPath).to.match(/^ACOM \/ merch-card \//);
        expect(authorPath).to.not.match(/^merch-card:/);
    });

    it('puts the content type right after the surface for collections', () => {
        const fragment = mockFragmentForCode(COLLECTION_MODEL_PATH, 'frag-456', 'My Collection Title');
        expect(generateLinkToUse(fragment, 'acom', 'content').authorPath).to.equal(
            'ACOM / merch-card-collection / My Collection Title',
        );
    });

    it('appends fragment title to richText link text for cards', () => {
        const fragment = mockFragmentForCode(CARD_MODEL_PATH);
        const { authorPath, richText, href } = generateLinkToUse(fragment, 'acom', 'content');
        expect(authorPath).to.not.include('CC Plans Merch Card');
        expect(richText).to.include(`${authorPath} : ${fragment.title}`);
        expect(richText).to.include(href);
    });

    it('appends fragment title to richText link text for collections', () => {
        const fragment = mockFragmentForCode(COLLECTION_MODEL_PATH, 'frag-456', 'My Collection Title');
        const { authorPath, richText } = generateLinkToUse(fragment, 'acom', 'content');
        expect(authorPath).to.include('My Collection Title');
        expect(richText).to.include(`${authorPath} : ${fragment.title}`);
    });

    it('leaves richText unchanged when fragment has no title', () => {
        const fragment = mockFragmentForCode(CARD_MODEL_PATH, 'frag-123', '');
        const { authorPath, richText, href } = generateLinkToUse(fragment, 'acom', 'content');
        expect(richText).to.equal(`<a href="${href}" target="_blank">${authorPath}</a>`);
    });
});

describe('generateFieldLink', () => {
    function mockFragment(modelPath, id = 'frag-123') {
        return mockFragmentForCode(modelPath, id, 'Test Collection');
    }

    it('returns null for unknown model path', () => {
        const fragment = mockFragment('/unknown/model');
        expect(generateFieldLink(fragment, '/acom', 'prices')).to.be.null;
    });

    it('generates correct link for a card fragment', () => {
        const fragment = mockFragment(CARD_MODEL_PATH);
        const result = generateFieldLink(fragment, '/acom', 'content', 'prices');
        expect(result).to.not.be.null;
        expect(result.displayText).to.include('prices');
        expect(result.displayText).to.include('→');
        expect(result.href).to.include('content-type=merch-card');
        expect(result.href).to.include('page=content');
        expect(result.href).to.include('path=%2Facom');
        expect(result.href).to.include('query=frag-123');
        expect(result.href).to.include('field=prices');
        expect(result.richText).to.include('<a href=');
        expect(result.richText).to.include(result.displayText);
    });

    it('generates correct link for a collection fragment', () => {
        const fragment = mockFragment(COLLECTION_MODEL_PATH);
        const result = generateFieldLink(fragment, '/acom', 'content', 'description');
        expect(result).to.not.be.null;
        expect(result.href).to.include('content-type=merch-card-collection');
        expect(result.href).to.include('query=frag-123');
        expect(result.href).to.include('field=description');
    });

    it('uses mas-field display text and includes field name', () => {
        const fragment = mockFragment(CARD_MODEL_PATH);
        const result = generateFieldLink(fragment, '/acom', 'content', 'cardTitle');
        expect(result.displayText).to.include('mas-field:');
        expect(result.displayText).to.include('cardTitle');
    });

    it('defaults page to content for backward-compatible call signature', () => {
        const fragment = mockFragment(CARD_MODEL_PATH);
        const result = generateFieldLink(fragment, '/acom', 'prices');
        expect(result).to.not.be.null;
        expect(result.href).to.include('page=content');
        expect(result.href).to.include('field=prices');
    });

    it('returns null when fragment is null', () => {
        expect(generateFieldLink(null, '/acom', 'prices')).to.be.null;
    });
});

describe('generateLinkToUse', () => {
    function mockFragment(modelPath, id = 'frag-123', fields = {}) {
        return {
            id,
            model: { path: modelPath },
            title: 'Test Collection',
            getField: (name) => {
                const valuesByField = {
                    name: { values: ['card-name'] },
                    cardTitle: { values: ['Creative Cloud'] },
                    variant: { values: ['plans'] },
                    ...fields,
                };
                return valuesByField[name] || null;
            },
            getTagTitle: () => null,
        };
    }

    it('uses mas-compare-chart as content type for compare chart fragments', () => {
        const fragment = mockFragment(COLLECTION_MODEL_PATH, 'chart-123', {
            [COMPARE_CHART_FIELD]: { values: ['<mas-compare-chart></mas-compare-chart>'] },
        });
        const result = generateLinkToUse(fragment, '/acom', 'content');
        expect(result.href).to.include('content-type=mas-compare-chart');
        expect(result.href).to.include('query=chart-123');
    });

    it('keeps merch-card-collection as content type for regular collection fragments', () => {
        const fragment = mockFragment(COLLECTION_MODEL_PATH);
        const result = generateLinkToUse(fragment, '/acom', 'content');
        expect(result.href).to.include('content-type=merch-card-collection');
    });

    it('keeps merch-card-collection when the compareChart field exists but is empty', () => {
        const fragment = mockFragment(COLLECTION_MODEL_PATH, 'frag-789', {
            [COMPARE_CHART_FIELD]: { values: [''] },
        });
        const result = generateLinkToUse(fragment, '/acom', 'content');
        expect(result.href).to.include('content-type=merch-card-collection');
    });
});

describe('camelToTitle', () => {
    it('converts camelCase to title case', () => {
        expect(camelToTitle('cardTitle')).to.equal('Card Title');
    });

    it('handles multiple camelCase boundaries', () => {
        expect(camelToTitle('borderColor')).to.equal('Border Color');
    });

    it('capitalizes a single word', () => {
        expect(camelToTitle('badge')).to.equal('Badge');
    });

    it('handles consecutive transitions', () => {
        expect(camelToTitle('mnemonicIcon')).to.equal('Mnemonic Icon');
    });
});

describe('stripHtml', () => {
    it('strips HTML tags and returns text content', () => {
        expect(stripHtml('<p>Hello <strong>world</strong></p>')).to.equal('Hello world');
    });

    it('returns empty string for empty input', () => {
        expect(stripHtml('')).to.equal('');
    });

    it('returns plain text unchanged', () => {
        expect(stripHtml('no tags here')).to.equal('no tags here');
    });
});

describe('previewValue', () => {
    it('returns empty string for null/undefined values', () => {
        expect(previewValue(null)).to.equal('');
        expect(previewValue(undefined)).to.equal('');
        expect(previewValue([])).to.equal('');
    });

    it('returns empty string when first value is empty', () => {
        expect(previewValue([''])).to.equal('');
    });

    it('returns plain text as-is for short values', () => {
        expect(previewValue(['Creative Cloud Pro'])).to.equal('Creative Cloud Pro');
    });

    it('preserves full text without truncation', () => {
        const longText = 'A'.repeat(80);
        const result = previewValue([longText]);
        expect(result).to.equal(longText);
    });

    it('strips HTML from values containing angle brackets', () => {
        const htmlValue = '<p>Save 50% on <strong>all apps</strong></p>';
        const result = previewValue([htmlValue]);
        expect(result).to.equal('Save 50% on all apps');
        expect(result).to.not.include('<');
    });

    it('converts non-string values to string', () => {
        expect(previewValue([42])).to.equal('42');
        expect(previewValue([true])).to.equal('true');
    });

    it('decodes HTML entities instead of leaving them as literal text', () => {
        expect(previewValue(['US$69.99/mo&nbsp;US$34.99/mo'])).to.equal('US$69.99/mo US$34.99/mo');
    });

    it('decodes entities while preserving <s> tags for strikethrough prices', () => {
        const htmlValue = '<s>US$69.99/mo</s>&nbsp;US$34.99/mo';
        const result = previewValue([htmlValue]);
        expect(result).to.equal('<s>US$69.99/mo</s> US$34.99/mo');
    });
});

describe('scrubUrls', () => {
    it('passes non-string inputs through unchanged', () => {
        expect(scrubUrls(null)).to.be.null;
        expect(scrubUrls(undefined)).to.be.undefined;
        expect(scrubUrls(42)).to.equal(42);
    });

    it('leaves strings without URLs unchanged', () => {
        expect(scrubUrls('plain message')).to.equal('plain message');
    });

    it('collapses a URL to its origin, dropping path + query', () => {
        const out = scrubUrls('Failed to fetch https://api.example.com/v1/thing?token=SECRET now');
        expect(out).to.equal('Failed to fetch https://api.example.com now');
    });

    it('collapses multiple URLs in one string', () => {
        const out = scrubUrls('From https://a.com/x?t=1 to https://b.com/y?t=2 done');
        expect(out).to.equal('From https://a.com to https://b.com done');
    });

    it('replaces an unparseable URL-like token with [url-scrubbed]', () => {
        const out = scrubUrls('weird http://??? token');
        // Depending on URL parsing leniency this may be '[url-scrubbed]' or the origin.
        expect(out).to.not.include('???');
    });
});

describe('logError', () => {
    let errorStub;

    beforeEach(() => {
        errorStub = sinon.stub(console, 'error');
    });

    afterEach(() => {
        errorStub.restore();
    });

    it('logs label + name + scrubbed message for a standard Error', () => {
        const err = new Error('Request to https://api.example.com/v1/x?token=SECRET failed');
        logError('Op failed', err);
        expect(errorStub.firstCall.args[0]).to.include('Op failed');
        expect(errorStub.firstCall.args[0]).to.include('Error');
        expect(errorStub.firstCall.args[0]).to.include('https://api.example.com');
        expect(errorStub.firstCall.args[0]).to.not.include('token=SECRET');
    });

    it('logs a scrubbed stack trace separately when stack is present and differs from message', () => {
        const err = new Error('boom');
        err.stack = 'Error: boom\n  at fn (https://internal.adobe.io/secret?k=1:12:34)';
        logError('Op failed', err);
        // Two calls: message + stack
        expect(errorStub.callCount).to.be.at.least(2);
        const stackCall = errorStub.secondCall.args[0];
        expect(stackCall).to.include('https://internal.adobe.io');
        expect(stackCall).to.not.include('k=1');
    });

    it('handles non-Error thrown values', () => {
        logError('Op failed', 'string thrown');
        expect(errorStub.firstCall.args[0]).to.include('Op failed');
        expect(errorStub.firstCall.args[0]).to.include('string thrown');
    });

    it('handles null / undefined errors without throwing', () => {
        expect(() => logError('Op failed', null)).to.not.throw();
        expect(() => logError('Op failed', undefined)).to.not.throw();
    });
});

describe('buildCardsDeepLink', () => {
    const uuid = '00000000-0000-4000-8000-000000000001';

    it('builds merch-card URL', () => {
        const href = buildCardsDeepLink({ id: uuid, model: { path: CARD_MODEL_PATH } }, 'sandbox', 'content');
        expect(href).to.include('content-type=merch-card');
        expect(href).to.include(`query=${uuid}`);
        expect(href).to.include('path=sandbox');
    });

    it('builds merch-card-collection URL', () => {
        const href = buildCardsDeepLink({ id: uuid, model: { path: COLLECTION_MODEL_PATH } }, 'sandbox', 'content');
        expect(href).to.include('content-type=merch-card-collection');
        expect(href).to.include(`query=${uuid}`);
    });

    for (const [value, contentType] of [
        ['<table></table>', 'mas-compare-chart'],
        ['  ', 'merch-card-collection'],
    ]) {
        it(`builds ${contentType} URL for ${value.trim() ? 'populated' : 'empty'} compareChart fields`, () => {
            const href = buildCardsDeepLink(
                {
                    id: uuid,
                    model: { path: COLLECTION_MODEL_PATH },
                    fields: [{ name: COMPARE_CHART_FIELD, values: [value] }],
                },
                'sandbox',
            );
            expect(href).to.include(`content-type=${contentType}`);
            expect(href).to.include(`query=${uuid}`);
        });
    }

    it('returns null when fragment id is missing', () => {
        expect(buildCardsDeepLink({ model: { path: CARD_MODEL_PATH } }, 'sandbox', 'content')).to.be.null;
    });

    it('returns null when model path is not mapped', () => {
        expect(
            buildCardsDeepLink(
                { id: uuid, model: { path: '/conf/mas/settings/dam/cfm/models/unknown' } },
                'sandbox',
                'content',
            ),
        ).to.be.null;
    });

    it('yields no copy lines when linkable-shaped fragments lack id', () => {
        const linkable = [{ model: { path: CARD_MODEL_PATH } }, { model: { path: COLLECTION_MODEL_PATH } }];
        const lines = linkable.map((f) => buildCardsDeepLink(f, 'sandbox', 'content')).filter(Boolean);
        expect(lines).to.deep.equal([]);
    });
});

describe('buildProjectDeepLink', () => {
    it('builds a Studio editor URL from page, id param and surface', () => {
        const href = buildProjectDeepLink('bulkPublishEditor', 'bulkPublishProjectId', 'proj-123', 'acom');
        expect(href).to.equal(
            'https://mas.adobe.com/studio.html#page=bulkPublishEditor&bulkPublishProjectId=proj-123&path=acom',
        );
    });

    it('omits the surface when it is unknown', () => {
        const href = buildProjectDeepLink('promotions-editor', 'promotionId', 'promo-1');
        expect(href).to.equal('https://mas.adobe.com/studio.html#page=promotions-editor&promotionId=promo-1');
    });

    it('returns null when id is missing', () => {
        expect(buildProjectDeepLink('translation-editor', 'translationProjectId', null, 'acom')).to.be.null;
    });
});

describe('parseStudioDeepLinksFromText', () => {
    /** Same shape as the hash segment after `#` in Studio; parser only reads from `#`. */
    function hashLine(contentType, fragmentUuid, extra = '&page=content&path=test') {
        return `#content-type=${contentType}${extra}&query=${fragmentUuid}`;
    }

    it('parses a merch-card and a merch-card-collection line', () => {
        const text = [
            hashLine('merch-card', '00000000-0000-4000-8000-000000000001'),
            hashLine('merch-card-collection', '11111111-1111-4111-9111-111111111111'),
        ].join('\n');
        const parsed = parseStudioDeepLinksFromText(text);
        expect(parsed).to.have.length(2);
        expect(parsed[0]).to.deep.equal({
            contentType: 'merch-card',
            fragmentId: '00000000-0000-4000-8000-000000000001',
        });
        expect(parsed[1]).to.deep.equal({
            contentType: 'merch-card-collection',
            fragmentId: '11111111-1111-4111-9111-111111111111',
        });
    });

    it('returns empty array for empty, whitespace-only, or non-string input', () => {
        expect(parseStudioDeepLinksFromText('')).to.deep.equal([]);
        expect(parseStudioDeepLinksFromText('   \n  \t  ')).to.deep.equal([]);
        expect(parseStudioDeepLinksFromText(/** @type {any} */ (null))).to.deep.equal([]);
        expect(parseStudioDeepLinksFromText(/** @type {any} */ (undefined))).to.deep.equal([]);
        expect(parseStudioDeepLinksFromText(/** @type {any} */ (42))).to.deep.equal([]);
    });

    it('skips lines without hash fragment', () => {
        const text = ['noise-without-hash', hashLine('merch-card', '22222222-2222-4222-8222-222222222222')].join('\n');
        const parsed = parseStudioDeepLinksFromText(text);
        expect(parsed).to.have.length(1);
        expect(parsed[0].fragmentId).to.equal('22222222-2222-4222-8222-222222222222');
    });

    it('skips unsupported content-type', () => {
        const text = [
            hashLine('merch-card', '33333333-3333-4333-8333-333333333333'),
            hashLine('translation-project', '44444444-4444-4444-8444-444444444444'),
        ].join('\n');
        const parsed = parseStudioDeepLinksFromText(text);
        expect(parsed).to.have.length(1);
        expect(parsed[0].contentType).to.equal('merch-card');
    });

    it('skips query that is not a UUID', () => {
        const text = [
            hashLine('merch-card', 'not-a-uuid'),
            hashLine('merch-card', '55555555-5555-4555-8555-555555555555'),
        ].join('\n');
        const parsed = parseStudioDeepLinksFromText(text);
        expect(parsed).to.have.length(1);
        expect(parsed[0].fragmentId).to.equal('55555555-5555-4555-8555-555555555555');
    });

    it('skips lines with missing query param', () => {
        const raw = hashLine('merch-card', '66666666-6666-4666-8666-666666666666');
        const parsed = parseStudioDeepLinksFromText(raw.replace('query=', 'other='));
        expect(parsed).to.deep.equal([]);
    });

    it('parses valid entries from mixed noise and blank lines', () => {
        const text = [
            'ignored-plain-text',
            '',
            hashLine('merch-card', '77777777-7777-4777-8777-777777777777'),
            '\r',
            '#content-type=merch-card&query=88888888-8888-4888-8888-888888888888',
        ].join('\n');
        const parsed = parseStudioDeepLinksFromText(text);
        expect(parsed).to.have.length(2);
        expect(parsed.map((e) => e.fragmentId)).to.deep.equal([
            '77777777-7777-4777-8777-777777777777',
            '88888888-8888-4888-8888-888888888888',
        ]);
    });

    it('parses a mas-compare-chart entry', () => {
        const text = hashLine('mas-compare-chart', '99999999-9999-4999-8999-999999999999');
        const parsed = parseStudioDeepLinksFromText(text);
        expect(parsed).to.have.length(1);
        expect(parsed[0]).to.deep.equal({
            contentType: 'mas-compare-chart',
            fragmentId: '99999999-9999-4999-8999-999999999999',
        });
    });

    it('parses space-separated URLs (single-line input paste)', () => {
        const url1 = `https://mas.adobe.com/studio.html#content-type=merch-card&query=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
        const url2 = `https://mas.adobe.com/studio.html#content-type=merch-card-collection&query=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`;
        const parsed = parseStudioDeepLinksFromText(`${url1} ${url2}`);
        expect(parsed).to.have.length(2);
        expect(parsed[0]).to.deep.equal({ contentType: 'merch-card', fragmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
        expect(parsed[1]).to.deep.equal({
            contentType: 'merch-card-collection',
            fragmentId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        });
    });
});

describe('content-type-utils', () => {
    describe('hasNonEmptyCompareChart', () => {
        it('reads via getFieldValues, getField().values, and fields[]', () => {
            expect(hasNonEmptyCompareChart({ getFieldValues: (n) => (n === COMPARE_CHART_FIELD ? ['<table>'] : []) })).to.be
                .true;
            expect(hasNonEmptyCompareChart({ getField: (n) => (n === COMPARE_CHART_FIELD ? { values: ['<table>'] } : null) }))
                .to.be.true;
            expect(hasNonEmptyCompareChart({ fields: [{ name: COMPARE_CHART_FIELD, values: ['<table>'] }] })).to.be.true;
        });

        it('is false for empty, missing, or whitespace-only values', () => {
            expect(hasNonEmptyCompareChart(undefined)).to.be.false;
            expect(hasNonEmptyCompareChart({ fields: [] })).to.be.false;
            expect(hasNonEmptyCompareChart({ fields: [{ name: COMPARE_CHART_FIELD, values: ['   '] }] })).to.be.false;
        });
    });

    describe('matchesContentTypeFilter', () => {
        it('passes everything when no content-type filter is set', () => {
            expect(matchesContentTypeFilter([], { model: { path: '/whatever' } })).to.be.true;
        });

        it('classifies a card by model path', () => {
            const card = { model: { path: CARD_MODEL_PATH } };
            expect(matchesContentTypeFilter([TAG_MERCH_CARD], card)).to.be.true;
            expect(matchesContentTypeFilter([TAG_COMPARE_CHART], card)).to.be.false;
        });

        it('distinguishes compare-chart collections from plain collections', () => {
            const compareChart = {
                model: { path: COLLECTION_MODEL_PATH },
                fields: [{ name: COMPARE_CHART_FIELD, values: ['<table>'] }],
            };
            const collection = { model: { path: COLLECTION_MODEL_PATH }, fields: [] };
            expect(matchesContentTypeFilter([TAG_COMPARE_CHART], compareChart)).to.be.true;
            expect(matchesContentTypeFilter([TAG_MERCH_CARD_COLLECTION], compareChart)).to.be.false;
            expect(matchesContentTypeFilter([TAG_MERCH_CARD_COLLECTION], collection)).to.be.true;
            expect(matchesContentTypeFilter([TAG_COMPARE_CHART], collection)).to.be.false;
        });

        it('rejects unknown model paths', () => {
            expect(matchesContentTypeFilter([TAG_MERCH_CARD], { model: { path: '/unknown' } })).to.be.false;
        });
    });

    describe('resolveContentTypeFilters', () => {
        it('keeps only content-type tags', () => {
            const { contentTypes } = resolveContentTypeFilters([TAG_MERCH_CARD, 'mas:variant/catalog', 'mas:custom/x']);
            expect(contentTypes).to.deep.equal([TAG_MERCH_CARD]);
        });

        it('maps compare-chart to the collection model id and de-dupes', () => {
            const { modelIds } = resolveContentTypeFilters([TAG_COMPARE_CHART, TAG_MERCH_CARD_COLLECTION]);
            expect(modelIds).to.deep.equal([TAG_MODEL_ID_MAPPING[TAG_MERCH_CARD_COLLECTION]]);
        });

        it('maps merch-card to its own model id', () => {
            const { modelIds } = resolveContentTypeFilters([TAG_MERCH_CARD]);
            expect(modelIds).to.deep.equal([TAG_MODEL_ID_MAPPING[TAG_MERCH_CARD]]);
        });

        it('returns empty for no content-type tags', () => {
            expect(resolveContentTypeFilters(['mas:variant/x', 'mas:custom/y'])).to.deep.equal({
                contentTypes: [],
                modelIds: [],
            });
        });
    });
});

describe('createKeyedAsyncLoader', () => {
    it('loads and applies the result on first call', async () => {
        const runIfNeeded = createKeyedAsyncLoader();
        let applied = null;

        await runIfNeeded({
            guard: () => true,
            computeKey: () => 'a',
            load: async () => 'loaded-value',
            apply: (value) => {
                applied = value;
            },
        });

        expect(applied).to.equal('loaded-value');
    });

    it('does not reload when the key is unchanged', async () => {
        const runIfNeeded = createKeyedAsyncLoader();
        let loadCount = 0;

        const run = () =>
            runIfNeeded({
                guard: () => true,
                computeKey: () => 'same-key',
                load: async () => {
                    loadCount += 1;
                    return loadCount;
                },
                apply: () => {},
            });

        await run();
        await run();

        expect(loadCount).to.equal(1);
    });

    it('reloads when the key changes', async () => {
        const runIfNeeded = createKeyedAsyncLoader();
        let loadCount = 0;
        let key = 'first';

        const run = () =>
            runIfNeeded({
                guard: () => true,
                computeKey: () => key,
                load: async () => {
                    loadCount += 1;
                    return loadCount;
                },
                apply: () => {},
            });

        await run();
        key = 'second';
        await run();

        expect(loadCount).to.equal(2);
    });

    it('calls reset and does not call load when guard is false', async () => {
        const runIfNeeded = createKeyedAsyncLoader();
        let loadCalled = false;
        let resetCalled = false;

        await runIfNeeded({
            guard: () => false,
            computeKey: () => 'a',
            load: async () => {
                loadCalled = true;
                return 'x';
            },
            apply: () => {},
            reset: () => {
                resetCalled = true;
            },
        });

        expect(loadCalled).to.be.false;
        expect(resetCalled).to.be.true;
    });

    it('reloads for the same key after a guard-false call reset the tracked key', async () => {
        const runIfNeeded = createKeyedAsyncLoader();
        let loadCount = 0;
        let guardValue = true;

        const run = () =>
            runIfNeeded({
                guard: () => guardValue,
                computeKey: () => 'same-key',
                load: async () => {
                    loadCount += 1;
                    return loadCount;
                },
                apply: () => {},
            });

        await run();
        guardValue = false;
        await run();
        guardValue = true;
        await run();

        expect(loadCount).to.equal(2);
    });

    it('ignores a stale in-flight load that resolves after a newer call for the same key', async () => {
        const runIfNeeded = createKeyedAsyncLoader();
        const appliedValues = [];
        const resolvers = [];

        const run = () =>
            runIfNeeded({
                guard: () => true,
                computeKey: () => 'same-key',
                load: () => new Promise((resolve) => resolvers.push(resolve)),
                apply: (value) => appliedValues.push(value),
                reset: () => {},
            });

        const firstRun = run();
        await runIfNeeded({ guard: () => false, computeKey: () => 'same-key', load: async () => {}, apply: () => {} });
        const secondRun = run();

        expect(resolvers).to.have.length(2);
        resolvers[0]('stale');
        await firstRun;
        resolvers[1]('fresh');
        await secondRun;

        expect(appliedValues).to.deep.equal(['fresh']);
    });
});

describe('getFragmentPartsToUse', () => {
    function makeCard({
        variantCode = 'catalog',
        cardTitle = 'My Card',
        getTagTitle = () => null,
        getCurrentTagTitle,
        getCurrentTagTitles,
    } = {}) {
        return {
            model: { path: CARD_MODEL_PATH },
            title: cardTitle,
            getField: (name) => {
                const fields = {
                    name: { values: ['card-slug'] },
                    cardTitle: { values: [cardTitle] },
                    variant: { values: [variantCode] },
                };
                return fields[name] || null;
            },
            getTagTitle,
            getCurrentTagTitle: getCurrentTagTitle || (() => null),
            getCurrentTagTitles: getCurrentTagTitles || (() => []),
        };
    }

    it('joins all product_code titles of a soft bundle with " + "', () => {
        const fragment = makeCard({ getCurrentTagTitles: () => ['Acrobat Pro', 'AI Assistant'] });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.equal('ACOM / Catalog / Acrobat Pro + AI Assistant');
    });

    it('does not add " + " for a single product_code title', () => {
        const fragment = makeCard({ getCurrentTagTitles: () => ['Acrobat Pro'] });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.equal('ACOM / Catalog / Acrobat Pro');
    });

    it('names every mas:product/ title when no product_code tags exist', () => {
        const fragment = makeCard({
            getCurrentTagTitles: (prefix) => (prefix === 'mas:product/' ? ['AI Assistant for Acrobat', 'Acrobat Pro'] : []),
        });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.equal('ACOM / Catalog / AI Assistant for Acrobat + Acrobat Pro');
    });

    it('returns surface + variant label for a catalog card', () => {
        const fragment = makeCard({ variantCode: 'catalog' });
        const { fragmentParts, title } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.equal('ACOM / Catalog');
        expect(title).to.equal('My Card');
    });

    it('returns surface + variant label for a plans card', () => {
        const fragment = makeCard({ variantCode: 'plans' });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.include('ACOM');
        expect(fragmentParts).to.include('Plans');
    });

    it('appends customerSegment and marketSegment when present', () => {
        const fragment = makeCard({
            getTagTitle: (prefix) => {
                if (prefix === 'customer_segment') return 'Teams';
                if (prefix === 'market_segment') return 'SMB';
                return null;
            },
        });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.include('Teams');
        expect(fragmentParts).to.include('SMB');
    });

    it('appends promotion label when getCurrentTagTitle returns one', () => {
        const fragment = makeCard({
            getCurrentTagTitle: () => 'Summer Sale',
        });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.include('Summer Sale');
    });

    it('falls back to getTagTitle for product_code when getCurrentTagTitle returns null', () => {
        const fragment = makeCard({
            getCurrentTagTitle: (prefix) => (prefix === 'mas:product_code/' ? null : null),
            getTagTitle: (prefix) => (prefix === 'mas:product/' ? 'acrobat' : null),
        });
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.include('acrobat');
    });

    it('returns surface / title for a collection fragment', () => {
        const fragment = {
            model: { path: COLLECTION_MODEL_PATH },
            title: 'Creative Suite',
            getField: () => null,
            getTagTitle: () => null,
        };
        const { fragmentParts, title } = getFragmentPartsToUse(fragment, 'ccd');
        expect(fragmentParts).to.equal('CCD / Creative Suite');
        expect(title).to.equal('Creative Suite');
    });

    it('returns empty strings for an unknown model path', () => {
        const fragment = { model: { path: '/unknown/path' }, title: 'Irrelevant' };
        const { fragmentParts, title } = getFragmentPartsToUse(fragment, 'acom');
        expect(fragmentParts).to.equal('');
        expect(title).to.equal('');
    });

    it('handles null fragment gracefully', () => {
        const { fragmentParts, title } = getFragmentPartsToUse(null, 'acom');
        expect(fragmentParts).to.equal('');
        expect(title).to.equal('');
    });

    it('uppercases the path for the surface label', () => {
        const fragment = makeCard();
        const { fragmentParts } = getFragmentPartsToUse(fragment, 'accom');
        expect(fragmentParts.startsWith('ACCOM')).to.be.true;
    });
});

describe('getCreateProjectErrorMessage', () => {
    it('returns the duplicate-name message for a 409 conflict', () => {
        const error = new Error('Failed to create fragment: 409 Conflict');
        expect(getCreateProjectErrorMessage(error)).to.equal('Project with this name already exists.');
    });

    it('matches a 409 conflict regardless of the HTTP reason phrase', () => {
        const error = new Error('Failed to create fragment: 409 ');
        expect(getCreateProjectErrorMessage(error)).to.equal('Project with this name already exists.');
    });

    it('returns the generic message for a non-409 error', () => {
        const error = new Error('Failed to create fragment: 500 Internal Server Error');
        expect(getCreateProjectErrorMessage(error)).to.equal('Failed to create project.');
    });

    it('returns the generic message when error has no message', () => {
        expect(getCreateProjectErrorMessage(new Error())).to.equal('Failed to create project.');
    });

    it('returns the generic message when error is undefined', () => {
        expect(getCreateProjectErrorMessage(undefined)).to.equal('Failed to create project.');
    });
});

describe('classifyVariationsToDelete', () => {
    const fragment = { path: '/content/dam/mas/sandbox/en_US/my-fragment' };
    const localePath1 = '/content/dam/mas/sandbox/en_BE/my-fragment';
    const localePath2 = '/content/dam/mas/sandbox/en_CA/my-fragment';
    const groupedPath1 = '/content/dam/mas/sandbox/en_US/pzn/my-fragment-a';
    const groupedPath2 = '/content/dam/mas/sandbox/en_US/pzn/my-fragment-b';
    const promoPath1 = '/content/dam/mas/sandbox/en_US/promotions/summer-sale/my-fragment';

    it('splits the paths into locale, grouped and promo variations', () => {
        expect(
            classifyVariationsToDelete(fragment, [localePath1, groupedPath1, groupedPath2, promoPath1, localePath2]),
        ).to.deep.equal({
            locale: [localePath1, localePath2],
            grouped: [groupedPath1, groupedPath2],
            promo: [promoPath1],
        });
    });

    it('leaves out a path that is not a variation of the fragment', () => {
        const otherFragmentPath = '/content/dam/mas/sandbox/en_CA/other-fragment';
        const otherFamilyPath = '/content/dam/mas/sandbox/fr_FR/pzn/my-fragment-a';
        expect(classifyVariationsToDelete(fragment, [otherFragmentPath, otherFamilyPath])).to.deep.equal({
            locale: [],
            grouped: [],
            promo: [],
        });
    });

    it('defaults variationsToDelete to an empty list when omitted', () => {
        expect(classifyVariationsToDelete(fragment)).to.deep.equal({ locale: [], grouped: [], promo: [] });
    });

    it('still classifies promo variations for a fragment without a path', () => {
        expect(classifyVariationsToDelete(null, [promoPath1]).promo).to.deep.equal([promoPath1]);
    });

    it('classifies a path missing from fragment.references, unlike listLocaleVariations()', () => {
        const fragmentWithNoReferences = { ...fragment, references: [] };
        const { locale, grouped } = classifyVariationsToDelete(fragmentWithNoReferences, [localePath1, groupedPath1]);
        expect(locale).to.deep.equal([localePath1]);
        expect(grouped).to.deep.equal([groupedPath1]);
    });

    it('classifies a promo variation generated from a grouped variation as promo', () => {
        const promoFromGroupedPath = '/content/dam/mas/sandbox/en_US/promotions/summer-sale/pzn/smb/my-fragment';
        const { grouped, promo } = classifyVariationsToDelete(fragment, [groupedPath1, promoFromGroupedPath]);
        expect(grouped).to.deep.equal([groupedPath1]);
        expect(promo).to.deep.equal([promoFromGroupedPath]);
    });
});

describe('resolvePromoVariationDefaultCard', () => {
    const groupedPath = '/content/dam/mas/sandbox/en_US/pac/pzn/edu';
    const defaultCard = {
        id: 'default-id',
        path: '/content/dam/mas/sandbox/en_US/pac/default-card',
        fields: [{ name: 'variations', values: [groupedPath] }],
    };
    const aem = {
        sites: {
            cf: {
                fragments: {
                    getReferencedBy: async () => ({ parentReferences: [{ path: defaultCard.path }] }),
                    getByPath: async (path) => (path === defaultCard.path ? defaultCard : null),
                    getById: async (id) => (id === defaultCard.id ? defaultCard : null),
                },
            },
        },
    };

    it('resolves a grouped variation source to its default card', async () => {
        const result = await resolvePromoVariationDefaultCard(aem, { id: 'edu-id', path: groupedPath });
        expect(result).to.equal(defaultCard);
    });

    it('returns a default card source unchanged', async () => {
        const result = await resolvePromoVariationDefaultCard(aem, defaultCard);
        expect(result).to.equal(defaultCard);
    });

    it('returns a null source unchanged', async () => {
        const result = await resolvePromoVariationDefaultCard(aem, null);
        expect(result).to.be.null;
    });
});

describe('extractImageUrl', () => {
    const AEM_PAGE_PNG = 'https://main--mas-test--adobecom.aem.page/test-fragments/media_1.png';
    const AEM_PAGE_WITH_QUERY = 'https://main--mas-test--adobecom.aem.page/test-fragments/media_xyz.png?rev=3';

    it('round-trips the base URL out of generated HTML', () => {
        expect(extractImageUrl(buildPictureInnerMarkup(AEM_PAGE_PNG))).to.equal(AEM_PAGE_PNG);
    });

    it('returns empty string for empty input', () => {
        expect(extractImageUrl('')).to.equal('');
    });

    it('round-trips a URL that already had its own query string', () => {
        expect(extractImageUrl(buildPictureInnerMarkup(AEM_PAGE_WITH_QUERY))).to.equal(AEM_PAGE_WITH_QUERY);
    });

    it('returns empty string instead of throwing when the src is not a parseable URL', () => {
        expect(() => extractImageUrl('<img src="not a valid url">')).to.not.throw();
        expect(extractImageUrl('<img src="not a valid url">')).to.equal('');
    });
});
