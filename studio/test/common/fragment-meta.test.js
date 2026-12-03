import { expect } from '@open-wc/testing';
import { EMPTY_CELL, formatModifiedDate, formatPublishedBy } from '../../src/common/utils/fragment-meta.js';

describe('fragment-meta', () => {
    it('formats modified.at as the UTC date', () => {
        expect(formatModifiedDate({ at: '2025-03-14T22:45:10.000Z' })).to.equal('2025-03-14');
    });

    it('falls back when modified is missing or invalid', () => {
        expect(formatModifiedDate(undefined)).to.equal(EMPTY_CELL);
        expect(formatModifiedDate({ at: 'not-a-date' })).to.equal(EMPTY_CELL);
    });

    it('returns the publisher or falls back when never published', () => {
        expect(formatPublishedBy({ by: 'jdoe' })).to.equal('jdoe');
        expect(formatPublishedBy(undefined)).to.equal(EMPTY_CELL);
    });
});
