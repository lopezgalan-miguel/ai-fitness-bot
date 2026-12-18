import { afterEach, describe, expect, it } from "vitest";
import { applyProcessTimezone } from "../src/timezone.ts";

const originalTz = process.env.TZ;

describe("applyProcessTimezone", () => {
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it("makes local dates follow the configured zone even when TZ was empty", () => {
    process.env.TZ = "";
    applyProcessTimezone("Europe/Madrid");
    // 12:00 UTC in January is 13:00 in Madrid (CET, UTC+1).
    expect(new Date("2026-01-15T12:00:00.000Z").getHours()).toBe(13);
    expect(process.env.TZ).toBe("Europe/Madrid");
  });

  it("follows daylight saving time", () => {
    applyProcessTimezone("Europe/Madrid");
    // 12:00 UTC in July is 14:00 in Madrid (CEST, UTC+2).
    expect(new Date("2026-07-15T12:00:00.000Z").getHours()).toBe(14);
  });
});
