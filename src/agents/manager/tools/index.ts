import { getProfileTool } from "./get-profile.ts";
import type { ToolDeps } from "../../shared/types.ts";
import { updateProfileTool } from "./update-profile.ts";

export { getProfile } from "./get-profile.ts";
export { updateProfile } from "./update-profile.ts";
export type { ToolDeps, ToolResult } from "../../shared/types.ts";

export function createTools(deps: ToolDeps) {
  return {
    get_profile: getProfileTool(deps),
    update_profile: updateProfileTool(deps),
  };
}
