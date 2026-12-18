import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { missingProfileFields, type Profile } from "../domain/profile.ts";
import type { StoredMessage } from "../storage/repos/message-repo.ts";

export type Knowledge = {
  persona: string;
  nutritionCriteria: string | null;
  trainingCriteria: string | null;
};

function readOptional(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8").trim() : null;
}

/**
 * Reads the agent's text files. The persona is required; the author's real criteria
 * files are optional because they stay out of git (only `.example` templates ship).
 */
export function loadKnowledge(dir: string): Knowledge {
  const personaPath = join(dir, "persona.md");
  if (!existsSync(personaPath)) throw new Error(`No se encuentra ${personaPath}`);
  return {
    persona: readFileSync(personaPath, "utf8").trim(),
    nutritionCriteria: readOptional(join(dir, "criterios-nutricion.md")),
    trainingCriteria: readOptional(join(dir, "criterios-entrenamiento.md")),
  };
}

export type InstructionsInput = {
  knowledge: Knowledge;
  profile: Profile | null;
  summary: string | null;
  now: Date;
  timezone: string;
};

function section(title: string, body: string): string {
  return `## ${title}\n\n${body}`;
}

/** System instructions in the order the spec fixes: persona and criteria, profile and plan, summary. */
export function buildInstructions({ knowledge, profile, summary, now, timezone }: InstructionsInput): string {
  const missing = missingProfileFields(profile);
  const profileBody =
    profile === null
      ? `Sin perfil: el alta inicial está pendiente. Faltan: ${missing.join(", ")}.`
      : [
          "```json",
          JSON.stringify(profile, null, 2),
          "```",
          missing.length > 0 ? `Faltan: ${missing.join(", ")}.` : "Perfil completo.",
        ].join("\n");
  const localNow = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    dateStyle: "full",
    timeStyle: "short",
  }).format(now);

  return [
    knowledge.persona,
    section("Criterios de nutrición", knowledge.nutritionCriteria ?? "Aún sin definir."),
    section("Criterios de entrenamiento", knowledge.trainingCriteria ?? "Aún sin definir."),
    section("Perfil del usuario", profileBody),
    section("Plan activo", "Sin plan activo: la dieta y la rutina llegan en una fase posterior."),
    section("Resumen de la conversación anterior", summary ?? "Sin conversación anterior resumida."),
    section("Fecha y hora", `${localNow} (${timezone}).`),
  ].join("\n\n");
}

export function buildMessages(history: StoredMessage[], incoming: string): ModelMessage[] {
  return [...history.map((m) => m.message), { role: "user", content: incoming }];
}
