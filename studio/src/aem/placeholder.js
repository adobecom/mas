import { Fragment } from './fragment.js';
import { formatModifiedDate, formatPublishedBy } from '../common/utils/fragment-meta.js';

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
        return this.modified?.by || 'Unknown';
    }

    get lastModifiedDate() {
        return formatModifiedDate(this.modified);
    }

    get publishedBy() {
        return formatPublishedBy(this.published);
    }

    get updatedAt() {
        return this.modified?.at ? new Date(this.modified?.at).toLocaleString() : 'Unknown';
    }
}
