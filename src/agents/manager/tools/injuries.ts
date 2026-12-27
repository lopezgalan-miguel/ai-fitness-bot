import { tool } from "ai";
import { z } from "zod";
import type { Injury } from "../../../domain/injuries.ts";
import type { Logger } from "../../../logger.ts";
import type { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { named, type ProposalCheck } from "../../shared/proposals.ts";
import type { ToolResult } from "../../shared/types.ts";

export type InjuryToolDeps = {
  injuries: InjuriesRepo;
  logger: Logger;
  /** When the current turn began: restrictions recorded or changed before it are ones the user has seen. */
  turnStartedAt: Date;
  proposals?: ProposalCheck;
};

/**
 * Confirms the restrictions of an active injury, only if they were recorded or last changed in an
 * earlier turn: the user saw them and said yes. They already apply while pending.
 */
export function confirmInjuryRestrictions(deps: InjuryToolDeps, input: { injuryId?: unknown; named?: unknown }): ToolResult<{ injury: Injury }> {
  const reject = (reason: string, error: string) => {
    deps.logger.info("tool_called", { tool: "confirm_injury_restrictions", ok: false, reason });
    return { ok: false as const, error };
  };
  try {
    const injury = typeof input.injuryId === "number" ? deps.injuries.get(input.injuryId) : null;
    if (injury === null || injury.status !== "active" || injury.restrictionsConfirmed) {
      return reject("not_pending", "No hay ninguna lesión activa con restricciones pendientes de confirmar con ese id.");
    }
    if (Date.parse(injury.updatedAt) >= deps.turnStartedAt.getTime()) {
      return reject(
        "same_turn",
        "Las restricciones se acaban de registrar o cambiar: preséntaselas al usuario y espera a que las confirme en su siguiente mensaje.",
      );
    }
    const unseen = deps.proposals?.check({ kind: "injury", id: injury.id, changedAt: injury.updatedAt }, input.named === true) ?? null;
    if (unseen !== null) return reject("not_seen", unseen);
    deps.injuries.confirmRestrictions(injury.id, deps.turnStartedAt);
    deps.logger.info("tool_called", { tool: "confirm_injury_restrictions", ok: true });
    return { ok: true, injury: deps.injuries.get(injury.id) as Injury };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "confirm_injury_restrictions", detail: (error as Error).message });
    return { ok: false, error: "No se pudieron confirmar las restricciones." };
  }
}

export const injuryTools = (deps: InjuryToolDeps) => ({
  confirm_injury_restrictions: tool({
    description:
      "Confirma las restricciones de una lesión que propuso el fisioterapeuta. Úsala solo cuando el usuario las haya " +
      "confirmado de forma explícita, en su último mensaje, después de verlas en un mensaje anterior. Mientras tanto ya se aplican.",
    inputSchema: z.object({ injuryId: z.number().describe("Id de la lesión"), named }),
    execute: async (input) => confirmInjuryRestrictions(deps, input),
  }),
});
