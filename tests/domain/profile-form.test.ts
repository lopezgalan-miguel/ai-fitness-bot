import { describe, expect, it } from "vitest";
import {
  isProfileTemplate,
  parseProfileFormData,
  parseProfileTemplate,
  renderProfileTemplate,
} from "../../src/domain/profile-form.ts";
import type { Profile } from "../../src/domain/profile.ts";

/** Fictitious profile. */
const profile: Profile = {
  goal: "Ganar fuerza en 6 meses",
  sex: "F",
  birthDate: "1992-04-10",
  heightCm: 168,
  weightKg: 61.5,
  bodyFatPct: 24.5,
  activityLevel: "veryIntense",
  experience: "intermediate",
  trainingDays: ["mon", "wed", "sat"],
  equipment: ["mancuernas", "barra de dominadas"],
  foodPreferences: ["legumbres", "pescado"],
  foodExclusions: [],
  schedule: "Desayuno 8:00, comida 14:30, cena 21:00",
  weeklyFoodBudgetEur: 60,
  hasDietedBefore: false,
  otherNotes: "Trabaja a turnos",
};

const template = (fields: Record<string, string>) =>
  renderProfileTemplate(null)
    .split("\n")
    .map((line) => {
      const label = Object.keys(fields).find((l) => line.startsWith(`${l}:`));
      return label === undefined ? line : `${line}${fields[label]}`;
    })
    .join("\n");

describe("profile template (.txt)", () => {
  it("round-trips: a template filled with a profile reads back as the same profile", () => {
    const text = renderProfileTemplate(profile);
    expect(isProfileTemplate(text)).toBe(true);
    expect(parseProfileTemplate(text)).toEqual({ patch: profile, errors: [] });
  });

  it("an empty template changes nothing and is not an error", () => {
    expect(parseProfileTemplate(renderProfileTemplate(null))).toEqual({ patch: {}, errors: [] });
  });

  it("reads the injuries apart from the profile, for the physio, and never fills them back in", () => {
    const text = renderProfileTemplate(profile).replace(/^Lesiones:.*$/m, "Lesiones: me lesioné el hombro derecho");
    expect(renderProfileTemplate(profile)).toMatch(/^Lesiones: $/m);
    expect(parseProfileTemplate(text)).toEqual({ patch: profile, errors: [], injuries: "me lesioné el hombro derecho" });
  });

  it("does not invite injuries into «otros datos»: they go to the physio", () => {
    expect(renderProfileTemplate(null)).not.toMatch(/Algo duradero.*lesi[oó]n/i);
  });

  it("reads the values the way a person writes them in Spanish", () => {
    const { patch, errors } = parseProfileTemplate(
      template({
        Sexo: " Hombre",
        "Fecha de nacimiento": " 5/3/1990",
        Altura: " 1,78 m",
        Peso: " 80,4 kg",
        "Actividad diaria": " Moderada",
        "Experiencia entrenando": " principiante",
        "Días de entreno": " lunes, Miércoles y vie",
        "Alimentos que no comes": " ninguno",
        "Presupuesto semanal": " 75 €",
        "Dietas antes": " Sí",
        "Grasa corporal": " 18,5 %",
      }),
    );
    expect(errors).toEqual([]);
    expect(patch).toEqual({
      sex: "M",
      birthDate: "1990-03-05",
      heightCm: 178,
      weightKg: 80.4,
      activityLevel: "moderate",
      experience: "beginner",
      trainingDays: ["mon", "wed", "fri"],
      foodExclusions: [],
      weeklyFoodBudgetEur: 75,
      hasDietedBefore: true,
      bodyFatPct: 18.5,
    });
  });

  it("reads whether the user has dieted before only as yes or no", () => {
    expect(parseProfileTemplate(template({ "Dietas antes": " no" })).patch).toEqual({ hasDietedBefore: false });
    const { patch, errors } = parseProfileTemplate(template({ "Dietas antes": " alguna" }));
    expect(patch).toEqual({});
    expect(errors).toEqual([expect.stringMatching(/^Dietas antes: «alguna» no es válido/)]);
  });

  it("keeps the valid fields and names each wrong one, without guessing", () => {
    const { patch, errors } = parseProfileTemplate(
      template({ Sexo: " M", "Fecha de nacimiento": " 31/02/1990", Peso: " mucho", Altura: " 170", "Días de entreno": " lunes, festivos" }),
    );
    expect(patch).toEqual({ heightCm: 170 });
    expect(errors).toEqual([
      expect.stringMatching(/^Sexo: .*hombre o mujer/),
      expect.stringMatching(/^Fecha de nacimiento: /),
      expect.stringMatching(/^Peso: /),
      expect.stringMatching(/^Días de entreno: .*festivos/),
    ]);
  });

  it("joins a long answer written over several lines", () => {
    const text = template({ "Otros datos": " Trabaja a turnos" }).replace("Trabaja a turnos", "Trabaja a turnos\ny cena tarde");
    expect(parseProfileTemplate(text).patch).toEqual({ otherNotes: "Trabaja a turnos y cena tarde" });
  });

  it("reads a number only when the whole value is one, instead of keeping its first digits", () => {
    const { patch, errors } = parseProfileTemplate(
      template({ Altura: " 1,78 m", Peso: " 70 o 75", "Presupuesto semanal": " 1.200" }),
    );
    expect(patch).toEqual({ heightCm: 178 });
    expect(errors).toEqual([expect.stringMatching(/^Peso: «70 o 75»/), expect.stringMatching(/^Presupuesto semanal: «1\.200»/)]);
    expect(parseProfileTemplate(template({ Peso: " 61,5 kg", "Presupuesto semanal": " 60 €" })).patch).toEqual({
      weightKg: 61.5,
      weeklyFoodBudgetEur: 60,
    });
  });

  it("reports a line with a label it does not know, instead of gluing it to the field above", () => {
    const text = template({ Altura: "178" }).replace("Altura: 178", "Altura: 178\nPeso actual: 70");
    expect(text).toContain("Peso actual: 70");
    const { patch, errors } = parseProfileTemplate(text);
    expect(patch).toEqual({ heightCm: 178 });
    expect(errors).toEqual([expect.stringMatching(/^«Peso actual: 70».*no la reconozco/)]);
  });

  it("reads «Ninguno.» with a full stop as none, never as a food called «Ninguno.»", () => {
    expect(parseProfileTemplate(template({ "Alimentos que no comes": " Ninguno." })).patch).toEqual({ foodExclusions: [] });
  });

  it("sent back untouched, leaves alone what it cannot write on one line or splits by commas", () => {
    const current: Profile = {
      goal: "Ganar fuerza\nPeso: sin prisa",
      equipment: ["mancuernas de 5, 10 kg"],
      otherNotes: "# turnos de noche",
      heightCm: 170,
    };
    const sentBack = renderProfileTemplate(current);
    expect(parseProfileTemplate(sentBack, current)).toEqual({ patch: {}, errors: [] });
    const changed = sentBack.replace("Altura: 170", "Altura: 171");
    expect(parseProfileTemplate(changed, current)).toEqual({ patch: { heightCm: 171 }, errors: [] });
  });

  it("is recognised only by its header line", () => {
    expect(isProfileTemplate("Hola, quiero ganar fuerza")).toBe(false);
    expect(isProfileTemplate("Sexo: mujer")).toBe(false);
  });
});

describe("profile form data (Mini App)", () => {
  it("accepts the profile fields as the form sends them", () => {
    expect(parseProfileFormData(JSON.stringify(profile))).toEqual({ patch: profile, errors: [] });
  });

  it("reads the injuries apart from the profile, and ignores them when empty or not text", () => {
    expect(parseProfileFormData(JSON.stringify({ weightKg: 70, injuries: "  tendinitis en el hombro  " }))).toEqual({
      patch: { weightKg: 70 },
      errors: [],
      injuries: "tendinitis en el hombro",
    });
    expect(parseProfileFormData(JSON.stringify({ weightKg: 70, injuries: " " }))).toEqual({ patch: { weightKg: 70 }, errors: [] });
    expect(parseProfileFormData(JSON.stringify({ weightKg: 70, injuries: 5 }))).toEqual({ patch: { weightKg: 70 }, errors: [] });
  });

  it("keeps the valid fields, reports the wrong ones and ignores unknown keys", () => {
    const { patch, errors } = parseProfileFormData(JSON.stringify({ heightCm: 999, weightKg: 70, isAdmin: true }));
    expect(patch).toEqual({ weightKg: 70 });
    expect(errors).toEqual([expect.stringMatching(/^Altura: /)]);
  });

  it("rejects anything that is not a JSON object", () => {
    for (const data of ["no es json", "[1,2]", "null"]) {
      expect(parseProfileFormData(data)).toEqual({ patch: {}, errors: [expect.stringMatching(/no se ha podido leer/)] });
    }
  });
});
