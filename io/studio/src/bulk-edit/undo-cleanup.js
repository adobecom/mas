const { Core } = require('@adobe/aio-sdk');
const { operationStore, readOperation } = require('./operation-store.js');
const { cleanup, configuredEndpoint } = require('./operations.js');

const logger = Core.Logger('bulk-edit-undo-cleanup', { level: 'info' });

async function main(params) {
    try {
        const store = operationStore(configuredEndpoint(params));
        const ledger = await store.read('coordination.json');
        let deleted = 0;
        const failures = [];
        for (const [id, gate] of Object.entries(ledger?.value.operations ?? {})) {
            if (['APPLY', 'UNDO', 'EXPIRED'].includes(gate.phase)) continue;
            try {
                const operation = await readOperation(store, id, { includeTargets: false });
                if (!operation.expiresAt || Date.parse(operation.expiresAt) > Date.now()) continue;
                await cleanup({ store }, operation);
                deleted++;
            } catch (error) {
                logger.error(JSON.stringify({ event: 'snapshot-cleanup-failed', operationId: id, error: error.message }));
                failures.push({ operationId: id, error: error.message });
            }
        }
        return { statusCode: failures.length ? 500 : 200, body: { deleted, failures } };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'snapshot-cleanup-error', error: error.message }));
        return { statusCode: 500, body: { error: error.message } };
    }
}

exports.main = main;
