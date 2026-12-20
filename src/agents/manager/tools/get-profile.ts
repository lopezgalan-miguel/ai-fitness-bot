import { tool } from "ai";
import { z } from "zod";
import { missingProfileFields, type Profile } from "../../../domain/profile.ts";
import type { ToolDeps, ToolResult } from "../../shared/types.ts";

export type ProfileView = { profile: Profile | null; missing: string[] };

export function getProfile(deps: ToolDeps): ToolResult<ProfileView> {
  try {
    const profile = deps.profiles.get();
    deps.logger.info("tool_called", { tool: "get_profile", ok: true });
    return { ok: true, profile, missing: missingProfileFields(profile) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "get_profile", detail: (error as Error).message });
    return { ok: false, error: "No se pudo leer el perfil." };
  }
}

export const getProfileTool = (deps: ToolDeps) =>
  tool({
    description:
      "Lee el perfil del usuario y la lista de datos que aún faltan para completar el alta.",
    inputSchema: z.object({}),
    execute: async () => getProfile(deps),
  });
