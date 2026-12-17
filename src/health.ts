import { readFileSync, writeFileSync } from "node:fs";

export const DEFAULT_HEARTBEAT_PATH = "/tmp/ai-fitness-bot.heartbeat";

/** Long polling asks Telegram at least every ~30 s, so 90 s without a poll means it is stuck. */
export const HEALTH_MAX_AGE_MS = 90_000;

export function writeHeartbeat(path: string, now: Date = new Date()): void {
  writeFileSync(path, now.toISOString());
}

export function isHealthy(path: string, maxAgeMs: number, now: Date = new Date()): boolean {
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return false;
  }
  const last = Date.parse(content.trim());
  if (Number.isNaN(last)) return false;
  return now.getTime() - last <= maxAgeMs;
}
