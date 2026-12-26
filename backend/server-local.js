/**
 * Branch LAN Server
 * Runs on a local PC at each branch.
 * Same code as cloud, but APP_MODE=local.
 */
require('dotenv').config({ path: process.env.STOCKGUARD_ENV_FILE || undefined });
process.env.APP_MODE = 'local';

const ENV = require('./config/environment');
const logger = require('./utils/logger');

logger.info('[Local Server] Starting in LOCAL mode', {
    branches: process.env.LOCAL_ALLOWED_BRANCH_IDS || 'validated at startup',
    cloud: process.env.CLOUD_API_URL || 'not configured'
});

// Boot the normal server
require('./server');
