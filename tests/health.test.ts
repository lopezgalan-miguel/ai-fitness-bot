import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HEALTH_MAX_AGE_MS, isHealthy, writeHeartbeat } from "../src/health.ts";

const dir = mkdtempSync(join(tmpdir(), "heartbeat-"));
const now = new Date("2026-01-15T10:30:00.000Z");

describe("heartbeat", () => {
  it("is healthy right after a heartbeat", () => {
    const path = join(dir, "fresh");
    writeHeartbeat(path, now);
    expect(isHealthy(path, HEALTH_MAX_AGE_MS, new Date(now.getTime() + 30_000))).toBe(true);
  });

  it("is unhealthy when the heartbeat is older than the limit", () => {
    const path = join(dir, "stale");
    writeHeartbeat(path, now);
    expect(isHealthy(path, HEALTH_MAX_AGE_MS, new Date(now.getTime() + 120_000))).toBe(false);
  });

  it("is unhealthy when the file does not exist", () => {
    expect(isHealthy(join(dir, "missing"), HEALTH_MAX_AGE_MS, now)).toBe(false);
  });

  it("is unhealthy when the file does not hold a date", () => {
    const path = join(dir, "garbage");
    writeFileSync(path, "not a date");
    expect(isHealthy(path, HEALTH_MAX_AGE_MS, now)).toBe(false);
  });

  it("uses a 90 second limit", () => {
    expect(HEALTH_MAX_AGE_MS).toBe(90_000);
  });
});
