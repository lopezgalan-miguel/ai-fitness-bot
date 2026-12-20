import { fileURLToPath } from "node:url";
import { isStepCount, ToolLoopAgent, type LanguageModel } from "ai";
import type { GoalPhases } from "../../domain/goal-phases.ts";
import type { Goal } from "../../domain/goals.ts";
import { describeRestrictions, type Injury } from "../../domain/injuries.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import { buildInstructions, loadAgentKnowledge, profileSection, type AgentKnowledge, type Section } from "../shared/context.ts";
import { systemMessages } from "../shared/model.ts";
import { createTrainerTools, type StoredRoutinePlan, type TrainerToolDeps } from "./tools/index.ts";

/** Shared persona, the author's role file and criteria, and the trainer's own prompt.md. */
export function loadTrainerKnowledge(knowledgeDir: string): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "entrenador.md",
    criteriaFile: "criterios-entrenamiento.md",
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

function goalSection(goals: Goal[]): Section {
  const lines = goals
    .filter((g) => g.status === "active")
    .map((g) => `- ${g.metric}: de ${g.startValue} a ${g.targetValue} ${g.unit} antes del ${g.deadline}.`);
  return { title: "Objetivo SMART confirmado", body: lines.length === 0 ? "Sin objetivo confirmado." : lines.join("\n") };
}

const dayLabel = (day: StoredRoutinePlan["plan"]["days"][number]) =>
  day.weekday === undefined ? day.name : `${day.name} (${DAY_ES[day.weekday]})`;

function routineSection(plans: PlansRepo): Section {
  const active = plans.getActive("training");
  const draft = plans.getLatestDraft("training");
  const lines: string[] = [];
  if (active === null) lines.push("Sin rutina activa.");
  else {
    const content = active.content as StoredRoutinePlan;
    lines.push(
      `Rutina activa: versión ${active.version} (${content.phase}${content.generic ? ", genérica" : ""}). ` +
        `Días: ${content.plan.days.map(dayLabel).join(", ")}. Motivo: ${active.reason}.`,
    );
  }
  if (draft !== null && (active === null || draft.version > active.version)) {
    lines.push(`Borrador pendiente de confirmar: plan ${draft.id}, versión ${draft.version}. Motivo: ${draft.reason}.`);
  }
  return { title: "Rutina", body: lines.join("\n") };
}

/** Active injuries and what they rule out. Pending restrictions apply all the same. */
function injuriesSection(injuries: Injury[]): Section {
  if (injuries.length === 0) return { title: "Lesiones activas", body: "Sin lesiones activas." };
  const lines = injuries.map(
    (injury) =>
      `- ${injury.zone} (id ${injury.id}): ${injury.description}. Restricciones: ${describeRestrictions(injury.restrictions)}.` +
      (injury.restrictionsConfirmed ? "" : " Están pendientes de confirmar por el usuario, pero se aplican ya."),
  );
  return { title: "Lesiones activas", body: lines.join("\n") };
}

export type TrainerDeps = TrainerToolDeps & {
  model: LanguageModel;
  knowledge: AgentKnowledge;
  maxSteps: number;
};

/**
 * What the manager gets back: the trainer's answer and, from code, the routine draft it saved and
 * whether the answer touched an injury (a warning or a rejection because of one).
 */
export type TrainerAnswer = { reply: string; draftPlanId: number | null; injuryRelated: boolean };

/**
 * The trainer is a tool of the manager: it gets one request, reads what it needs with its tools
 * (never the conversation) and answers once. It never calls another agent.
 */
export function createTrainer(deps: TrainerDeps) {
  return {
    async ask(request: string, options: { generic?: boolean } = {}): Promise<TrainerAnswer> {
      const startedAt = deps.now();
      let draftPlanId: number | null = null;
      let injuryRelated = false;
      const tools = createTrainerTools(
        { ...deps, generic: options.generic === true },
        {
          onDraftSaved: (id) => {
            draftPlanId = id;
          },
          onInjuryRelated: () => {
            injuryRelated = true;
          },
        },
      );
      const instructions = buildInstructions({
        knowledge: deps.knowledge,
        sections: [
          profileSection(deps.profiles.get()),
          phaseSection(deps.goalPhases.get()),
          goalSection(deps.goals.listCurrent()),
          routineSection(deps.plans),
          injuriesSection(deps.injuries.listActive()),
        ],
        now: startedAt,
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
        // The draft saved before the failure never reached the user: it must not wait for a "sí". The
        // workouts logged in this call go too: the manager will ask again and they would be duplicated.
        if (draftPlanId !== null) deps.plans.archiveDraft(draftPlanId);
        deps.workouts.discardSince(startedAt);
        throw error;
      }
      deps.logger.info("specialist_completed", {
        agent: "trainer",
        steps: result.steps.length,
        inputTokens: result.usage.inputTokens,
        cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens,
        cacheWriteTokens: result.usage.inputTokenDetails.cacheWriteTokens,
        outputTokens: result.usage.outputTokens,
        tools: [...new Set(result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)))],
        stoppedBy: result.stoppedBy,
      });
      const reply = [...result.steps].reverse().map((step) => step.text.trim()).find((text) => text !== "");
      return {
        reply: reply ?? "El entrenador no ha llegado a una respuesta; prueba a concretar la petición.",
        draftPlanId,
        injuryRelated,
      };
    },
  };
}

export type Trainer = ReturnType<typeof createTrainer>;
