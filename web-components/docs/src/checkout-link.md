# checkout-link {#checkout-link}

## Introduction {#introduction}

This custom element renders a checkout link supporting most of the features documented at https://wiki.corp.adobe.com/pages/viewpage.action?spaceKey=businessservices&title=UCv3+Link+Creation+Guide.<br>
Sometimes a checkout-link can be also referred as placeholder, as it can be used as an inline link resolving at runtime.<br>
The term placeholder will be deprecated and it is recommended to refer as **checkout-link custom element** going forward.

Checkout URL construction and try/buy intent resolution use the shared source files in the repository-root `checkout/` folder.

It requires an Offer Selector ID to retrieve the offer details from WCS.

See [MAS](mas.html#terminology) to learn more.

### Shared checkout source

The shared files run in Node and browsers without runtime dependencies or DOM access. Import them directly by relative path; there is no shared checkout package or workspace. For example, from `web-components/src/`:

```js
import { buildCheckoutUrl } from '../../checkout/src/buildCheckoutUrl.js';
import { resolveCheckoutData, resolveCheckoutIntent } from '../../checkout/src/checkout.js';

const data = resolveCheckoutData(resolvedOffers, normalizedOptions, {
    env: 'PRODUCTION',
    landscape: 'PUBLISHED',
    is3in1: false,
    context: 'fp',
});
const url = buildCheckoutUrl(data, {
    search: '?sdid=example',
    pathnames: ['/us/products/example'],
});
const intent = resolveCheckoutIntent(resolvedOffers[0]);
```

Callers supply non-empty resolved offers and normalized options, including `checkoutClientId`, `checkoutWorkflowStep`, `country`, `language`, and a `quantity` array. The first offer is primary; its quantity applies to all URL items. Existing extra-option precedence is preserved, including `env` supplied in normalized options. `resolveCheckoutIntent` returns `try` for a primary `TRIAL` offer and `buy` otherwise.

`buildCheckoutUrl` also accepts already-resolved checkout data directly (`env`, `workflowStep`, `clientId`, `country`, and `items` for workflows other than segmentation and team-upgrade plans). It retains required-field errors and returns a URL string.

The optional second argument is explicit page context. Only allowlisted search parameters are forwarded, with the same precedence and sanitation as browser checkout. A TW or HK traditional-Chinese pathname, including a supplied parent pathname, sets top-level and per-item checkout language to `zh-Hant`. Omit page context to avoid page-derived query or language changes.

Web-components keep their existing APIs and collect page, parent-frame, iframe, meta-tag and service/provider state before calling the shared code. Custom checkout action URLs still receive the page-locale adjustment. Offer fetching, AUP SDK requests and launches, click handlers, and modal lifecycle remain browser-owned. Server pipeline wiring is a separate follow-up; this extraction does not enable server-side rendering.

### Example

```html {.demo}
<a
    href="#"
    is="checkout-link"
    data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
    >Buy now</a
>
```

## AUP Select {#aup-select}

To route checkout links and buttons through the host's initialized `window.aupsdk`, add:

```html
<meta name="aup-select" content="on" />
```

The commerce service resolves `service.settings.aupSelect` during initialization from `aup-select` metadata, falling back to its `aup-select` attribute when metadata is absent:

```html
<mas-commerce-service aup-select="on"></mas-commerce-service>
```

When configuring the service through Milo, use `commerce['aup-select'] = 'on'`. Milo does not translate `commerce.aupSelect` to the service's hyphenated attribute.

The setting can also change after initialization (for example when Target sets it late): setting or changing the `aup-select` attribute on `mas-commerce-service` re-resolves `service.settings.aupSelect` and refreshes the hrefs of all connected checkout links and buttons. The precedence below still applies, so a URL parameter or metadata value overrides the attribute. Nothing is observed or polled until the attribute changes.

Any value other than `off` or `false` enables routing (for example `on` or an empty value); the default, when no value is set, is disabled. At initialization, the `aup-select` query parameter takes precedence over metadata, which takes precedence over the service attribute, including an explicit `off` or `false` value. Storage overrides are ignored.

AUP-eligible links render `href="#"` (buttons use `data-href="#"`). M@S retains the original destination internally for checkout fallback. Upgrade and perpetual offers, downloads, and links targeting another window retain their existing URLs.

Command/Ctrl-click, other modified clicks, and middle-click do nothing on AUP-eligible CTAs. They neither launch AUP nor invoke the host's legacy checkout handler.

CTAs launch the `try` intent for a main `TRIAL` offer and `buy` otherwise through `launchWorkflowInModal`, using the SDK's default rendering mode. M@S does not initialize or reconfigure the SDK. The configured checkout client ID is forwarded to orchestration without a client-side allowlist. AUP determines workflow availability; M@S does not exclude promotions, multiple offers, addons, quantities, or change-plan steps.

Upgrade CTAs retain their existing checkout action. Perpetual offers also retain existing checkout: M@S skips AUP when the CTA has `perpetual` enabled or any resolved offer has `commitment: "PERPETUAL"`. AUP Select support is unverified, and the [UCv3 perpetual-offer documentation](https://wiki.corp.adobe.com/spaces/businessservices/pages/2755546592/Perpetual+offers+in+UCv3) records a March 2023 decision not to implement support for existing perpetual products. This exclusion also applies to carts containing both subscription and perpetual offers.

The main resolved offer supplies product arrangement, optional product code, and segments. Checkout options supply country, language, and segment overrides. Optional `svar`, `customerIntent`, and `sid` go in the recommendation context. All resolved offer IDs are passed in the checkout workflow's `items` format (`offerId|quantity,offerId|quantity`), preserving promotional offers and selected addons. Per-item quantities are used when supplied; otherwise the main quantity applies to each item. An explicit `q` overrides those quantities.

Checkout workflow params include `step`, `apc`, `ao`, `ctxrturl`, `rtc`, `lo`, `af`, and the workflow's supported tracking, subscription, authentication, and display parameters. M@S maps `checkoutWorkflowStep` to `step`, `promotionCode` to `apc`, `addonProductArrangementCode` to `ao`, and dotted checkout names such as `so.su` to `soSu`. On the `segmentation` step, `ao` defaults to the product arrangement of the first cart offer that differs from the main offer (for example a checked Stock add-on), matching the checkout URL; an explicit `addonProductArrangementCode` takes precedence. Explicit workflow parameter names take precedence over these aliases. The return URL defaults to the current page. Internal Select variants and SDK rendering-mode flags are not forwarded.

The [AUP integration contract](https://wiki.corp.adobe.com/spaces/BPS/pages/3985062578/Client+team+integration+details) merges these runtime params with the recommendation, with recommendation values taking precedence. Availability and behavior depend on the host's SDK release and campaign configuration; forwarding a parameter does not guarantee a particular Select experience.

Downloads, modified link clicks, and links targeting another browsing context retain the existing action. If the SDK is unavailable, reports no matching workflow, or launch fails, M@S invokes the saved checkout action once. Workflow completion or cancellation does not trigger fallback. Repeated AUP-eligible checkout clicks are suppressed until the SDK reports workflow exit; clicks that bypass AUP retain their existing behavior. Errors from the saved checkout action are logged without retrying it.

The original link URL and click event remain available to the host's analytics. This also applies to headless CTAs after their `mas-field` wrapper is removed.

On cancellation, M@S uses the SDK's `System/AppClosed` cart report to synchronize the originating card's addon and quantity. Only products matching that card's main offer and authored addon are applied. Product identity comes from resolved offer data, so hash-based host actions and checkout URLs without `pa` can synchronize. If addon offer data is unavailable, the card retains its current state. Cart synchronization errors do not trigger checkout fallback. Host and SDK default message handlers remain in the delegation chain. Addon presentation in Select (`showaddon`: `off`, `checkbox`, or `toggle`) remains controlled by the experience campaign; it does not preselect the card's addon.

## Checkout attribution {#checkout-attribution}

AUP SDK launches (`aup-select` enabled) add `params.via = <pageId>|<bucket>` (for example `cc-plans|ch1`) for A/B/C cohort analysis. The platform turns it into `scid=<cli>|<via>` for Unified Checkout. The bucket is `ch1` for `aup-select=on` (3-in-1 in the AUP iframe) and `ch2` for any other enabling value (Select). Checkout URLs built by M@S (control) are unchanged.

A link can set its own value with `data-extra-options='{"via":"cc-plans|ch1"}'`. Non-AUP checkout URLs accept an authored `scid` the same way: `data-extra-options='{"scid":"creative|cc-plans|ctl"}'`.

The page ID has at most 12 characters from `[a-z0-9-]` and is the same in every locale. Set it explicitly with:

```html
<meta name="mas-page-id" content="cc-plans" />
```

Without the meta tag, M@S derives it from the path. It drops leading locale segments (such as `fr`, `jp`, `la`, `ch_de`), file extensions and a trailing `index`. It keeps up to 6 segments, splits the 12 characters (minus hyphens between segments) as evenly as possible across them, and joins the slices with `-`. The site root is `home`.

| Path                                 | Page ID        |
| ------------------------------------ | -------------- |
| `/acrobat/free-trial-download.html`  | `acroba-free`  |
| `/fr/products/photoshop.html`        | `produc-photo` |
| `/creativecloud/plans.html`          | `creati-plans` |
| `/creativecloud/business/teams.html` | `crea-bus-tea` |
| `/`                                  | `home`         |

Two-letter non-locale first segments are treated as locales; use the meta tag on those pages.

## Attributes {#attributes}

| Attribute                     | Description                                                                                                                                                                                                                                  | Default Value | Required | Provider                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | -------- | ----------------------- |
| `data-wcs-osi`                | Offer Selector ID, can be multiple, separeted by comma                                                                                                                                                                                       |               | `true`   | mas.js or consumer code |
| `data-checkout-workflow`      | Target checkout workflow for the generation of checkout urls                                                                                                                                                                                 | UCv3          | `false`  | mas.js                  |
| `data-checkout-workflow-step` | [workflow step](https://wiki.corp.adobe.com/pages/viewpage.action?spaceKey=businessservices&title=UCv3+Link+Creation+Guide#UCv3LinkCreationGuide-RegularWorkflow) to land on the unified checkout page                                       | email         | `false`  | mas.js                  |
| `data-extra-options`          | additional query params to append to the url, see: [Table of public query params](https://wiki.corp.adobe.com/pages/viewpage.action?spaceKey=businessservices&title=UCv3+Link+Creation+Guide#UCv3LinkCreationGuide-Tableofpublicqueryparams) | {}            | `false`  | mas.js                  |
| `data-ims-country`            | the ims country to code of the user if signed in, overrides the locale country in the generated checkout url                                                                                                                                 |               | `false`  | mas.js or consumer code |
| `data-perpetual`              | whether this is a perpetual offer `true\|false`                                                                                                                                                                                              |               | `false`  | mas.js                  |
| `data-promotion-code`         | Flex promotion code, if applicable                                                                                                                                                                                                           |               | `false`  | mas.js                  |
| `data-quantity`               | Quantity of the offer to purchase                                                                                                                                                                                                            | 1             | `false`  | mas.js or consumer code |
| `data-entitlement`            | `entitlement` flag for client side interpretation                                                                                                                                                                                            | `false`       | `false`  | mas.js                  |
| `data-upgrade`                | `upgrade` flag for client side interpretation                                                                                                                                                                                                | `false`       | `false`  | mas.js                  |
| `data-modal`                  | `modal` flag for client side interpretation                                                                                                                                                                                                  | `false`       | `false`  | mas.js                  |
| `data-analytics-id`           | human-readable, non-translatable link id for analytics. Authored in Studio in Link Editor.                                                                                                                                                   | `false`       | `false`  | mas.js                  |
| `daa-ll`                      | martech-compatible link id for analytics. Format: '${data-analytics-id}-${#}', where # is the position of the link within a card. E.g. : see-terms-1, buy-now-2                                                                              | `false`       | `false`  | mas.js                  |

### Examples {#examples}

#### Custom Workflow Step

```html {.demo}
<a
    href="#"
    is="checkout-link"
    data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
    data-checkout-workflow-step="recommendation"
    >Buy now</a
>
```

#### Multiple Quantities

Two photoshop and three acrobat pro single apps (TEAMS):

```html {.demo}
<a
    href="#"
    is="checkout-link"
    data-wcs-osi="yHKQJK2VOMSY5bINgg7oa2ov9RnmnU1oJe4NOg4QTYI,vV01ci-KLH6hYdRfUKMBFx009hdpxZcIRG1-BY_PutE"
    data-quantity="2,3"
    >Buy now</a
>
```

#### Custom query params

```html {.demo}
<a
    href="#"
    is="checkout-link"
    data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
    data-extra-options='{"promoid":"promo12345","mv":1,"mv2":2}'
    >Buy now</a
>
```

#### IMS Country

```html {.demo}
<a
    href="#"
    is="checkout-link"
    data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
    data-ims-country="JP"
    >Buy now</a
>
```

## Properties {#properties}

| Property         | Description                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isCheckoutLink` | on checkout link elements, it will return `true`                                                                                                                |
| `onceSettled`    | promise that resolves when the custom-element either resolves or fails to resolve the offer                                                                     |
| `options`        | JSON object with the complete set of properties used to resolve the offer                                                                                       |
| `value`          | The actual offer that is used to render the checkout link. In some cases WCS can return multiple offers but only one will be picked to render for a single app. |

### Example

```html {.demo}
<a
    id="co1"
    href="#"
    is="checkout-link"
    data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
    data-ims-country="CA"
    >Buy now</a
>
<script type="module">
    onceEvent(document.getElementById('co1'), 'mas:resolved', ({ target }) => {
        document.getElementById('coValue').innerHTML = JSON.stringify(
            target.value,
            null,
            '\t',
        );
        document.getElementById('coOptions').innerHTML = JSON.stringify(
            target.options,
            null,
            '\t',
        );
    });
</script>
```

#### value property

```json {#coValue}

```

#### options property

```json {#coOptions}

```

## Methods {#methods}

| Property                       | Description                                                                                                    |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `requestUpdate(true \| false)` | Causes a re-render using the actual options, force = false by default, meaning if no change is found will skip |

## Events {#events}

| Event          | Description                                        |
| -------------- | -------------------------------------------------- |
| `mas:pending`  | fires when checkout link starts loading            |
| `mas:resolved` | fires when the offer is successfully resolved      |
| `mas:failed`   | fires when the offer could not be found or fetched |

<br>

For each event, the following css classes are toggled on the element: `placeholder-pending`, `placeholder-resolved`, `placeholder-failed`.

### Example

```html {.demo}
<div id="eventsDemo">
    <a
        is="checkout-link"
        data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
        >Buy now (click me)</a
    >
    <br />
    <a
        is="checkout-link"
        data-wcs-osi="A1xn6EL4pK93bWjM8flffQpfEL-bnvtoQKQAvkx574M"
        ><span style="pointer-events: none;"
            >Span + <strong>Strong + Buy now</strong></span
        ></a
    >
</div>
<button id="btnRefresh">Refresh</button>
<script type="module">
    const log = document.getElementById('log');
    const logger = (...messages) =>
        (log.innerHTML = `${messages.join(' ')}<br>${log.innerHTML}`);
    const eventsDemo = document.getElementById('eventsDemo');
    eventsDemo.addEventListener('mas:pending', () =>
        logger('checkout-link pending'),
    );
    eventsDemo.addEventListener('mas:resolved', (e) =>
        logger('checkout-link resolved'),
    );
    eventsDemo.addEventListener('mas:failed', () =>
        logger('checkout-link failed'),
    );
    eventsDemo.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.target.isCheckoutLink) {
            logger('checkout link is clicked: ', e.target.href);
        } else {
            logger('element clicked: ', e.target);
        }
    });
    document.getElementById('btnRefresh').addEventListener('click', () => {
        [...eventsDemo.querySelectorAll('a')].forEach((a) =>
            a.requestUpdate(true),
        );
    });
</script>
```

#### Logs

```html {#log}

```
