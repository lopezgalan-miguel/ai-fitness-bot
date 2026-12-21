import { describe, expect, it } from "vitest";
import { PROFESSIONAL_ADVICE, recommendsProfessional, withProfessionalAdvice } from "../advice.ts";

/** Phrases that recommend seeing a professional, most of them from a real test run with a fictitious profile. */
const RECOMMENDATIONS = [
  "Escúchame: tres semanas con molestia y sin diagnóstico ya merecen que te lo vea un fisioterapeuta o un médico.",
  "Que no haya golpe, dolor en reposo ni hormigueo es buena señal, pero no te libra de ir al fisio.",
  "Aun así, tres semanas sin diagnóstico piden que te lo vea un fisio o un médico.",
  "Mañana toca Pierna A. ¿Cómo va el hombro con el día a día? ¿Has pensado en que lo vea un fisioterapeuta?",
  "Recomiéndale que lo valore un profesional sanitario (fisioterapeuta o médico), aunque ahora no haya señales de alarma.",
  "Si responde que sí a alguna, que vaya cuanto antes al médico o al fisioterapeuta.",
  "Por eso conviene insistirle en que lo vea cuanto antes un fisioterapeuta o un médico.",
  "Pide cita con un fisioterapeuta o con tu médico y cuéntale lo mismo que a mí.",
  "Marcada como resuelta. Si vuelve, que la valore un profesional.",
  "Una lesión activa. Consulta a un profesional.",
  "Registrada. Que lo valore un PROFESIONAL sanitario, cuanto antes.",
  PROFESSIONAL_ADVICE,
];

/** Phrases that mention a professional, or a verb of the list, without recommending to see one. */
const NOT_RECOMMENDATIONS = [
  "Va sin nada por encima de la cabeza, y el fisio la ha revisado sin reparos.",
  "No soy un producto sanitario ni sustituyo a un profesional, y mis estimaciones de calorías y macros son aproximadas.",
  "Hombro derecho: sin trabajo por encima de la cabeza, con restricciones confirmadas.",
  "Diagnosticada por un profesional.",
  "Nosotros no podemos diagnosticar ni dar plazos de recuperación ni ejercicios de rehabilitación.",
  "Con tu hombro, ir primero con calma tampoco viene mal.",
  "Ya te lo ha visto un médico y tiene diagnóstico.",
  "No hace falta que lo vea un médico.",
  "Tranquilo, no tienes que ir al fisio por esto.",
  "Es un ritmo que se puede sostener sin perder músculo, como haría un profesional.",
];

describe("recommendsProfessional", () => {
  it.each(RECOMMENDATIONS)("recognises a recommendation: %s", (text) => {
    expect(recommendsProfessional(text)).toBe(true);
  });

  it.each(NOT_RECOMMENDATIONS)("does not take a mere mention for a recommendation: %s", (text) => {
    expect(recommendsProfessional(text)).toBe(false);
  });

  it("finds a recommendation after a negated one in another sentence", () => {
    expect(recommendsProfessional("No hace falta ir hoy a urgencias. Pero que te lo vea un médico esta semana.")).toBe(true);
  });
});

describe("withProfessionalAdvice", () => {
  it("does not add the advice when the reply already recommends a professional in other words", () => {
    const reply = "Tres semanas sin diagnóstico ya merecen que te lo vea un fisioterapeuta o un médico. ¿Confirmas las restricciones?";
    expect(withProfessionalAdvice(reply)).toBe(reply);
  });

  it("adds it when the reply only mentions a professional without recommending one", () => {
    const reply = "No sustituyo a un profesional, pero he apuntado lo del hombro.";
    expect(withProfessionalAdvice(reply)).toBe(`${reply}\n\n${PROFESSIONAL_ADVICE}`);
  });
});
