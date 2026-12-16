import { expect } from '@esm-bundle/chai';
import { html, render as litRender } from 'lit';
import { fixture, oneEvent } from '@open-wc/testing-helpers/pure';
import '../../../src/swc.js';
import {
    inheritedText,
    inheritedValueLine,
    itemStatusIndicator,
    overrideStatus,
} from '../../../src/common/fields/item-status.js';
import { fieldStatusStyles } from '../../../src/common/fields/field-status.css.js';
import { spTheme } from '../../utils.js';

const LONG_TEXT = 'Get 10,000 credits for creative AI, edit with Adobe Photoshop on web and mobile, and much more every month';

const render = (template) =>
    fixture(
        html`<div style="width: 300px">
            <style>
                ${fieldStatusStyles.cssText}</style
            >${template}
        </div>`,
        {
            parentNode: spTheme(),
        },
    );

describe('item-status', () => {
    describe('inheritedText', () => {
        it('turns HTML into plain text', () => {
            expect(inheritedText('<p>Get <b>10,000</b> credits</p>')).to.equal('Get 10,000 credits');
            expect(inheritedText('<p></p>')).to.equal('');
        });

        it('turns an icon or image URL into its file name', () => {
            expect(inheritedText('https://x/product-icons/svg/Photoshop.svg?x=1')).to.equal('Photoshop.svg');
            expect(inheritedText('/content/dam/mas/icons/creative-cloud.svg#top')).to.equal('creative-cloud.svg');
        });

        it('turns toggles into On or Off', () => {
            expect(inheritedText(true)).to.equal('On');
            expect(inheritedText(false)).to.equal('Off');
            expect(inheritedText('true')).to.equal('On');
            expect(inheritedText('false')).to.equal('Off');
        });

        it('joins tag titles with a comma', () => {
            expect(inheritedText([{ title: 'Photoshop' }, { title: 'Individual' }])).to.equal('Photoshop, Individual');
            expect(inheritedText(['a', 'b'])).to.equal('a, b');
        });

        it('turns an empty value into the empty marker', () => {
            for (const value of ['', '  ', null, undefined, []]) expect(inheritedText(value)).to.equal('');
        });

        it('keeps plain and long text whole', () => {
            expect(inheritedText('  Own text ')).to.equal('Own text');
            expect(inheritedText(LONG_TEXT)).to.equal(LONG_TEXT);
        });
    });

    describe('empty inherited value', () => {
        it('reads "empty" without quotes', async () => {
            const el = await render(inheritedValueLine({ prefix: 'Baseline', text: '' }));
            expect(el.querySelector('.field-status-indicator').textContent.replace(/\s+/g, ' ').trim()).to.equal(
                'Baseline: empty',
            );
        });

        it('renders the empty value as one label span', async () => {
            const el = await render(inheritedValueLine({ prefix: 'Baseline', text: '' }));
            const indicator = el.querySelector('.field-status-indicator');
            expect(indicator.classList.contains('field-status-indicator')).to.be.true;
            expect(indicator.classList.contains('field-status-indicator--inherited')).to.be.true;
            expect(indicator.querySelector('sp-icon-unlink')).to.exist;
            const labels = indicator.querySelectorAll('.field-status-text .field-status-label');
            expect(labels.length).to.equal(1);
            expect(labels[0].textContent).to.equal('Baseline: empty');
            expect(indicator.querySelector('.field-status-value')).to.not.exist;
        });

        it('keeps the space after the colon when rendered', async () => {
            const el = await render(inheritedValueLine({ prefix: 'Default', text: '' }));
            expect(el.querySelector('.field-status-text').innerText).to.equal('Default: empty');
        });
    });

    describe('itemStatusIndicator', () => {
        it('keeps the same field element when it becomes overridden', async () => {
            const container = document.createElement('div');
            document.body.append(container);
            const field = html`<sp-textfield id="f"></sp-textfield>`;
            litRender(itemStatusIndicator('inherited', { field }), container);
            const first = container.querySelector('#f');
            expect(first.closest('.field-status-row')).to.exist;
            expect(container.querySelector('.field-status-reset')).to.not.exist;
            litRender(itemStatusIndicator('overridden', { field }), container);
            expect(container.querySelector('#f')).to.equal(first);
            expect(container.querySelector('.field-status-reset')).to.exist;
            container.remove();
        });
    });

    describe('overrideStatus', () => {
        it('shows the inherited value clipped to one line, with the full value in the title', async () => {
            const el = await render(overrideStatus({ prefix: 'Baseline', text: LONG_TEXT, onReset: () => {} }));
            const indicator = el.querySelector('.field-status-indicator');
            const value = indicator.querySelector('.field-status-value');
            expect(value.getAttribute('title')).to.equal(LONG_TEXT);
            const style = getComputedStyle(value);
            expect(style.whiteSpace).to.equal('nowrap');
            expect(style.textOverflow).to.equal('ellipsis');
            expect(value.scrollWidth).to.be.greaterThan(value.clientWidth);
            expect(indicator.querySelector('sp-icon-unlink')).to.exist;
            expect(indicator.textContent.replace(/\s+/g, ' ').trim()).to.equal(`Baseline: "${LONG_TEXT}"`);
            const quote = value.nextElementSibling;
            expect(quote.textContent).to.equal('"');
            expect(quote.getBoundingClientRect().left - value.getBoundingClientRect().right).to.be.below(1);
            expect(value.getBoundingClientRect().right).to.be.at.most(indicator.getBoundingClientRect().right);
        });

        it('puts a quiet 32x32 reset button 8px right of the field', async () => {
            let resets = 0;
            const el = await render(
                overrideStatus({
                    prefix: 'Default',
                    text: '',
                    onReset: () => (resets += 1),
                    field: html`<sp-textfield id="field"></sp-textfield>`,
                }),
            );
            const button = el.querySelector('sp-action-button.field-status-reset');
            expect(button.hasAttribute('quiet')).to.be.true;
            expect(button.querySelector('sp-icon-undo')).to.exist;
            expect(button.getAttribute('aria-label')).to.equal('Reset to Default value: empty');
            await button.updateComplete;
            const box = button.getBoundingClientRect();
            expect(box.width).to.be.closeTo(32, 0.5);
            expect(box.height).to.be.closeTo(32, 0.5);
            const field = el.querySelector('#field').getBoundingClientRect();
            expect(box.left - field.right).to.be.closeTo(8, 0.5);
            button.click();
            expect(resets).to.equal(1);
        });
    });

    describe('itemStatusIndicator', () => {
        it('shows nothing around an item that is not overridden', async () => {
            for (const state of ['baseline', 'inherited', undefined]) {
                const el = await render(itemStatusIndicator(state, { field: html`<span id="row"></span>` }));
                expect(el.querySelector('#row')).to.exist;
                expect(el.querySelector('.field-status-indicator')).to.be.null;
                expect(el.textContent).to.not.include('From baseline');
            }
        });

        it('fires a composed restore-field event from the reset button of an overridden item', async () => {
            const el = await render(itemStatusIndicator('overridden', { text: 'Photoshop.svg' }));
            expect(el.querySelector('.field-status-indicator').textContent.replace(/\s+/g, ' ').trim()).to.equal(
                'Baseline: "Photoshop.svg"',
            );
            const restore = oneEvent(el, 'restore-field');
            el.querySelector('sp-action-button.field-status-reset').click();
            const event = await restore;
            expect(event.composed).to.be.true;
            expect(event.bubbles).to.be.true;
        });
    });
});
