import { describe, expect, it } from "vitest";
import { mergeProfile, missingProfileFields, profileSchema } from "../../src/domain/profile.ts";

describe("profileSchema", () => {
  it("keeps other lasting facts as one free text, which the interview does not require", () => {
    expect(profileSchema.safeParse({ otherNotes: "Intolerancia leve a la lactosa; cena antes de las 21:00." }).success).toBe(true);
    expect(profileSchema.safeParse({ otherNotes: "x".repeat(1001) }).success).toBe(false);
    expect(missingProfileFields({ otherNotes: "x" })).not.toContain("otherNotes");
  });

  it("accepts a partial profile", () => {
    expect(profileSchema.safeParse({ goal: "Ganar fuerza" }).success).toBe(true);
  });

  it.each([
    ["heightCm", 0],
    ["heightCm", 260],
    ["weightKg", 20],
    ["sex", "X"],
    ["activityLevel", "extreme"],
    ["trainingDays", ["lunes"]],
    ["birthDate", "1990-13-01"],
    ["birthDate", "1899-12-31"],
    ["birthDate", "2027-01-01"],
    ["weeklyFoodBudgetEur", -5],
    ["weeklyFoodBudgetEur", 5000],
  ])("rejects %s=%j", (field, value) => {
    const result = profileSchema.safeParse({ [field]: value });
    expect(result.success).toBe(false);
  });

  it("accepts the Corparex activity levels and sex values", () => {
    for (const activityLevel of ["sedentary", "light", "moderate", "intense", "veryIntense"]) {
      expect(profileSchema.safeParse({ activityLevel, sex: "F" }).success).toBe(true);
    }
  });
});

describe("mergeProfile", () => {
  it("keeps previous fields and replaces lists as a whole", () => {
    const merged = mergeProfile(
      { goal: "Perder grasa", equipment: ["mancuernas", "barra"] },
      { heightCm: 175, equipment: ["bandas"] },
    );
    expect(merged).toEqual({ goal: "Perder grasa", heightCm: 175, equipment: ["bandas"] });
  });

  it("starts from nothing", () => {
    expect(mergeProfile(null, { goal: "x" })).toEqual({ goal: "x" });
  });
});

describe("missingProfileFields", () => {
  it("lists every interview field when there is no profile", () => {
    expect(missingProfileFields(null)).toContain("birthDate");
    expect(missingProfileFields(null)).toContain("weeklyFoodBudgetEur");
    expect(missingProfileFields(null)).toContain("hasDietedBefore");
    expect(missingProfileFields(null)).toHaveLength(13);
  });

  it("treats an empty exclusions list as answered", () => {
    expect(missingProfileFields({ foodExclusions: [] })).not.toContain("foodExclusions");
  });
});
