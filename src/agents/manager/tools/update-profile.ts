import { tool } from "ai";
import { mergeProfile, missingProfileFields, profileSchema, type Profile } from "../../../domain/profile.ts";
import type { ProfileView } from "./get-profile.ts";
import type { ToolDeps, ToolResult } from "../../shared/types.ts";

export function updateProfile(deps: ToolDeps, patch: Profile): ToolResult<ProfileView> {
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
    deps.logger.info("tool_called", { tool: "update_profile", ok: true, fields });
    return { ok: true, profile, missing: missingProfileFields(profile) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "update_profile", detail: (error as Error).message });
    return { ok: false, error: "No se pudo guardar el perfil." };
  }
}

export const updateProfileTool = (deps: ToolDeps) =>
  tool({
    description:
      "Guarda en el perfil los datos que el usuario ha dado. Envía solo los campos nuevos o " +
      "corregidos; los demás se conservan. Las listas se sustituyen enteras. Fechas en AAAA-MM-DD, " +
      "altura en cm, peso en kg, presupuesto semanal de comida en euros, días de entreno como mon…sun.",
    inputSchema: profileSchema,
    execute: async (patch) => updateProfile(deps, patch),
  });
