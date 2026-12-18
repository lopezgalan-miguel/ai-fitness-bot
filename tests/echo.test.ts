import { describe, expect, it } from "vitest";
import { echoHandler } from "../src/echo.ts";

describe("echoHandler", () => {
  it("returns the same text it receives", async () => {
    const reply = await echoHandler({
      userId: 111111111,
      chatId: 111111111,
      text: "press banca 4x8 con 80",
      receivedAt: new Date("2026-01-15T10:30:00Z"),
    });
    expect(reply).toBe("press banca 4x8 con 80");
  });
});
