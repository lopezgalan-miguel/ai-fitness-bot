import type { OnboardingStatus } from "../../domain/onboarding.ts";
import type { Section } from "./context.ts";

/** Computed by code: whether a diet or a routine can be specific or only generic. */
export function onboardingSection(status: OnboardingStatus): Section {
  return {
    title: "Entrevista",
    body: status.complete ? "Entrevista: completa." : `Entrevista pendiente: falta ${status.missing.join("; ")}.`,
  };
}
