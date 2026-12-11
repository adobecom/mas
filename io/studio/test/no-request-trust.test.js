const { expect } = require('chai');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');

function sourceFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(full);
        return entry.name.endsWith('.js') ? [full] : [];
    });
}

function filesMatching(pattern) {
    return sourceFiles(SRC)
        .filter((file) => pattern.test(fs.readFileSync(file, 'utf8')))
        .map((file) => path.relative(SRC, file));
}

describe('io/studio source does not trust request-supplied security fields', () => {
    it('never lets the request name the action to start', () => {
        expect(filesMatching(/overrideParamName/)).to.deep.equal([]);
    });

    it('never reads the runtime host or key from the request', () => {
        expect(filesMatching(/params\.__ow_api_(host|key)|params\.__ow_namespace/)).to.deep.equal([]);
    });

    it('sends bearer tokens to other hosts only from files that validate the host', () => {
        // fetchOdin refuses hosts outside the MAS author hosts; history validates its endpoint;
        // access.js, grafana.js and ims-validator.js call fixed hosts; the MASA client only calls the validated,
        // deploy-time MASA_API_BASE_URL; operations' auth-manager feeds AEMClient, whose host resolveAemBaseUrl
        // restricts to AEM Cloud. Any new file that builds a Bearer header must be reviewed.
        const reviewed = new Set([
            'common.js',
            'bulk-publish/access.js',
            'fragment-usage/grafana.js',
            'history/service.js',
            'masa-api/client.js',
            'operations/lib/auth-manager.js',
            'operations/lib/ims-validator.js',
            'translation/project-start-worker.js',
        ]);
        const found = filesMatching(/Bearer \$\{/).filter((file) => !file.startsWith('ai-chat'));
        expect(found.filter((file) => !reviewed.has(file))).to.deep.equal([]);
    });
});
