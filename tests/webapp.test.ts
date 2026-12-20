import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { profileSchema } from "../src/domain/profile.ts";

const page = readFileSync(new URL("../webapp/perfil.html", import.meta.url), "utf8");

describe("profile form page (Mini App)", () => {
  it("has a control for every profile field, so the form and the schema cannot drift apart", () => {
    for (const key of Object.keys(profileSchema.shape)) {
      expect(page, key).toMatch(new RegExp(`(id|name)="${key}"`));
    }
  });

  it("loads Telegram's script first and sends data nowhere but to Telegram", () => {
    expect(page.indexOf("telegram-web-app.js")).toBeLessThan(page.indexOf("<script>"));
    expect(page).not.toMatch(/fetch\(|XMLHttpRequest|navigator\.sendBeacon/);
    expect(page).toContain("tg.sendData(json)");
  });
});
