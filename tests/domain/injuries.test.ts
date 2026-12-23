import { describe, expect, it } from "vitest";
import { describeRestrictions, injuryInputSchema, restrictionsSchema } from "../../src/domain/injuries.ts";

describe("restrictionsSchema", () => {
  it("fills empty lists and only takes values from the closed lists", () => {
    expect(restrictionsSchema.parse({})).toEqual({ avoidPatterns: [], avoidMuscleGroups: [] });
    expect(restrictionsSchema.safeParse({ avoidPatterns: ["jumping_jacks"] }).success).toBe(false);
    expect(restrictionsSchema.safeParse({ avoidMuscleGroups: ["elbow"] }).success).toBe(false);
    expect(restrictionsSchema.safeParse({ avoid: ["overhead"] }).success).toBe(false);
  });
});

describe("injuryInputSchema", () => {
  const knee = {
    zone: "Rodilla izquierda",
    description: "Molestia al bajar escaleras desde hace dos semanas",
    diagnosed: false,
    restrictions: { avoidPatterns: ["impact", "lunge"] },
  };

  it("accepts what the user tells, with or without a diagnosis", () => {
    expect(injuryInputSchema.parse(knee)).toEqual({ ...knee, restrictions: { avoidPatterns: ["impact", "lunge"], avoidMuscleGroups: [] } });
    const diagnosed = { ...knee, diagnosed: true, diagnosis: "Tendinopatía rotuliana", startedOn: "2026-11-30" };
    expect(injuryInputSchema.safeParse(diagnosed).success).toBe(true);
  });

  it("rejects an empty zone, an impossible date and unknown fields", () => {
    expect(injuryInputSchema.safeParse({ ...knee, zone: " " }).success).toBe(false);
    expect(injuryInputSchema.safeParse({ ...knee, startedOn: "2026-02-30" }).success).toBe(false);
    expect(injuryInputSchema.safeParse({ ...knee, severity: "alta" }).success).toBe(false);
  });
});

describe("describeRestrictions", () => {
  it("lists patterns, groups and notes in Spanish", () => {
    expect(
      describeRestrictions({ avoidPatterns: ["axial_load", "striking"], avoidMuscleGroups: ["shoulders"], notes: "Nada de dolor por encima de 3/10" }),
    ).toBe("evitar: carga axial sobre la columna, golpeo; grupos: hombros. Matices: Nada de dolor por encima de 3/10");
    expect(describeRestrictions({ avoidPatterns: [], avoidMuscleGroups: ["biceps", "forearms"] })).toBe("grupos: bíceps, antebrazos");
    expect(describeRestrictions({ avoidPatterns: ["grip"], avoidMuscleGroups: [] })).toBe("evitar: agarre intenso");
  });

  it("says when there are none", () => {
    expect(describeRestrictions({ avoidPatterns: [], avoidMuscleGroups: [] })).toBe("sin restricciones");
    expect(describeRestrictions({ avoidPatterns: [], avoidMuscleGroups: [], notes: "Calentar bien la rodilla" })).toBe(
      "sin restricciones. Matices: Calentar bien la rodilla",
    );
  });
});
