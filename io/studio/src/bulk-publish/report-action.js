const { Core } = require('@adobe/aio-sdk');
const {
    errorResponse,
    resolveOdinEndpoint,
    checkMissingRequestInputs,
    getBearerToken,
    isAllowed,
    parseOwBody,
    rejectSuspiciousParams,
} = require('../../utils.js');
const { PROJECT_STATUS, readProjectFragment } = require('./project.js');
const { generateReport, REPORT_DEADLINE_MS, withinTime } = require('./report.js');
const { getValue } = require('../common.js');

const logger = Core.Logger('bulk-report', { level: 'info' });

const COMPLETE_STATUSES = [PROJECT_STATUS.PUBLISHED, PROJECT_STATUS.PARTIALLY_PUBLISHED, PROJECT_STATUS.FAILED];

async function main(params) {
    const deadline = Date.now() + REPORT_DEADLINE_MS;
    const withinDeadline = (promise) => withinTime(promise, Math.max(0, deadline - Date.now()));
    const rejected = rejectSuspiciousParams(params);
    if (rejected) return rejected;
    if (!params.projectId) params = parseOwBody(params);
    try {
        const odinEndpoint = resolveOdinEndpoint(params);
        if (!odinEndpoint) {
            return errorResponse(400, 'missing parameter(s) [aemOdinEndpoint|odinEndpoint]', logger);
        }

        const missing = checkMissingRequestInputs(params, ['projectId'], ['Authorization']);
        if (missing) return errorResponse(400, missing, logger);

        const authToken = getBearerToken(params);
        if (!(await withinDeadline(isAllowed(authToken)))) {
            return errorResponse(401, 'Authorization failed', logger);
        }

        const { projectId } = params;
        const { fragment } = await withinDeadline(readProjectFragment(odinEndpoint, projectId, authToken));
        if (!COMPLETE_STATUSES.includes(getValue(fragment, 'status')?.value)) {
            return errorResponse(409, 'Project is not complete', logger);
        }

        const report = await generateReport({ projectId, project: fragment, odinEndpoint, authToken, deadline });
        const { live, failed, notLive } = report.summary;
        logger.info(JSON.stringify({ event: 'report-complete', projectId, live, failed, notLive }));
        for (const { path, message } of report.errors) {
            logger.warn(JSON.stringify({ event: 'report-item-error', path, message }));
        }
        return { statusCode: 200, body: report };
    } catch (error) {
        logger.error(JSON.stringify({ event: 'report-error', error: error.message }));
        return errorResponse(error.statusCode || 500, error.message || 'Internal server error', logger);
    }
}

exports.main = main;
