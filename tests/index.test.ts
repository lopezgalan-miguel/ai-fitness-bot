import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));

describe("entry point", () => {
  it("exits with code 1 naming the invalid variables, without touching the network", () => {
    const result = spawnSync(process.execPath, [entry], {
      env: { PATH: process.env.PATH, TELEGRAM_ALLOWED_USER_ID: "no-numerico" },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("TELEGRAM_BOT_TOKEN");
    expect(result.stderr).toContain("TELEGRAM_ALLOWED_USER_ID");
    expect(result.stderr).not.toContain("no-numerico");
  });
});
