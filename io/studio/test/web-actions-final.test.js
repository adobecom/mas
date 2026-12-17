const { expect } = require('chai');
const fs = require('fs');
const path = require('path');

const config = fs.readFileSync(path.join(__dirname, '..', 'app.config.yaml'), 'utf8');

function actionBlocks() {
    const lines = config.split('\n');
    const blocks = [];
    let current = null;
    for (const line of lines) {
        const header = line.match(/^ {20}([\w-]+):\s*$/);
        if (header) {
            current = { name: header[1], text: '' };
            blocks.push(current);
        } else if (current && /^ {0,20}\S/.test(line)) {
            current = null;
        } else if (current) {
            current.text += `${line}\n`;
        }
    }
    return blocks;
}

// updateMembers is a platform-authenticated sequence (require-adobe-auth: true); its final: false is deliberate.
const EXEMPT = new Set(['updateMembers']);

describe('app.config.yaml web actions refuse request overrides of bound inputs', () => {
    const webActions = actionBlocks().filter((block) => /web:\s*['"]?yes['"]?/.test(block.text) && !EXEMPT.has(block.name));

    it('finds the web actions', () => {
        expect(webActions.length).to.be.greaterThan(10);
    });

    it('marks every web action final: true', () => {
        const notFinal = webActions.filter((block) => !/final:\s*true/.test(block.text)).map((block) => block.name);
        expect(notFinal).to.deep.equal([]);
    });
});
