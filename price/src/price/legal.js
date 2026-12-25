import { toBoolean } from '../helpers.js';

import {
    cssClassNames as templateCssClassNames,
    defaultLiterals,
    formatLiteral,
    WCS_TAX_DISPLAY_EXCLUSIVE,
    literalKeys as templateLiteralKeys,
    renderSpan,
} from './template.js';

const cssClassNames = {
    ...templateCssClassNames,
    containerLegal: 'price-legal',
    planType: 'price-plan-type',
    cancellationPolicy: 'price-cancellation-policy',
};

const literalKeys = {
    ...templateLiteralKeys,
    planTypeLabel: 'planTypeLabel',
};

function renderContainer(
    cssClass,
    { perUnitLabel, taxInclusivityLabel, planTypeLabel, cancellationPolicy },
    attributes = {},
    displayDot = true,
) {
    let markup = '';
    markup += renderSpan(cssClassNames.unitType, perUnitLabel, null, true);

    if (taxInclusivityLabel && planTypeLabel && displayDot) {
        taxInclusivityLabel += taxInclusivityLabel.endsWith('.') ? ' ' : '. ';
    }
    markup += renderSpan(cssClassNames.taxInclusivity, taxInclusivityLabel, true);
    if (cancellationPolicy) markup += renderSpan(cssClassNames.cancellationPolicy, cancellationPolicy, null, true);
    markup += renderSpan(cssClassNames.planType, planTypeLabel, null);

    return renderSpan(cssClass, markup, {
        ...attributes,
    });
}

const legalTemplate = (
    {
        country,
        displayPerUnit = false,
        displayTax = false,
        displayPlanType = false,
        displayCancellationPolicy = false,
        customPlanTypeLabel,
        displayDot = true,
        planTypeCase,
        language,
        literals: priceLiterals = {},
        logger = console,
    } = {},
    { taxDisplay, taxTerm, planType, customerSegment, offerType } = {},
    attributes = {},
) => {
    const literals = {
        ...defaultLiterals,
        ...priceLiterals,
    };

    const locale = `${language.toLowerCase()}-${country.toUpperCase()}`;

    let perUnitLabel = '';
    if (toBoolean(displayPerUnit)) {
        perUnitLabel = formatLiteral(
            literals,
            locale,
            literalKeys.perUnitLabel,
            {
                perUnit: 'LICENSE',
            },
            logger,
        );
    }

    let taxInclusivityLabel = '';
    if (country === 'US' && language === 'en') {
        displayTax = false;
    }
    if (toBoolean(displayTax) && taxTerm) {
        taxInclusivityLabel = formatLiteral(
            literals,
            locale,
            taxDisplay === WCS_TAX_DISPLAY_EXCLUSIVE ? literalKeys.taxExclusiveLabel : literalKeys.taxInclusiveLabel,
            { taxTerm },
            logger,
        );
    }

    let planTypeLabel = '';
    if (toBoolean(displayPlanType)) {
        if (customPlanTypeLabel) {
            // Authored rich text (e.g. a card's Short Description) replaces the
            // derived wording for any plan type and is rendered as is.
            planTypeLabel = customPlanTypeLabel;
        } else if (planType) {
            planTypeLabel = formatLiteral(
                literals,
                locale,
                literalKeys.planTypeLabel,
                {
                    planType,
                },
                logger,
            );
            if (planTypeLabel && planTypeCase) {
                planTypeLabel =
                    (planTypeCase === 'lower' ? planTypeLabel[0].toLowerCase() : planTypeLabel[0].toUpperCase()) +
                    planTypeLabel.slice(1);
            }
        }
    }

    let cancellationPolicy = '';
    if (toBoolean(displayCancellationPolicy) && planType) {
        const key = [
            'cancellationPolicy',
            planType.toLowerCase(),
            ...(customerSegment && customerSegment !== 'INDIVIDUAL'
                ? [customerSegment === 'TEAM' ? 'teams' : customerSegment.toLowerCase()]
                : []),
            ...(offerType && offerType !== 'BASE' ? [offerType.toLowerCase()] : []),
        ].join('-');
        cancellationPolicy = literals[key] ?? '';
    }

    let cssClass = cssClassNames.container;
    cssClass += ` ${cssClassNames.containerLegal}`;

    return renderContainer(
        cssClass,
        {
            perUnitLabel,
            taxInclusivityLabel,
            planTypeLabel,
            cancellationPolicy,
        },
        attributes,
        displayDot,
    );
};

export { legalTemplate };
