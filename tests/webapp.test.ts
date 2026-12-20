import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTIVITY_LEVELS, EXPERIENCE_LEVELS, profileSchema, WEEKDAYS } from "../src/domain/profile.ts";

const page = readFileSync(new URL("../webapp/perfil.html", import.meta.url), "utf8");

describe("profile form page (Mini App)", () => {
  it("has a control for every profile field, so the form and the schema cannot drift apart", () => {
    for (const key of Object.keys(profileSchema.shape)) {
      expect(page, key).toMatch(new RegExp(`(id|name)="${key}"`));
    }
  });

  it("asks for injuries in their own field, not in «otros datos», and sends them apart from the profile", () => {
    expect(page).toMatch(/id="injuries"/);
    expect(page).toMatch(/injuries: text\("injuries"\) \|\| undefined/);
    expect(page.split('for="otherNotes"')[1]!.split("</label>")[0]).not.toMatch(/lesi[oó]n/i);
  });

  it("loads Telegram's script first and sends data nowhere but to Telegram", () => {
    expect(page.indexOf("telegram-web-app.js")).toBeLessThan(page.indexOf("<script>"));
    expect(page).not.toMatch(/fetch\(|XMLHttpRequest|navigator\.sendBeacon/);
    expect(page).toContain("tg.sendData(json)");
  });

  it("reads numbers as text, so a decimal comma is never dropped by the browser without a word", () => {
    expect(page).not.toContain('type="number"');
    expect(page).toMatch(/id="weightKg"[^>]*inputmode="decimal"/);
  });

  it("offers exactly the stored values for activity, experience, previous diets and days", () => {
    const values = (id: string) => [...(page.split(`id="${id}"`)[1]!.split("</select>")[0]!.matchAll(/value="(\w+)"/g))].map((m) => m[1]);
    expect(values("activityLevel")).toEqual([...ACTIVITY_LEVELS]);
    expect(values("experience")).toEqual([...EXPERIENCE_LEVELS]);
    expect(values("hasDietedBefore")).toEqual(["yes", "no"]);
    const days = [...page.split("const DAYS = ")[1]!.split(";")[0]!.matchAll(/\["(\w+)", "/g)].map((m) => m[1]);
    expect(days).toEqual([...WEEKDAYS]);
  });
});
