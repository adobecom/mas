import { expect } from '@esm-bundle/chai';
import '../src/merch-badge.js';

describe('merch-badge', () => {
    let container;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.append(container);
    });

    afterEach(() => {
        container.remove();
    });

    async function renderBadge(markup) {
        container.innerHTML = markup;
        const badge = container.querySelector('merch-badge');
        await badge.updateComplete;
        return badge;
    }

    it('renders slotted content without an icon or card', async () => {
        const badge = await renderBadge(
            '<merch-badge>Special offer</merch-badge>',
        );
        const wrapper = badge.shadowRoot.querySelector('.badge');

        expect(
            wrapper.querySelector('slot').assignedNodes()[0].textContent,
        ).to.equal('Special offer');
        expect(wrapper.querySelector('.badge-icon')).to.be.null;
        expect(badge.style.getPropertyValue('--merch-badge-offset')).to.equal(
            '0',
        );
        expect(
            badge.style.getPropertyValue('--merch-badge-with-offset'),
        ).to.equal('0');
        expect(
            badge.style.getPropertyValue('--merch-badge-card-size'),
        ).to.equal('1');
    });

    for (const background of ['blue-700', 'gradient-purple']) {
        for (const border of ['', 'transparent', 'gray-900']) {
            it(`styles a ${background} background with ${border || 'no'} border color`, async () => {
                const badge = await renderBadge(`
                    <merch-badge
                        color="white"
                        background-color="${background}"
                        border-color="${border}"
                    >Special offer</merch-badge>
                `);
                const hasBorder = border === 'gray-900';
                const isBorderlessGradient =
                    !hasBorder && background === 'gradient-purple';

                expect(
                    badge.style.getPropertyValue('--merch-badge-border'),
                ).to.equal(
                    isBorderlessGradient
                        ? ''
                        : `1px solid var(--${hasBorder ? border : background})`,
                );
                expect(
                    badge.style.getPropertyValue(
                        '--merch-badge-background-color',
                    ),
                ).to.equal(`var(--${background})`);
                expect(
                    badge.style.getPropertyValue('--merch-badge-padding'),
                ).to.equal(
                    isBorderlessGradient
                        ? '3px 11px 4px 11px'
                        : '2px 10px 3px 10px',
                );
                expect(
                    badge.style.getPropertyValue('--merch-badge-color'),
                ).to.equal('white');
                expect(
                    badge.style.getPropertyValue('--merch-badge-font-size'),
                ).to.equal('var(--consonant-merch-card-body-xs-font-size)');
            });
        }
    }

    it('renders a Spectrum icon', async () => {
        const badge = await renderBadge(
            '<merch-badge icon="sp-icon-star">Special offer</merch-badge>',
        );
        const icon = badge.shadowRoot.querySelector('.badge-icon');

        expect(icon.localName).to.equal('sp-icon-star');
        expect(badge.shadowRoot.querySelector('img')).to.be.null;
    });

    it('renders an image icon and removes it when the icon is cleared', async () => {
        const badge = await renderBadge(
            '<merch-badge icon="https://www.adobe.com/content/dam/shared/images/product-icons/svg/acrobat.svg">Special offer</merch-badge>',
        );
        const icon = badge.shadowRoot.querySelector('img.badge-icon');

        expect(icon.getAttribute('src')).to.equal(
            'https://www.adobe.com/cc-shared/assets/img/product-icons/svg/acrobat.svg',
        );

        badge.icon = '';
        await badge.updateComplete;

        expect(badge.shadowRoot.querySelector('.badge-icon')).to.be.null;
    });

    it('uses the sized card and counts only its direct merch-icon children', async () => {
        const badge = await renderBadge(`
            <merch-card size="wide">
                <merch-icon></merch-icon>
                <merch-icon></merch-icon>
                <div>
                    <merch-icon></merch-icon>
                    <merch-badge>Special offer</merch-badge>
                </div>
            </merch-card>
        `);

        expect(badge.style.getPropertyValue('--merch-badge-offset')).to.equal(
            '2',
        );
        expect(
            badge.style.getPropertyValue('--merch-badge-with-offset'),
        ).to.equal('1');
        expect(
            badge.style.getPropertyValue('--merch-badge-card-size'),
        ).to.equal('2');
    });

    it('uses the default card size and no offset for a card without direct icons', async () => {
        const badge = await renderBadge(`
            <merch-card>
                <div><merch-icon></merch-icon></div>
                <merch-badge>Special offer</merch-badge>
            </merch-card>
        `);

        expect(badge.style.getPropertyValue('--merch-badge-offset')).to.equal(
            '0',
        );
        expect(
            badge.style.getPropertyValue('--merch-badge-with-offset'),
        ).to.equal('0');
        expect(
            badge.style.getPropertyValue('--merch-badge-card-size'),
        ).to.equal('1');
    });
});
