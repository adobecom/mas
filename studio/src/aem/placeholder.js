import { Fragment } from './fragment.js';
import { extractUserId } from '../common/utils/render-utils.js';

export class Placeholder extends Fragment {
    get key() {
        return this.getFieldValue('key');
    }

    get isRichText() {
        const initialRichTextValue = this.initialValue.fields.find((field) => field.name === 'richTextValue');
        return initialRichTextValue.values.filter((v) => v !== undefined).length > 0;
    }

    get value() {
        const valuefield = this.isRichText ? 'richTextValue' : 'value';
        return this.getFieldValue(valuefield);
    }

    get updatedBy() {
        return this.modified?.by ? extractUserId(this.modified) : 'Unknown';
    }

    get publishedBy() {
        return extractUserId(this.published);
    }

    get updatedAt() {
        return this.modified?.at ? new Date(this.modified?.at).toLocaleString() : 'Unknown';
    }
}
