import { HEARTBEAT_MAX_AGE_MS, WORKER_HEARTBEAT_FILE, heartbeatIsFresh } from './common/heartbeat';

/** Container healthcheck of the worker: exit 0 while its heartbeat is fresh. */
process.exit(heartbeatIsFresh(WORKER_HEARTBEAT_FILE, Date.now(), HEARTBEAT_MAX_AGE_MS) ? 0 : 1);
