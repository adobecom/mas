import { expect, fixture, html } from '@open-wc/testing';
import sinon from 'sinon';
import router from '../src/router.js';
import '../src/mas-advanced-tools.js';
import '../src/swc.js';

describe('mas-advanced-tools', () => {
    let navigate;

    const bulkEditCard = (el) =>
        [...el.shadowRoot.querySelectorAll('.tool-card')].find(
            (card) => card.querySelector('.tool-card-title').textContent === 'Bulk edits',
        );

    beforeEach(() => {
        navigate = sinon.stub(router, 'navigateToPage').returns(() => {});
    });

    afterEach(() => {
        sinon.restore();
    });

    it('renders the bulk edits card with its icon', async () => {
        const el = await fixture(html`<mas-advanced-tools></mas-advanced-tools>`);
        const card = bulkEditCard(el);
        expect(card).to.exist;
        expect(card.querySelector('.tool-card-icon svg')).to.exist;
    });

    it('renders the bulk edits card as disabled', async () => {
        const el = await fixture(html`<mas-advanced-tools></mas-advanced-tools>`);
        const card = bulkEditCard(el);
        expect(card.getAttribute('aria-disabled')).to.equal('true');
        expect(card.getAttribute('tabindex')).to.equal('-1');
    });

    it('does not navigate when the disabled card is clicked', async () => {
        const el = await fixture(html`<mas-advanced-tools></mas-advanced-tools>`);
        bulkEditCard(el).click();
        expect(navigate.called).to.be.false;
    });

    it('opens usage analytics on click and Enter', async () => {
        const el = await fixture(html`<mas-advanced-tools></mas-advanced-tools>`);
        const card = [...el.shadowRoot.querySelectorAll('.tool-card')].find(
            (c) => c.querySelector('.tool-card-title').textContent === 'Usage analytics',
        );
        card.click();
        card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(navigate.alwaysCalledWith('usage-analytics')).to.be.true;
        expect(navigate.callCount).to.equal(2);
    });

    it('renders the analytics bar chart rather than the fallback circle in Spectrum Two', async () => {
        const theme = await fixture(
            html`<sp-theme system="spectrum-two" color="light" scale="medium">
                <mas-advanced-tools></mas-advanced-tools>
            </sp-theme>`,
        );
        const icon = theme.querySelector('mas-advanced-tools').shadowRoot.querySelector('sp-icon-chart-bar-vert');
        await icon.updateComplete;
        expect(icon.spectrumVersion).to.equal(2);
        const svg = icon.shadowRoot.querySelector('svg');
        expect(svg).to.exist;
        expect(svg.querySelector('path').getAttribute('d')).to.not.include('m10,18.75');
    });

    it('does not navigate when the disabled card receives Enter', async () => {
        const el = await fixture(html`<mas-advanced-tools></mas-advanced-tools>`);
        bulkEditCard(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(navigate.called).to.be.false;
    });
});
