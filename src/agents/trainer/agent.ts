import { fileURLToPath } from "node:url";
import { isStepCount, ToolLoopAgent, type LanguageModel } from "ai";
import type { GoalPhases } from "../../domain/goal-phases.ts";
import type { Goal } from "../../domain/goals.ts";
import { describeRestrictions, type Injury } from "../../domain/injuries.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import { cautionLines, type RoutinePlan } from "../../domain/training.ts";
import { buildInstructions, loadAgentKnowledge, MODE_PROMPTS, profileSection, type AgentKnowledge, type Section, type SpecialistMode } from "../shared/context.ts";
import { routineInjuryConflicts } from "../manager/tools/plans.ts";
import { activeDietSection } from "../shared/active-plans.ts";
import { onlyTools } from "../shared/consult.ts";
import { systemMessages } from "../shared/model.ts";
import { createWebSession, SPECIALIST_WEB_SEARCHES, webSearchTools, withSources, type WebSources } from "../shared/web-search.ts";
import { createTrainerTools, routineProgress, type StoredRoutinePlan, type TrainerToolDeps } from "./tools/index.ts";

/** Shared persona, the author's role file and criteria, and the trainer's own prompt.md. */
export function loadTrainerKnowledge(knowledgeDir: string, mode: SpecialistMode = "request"): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "entrenador.md",
    criteriaFile: "criterios-entrenamiento.md",
    ...(mode === "chat" ? { voiceFile: "voz-entrenador.md" } : {}),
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

function goalSection(goals: Goal[]): Section {
  const lines = goals
    .filter((g) => g.status === "active")
    .map((g) => `- ${g.metric}: de ${g.startValue} a ${g.targetValue} ${g.unit} antes del ${g.deadline}.`);
  return { title: "Objetivo SMART confirmado", body: lines.length === 0 ? "Sin objetivo confirmado." : lines.join("\n") };
}

/** The exercises of a routine left with a caution by the physio's review. */
const cautionBlock = (plan: RoutinePlan, which: string): string[] => {
  const lines = cautionLines(plan);
  return lines.length === 0 ? [] : [`Ejercicios de ${which} con un reparo del fisioterapeuta:`, ...lines.map((l) => `- ${l}`)];
};

const dayLabel = (day: StoredRoutinePlan["plan"]["days"][number]) =>
  day.weekday === undefined ? day.name : `${day.name} (${DAY_ES[day.weekday]})`;

/**
 * The active routine and the pending draft and, computed by code, the week of the active routine, its
 * duration and, from the criteria, the duration range of a routine and the small variation rule.
 */
function routineSection(deps: Pick<TrainerToolDeps, "plans" | "criteria" | "timezone" | "now">): Section {
  const { plans } = deps;
  const active = plans.getActive("training");
  const draft = plans.getLatestDraft("training");
  const training = deps.criteria?.training;
  const lines: string[] = [];
  if (active === null) lines.push("Sin rutina activa.");
  else {
    const content = active.content as StoredRoutinePlan;
    lines.push(
      `Rutina activa: versión ${active.version} (${content.phase}${content.generic ? ", genérica" : ""}). ` +
        `Días: ${content.plan.days.map(dayLabel).join(", ")}. Motivo: ${active.reason}.`,
      ...cautionBlock(content.plan, "la rutina activa"),
    );
    const progress = routineProgress(active, deps.timezone, deps.now(), deps.criteria);
    if (progress !== null) {
      lines.push(
        progress.durationWeeks === null
          ? `Rutina activa: semana ${progress.week}.`
          : `Rutina activa: semana ${progress.week} de ${progress.durationWeeks}.`,
      );
      if (progress.durationWeeks !== null && progress.week >= progress.durationWeeks) {
        lines.push("La rutina activa ha cumplido su duración: si te piden una rutina nueva, prepárala.");
      } else if (training !== undefined && !content.generic && progress.week < training.routineDurationWeeks.min) {
        lines.push(
          `La rutina activa hasta la semana ${training.routineDurationWeeks.min} solo admite variaciones pequeñas, ` +
            "salvo que choque con una lesión activa o haya cambiado la fase.",
        );
      }
    }
  }
  if (training !== undefined) {
    const { min, default: byDefault, max } = training.routineDurationWeeks;
    const swaps = training.maxExerciseSwapsPerDay;
    lines.push(
      `Duración de una rutina: entre ${min} y ${max} semanas (por defecto, ${byDefault}). Antes de su semana ${min}, ` +
        `una rutina solo se cambia con una variación pequeña: como mucho ${swaps} ${swaps === 1 ? "ejercicio" : "ejercicios"} ` +
        "cambiados por día, con los mismos días y el mismo tipo de día.",
    );
  }
  if (draft !== null && (active === null || draft.version > active.version)) {
    lines.push(
      `Borrador pendiente de confirmar: plan ${draft.id}, versión ${draft.version}. Motivo: ${draft.reason}.`,
      ...cautionBlock((draft.content as StoredRoutinePlan).plan, "el borrador"),
    );
  }
  return { title: "Rutina", body: lines.join("\n") };
}

/** Active injuries and what they rule out. Pending restrictions apply all the same. */
export function injuriesSection(injuries: Injury[]): Section {
  if (injuries.length === 0) return { title: "Lesiones activas", body: "Sin lesiones activas." };
  const lines = injuries.map(
    (injury) =>
      `- ${injury.zone} (id ${injury.id}): ${injury.description}.` +
      (injury.diagnosis === null ? "" : ` Diagnóstico: ${injury.diagnosis}.`) +
      ` Restricciones: ${describeRestrictions(injury.restrictions)}.` +
      (injury.restrictionsConfirmed ? "" : " Están pendientes de confirmar por el usuario, pero se aplican ya."),
  );
  return { title: "Lesiones activas", body: lines.join("\n") };
}

export type TrainerDeps = TrainerToolDeps & {
  model: LanguageModel;
  knowledge: AgentKnowledge;
  maxSteps: number;
  /** Consulted by a colleague from its own chat: only the tools that read. */
  readOnly?: boolean;
};

/** What it keeps when a colleague consults it: it only reads. */
export const TRAINER_READ_TOOLS = [
  "list_exercises", "find_exercise", "get_workout_history", "get_exercise_progress", "estimate_loads", "get_active_plan", "search_web",
] as const;

/**
 * What the manager gets back: the trainer's answer and, from code, the routine draft it saved and
 * whether the answer touched an injury (a warning or a rejection because of one), and
 * the web pages behind it.
 */
export type TrainerAnswer = { reply: string; draftPlanId: number | null; injuryRelated: boolean; webSources?: WebSources };

/** What the active routine has against the active injuries, by code: the trainer offers to adapt it. */
function withConflicts(section: Section, deps: TrainerToolDeps): Section {
  const routine = deps.plans.getActive("training");
  const conflicts = routine === null ? [] : routineInjuryConflicts(deps, (routine.content as StoredRoutinePlan).plan);
  if (conflicts.length === 0) return section;
  const lines = ["La rutina activa choca con lesiones activas; ofrece adaptarla:", ...conflicts.map((c) => `- ${c}.`)];
  return { ...section, body: [section.body, ...lines].join("\n") };
}

/** What the trainer knows of the user, in both modes. */
export const trainerSections = (deps: TrainerToolDeps, now: Date): Section[] => [
  profileSection(deps.profiles.get()),
  phaseSection(deps.goalPhases.get()),
  goalSection(deps.goals.listCurrent()),
  routineSection({ ...deps, now: () => now }),
  withConflicts(injuriesSection(deps.injuries.listActive()), deps),
  activeDietSection(deps.plans),
];

/**
 * The trainer as a tool of the manager or, with `readOnly`, consulted by a colleague: it gets one request, reads what it needs with its tools
 * (never the conversation) and answers once. It never calls another agent.
 */
export function createTrainer(deps: TrainerDeps) {
  return {
    async ask(request: string, options: { generic?: boolean } = {}): Promise<TrainerAnswer> {
      const startedAt = deps.now();
      let draftPlanId: number | null = null;
      let injuryRelated = false;
      const web = deps.webSearch
        ? createWebSession({ source: deps.webSearch, maxSearches: SPECIALIST_WEB_SEARCHES, agent: "trainer", request, logger: deps.logger })
        : null;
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
      const all = { ...tools, ...webSearchTools(web) };
      const instructions = buildInstructions({
        knowledge: deps.knowledge,
        sections: trainerSections(deps, startedAt),
        now: startedAt,
        timezone: deps.timezone,
      });
      const agent = new ToolLoopAgent({
        model: deps.model,
        instructions: systemMessages(instructions),
        tools: deps.readOnly === true ? onlyTools(all, TRAINER_READ_TOOLS) : all,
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
        reply: withSources(reply ?? "El entrenador no ha llegado a una respuesta; prueba a concretar la petición.", sources),
        draftPlanId,
        injuryRelated,
        ...(sources === null ? {} : { webSources: sources }),
      };
    },
  };
}

export type Trainer = ReturnType<typeof createTrainer>;
