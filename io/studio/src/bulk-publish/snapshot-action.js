const { Core } = require('@adobe/aio-sdk');
const { errorResponse, resolveOdinEndpoint, checkMissingRequestInputs, getBearerToken, isAllowed } = require('../../utils.js');
const { createSnapshot } = require('./snapshot.js');
const { requireBulkPublishAccess, assertBulkPublishProject } = require('./access.js');

const logger = Core.Logger('bulk-snapshot', { level: 'info' });

async function main(params) {
    try {
        const odinEndpoint = resolveOdinEndpoint(params);
        if (!odinEndpoint) {
            return errorResponse(400, 'missing parameter(s) [aemOdinEndpoint|odinEndpoint]', logger);
        }

        const missing = checkMissingRequestInputs(params, ['paths', 'projectId'], ['Authorization']);
        if (missing) return errorResponse(400, missing, logger);

        const authToken = getBearerToken(params);
        if (!(await isAllowed(authToken))) {
            return errorResponse(401, 'Authorization failed', logger);
        }
        const access = await requireBulkPublishAccess(authToken);
        await assertBulkPublishProject({ projectId: params.projectId, odinEndpoint, authToken, access });

        const { paths, projectId, projectTitle = '' } = params;
        if (!Array.isArray(paths) || paths.length === 0) {
            return errorResponse(400, 'paths must be a non-empty array', logger);
        }

        const { entries, failures } = await createSnapshot({ paths, projectId, projectTitle, odinEndpoint, authToken, access });
        return { statusCode: 200, body: { entries, failures } };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'snapshot-error', error: error.message }));
        return errorResponse(error.statusCode || 500, error.message || 'Internal server error', logger);
    }
}

exports.main = main;
