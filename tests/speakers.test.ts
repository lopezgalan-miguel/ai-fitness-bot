import { describe, expect, it } from "vitest";
import { formatReply, SPEAKERS } from "../src/agents/shared/speakers.ts";

describe("formatReply", () => {
  it("heads each reply with the icon and the name of the agent that prepared it", () => {
    expect(formatReply("dietitian", "Tu dieta: 2162 kcal.")).toBe("🥗 Dietista\nTu dieta: 2162 kcal.");
    expect(formatReply("manager", "Hola")).toBe("🧭 Manager\nHola");
  });

  it("has a distinct label for every agent of the team", () => {
    const labels = Object.values(SPEAKERS).map((s) => `${s.icon} ${s.name}`);
    expect(Object.keys(SPEAKERS)).toEqual(["manager", "dietitian", "trainer", "physio"]);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
