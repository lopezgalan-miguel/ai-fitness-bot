import { fileURLToPath } from "node:url";
import { isStepCount, ToolLoopAgent, type LanguageModel } from "ai";
import { systemMessages } from "../shared/model.ts";
import type { GoalPhases } from "../../domain/goal-phases.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import { buildInstructions, loadAgentKnowledge, profileSection, type AgentKnowledge, type Section } from "../shared/context.ts";
import { createDietitianTools, type DietitianToolDeps, type StoredDietPlan } from "./tools/index.ts";

/** Shared persona, the author's role file and criteria, and the dietitian's own prompt.md. */
export function loadDietitianKnowledge(knowledgeDir: string): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "dietista.md",
    criteriaFile: "criterios-nutricion.md",
  });
}

const ENERGY: Record<string, string> = { deficit: "déficit", maintenance: "mantenimiento", surplus: "superávit" };

function phaseSection(goalPhases: GoalPhases | null): Section {
  if (goalPhases === null) return { title: "Fase activa", body: "Sin fases del objetivo todavía." };
  const phase = goalPhases.phases[goalPhases.activePhase];
  const energy = phase?.energy === undefined ? "tipo sin acordar" : (ENERGY[phase.energy] ?? phase.energy);
  return {
    title: "Fase activa",
    body: `${phase?.name} (${energy}): ${phase?.focus}. Objetivo final: ${goalPhases.finalGoal}.`,
  };
}

function dietSection(plans: PlansRepo): Section {
  const active = plans.getActive("diet");
  const draft = plans.getLatestDraft("diet");
  const lines: string[] = [];
  if (active === null) lines.push("Sin dieta activa.");
  else {
    const { targets, phase } = active.content as StoredDietPlan;
    lines.push(`Dieta activa: versión ${active.version} (${phase}), ${targets.targetKcal} kcal al día. Motivo: ${active.reason}.`);
  }
  if (draft !== null && (active === null || draft.version > active.version)) {
    lines.push(`Borrador pendiente de confirmar: plan ${draft.id}, versión ${draft.version}. Motivo: ${draft.reason}.`);
  }
  return { title: "Dieta", body: lines.join("\n") };
}

export type DietitianDeps = DietitianToolDeps & {
  model: LanguageModel;
  knowledge: AgentKnowledge;
  maxSteps: number;
};

/** What the manager gets back: the dietitian's answer and, from code, the draft it saved. */
export type DietitianAnswer = { reply: string; draftPlanId: number | null };

/**
 * The dietitian is a tool of the manager: it gets one request, reads what it needs with its tools
 * (never the conversation) and answers once. It never calls another agent.
 */
export function createDietitian(deps: DietitianDeps) {
  return {
    async ask(request: string, options: { generic?: boolean } = {}): Promise<DietitianAnswer> {
      let draftPlanId: number | null = null;
      const tools = createDietitianTools({ ...deps, generic: options.generic === true }, (id) => {
        draftPlanId = id;
      });
      const instructions = buildInstructions({
        knowledge: deps.knowledge,
        sections: [profileSection(deps.profiles.get()), phaseSection(deps.goalPhases.get()), dietSection(deps.plans)],
        now: deps.now(),
        timezone: deps.timezone,
      });
      const agent = new ToolLoopAgent({
        model: deps.model,
        instructions: systemMessages(instructions),
        tools,
        stopWhen: isStepCount(deps.maxSteps),
      });
      let result;
      try {
        result = await agent.generate({ prompt: request });
      } catch (error) {
        // The draft saved before the failure never reached the user: it must not wait for a "sí".
        if (draftPlanId !== null) deps.plans.archiveDraft(draftPlanId);
        throw error;
      }
      deps.logger.info("specialist_completed", {
        agent: "dietitian",
        steps: result.steps.length,
        inputTokens: result.usage.inputTokens,
        cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens,
        cacheWriteTokens: result.usage.inputTokenDetails.cacheWriteTokens,
        outputTokens: result.usage.outputTokens,
        tools: [...new Set(result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)))],
        stoppedBy: result.stoppedBy,
      });
      const reply = [...result.steps].reverse().map((step) => step.text.trim()).find((text) => text !== "");
      return { reply: reply ?? "El dietista no ha llegado a una respuesta; prueba a concretar la petición.", draftPlanId };
    },
  };
}

export type Dietitian = ReturnType<typeof createDietitian>;
