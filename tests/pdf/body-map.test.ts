import { describe, expect, it } from "vitest";
import { MUSCLE_GROUPS } from "../../src/domain/training.ts";
import { MUSCLE_SHAPES } from "../../src/pdf/body-map.ts";

describe("MUSCLE_SHAPES", () => {
  it.each(MUSCLE_GROUPS)("draws %s on at least one side of the body", (group) => {
    expect([...(MUSCLE_SHAPES.front[group] ?? []), ...(MUSCLE_SHAPES.back[group] ?? [])].length).toBeGreaterThan(0);
  });
});
