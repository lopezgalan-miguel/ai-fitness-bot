import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const entry = fileURLToPath(new URL("../src/chat.ts", import.meta.url));

describe("terminal chat entry point", () => {
  it("exits with code 1 naming the missing model, and asks for nothing from Telegram", () => {
    const result = spawnSync(process.execPath, [entry], { env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 10_000 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("LLM_MODEL");
    expect(result.stderr).not.toContain("TELEGRAM");
  });
});
