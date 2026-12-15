import { expect } from '@esm-bundle/chai';
import { ANALYTICS_LINK_IDS } from '../src/constants.js';

const PREVIOUS_IDS = [
    'buy-now',
    'change-plan-team-payment',
    'change-plan-team-plans',
    'free-trial',
    'get-offer',
    'learn-more',
    'register-now',
    'see-all-plans-and-pricing',
    'see-more',
    'see-plans-and-pricing',
    'see-terms',
    'select',
    'start-free-trial',
    'take-the-quiz',
    'upgrade-now',
    'what-is-included',
    'get-for-free',
    'seven-day-trial',
    'fourteen-day-trial',
    'thirty-day-trial',
    'six-month-free',
    'save-today',
    'check-eligibility',
];

describe('ANALYTICS_LINK_IDS', () => {
    it('includes check-eligibility', () => {
        expect(ANALYTICS_LINK_IDS).to.include('check-eligibility');
    });

    it('includes generative-credits exactly once', () => {
        expect(ANALYTICS_LINK_IDS.filter((id) => id === 'generative-credits').length).to.equal(1);
    });

    it('keeps the previous ids in their original order', () => {
        expect(ANALYTICS_LINK_IDS.slice(0, PREVIOUS_IDS.length)).to.deep.equal(PREVIOUS_IDS);
    });

    it('has no duplicates', () => {
        expect(new Set(ANALYTICS_LINK_IDS).size).to.equal(ANALYTICS_LINK_IDS.length);
    });

    it('only has lowercase hyphenated slugs', () => {
        for (const id of ANALYTICS_LINK_IDS) {
            expect(id).to.match(/^[a-z0-9]+(-[a-z0-9]+)*$/);
        }
    });
});
