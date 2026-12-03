import { applyPageLocaleToCheckoutUrl } from './buildCheckoutUrl.js';
import { resolveCheckoutIntent } from '../../checkout/src/checkout.js';
import { is3in1Modal } from '../../checkout/src/decisions.js';
import {
    AUP_CHECKOUT_CLIENT_IDS,
    CheckoutWorkflowStep,
    MODAL_TYPE_3_IN_1,
} from './constants.js';
import { Log } from './log.js';

// A hung context lookup would otherwise leave aupCheckoutPending stuck true and
// silently no-op every checkout CTA on the page for the rest of its life.
const HOST_TIMEOUT_MS = 20000;

function withTimeout(promise, stage, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`AUP host timed out: ${stage}`)),
            ms,
        );
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function getCheckoutClientId({ checkoutClientId, modal }) {
    if (checkoutClientId !== 'doc_cloud' && is3in1Modal(modal)) {
        return modal === MODAL_TYPE_3_IN_1.CRM ? 'creative' : 'mini_plans';
    }
    return checkoutClientId;
}

export function isAupCheckoutSupported(
    offers,
    options,
    hasUpgradeAction,
    clientId = getCheckoutClientId(options),
) {
    return (
        AUP_CHECKOUT_CLIENT_IDS.has(clientId) &&
        offers.length > 0 &&
        !hasUpgradeAction &&
        !options.perpetual &&
        !offers.some((offer) => offer.commitment === 'PERPETUAL')
    );
}

// Same rule as the segmentation checkout URL: the first offer is the primary
// one, any offer with a different product arrangement is the addon (Stock).
function getAddonProductArrangementCode(offers, options) {
    if (options.addonProductArrangementCode != null) {
        return options.addonProductArrangementCode;
    }
    if (options.checkoutWorkflowStep !== CheckoutWorkflowStep.SEGMENTATION) {
        return undefined;
    }
    const primary = offers[0]?.productArrangementCode;
    return (
        primary
            ? offers.find((offer) => offer.productArrangementCode !== primary)
            : offers[1]
    )?.productArrangementCode;
}

function getRequest(offers, options, hasUpgradeAction) {
    const clientId = getCheckoutClientId(options);
    if (!isAupCheckoutSupported(offers, options, hasUpgradeAction, clientId))
        return;
    const [offer] = offers;
    const context = {
        clientId,
        clientType: 'web',
        co: options.country,
        pa: offer.productArrangementCode,
        cs: options.cs,
        ms: options.ms,
    };
    const preselectPlan = options.preselectPlan?.toLowerCase();
    if (preselectPlan === 'edu') context.ms = 'EDU';
    if (preselectPlan === 'team') context.cs = 'TEAM';
    const pc = offer.productArrangement?.productCode;
    if (pc) context.pc = pc;
    for (const key of ['svar', 'customerIntent', 'sid']) {
        if (options[key]) context[key] = options[key];
    }
    const localeUrl = new URL('https://commerce.adobe.com');
    localeUrl.searchParams.set('lang', options.language);
    const params = {
        lang: new URL(applyPageLocaleToCheckoutUrl(localeUrl)).searchParams.get(
            'lang',
        ),
        nr: 'adobe-com-stable',
        ctxrturl: options.ctxrturl ?? window.location.href,
        ot: offer.offerType,
        items: offers
            .map(({ offerId }, index) => {
                const quantity =
                    options.q ??
                    options.quantity?.[index] ??
                    options.quantity?.[0];
                return quantity == null ? offerId : `${offerId}|${quantity}`;
            })
            .join(','),
    };
    for (const [key, value] of Object.entries({
        step: options.checkoutWorkflowStep,
        apc: options.promotionCode,
        ao: getAddonProductArrangementCode(offers, options),
        code: options.authCode,
        soSu: options['so.su'],
        soCa: options['so.ca'],
        soVa: options['so.va'],
        soTr: options['so.tr'],
        contextGuid: options['context.guid'],
        dcwatc: options.DCWATC,
    })) {
        if (value != null) params[key] = value;
    }
    for (const key of [
        'step',
        'apc',
        'ao',
        'ctx',
        'ijt',
        'otac',
        'nglwfdata',
        'appctxid',
        'soSu',
        'soCa',
        'soVa',
        'soTr',
        'promoid',
        'sdid',
        'trackingid',
        'mv',
        'mv2',
        'contextGuid',
        'ai',
        'sc',
        'th',
        'lo',
        'gsp',
        'spint',
        'mal',
        'csm',
        'af',
        'rf',
        'usid',
        'dcwatc',
        'cf',
        'rtc',
        'ccli',
        'csc',
        'referrer',
        'code',
        'ew',
        'pp',
        'token',
        'mat',
        'pcid',
        'via',
    ]) {
        if (options[key] != null) params[key] = options[key];
    }
    return {
        intent: resolveCheckoutIntent(offer),
        context,
        params,
        enableRenderIn: 'iframe',
    };
}

export async function launchAupCheckout(
    sdk,
    offers,
    options,
    onClose,
    timeout = HOST_TIMEOUT_MS,
    hasUpgradeAction = false,
) {
    const request = getRequest(offers, options, hasUpgradeAction);
    if (!request) return false;
    const orchestrator = await withTimeout(
        sdk.getOrchestratorContext(),
        'getOrchestratorContext',
        timeout,
    );
    if (typeof orchestrator?.launchWorkflowInModal !== 'function') return false;
    let items;
    let messageHandler;
    if (onClose) {
        // A per-launch handler replaces the host handler in the SDK.
        const hostHandler = orchestrator.clientMessageHandler;
        messageHandler = (name, payload, parentHandler) => {
            const actions = payload?.data?.actions;
            if (
                name === 'System' &&
                payload?.subType === 'AppClosed' &&
                Array.isArray(actions)
            ) {
                items = actions.find(
                    (action) =>
                        action?.required &&
                        action.actionMessage?.type === 'System' &&
                        action.actionMessage?.subType === 'ReportState',
                )?.actionMessage.data?.commerce?.cart;
            }
            if (typeof hostHandler === 'function') {
                return hostHandler(name, payload, parentHandler);
            }
            return parentHandler(name, payload);
        };
    }
    Log.module('aup-select').debug('Launching workflow:', request);
    // This promise settles when the user exits, not when the dialog opens.
    const result = await (messageHandler
        ? orchestrator.launchWorkflowInModal(request, messageHandler)
        : orchestrator.launchWorkflowInModal(request));
    if (result?.status === 'cancel') {
        if (
            Array.isArray(items) &&
            items.every(
                (item) => typeof item?.productArrangementCode === 'string',
            ) &&
            items.some(
                (item) => item?.productArrangementCode === request.context.pa,
            )
        ) {
            onClose?.(items);
        }
    }
    return result?.status !== 'no-workflow-found';
}
