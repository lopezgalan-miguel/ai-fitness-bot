// Docker healthcheck: exit 0 if long polling answered recently, 1 otherwise.
import { DEFAULT_HEARTBEAT_PATH, HEALTH_MAX_AGE_MS, isHealthy } from "./health.ts";

const path = process.env.HEARTBEAT_PATH || DEFAULT_HEARTBEAT_PATH;
process.exit(isHealthy(path, HEALTH_MAX_AGE_MS) ? 0 : 1);
