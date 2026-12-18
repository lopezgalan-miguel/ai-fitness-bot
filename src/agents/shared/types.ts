import type { Logger } from "../../logger.ts";
import type { ProfileRepo } from "../../storage/repos/profile-repo.ts";

/** Tools return errors as data so the model can react; they never throw. */
export type ToolResult<T extends object> = ({ ok: true } & T) | { ok: false; error: string };

export type ToolDeps = {
  profiles: ProfileRepo;
  logger: Logger;
};
