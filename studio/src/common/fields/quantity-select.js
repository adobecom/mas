import { css, html, LitElement } from 'lit';
import { fieldStatusStyles } from './field-status.css.js';
import Events from '../../events.js';

export const QUANTITY_SELECT_TAG = 'merch-quantity-select';

/**
 * Builds a serialized merch quantity selector HTML value.
 * @param {{ title: string, min: string, step: string, defaultValue: string }} config
 * @returns {string}
 */
export const createQuantitySelectValue = ({ title, min, step, defaultValue }) => {
    const element = document.createElement(QUANTITY_SELECT_TAG);
    element.setAttribute('title', `${title}`);
    element.setAttribute('min', `${min}`);
    element.setAttribute('default-value', `${defaultValue}`);
    element.setAttribute('max', '10');
    element.setAttribute('step', `${step}`);
    return element.outerHTML;
};

/**
 * Parses a serialized merch quantity selector HTML value.
 * @param {string} value
 * @returns {{ title: string, min: string, step: string }}
 */
export const parseQuantitySelectValue = (value) => {
    if (!value) return { title: '', min: '1', step: '1', defaultValue: '1' };
    const parser = new DOMParser();
    const documentRoot = parser.parseFromString(value, 'text/html');
    const element = documentRoot.querySelector(QUANTITY_SELECT_TAG);
    return {
        title: `${element?.getAttribute('title') ?? ''}`,
        min: `${element?.getAttribute('min') ?? '1'}`,
        step: `${element?.getAttribute('step') ?? '1'}`,
        defaultValue: `${element?.getAttribute('default-value') ?? element?.getAttribute('min') ?? '1'}`,
    };
};

const MAX_QUANTITY = 10;
const QUANTITY_OPTIONS = Array.from({ length: MAX_QUANTITY }, (_, i) => `${i + 1}`);

const QUANTITY_SELECT_KEYS = ['title', 'min', 'step', 'defaultValue'];

const isQuantitySelectEnabled = (value) =>
    Boolean(new DOMParser().parseFromString(value, 'text/html').querySelector(QUANTITY_SELECT_TAG)?.hasAttributes());

/**
 * Compares two serialized quantity selector values: on/off state first, then their parsed configuration.
 * An absent value counts as switched off.
 * @param {string} first
 * @param {string} second
 * @returns {boolean}
 */
export const isSameQuantitySelectValue = (first, second) => {
    const enabled = isQuantitySelectEnabled(first);
    if (enabled !== isQuantitySelectEnabled(second)) return false;
    if (!enabled) return true;
    const a = parseQuantitySelectValue(first);
    const b = parseQuantitySelectValue(second);
    return QUANTITY_SELECT_KEYS.every((key) => a[key] === b[key]);
};

export const DEFAULT_LICENSE_TITLE = '{{license-label}}|{{licenses-label}}';

export const splitLicenseLabel = (title) => {
    const [singular = '', plural = ''] = title.split('|');
    return [singular, plural];
};

export const joinLicenseLabel = (singular, plural) => (singular || plural ? `${singular}|${plural}` : '');

/**
 * Settings custom value editor for merch quantity select markup.
 */
export class QuantitySelectField extends LitElement {
    static properties = {
        value: { type: String },
        title: { type: String, state: true },
        splitTitle: { type: Boolean },
        min: { type: String, state: true },
        step: { type: String, state: true },
        defaultValue: { type: String, state: true },
        layout: { type: String, reflect: true },
        disabled: { type: Boolean, reflect: true },
        fieldIndicatorTemplate: { attribute: false },
    };

    static styles = css`
        :host {
            display: block;
        }

        sp-field-group {
            width: 100%;
        }

        sp-textfield,
        sp-picker {
            width: 100%;
        }

        sp-picker {
            --mod-picker-background-color-default: var(--spectrum-white);
            --mod-picker-border-color-default: var(--spectrum-gray-300);
            --mod-picker-border-width: 2px;
            --mod-picker-border-radius: 8px;
        }

        :host([layout='grid']) .quantity-pickers {
            margin-top: 12px;
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            column-gap: 20px;
        }

        ${fieldStatusStyles}
    `;

    constructor() {
        super();
        this.value = '';
        this.title = '';
        this.splitTitle = false;
        this.min = '1';
        this.step = '1';
        this.defaultValue = '1';
        this.disabled = false;
        this.fieldIndicatorTemplate = () => {};
    }

    willUpdate(changedProperties) {
        if (!changedProperties.has('value')) return;
        const parsed = parseQuantitySelectValue(this.value);
        this.title = parsed.title;
        this.min = parsed.min;
        this.step = parsed.step;
        this.defaultValue = parsed.defaultValue;
    }

    #dispatchChange() {
        this.value = createQuantitySelectValue({
            title: this.title,
            min: this.min,
            step: this.step,
            defaultValue: this.defaultValue,
        });
        this.dispatchEvent(
            new CustomEvent('change', {
                detail: { value: this.value },
                bubbles: true,
                composed: true,
            }),
        );
    }

    #handleLabelChange = (index) => (event) => {
        const labels = splitLicenseLabel(this.title);
        labels[index] = event.target.value;
        this.title = joinLicenseLabel(...labels);
        this.#dispatchChange();
    };

    #stepLadder() {
        const min = Number(this.min);
        const step = Number(this.step);
        const ladder = [];
        if (isNaN(min) || isNaN(step) || step <= 0) return ladder;
        for (let v = min; v <= MAX_QUANTITY; v += step) {
            ladder.push(`${v}`);
        }
        return ladder;
    }

    #defaultFitsStepLadder() {
        const def = Number(this.defaultValue);
        if (isNaN(Number(this.min)) || isNaN(Number(this.step)) || Number(this.step) <= 0 || isNaN(def)) {
            return true;
        }
        return this.#stepLadder().includes(`${def}`);
    }

    #renderOptions(values, stored) {
        const options = stored && !values.includes(stored) ? [...values, stored] : values;
        return options.map((value) => html`<sp-menu-item value=${value}>${value}</sp-menu-item>`);
    }

    #ensureDefaultOnStepLadder() {
        if (!this.#defaultFitsStepLadder()) {
            this.defaultValue = `${Number(this.min)}`;
        }
    }

    #handleTitleChange = (event) => {
        this.title = event.target.value;
        this.#dispatchChange();
    };

    #handleMinChange = (event) => {
        event.stopPropagation();
        const picker = event.target;
        if (picker.value && !isNaN(picker.value) && this.defaultValue && Number(picker.value) > Number(this.defaultValue)) {
            picker.value = this.min;
            Events.toast.emit({
                variant: 'negative',
                content: 'Minimum quantity value cannot be higher than the default quantity value',
            });
        } else {
            this.min = picker.value;
            this.#ensureDefaultOnStepLadder();
            this.#dispatchChange();
        }
    };

    #handleStepChange = (event) => {
        event.stopPropagation();
        this.step = event.target.value;
        this.#ensureDefaultOnStepLadder();
        this.#dispatchChange();
    };

    #handleDefaultChange = (event) => {
        event.stopPropagation();
        this.defaultValue = event.target.value;
        this.#dispatchChange();
    };

    #suppressNativeChange = (event) => {
        event.stopPropagation();
    };

    #renderTitle() {
        return html`
            <sp-field-group>
                <sp-field-label>Quantity selector title</sp-field-label>
                <div class="field-row">
                    <sp-textfield
                        id="quantity-selector-title"
                        size="m"
                        ?disabled=${this.disabled}
                        .value=${this.title}
                        @change=${this.#suppressNativeChange}
                        @input=${this.#handleTitleChange}
                    ></sp-textfield>
                    ${this.fieldIndicatorTemplate('title')}
                </div>
            </sp-field-group>
        `;
    }

    #renderLabels() {
        const [singular, plural] = splitLicenseLabel(this.title);
        return html`
            <sp-field-group>
                <sp-field-label>Singular label</sp-field-label>
                <div class="field-row">
                    <sp-textfield
                        id="quantity-selector-singular"
                        size="m"
                        placeholder="{{license-label}}"
                        ?disabled=${this.disabled}
                        .value=${singular}
                        @change=${this.#suppressNativeChange}
                        @input=${this.#handleLabelChange(0)}
                    ></sp-textfield>
                    ${this.fieldIndicatorTemplate('title')}
                </div>
            </sp-field-group>
            <sp-field-group>
                <sp-field-label>Plural label</sp-field-label>
                <div class="field-row">
                    <sp-textfield
                        id="quantity-selector-plural"
                        size="m"
                        placeholder="{{licenses-label}}"
                        ?disabled=${this.disabled}
                        .value=${plural}
                        @change=${this.#suppressNativeChange}
                        @input=${this.#handleLabelChange(1)}
                    ></sp-textfield>
                </div>
            </sp-field-group>
        `;
    }

    render() {
        return html`
            ${this.splitTitle ? this.#renderLabels() : this.#renderTitle()}
            <div class="quantity-pickers">
                <sp-field-group>
                    <sp-field-label>Minimum quantity</sp-field-label>
                    <div class="field-row">
                        <sp-picker
                            id="quantity-selector-start"
                            size="m"
                            ?disabled=${this.disabled}
                            .value=${this.min}
                            @change=${this.#handleMinChange}
                        >
                            ${this.#renderOptions(QUANTITY_OPTIONS, this.min)}
                        </sp-picker>
                        ${this.fieldIndicatorTemplate('min')}
                    </div>
                </sp-field-group>
                <sp-field-group>
                    <sp-field-label>Default quantity</sp-field-label>
                    <div class="field-row">
                        <sp-picker
                            id="quantity-selector-default"
                            size="m"
                            ?disabled=${this.disabled}
                            .value=${this.defaultValue}
                            @change=${this.#handleDefaultChange}
                        >
                            ${this.#renderOptions(this.#stepLadder(), this.defaultValue)}
                        </sp-picker>
                        ${this.fieldIndicatorTemplate('defaultValue')}
                    </div>
                </sp-field-group>
                <sp-field-group>
                    <sp-field-label>Quantity increment</sp-field-label>
                    <div class="field-row">
                        <sp-picker
                            id="quantity-selector-step"
                            size="m"
                            ?disabled=${this.disabled}
                            .value=${this.step}
                            @change=${this.#handleStepChange}
                        >
                            ${this.#renderOptions(QUANTITY_OPTIONS, this.step)}
                        </sp-picker>
                        ${this.fieldIndicatorTemplate('step')}
                    </div>
                </sp-field-group>
            </div>
        `;
    }
}

customElements.define('quantity-select-field', QuantitySelectField);
