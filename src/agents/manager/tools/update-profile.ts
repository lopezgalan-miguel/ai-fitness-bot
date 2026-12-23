import { tool } from "ai";
import { z } from "zod";
import { mergeProfile, missingProfileFields, profileSchema, type Profile } from "../../../domain/profile.ts";
import type { ProfileView } from "./get-profile.ts";
import type { ToolDeps, ToolResult } from "../../shared/types.ts";

/** `dated` keeps the weight and the fat with today's date, for the evolution. */
export function updateProfile(deps: ToolDeps, patch: Record<string, unknown>, dated: (profile: Profile) => void = () => {}): ToolResult<ProfileView> {
  const fields = Object.keys(patch);
  const parsedPatch = profileSchema.safeParse(patch);
  if (!parsedPatch.success) {
    deps.logger.info("tool_called", { tool: "update_profile", ok: false, fields });
    const issues = parsedPatch.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    return { ok: false, error: `Datos no válidos. ${issues.join("; ")}` };
  }
  try {
    const profile = mergeProfile(deps.profiles.get(), parsedPatch.data);
    deps.profiles.save(profile);
    dated(parsedPatch.data);
    deps.logger.info("tool_called", { tool: "update_profile", ok: true, fields });
    return { ok: true, profile, missing: missingProfileFields(profile) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "update_profile", detail: (error as Error).message });
    return { ok: false, error: "No se pudo guardar el perfil." };
  }
}

/**
 * Loose on purpose: the AI SDK rejects input that fails `inputSchema` before `execute` runs,
 * with an English error and no log line. Types and allowed values guide the model here; the
 * real validation is `profileSchema` inside `updateProfile`, which answers in Spanish.
 */
export const profileInput = z
  .object({
    goal: z.string(),
    sex: z.string().describe("M o F"),
    birthDate: z.string().describe("AAAA-MM-DD"),
    heightCm: z.number(),
    weightKg: z.number(),
    bodyFatPct: z.number().describe("Grasa corporal en %, de una medición del usuario (bioimpedancia u otra)"),
    activityLevel: z.string().describe("sedentary, light, moderate, intense o veryIntense"),
    experience: z.string().describe("beginner, intermediate o advanced"),
    trainingDays: z.array(z.string()).describe("Días: mon, tue, wed, thu, fri, sat, sun"),
    equipment: z.array(z.string()),
    foodPreferences: z.array(z.string()),
    foodExclusions: z.array(z.string()),
    schedule: z.string(),
    weeklyFoodBudgetEur: z.number(),
    hasDietedBefore: z.boolean().describe("Si ha seguido alguna dieta antes"),
    otherNotes: z
      .string()
      .describe("Otros datos duraderos que importan para la dieta o el entreno; texto completo, con lo anterior incluido"),
  })
  .partial();

export const updateProfileTool = (deps: ToolDeps, dated: (profile: Profile) => void) =>
  tool({
    description:
      "Guarda en el perfil los datos que el usuario ha dado. Envía solo los campos nuevos o " +
      "corregidos; los demás se conservan. Las listas se sustituyen enteras. Fechas en AAAA-MM-DD, " +
      "altura en cm, peso en kg, presupuesto semanal de comida en euros, días de entreno como mon…sun.",
    inputSchema: profileInput,
    execute: async (patch) => updateProfile(deps, patch, dated),
  });
