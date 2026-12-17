import { Defaults } from '../src/defaults.js';
import {
    Env,
    ERROR_MESSAGE_OFFER_NOT_FOUND,
    WCS_STAGE_URL,
} from '../src/constants.js';
import { Wcs, applyPlanType } from '../src/wcs.js';
import sinon from 'sinon';

import { mockFetch } from './mocks/fetch.js';
import { withWcs } from './mocks/wcs.js';
import { expect } from './utilities.js';

describe('applyPlanType', () => {
    it('uses an empty plan type for missing commitments through both public APIs', () => {
        const client = Wcs({ settings: Defaults });
        const offer = { term: 'MONTHLY' };
        const expected = { term: 'MONTHLY', planType: '' };
        expect(applyPlanType(offer)).to.deep.equal(expected);
        expect(client.applyPlanType(offer)).to.deep.equal(expected);
    });

    it('preserves annual-monthly normalization and the public plan-type constants', () => {
        const client = Wcs({ settings: Defaults });
        const offer = {
            commitment: 'YEAR',
            term: 'MONTHLY',
            planType: 'STALE',
        };
        const expected = { ...offer, planType: 'ABM' };
        expect(applyPlanType(offer)).to.deep.equal(expected);
        expect(client.applyPlanType(offer)).to.deep.equal(expected);
        expect(client.PlanType.ABM).to.equal('ABM');
        expect(offer.planType).to.equal('STALE');
    });
});

describe('resolveOfferSelectors', () => {
    it('leaves browser requests without a default timeout', async () => {
        await mockFetch(withWcs);
        const client = Wcs({ settings: Defaults });
        await Promise.all(client.resolveOfferSelectors({ wcsOsi: ['abm'] }));
        expect(fetch.firstCall.args[1]).to.not.have.property('signal');
    });

    it('passes an opt-in fetch timeout to WCS requests', async () => {
        await mockFetch(withWcs);
        const signal = new AbortController().signal;
        const timeoutStub = sinon.stub(AbortSignal, 'timeout').returns(signal);
        try {
            const client = Wcs({ settings: Defaults, fetchTimeout: 5000 });
            await Promise.all(
                client.resolveOfferSelectors({ wcsOsi: ['abm'] }),
            );
            expect(timeoutStub.calledOnceWithExactly(5000)).to.be.true;
            expect(fetch.firstCall.args[1].signal).to.equal(signal);
        } finally {
            timeoutStub.restore();
        }
    });

    it('ignores multiple OSIs and loads them one by one', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
                locale: 'en_US',
                wcsBufferLimit: 4,
            },
        });
        const results = await Promise.allSettled(
            client.resolveOfferSelectors({
                wcsOsi: ['abm', 'no-offer', 'stock-abm', 'void'],
            }),
        );
        expect(results[0].status).to.equal('fulfilled');
        expect(results[1].status).to.equal('rejected');
        expect(results[1].reason.message).to.equal('Commerce offer not found');
        const context1 = results[1].reason.context;
        expect(context1).to.have.property('measure');
        expect(typeof context1.measure).to.equal('string');
        expect(/startTime:.+duration:/.test(context1.measure)).to.be.true;
        expect(context1).to.include({
            status: 200,
            statusText: undefined,
            url: 'https://www.adobe.com//web_commerce_artifact?offer_selector_ids=no-offer&country=US&locale=undefined_US&landscape=PUBLISHED&api_key=wcms-commerce-ims-ro-user-milo&language=MULT',
            serverTiming:
                'cdn-cache|desc=MISS|edge|dur=12|origin|dur=427|sis|desc=0|ak_p|desc="1748272635433_390603879_647362112_45054_10750_42_0_219"|dur=1',
        });
        expect(results[2].status).to.equal('fulfilled');
        expect(results[3].status).to.equal('rejected');
        expect(results[3].reason.message).to.equal('Bad WCS request');
        const context3 = results[3].reason.context;
        expect(context3).to.have.property('measure');
        expect(/startTime:.+duration:/.test(context3.measure)).to.be.true;
        expect(context3).to.include({
            status: 404,
            url: 'https://www.adobe.com//web_commerce_artifact?offer_selector_ids=void&country=US&locale=undefined_US&landscape=PUBLISHED&api_key=wcms-commerce-ims-ro-user-milo&language=MULT',
        });
    });

    it('sends a distinct promotion_code per OSI when promotionCodes is provided', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
                locale: 'en_US',
            },
        });
        await Promise.all(
            client.resolveOfferSelectors({
                country: 'US',
                language: 'en',
                promotionCodes: ['promo1', ''],
                wcsOsi: ['abm', 'stock-abm'],
            }),
        );
        const urls = fetch.getCalls().map((call) => String(call.args[0]));
        const abmUrl = urls.find((url) =>
            url.includes('offer_selector_ids=abm&'),
        );
        const stockAbmUrl = urls.find((url) =>
            url.includes('offer_selector_ids=stock-abm'),
        );
        expect(abmUrl).to.include('promotion_code=promo1');
        expect(stockAbmUrl).to.not.include('promotion_code');
    });

    it('broadcasts a single promotionCode to every OSI (backward compatible)', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
                locale: 'en_US',
            },
        });
        await Promise.all(
            client.resolveOfferSelectors({
                country: 'US',
                language: 'en',
                promotionCodes: ['broadcastpromo'],
                wcsOsi: ['abm', 'stock-abm'],
            }),
        );
        const urls = fetch.getCalls().map((call) => String(call.args[0]));
        const abmUrl = urls.find((url) =>
            url.includes('offer_selector_ids=abm&'),
        );
        const stockAbmUrl = urls.find((url) =>
            url.includes('offer_selector_ids=stock-abm'),
        );
        expect(abmUrl).to.include('promotion_code=broadcastpromo');
        expect(stockAbmUrl).to.include('promotion_code=broadcastpromo');
    });

    it('flushes WCS cache', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
                locale: 'en_US',
            },
        });
        await client.resolveOfferSelectors({ wcsOsi: ['abm'] });
        await client.resolveOfferSelectors({ wcsOsi: ['abm'] });
        expect(fetch.callCount).to.equal(1);
        await client.flushWcsCacheInternal();
        await client.resolveOfferSelectors({ wcsOsi: ['abm'] });
        expect(fetch.callCount).to.equal(2);
    });
});

describe('prefillWcsCache', () => {
    it('fills WCS cache with artifacts', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
                locale: 'en_US',
            },
        });
        client.prefillWcsCache({
            prod: {
                'Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ-us-mult': [
                    { foo: 'bar' },
                ],
                'FWEdmk_LYpoGnCR0gQMaS5Rbq9a5vFbVFoNaRT0m7NU-us-mult-nicopromo':
                    [{ baz: 'qux' }],
            },
        });

        const [[offer1]] = await Promise.all(
            await client.resolveOfferSelectors({
                country: 'US',
                language: 'en',
                wcsOsi: ['Mutn1LYoGojkrcMdCLO7LQlx1FyTHw27ETsfLv0h8DQ'],
            }),
        );
        expect(fetch.callCount).to.equal(0);
        expect(offer1).to.deep.equal({
            foo: 'bar',
            planType: '',
        });
        const [[offer2]] = await Promise.all(
            client.resolveOfferSelectors({
                country: 'US',
                language: 'en',
                promotionCode: 'nicopromo',
                wcsOsi: ['FWEdmk_LYpoGnCR0gQMaS5Rbq9a5vFbVFoNaRT0m7NU'],
            }),
        );
        expect(fetch.callCount).to.equal(0);
        expect(offer2).to.deep.equal({
            baz: 'qux',
            planType: '',
        });
    });
});

describe('Orion WCS requests and prefill', () => {
    const options = { country: 'US', language: 'en', wcsOsi: ['abm'] };
    const settings = { ...Defaults, env: Env.STAGE, wcsURL: WCS_STAGE_URL };
    const key = 'abm-us-mult';

    for (const [env, orion, expected] of [
        [Env.STAGE, true, 'true'],
        [Env.STAGE, false, 'false'],
        [Env.STAGE, undefined, 'false'],
        [Env.PRODUCTION, true, 'true'],
        [Env.PRODUCTION, false, 'false'],
        [Env.PRODUCTION, undefined, null],
    ]) {
        it(`sends serveLatest=${expected} for ${env} with Orion=${orion}`, async () => {
            await mockFetch(withWcs);
            const client = Wcs({ settings: { ...settings, env, orion } });
            await Promise.all(client.resolveOfferSelectors(options));
            const url = new URL(fetch.firstCall.args[0]);
            expect(url.searchParams.get('serveLatest')).to.equal(expected);
        });
    }

    it('uses latest prefill without a client WCS request', async () => {
        await mockFetch(withWcs);
        const client = Wcs({ settings: { ...settings, orion: true } });
        client.prefillWcsCache({
            stage: { [key]: [{ offerId: 'legacy' }] },
            'stage-latest': { [key]: [{ offerId: 'orion' }] },
        });
        const [offers] = await Promise.all(
            client.resolveOfferSelectors(options),
        );
        expect(offers.map(({ offerId }) => offerId)).to.deep.equal(['orion']);
        expect(fetch.callCount).to.equal(0);
    });

    it('does not use normal prefill in latest mode, including after a cache flush', async () => {
        await mockFetch(withWcs);
        const client = Wcs({ settings: { ...settings, orion: true } });
        client.prefillWcsCache({ stage: { [key]: [{ offerId: 'legacy' }] } });
        client.flushWcsCacheInternal();
        await Promise.all(client.resolveOfferSelectors(options));
        expect(fetch.callCount).to.equal(1);
        expect(
            new URL(fetch.firstCall.args[0]).searchParams.get('serveLatest'),
        ).to.equal('true');
    });

    it('rejects an empty prefilled offer list without a WCS request', async () => {
        await mockFetch(withWcs);
        const client = Wcs({ settings });
        client.prefillWcsCache({ 'stage-legacy': { [key]: [] } });
        await expect(
            Promise.all(client.resolveOfferSelectors(options)),
        ).to.be.rejectedWith(ERROR_MESSAGE_OFFER_NOT_FOUND);
        expect(fetch.callCount).to.equal(0);
    });

    it('does not use latest prefill in normal mode', async () => {
        await mockFetch(withWcs);
        const client = Wcs({ settings });
        client.prefillWcsCache({
            'stage-latest': { [key]: [{ offerId: 'orion' }] },
        });
        await Promise.all(client.resolveOfferSelectors(options));
        expect(fetch.callCount).to.equal(1);
        expect(
            new URL(fetch.firstCall.args[0]).searchParams.get('serveLatest'),
        ).to.equal('false');
    });

    for (const [env, orion, namespace] of [
        [Env.STAGE, false, 'stage-legacy'],
        [Env.PRODUCTION, false, 'prod-legacy'],
        [Env.PRODUCTION, true, 'prod-latest'],
    ]) {
        it(`uses only ${namespace} prefill for ${env} with Orion=${orion}`, async () => {
            await mockFetch(withWcs);
            const client = Wcs({ settings: { ...settings, env, orion } });
            client.prefillWcsCache({
                stage: { [key]: [{ offerId: 'default' }] },
                prod: { [key]: [{ offerId: 'default' }] },
                [namespace]: { [key]: [{ offerId: 'selected' }] },
            });
            const [offers] = await Promise.all(
                client.resolveOfferSelectors(options),
            );
            expect(offers[0].offerId).to.equal('selected');
            expect(fetch.callCount).to.equal(0);
        });
    }

    it('uses the server GB cache key without a language suffix in latest mode', async () => {
        await mockFetch(withWcs);
        const client = Wcs({ settings: { ...settings, orion: true } });
        client.prefillWcsCache({
            'stage-latest': {
                'abm-gb': [
                    { offerId: 'orion-EN', language: 'EN' },
                    { offerId: 'orion-MULT', language: 'MULT' },
                ],
            },
        });
        const [offers] = await Promise.all(
            client.resolveOfferSelectors({ ...options, country: 'GB' }),
        );
        expect(offers.map(({ language }) => language)).to.deep.equal([
            'EN',
            'MULT',
        ]);
        expect(fetch.callCount).to.equal(0);
    });

    it('preserves a single future-dated offer returned in latest mode', async () => {
        const offer = {
            offerId: 'future-offer',
            offerSelectorIds: ['abm'],
            startDate: '2099-01-01T00:00:00.000Z',
            language: 'MULT',
        };
        await mockFetch(
            async () => async () =>
                new Response(JSON.stringify({ resolvedOffers: [offer] })),
        );
        const client = Wcs({ settings: { ...settings, orion: true } });
        const [resolved] = await Promise.all(
            client.resolveOfferSelectors(options),
        );
        expect(resolved).to.deep.equal([{ ...offer, planType: '' }]);
    });

    it('preserves EN and MULT offers returned by WCS in latest mode', async () => {
        const offers = ['EN', 'MULT'].map((language) => ({
            offerId: `orion-${language}`,
            language,
            offerSelectorIds: ['abm'],
            commitment: 'MONTH',
            term: 'MONTHLY',
        }));
        await mockFetch(
            async () => async () =>
                new Response(JSON.stringify({ resolvedOffers: offers })),
        );
        const client = Wcs({ settings: { ...settings, orion: true } });
        const [resolved] = await Promise.all(
            client.resolveOfferSelectors({ ...options, country: 'GB' }),
        );
        expect(resolved.map(({ language }) => language)).to.deep.equal([
            'EN',
            'MULT',
        ]);
    });
});

describe('normalizeCountryLanguageAndLocale', () => {
    it('returns MULT language for valid language and country when not GB and not perpetual', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
            },
        });
        const result = client.normalizeCountryLanguageAndLocale(
            'US',
            'en',
            false,
        );
        expect(result).to.deep.equal({
            validCountry: 'US',
            validLanguage: 'MULT',
            locale: 'en_US',
        });
    });

    it('returns en language when perpetual is true', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
            },
        });
        const result = client.normalizeCountryLanguageAndLocale(
            'US',
            'en',
            true,
        );
        expect(result).to.deep.equal({
            validCountry: 'US',
            validLanguage: 'en',
            locale: 'en_US',
        });
    });

    it('returns en language for GB country regardless of perpetual', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
            },
        });
        const result = client.normalizeCountryLanguageAndLocale(
            'GB',
            'en',
            false,
        );
        expect(result).to.deep.equal({
            validCountry: 'GB',
            validLanguage: 'en',
            locale: 'en_GB',
        });
    });

    it('falls back to default country for invalid country', async () => {
        await mockFetch(withWcs);
        const client = Wcs({
            settings: {
                ...Defaults,
            },
        });
        const result = client.normalizeCountryLanguageAndLocale(
            'XX',
            'en',
            false,
        );
        expect(result).to.deep.equal({
            validCountry: 'US',
            validLanguage: 'MULT',
            locale: 'en_US',
        });
    });
});
