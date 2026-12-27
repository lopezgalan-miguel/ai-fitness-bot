import { isStepCount, ToolLoopAgent, type LanguageModel, type ModelMessage } from "ai";
import { systemMessages } from "../shared/model.ts";
import { retireOutOfRangeDiets } from "../dietitian/safety.ts";
import type { Logger } from "../../logger.ts";
import type { MessageRepo, StoredMessageInput } from "../../storage/repos/message-repo.ts";
import { startAtUserMessage } from "../../storage/repos/message-repo.ts";
import type { ProfileRepo } from "../../storage/repos/profile-repo.ts";
import type { GoalPhasesRepo } from "../../storage/repos/goal-phases-repo.ts";
import { PHASE_ENERGY_ES, type GoalPhases } from "../../domain/goal-phases.ts";
import type { DateRange } from "../../domain/checkin.ts";
import type { Criteria } from "../../domain/criteria.ts";
import type { Goal } from "../../domain/goals.ts";
import type { GoalsRepo } from "../../storage/repos/goals-repo.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { DietitianAnswer } from "../dietitian/agent.ts";
import type { StoredDietPlan } from "../dietitian/tools/index.ts";
import { withProfessionalAdvice, type PhysioAnswer, type PhysioReview } from "../physio/agent.ts";
import type { TrainerAnswer } from "../trainer/agent.ts";
import { routineProgress, type StoredRoutinePlan } from "../trainer/tools/index.ts";
import { describeRestrictions } from "../../domain/injuries.ts";
import { cautionLines, type RoutinePlan } from "../../domain/training.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import type { ExercisesRepo } from "../../storage/repos/exercises-repo.ts";
import type { InjuriesRepo } from "../../storage/repos/injuries-repo.ts";
import type { WorkoutsRepo } from "../../storage/repos/workouts-repo.ts";
import type { DayMarksRepo } from "../../storage/repos/day-marks-repo.ts";
import type { MealsRepo } from "../../storage/repos/meals-repo.ts";
import { routineInjuryConflicts } from "./tools/plans.ts";
import { withSources, type WebSources } from "../shared/web-search.ts";
import { checkinSection } from "./tools/checkin.ts";
import { createTools } from "./tools/index.ts";
import type { Emailer } from "../../email/service.ts";
import type { ProgressSource } from "../../progress/progress-source.ts";
import type { MeasurementsRepo } from "../../storage/repos/measurements-repo.ts";
import type { CheckinsRepo } from "../../storage/repos/checkins-repo.ts";
import type { RemindersRepo } from "../../storage/repos/reminders-repo.ts";
import type { SettingsRepo } from "../../storage/repos/settings-repo.ts";
import { fileURLToPath } from "node:url";
import {
  buildInstructions,
  buildMessages,
  loadAgentKnowledge,
  profileSection,
  type AgentKnowledge,
  type Section,
} from "../shared/context.ts";
import { mealSection } from "../shared/meals-section.ts";
import { onboardingStatus, type OnboardingStatus } from "../../domain/onboarding.ts";
import type { ProposalCheck } from "../shared/proposals.ts";
import type { Speaker } from "../shared/speakers.ts";
import { summarizeIfNeeded } from "./summarizer.ts";

export const INCOMPLETE_TURN_REPLY =
  "No he llegado a terminar la respuesta. ¿Me lo puedes repetir o concretar un poco más?";

/**
 * The manager's instructions: shared persona, its voice (knowledge/manager.md: it is the one who
 * talks to the user) and its own prompt.md. It has no criteria file of its own.
 */
export function loadManagerKnowledge(knowledgeDir: string): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "manager.md",
  });
}

export function goalPhasesSection(goalPhases: GoalPhases | null): Section {
  if (goalPhases === null) {
    return {
      title: "Objetivo por fases",
      body: "Sin fases: cuando el perfil esté completo, acuerda con el usuario el objetivo final y sus fases.",
    };
  }
  const phases = goalPhases.phases.map((phase, i) => {
    const weeks = phase.approxWeeks === undefined ? "" : `, unas ${phase.approxWeeks} semanas`;
    const active = i === goalPhases.activePhase ? " (activa)" : "";
    const energy = phase.energy === undefined ? "tipo sin acordar" : PHASE_ENERGY_ES[phase.energy];
    return `${i + 1}. ${phase.name} [${energy}]: ${phase.focus}${weeks}${active}`;
  });
  return { title: "Objetivo por fases", body: [`Objetivo final: ${goalPhases.finalGoal}`, ...phases].join("\n") };
}

const STATUS_LABEL: Partial<Record<Goal["status"], string>> = {
  proposed: "propuesto, pendiente de confirmar",
  active: "activo",
};

export function goalsSection(goals: Goal[], criteriaAvailable: boolean): Section {
  const lines = goals.map(
    (g) =>
      `- #${g.id} ${g.metric}: de ${g.startValue} a ${g.targetValue} ${g.unit} antes del ${g.deadline} ` +
      `(${STATUS_LABEL[g.status] ?? g.status})`,
  );
  if (lines.length === 0) lines.push("Sin objetivos todavía.");
  if (!criteriaAvailable) lines.push("Faltan los criterios profesionales: aún no se pueden fijar objetivos SMART.");
  return { title: "Objetivos SMART", body: lines.join("\n") };
}

/** Computed by code: whether a diet or a routine can be specific or only generic. */
export function onboardingSection(status: OnboardingStatus): Section {
  return {
    title: "Entrevista",
    body: status.complete ? "Entrevista: completa." : `Entrevista pendiente: falta ${status.missing.join("; ")}.`,
  };
}

/** The exercises of a routine with a caution of the physio, for the manager to present with their asterisk and note. */
function cautionBlock(plan: RoutinePlan, which: string): string[] {
  const lines = cautionLines(plan);
  if (lines.length === 0) return [];
  return [
    `Ejercicios de ${which} con un reparo del fisioterapeuta (preséntalos con su asterisco y su nota «Cuidado»):`,
    ...lines.map((line) => `- ${line}`),
  ];
}

/**
 * Active plans and pending drafts, for the manager to present and to confirm and, computed by code,
 * the week of the active routine against its duration: once it is reached, the manager offers a new one.
 */
export function planSection(
  plans: PlansRepo,
  { criteria, timezone, now }: { criteria: Criteria | null; timezone: string; now: Date },
): Section {
  const lines: string[] = [];
  const active = plans.getActive("diet");
  if (active === null) lines.push("Sin dieta activa.");
  else {
    const { targets, phase, generic } = active.content as StoredDietPlan;
    lines.push(
      `Dieta activa: versión ${active.version} (${phase}), ${targets.targetKcal} kcal al día` +
        (generic === true ? ", genérica: se hizo antes de terminar la entrevista." : "."),
    );
  }
  const draft = plans.getLatestDraft("diet");
  if (draft !== null && (active === null || draft.version > active.version)) {
    lines.push(`Borrador de dieta pendiente de confirmar: plan ${draft.id}, versión ${draft.version}. Motivo: ${draft.reason}.`);
  }
  const routine = plans.getActive("training");
  if (routine === null) lines.push("Sin rutina activa.");
  else {
    const { plan, phase, generic } = routine.content as StoredRoutinePlan;
    const days = plan.days.map((d) => (d.weekday === undefined ? d.name : `${d.name} (${DAY_ES[d.weekday]})`));
    lines.push(
      `Rutina activa: versión ${routine.version} (${phase}), días: ${days.join(", ")}` +
        (generic === true ? ". Genérica: se hizo antes de terminar la entrevista." : "."),
    );
    lines.push(...cautionBlock(plan, "la rutina activa"));
    const progress = routineProgress(routine, timezone, now, criteria);
    if (progress !== null) {
      const { week, durationWeeks } = progress;
      lines.push(durationWeeks === null ? `Rutina activa: semana ${week}.` : `Rutina activa: semana ${week} de ${durationWeeks}.`);
      const minWeeks = criteria?.training?.routineDurationWeeks.min;
      if (durationWeeks !== null && week >= durationWeeks) {
        lines.push(
          `La rutina activa ha cumplido su duración (${durationWeeks} semanas): ofrece al usuario pedir al entrenador una rutina nueva.`,
        );
      } else if (minWeeks !== undefined && generic !== true && week < minWeeks) {
        lines.push(
          `La rutina activa hasta la semana ${minWeeks} solo admite variaciones pequeñas, salvo que choque con una lesión ` +
            "activa o haya cambiado la fase.",
        );
      }
    }
  }
  const routineDraft = plans.getLatestDraft("training");
  if (routineDraft !== null && (routine === null || routineDraft.version > routine.version)) {
    lines.push(
      `Borrador de rutina pendiente de confirmar: plan ${routineDraft.id}, versión ${routineDraft.version}. Motivo: ${routineDraft.reason}.`,
      ...cautionBlock((routineDraft.content as StoredRoutinePlan).plan, "el borrador"),
    );
  }
  return { title: "Plan activo", body: lines.join("\n") };
}

/**
 * Active injuries with their restrictions and whether the user confirmed them and, computed by code,
 * the exercises of the active routine that clash with them, so the manager offers to adapt it.
 */
export function injuriesSection(injuries: InjuriesRepo, plans: PlansRepo, exercises: ExercisesRepo): Section {
  const active = injuries.listActive();
  if (active.length === 0) return { title: "Lesiones", body: "Sin lesiones activas." };
  const lines = active.map(
    (i) =>
      `- ${i.zone} (id ${i.id}): ${i.description}. Restricciones: ${describeRestrictions(i.restrictions)}. ` +
      (i.restrictionsConfirmed
        ? "Confirmadas por el usuario."
        : "Pendientes de confirmar por el usuario; se aplican ya."),
  );
  const routine = plans.getActive("training");
  if (routine !== null) {
    const conflicts = routineInjuryConflicts({ injuries, exercises }, (routine.content as StoredRoutinePlan).plan);
    if (conflicts.length > 0) {
      lines.push(
        "La rutina activa choca con lesiones activas; ofrece al usuario pedir al entrenador que la adapte:",
        ...conflicts.map((c) => `- ${c}.`),
      );
    }
  }
  return { title: "Lesiones", body: lines.join("\n") };
}

/** The specialists whose answer reached the manager, by tool. */
const SPECIALIST_TOOLS: Record<string, Speaker> = {
  ask_dietitian: "dietitian",
  ask_trainer: "trainer",
  ask_physio: "physio",
};

/** The manager's own tools that only read: calling them does not make the reply the manager's. */
const READ_ONLY_TOOLS = new Set([
  "get_profile",
  "get_goal_phases",
  "get_goals",
  "list_reminders",
  "get_recent_checkins",
  "get_progress",
]);

/** The tools whose reply carries the body report. */
const BODY_TOOLS = new Set(["save_body_measurements", "send_body_report"]);

export type AgentDeps = {
  model: LanguageModel;
  profiles: ProfileRepo;
  messages: MessageRepo;
  goalPhases: GoalPhasesRepo;
  goals: GoalsRepo;
  plans: PlansRepo;
  injuries: InjuriesRepo;
  exercises: ExercisesRepo;
  /** To discard what a failed turn logged. */
  workouts: WorkoutsRepo;
  /** Pending meals are confirmed by the manager with the user's yes; a failed turn discards its own. */
  meals: MealsRepo;
  reminders: RemindersRepo;
  /** Quiet hours and pause of what the bot sends on its own. */
  settings: SettingsRepo;
  checkins: CheckinsRepo;
  /** What the user says of a day: that they did not train, or that no more meals are coming. */
  marks: DayMarksRepo;
  progress: ProgressSource;
  measurements: MeasurementsRepo;
  /** The plans and the progress by email; null without an account. */
  emailer: Emailer | null;
  /** What the user has seen and can confirm; the app always connects it. */
  proposals?: ProposalCheck;
  /** Specialists are tools of the manager: one level of delegation. */
  dietitian: { ask(request: string, options: { generic: boolean }): Promise<DietitianAnswer> };
  trainer: { ask(request: string, options: { generic?: boolean }): Promise<TrainerAnswer> };
  /** `review` is called by code, never by the manager: after the trainer saves a routine draft with active injuries. */
  physio: { ask(request: string): Promise<PhysioAnswer>; review(plan: RoutinePlan): Promise<PhysioReview> };
  /** null while config/criteria.json is missing or invalid: SMART goals wait, the rest works. */
  criteria: Criteria | null;
  knowledge: AgentKnowledge;
  logger: Logger;
  maxSteps: number;
  historyMaxMessages: number;
  timezone: string;
  now?: () => Date;
};

/**
 * The reply of a turn and who prepared it: a specialist when it answered in this turn. `activatedPlanIds`:
 * the plans that `activate_plan` activated in the turn, from code, so their PDF goes with the reply. `bodyReport`: the body report goes with it.
 */
export type TurnReply = { text: string; speaker: Speaker; activatedPlanIds?: number[]; bodyReport?: true; periodReport?: DateRange };
export type Agent = { runTurn(text: string): Promise<TurnReply> };

function roleOf(message: ModelMessage): StoredMessageInput["role"] {
  if (message.role === "system") throw new Error("Unexpected system message in a response");
  return message.role;
}

export function createAgent(deps: AgentDeps): Agent {
  const { model, profiles, messages, goalPhases, goals, plans, injuries, exercises, workouts, meals, criteria, knowledge, logger } = deps;
  const { dietitian, trainer, physio } = deps;
  const { maxSteps, historyMaxMessages, timezone } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async runTurn(text: string): Promise<TurnReply> {
      const startedAt = Date.now();
      const turnStartedAt = now();
      // Built per turn: goal confirmation compares against when this turn began.
      const tools = createTools({
        profiles,
        goalPhases,
        goals,
        plans,
        injuries,
        exercises,
        dietitian,
        trainer,
        physio,
        criteria,
        meals,
        reminders: deps.reminders,
        settings: deps.settings,
        checkins: deps.checkins,
        marks: deps.marks,
        workouts: deps.workouts,
        progress: deps.progress,
        measurements: deps.measurements,
        emailer: deps.emailer,
        timezone,
        logger,
        now,
        turnStartedAt,
        ...(deps.proposals === undefined ? {} : { proposals: deps.proposals }),
      });
      // A diet outside the author's healthy ranges never continues: it goes before the model sees it.
      const retired = criteria === null ? [] : retireOutOfRangeDiets(plans, criteria, logger, profiles.get()?.sex);
      await summarizeIfNeeded({ model, messages, historyMaxMessages, logger });

      // If summarizing failed, the window still never exceeds the configured size.
      const history = startAtUserMessage(messages.unsummarized().slice(-historyMaxMessages));
      const onboarding = onboardingStatus({ profile: profiles.get(), phases: goalPhases.get(), goals: goals.listCurrent(), criteriaAvailable: criteria !== null });
      const instructions = buildInstructions({
        knowledge,
        sections: [
          profileSection(profiles.get()),
          goalPhasesSection(goalPhases.get()),
          goalsSection(goals.listCurrent(), criteria !== null),
          onboardingSection(onboarding),
          planSection(plans, { criteria, timezone, now: turnStartedAt }),
          injuriesSection(injuries, plans, exercises),
          mealSection(meals, { timezone, now: turnStartedAt }),
          ...checkinSection({ checkins: deps.checkins, timezone }, turnStartedAt),
          ...(retired.length === 0
            ? []
            : [
                {
                  title: "Aviso de seguridad",
                  body:
                    `${retired.join("\n")}\nCon los criterios profesionales, esos valores ya no son saludables y el código ` +
                    "la ha retirado. Díselo al usuario en este mensaje y ofrécele pedir al dietista una dieta nueva dentro de los rangos.",
                },
              ]),
          {
            title: "Resumen de la conversación anterior",
            body: messages.getSummary()?.text ?? "Sin conversación anterior resumida.",
          },
        ],
        now: turnStartedAt,
        timezone,
      });

      const agent = new ToolLoopAgent({
        model,
        instructions: systemMessages(instructions),
        tools,
        stopWhen: isStepCount(maxSteps),
      });
      let result: Awaited<ReturnType<typeof agent.generate>>;
      try {
        result = await agent.generate({ messages: buildMessages(history, text) });
      } catch (error) {
        // The turn is not stored, so the user never saw what it proposed. Its workouts and activities
        // go too: the user will tell them again and they would be logged twice. Injuries recorded in
        // it stay: their restrictions protect from the start, and they are confirmed in a later turn.
        goals.withdrawProposalsSince(turnStartedAt);
        plans.discardDraftsSince(turnStartedAt);
        workouts.discardSince(turnStartedAt);
        meals.discardPendingSince(turnStartedAt);
        deps.marks.discardSince(turnStartedAt);
        deps.checkins.reopenSince(turnStartedAt);
        throw error;
      }

      const response = result.responseMessages as ModelMessage[];
      const totalTokens = (result.usage.inputTokens ?? 0) + (result.usage.outputTokens ?? 0);
      messages.append([
        { role: "user", message: { role: "user", content: text } },
        ...response.map((message, i) => ({
          role: roleOf(message),
          message,
          tokens: i === response.length - 1 ? totalTokens : null,
        })),
      ]);

      logger.info("turn_completed", {
        steps: result.steps.length,
        inputTokens: result.usage.inputTokens,
        cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens,
        cacheWriteTokens: result.usage.inputTokenDetails.cacheWriteTokens,
        outputTokens: result.usage.outputTokens,
        tools: [...new Set(result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)))],
        stoppedBy: result.stoppedBy,
        durationMs: Date.now() - startedAt,
      });

      // The final step can be empty after a tool call even though an earlier step wrote the answer.
      const reply = [...result.steps].reverse().map((step) => step.text.trim()).find((t) => t !== "");
      const toolResults = result.steps.flatMap((step) => step.toolResults);
      const outputOf = (r: (typeof toolResults)[number]) => r.output as { ok?: boolean; reply?: unknown; injuryRelated?: unknown };
      // The label: the specialist who answered, if exactly one did and the manager changed nothing itself
      // in the turn (saving the phases, proposing a goal, confirming restrictions…); the manager otherwise.
      // A call of the manager's that failed changed nothing: the reply is still the specialist's.
      const managerActed = toolResults.some(
        (r) => !(r.toolName in SPECIALIST_TOOLS) && !READ_ONLY_TOOLS.has(r.toolName) && outputOf(r).ok === true,
      );
      const answers = toolResults
        .filter((r) => r.toolName in SPECIALIST_TOOLS && outputOf(r).ok === true)
        .map((r) => ({ speaker: SPECIALIST_TOOLS[r.toolName] as Speaker, reply: outputOf(r).reply }));
      const answered = new Set(answers.map((a) => a.speaker));
      const only = answered.size === 1 ? (answers[answers.length - 1] as (typeof answers)[number]) : null;
      // Without text from the manager, the only specialist's answer is better than asking again.
      const fallback = only !== null && typeof only.reply === "string" && only.reply.trim() !== "" ? only.reply.trim() : null;
      const final = reply ?? fallback ?? INCOMPLETE_TURN_REPLY;
      // Safety net of the health notice: any turn about an injury recommends seeing a professional. That
      // is a call to the physio, whatever its result, a trainer's answer that touched an injury, or a
      // routine that could not be activated because of one.
      const aboutInjury =
        result.steps.some((step) => step.toolCalls.some((call) => call.toolName === "ask_physio")) ||
        toolResults.some(
          (r) => (r.toolName === "ask_trainer" || r.toolName === "activate_plan") && outputOf(r).injuryRelated === true,
        );
      // Safety net of the citations: the web pages behind the specialists' answers reach the user.
      const webSources = toolResults
        .filter((r) => r.toolName in SPECIALIST_TOOLS && outputOf(r).ok === true)
        .flatMap((r) => (r.output as { webSources?: WebSources }).webSources ?? []);
      const activatedPlanIds = toolResults
        .filter((r) => r.toolName === "activate_plan" && outputOf(r).ok === true)
        .map((r) => (r.output as { plan: { id: number } }).plan.id);
      // Without text from the manager, the reply is the specialist's own, so it keeps its label.
      // The injury questions are part of the interview: while it is pending, a reply the manager writes
      // after asking the physio is the manager's (a generic diet or routine keeps its specialist's label).
      const interviewing = !onboarding.complete && only?.speaker === "physio";
      const speaker = only !== null && (reply === undefined || (!managerActed && !interviewing)) ? only.speaker : "manager";
      const report = toolResults.findLast((r) => r.toolName === "send_report" && outputOf(r).ok === true)?.output as { periodReport: DateRange } | undefined;
      return {
        text: webSources.reduce(withSources, aboutInjury ? withProfessionalAdvice(final) : final),
        speaker,
        ...(activatedPlanIds.length === 0 ? {} : { activatedPlanIds }),
        ...(toolResults.some((r) => BODY_TOOLS.has(r.toolName) && (r.output as { report?: unknown }).report === true) ? { bodyReport: true as const } : {}),
        ...(report === undefined ? {} : { periodReport: report.periodReport }),
      };
    },
  };
}
