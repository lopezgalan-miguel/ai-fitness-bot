import { fileURLToPath } from "node:url";
import { isStepCount, ToolLoopAgent, type LanguageModel } from "ai";
import { activeRoutineSection } from "../shared/active-plans.ts";
import { onlyTools } from "../shared/consult.ts";
import { systemMessages } from "../shared/model.ts";
import type { GoalPhases } from "../../domain/goal-phases.ts";
import { localIsoDate } from "../../domain/dates.ts";
import { weeklyPace, type Goal } from "../../domain/goals.ts";
import type { Profile } from "../../domain/profile.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import { evolutionLines, fullHistory } from "../../progress/evolution.ts";
import { buildInstructions, loadAgentKnowledge, MODE_PROMPTS, profileSection, type AgentKnowledge, type Section, type SpecialistMode } from "../shared/context.ts";
import { mealSection } from "../shared/meals-section.ts";
import { createWebSession, SPECIALIST_WEB_SEARCHES, withSources, type WebSources } from "../shared/web-search.ts";
import { createDietitianTools, type DietitianToolDeps, type StoredDietPlan } from "./tools/index.ts";

/** Shared persona, the author's role file and criteria, and the dietitian's own prompt.md. */
export function loadDietitianKnowledge(knowledgeDir: string, mode: SpecialistMode = "request"): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "dietista.md",
    criteriaFile: "criterios-nutricion.md",
    ...(mode === "chat" ? { voiceFile: "voz-nutricionista.md" } : {}),
    modePaths: MODE_PROMPTS[mode].map((path) => fileURLToPath(new URL(path, import.meta.url))),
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

/** The confirmed SMART goals and, worked out by code from today's weight, the weekly pace each still needs. */
function goalSection(goals: Goal[], profile: Profile | null, today: string): Section {
  const lines = goals
    .filter((g) => g.status === "active")
    .map((g) => {
      const goal = `${g.metric}: de ${g.startValue} a ${g.targetValue} ${g.unit} antes del ${g.deadline}`;
      if (g.unit !== "kg") return `- ${goal}.`;
      const pace = weeklyPace({ startKg: profile?.weightKg ?? g.startValue, targetKg: g.targetValue, today, deadline: g.deadline });
      return pace.weeks <= 0
        ? `- ${goal}: el plazo ha vencido.`
        : `- ${goal}: ritmo necesario ${pace.weeklyRatePct.toFixed(2)} % del peso por semana (${pace.weeklyRateKg} kg).`;
    });
  return { title: "Objetivo SMART confirmado", body: lines.length === 0 ? "Sin objetivo confirmado." : lines.join("\n") };
}

function settingsLine({ energy, settings, settingsReason }: StoredDietPlan): string | null {
  if (settings === undefined) return null;
  const energyText =
    settings.energyPct === null ? "" : `${energy === "surplus" ? "superávit" : "déficit"} ${settings.energyPct} %, `;
  return (
    `Valores: ${energyText}proteína ${settings.proteinGPerKg} g/kg, grasa ${settings.fatPctOfCalories} % de las calorías.` +
    (settingsReason === undefined ? "" : ` Por qué: ${settingsReason}.`)
  );
}

function dietSection(plans: PlansRepo): Section {
  const active = plans.getActive("diet");
  const draft = plans.getLatestDraft("diet");
  const lines: string[] = [];
  if (active === null) lines.push("Sin dieta activa.");
  else {
    const content = active.content as StoredDietPlan;
    lines.push(
      `Dieta activa: versión ${active.version} (${content.phase}), ${content.targets.targetKcal} kcal al día. Motivo: ${active.reason}.`,
    );
    const values = settingsLine(content);
    if (values !== null) lines.push(values);
  }
  if (draft !== null && (active === null || draft.version > active.version)) {
    lines.push(`Borrador pendiente de confirmar: plan ${draft.id}, versión ${draft.version}. Motivo: ${draft.reason}.`);
  }
  return { title: "Dieta", body: lines.join("\n") };
}

export type DietitianDeps = Omit<DietitianToolDeps, "web"> & {
  model: LanguageModel;
  knowledge: AgentKnowledge;
  maxSteps: number;
  /** Consulted by a colleague from its own chat: only the tools that read. */
  readOnly?: boolean;
};

/** What it keeps when a colleague consults it: it reads, and at most leaves a food it looked up in the cache. */
export const DIETITIAN_READ_TOOLS = [
  "get_profile", "calculate_requirements", "list_foods", "lookup_food", "get_active_plan", "estimate_plan_cost",
  "find_alternatives", "build_shopping_list", "get_meals", "search_web",
] as const;

/** What the manager gets back: the dietitian's answer and, from code, the draft it saved and the web pages behind it. */
export type DietitianAnswer = { reply: string; draftPlanId: number | null; webSources?: WebSources };

/** What the dietitian knows of the user, in both modes. */
export async function dietitianSections(deps: Omit<DietitianToolDeps, "web">, now: Date): Promise<Section[]> {
  const evolution = evolutionLines(await fullHistory(deps.progress, now));
  return [
    profileSection(deps.profiles.get()),
    phaseSection(deps.goalPhases.get()),
    goalSection(deps.goals.listCurrent(), deps.profiles.get(), localIsoDate(now, deps.timezone)),
    dietSection(deps.plans),
    mealSection(deps.meals, { timezone: deps.timezone, now }),
    ...(evolution.length === 0 ? [] : [{ title: "Evolución corporal", body: evolution.join("\n") }]),
    activeRoutineSection(deps.plans),
  ];
}

/**
 * The dietitian as a tool of the manager or, with `readOnly`, consulted by a colleague: it gets one request, reads what it needs with its tools
 * (never the conversation) and answers once. It never calls another agent.
 */
export function createDietitian(deps: DietitianDeps) {
  return {
    async ask(request: string, options: { generic?: boolean } = {}): Promise<DietitianAnswer> {
      let draftPlanId: number | null = null;
      const web = deps.webSearch
        ? createWebSession({ source: deps.webSearch, maxSearches: SPECIALIST_WEB_SEARCHES, agent: "dietitian", request, logger: deps.logger })
        : null;
      const tools = createDietitianTools({ ...deps, web, generic: options.generic === true }, (id) => {
        draftPlanId = id;
      });
      const instructions = buildInstructions({
        knowledge: deps.knowledge,
        sections: await dietitianSections(deps, deps.now()),
        now: deps.now(),
        timezone: deps.timezone,
      });
      const agent = new ToolLoopAgent({
        model: deps.model,
        instructions: systemMessages(instructions),
        tools: deps.readOnly === true ? onlyTools(tools, DIETITIAN_READ_TOOLS) : tools,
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
        ...(deps.readOnly === true ? { consulted: true } : {}),
        steps: result.steps.length,
        inputTokens: result.usage.inputTokens,
        cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens,
        cacheWriteTokens: result.usage.inputTokenDetails.cacheWriteTokens,
        outputTokens: result.usage.outputTokens,
        tools: [...new Set(result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)))],
        stoppedBy: result.stoppedBy,
      });
      const reply = [...result.steps].reverse().map((step) => step.text.trim()).find((text) => text !== "");
      const sources = web?.sources() ?? null;
      return {
        reply: withSources(reply ?? "La dietista no ha llegado a una respuesta; prueba a concretar la petición.", sources),
        draftPlanId,
        ...(sources === null ? {} : { webSources: sources }),
      };
    },
  };
}

export type Dietitian = ReturnType<typeof createDietitian>;
