import { fileURLToPath } from "node:url";
import { generateText, isStepCount, Output, ToolLoopAgent, type LanguageModel } from "ai";
import { z } from "zod";
import { localIsoDate } from "../../domain/dates.ts";
import { foodKey } from "../../domain/foods.ts";
import { describeRestrictions, type Injury } from "../../domain/injuries.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import {
  cautionLabel,
  INTENSITY_LABELS,
  knownConcerns,
  repsText,
  type RoutineConcern,
  type RoutineDay,
  type RoutinePlan,
} from "../../domain/training.ts";
import { methodDetails } from "../../domain/training-methods.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import { buildInstructions, loadAgentKnowledge, profileSection, type AgentKnowledge, type Section } from "../shared/context.ts";
import { systemMessages } from "../shared/model.ts";
import type { StoredRoutinePlan } from "../trainer/tools/index.ts";
import { createWebSession, PHYSIO_WEB_SEARCHES, webSearchTools, withSources, type WebSources } from "../shared/web-search.ts";
import { withProfessionalAdvice } from "./advice.ts";
import { createPhysioTools, type PhysioToolDeps } from "./tools/index.ts";

/** Shared persona, the role file with the health notice, the professional criteria and the physio's own prompt.md. */
export function loadPhysioKnowledge(knowledgeDir: string): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "fisioterapeuta.md",
    criteriaFile: "criterios-fisioterapia.md",
  });
}

export { PROFESSIONAL_ADVICE, recommendsProfessional, withProfessionalAdvice } from "./advice.ts";

/** Resolved injuries stay in the context for this long, in case they come back. */
const RECENTLY_RESOLVED_DAYS = 90;

/** AAAA-MM-DD minus whole days, as calendar arithmetic (no time zone involved). */
function daysBefore(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

function activeLine(injury: Injury): string {
  const diagnosis = injury.diagnosed
    ? injury.diagnosis === null
      ? "Diagnosticada por un profesional."
      : `Diagnosticada; diagnóstico: ${injury.diagnosis}.`
    : "Sin diagnóstico.";
  const since = injury.startedOn === null ? "" : ` Desde el ${injury.startedOn}.`;
  return (
    `- ${injury.zone} (id ${injury.id}): ${injury.description}. ${diagnosis}${since} ` +
    `Restricciones: ${describeRestrictions(injury.restrictions)}.` +
    (injury.restrictionsConfirmed
      ? " Restricciones confirmadas por el usuario."
      : " Restricciones pendientes de confirmar por el usuario, pero se aplican ya.")
  );
}

/** Active injuries with their restrictions, and the recently resolved ones. */
function injuriesSection(all: Injury[], today: string): Section {
  const since = daysBefore(today, RECENTLY_RESOLVED_DAYS);
  const active = all.filter((i) => i.status === "active");
  const resolved = all.filter((i) => i.status === "resolved" && i.resolvedOn !== null && i.resolvedOn >= since);
  if (active.length === 0 && resolved.length === 0) return { title: "Lesiones", body: "Sin lesiones registradas." };
  const lines = [active.length === 0 ? "Sin lesiones activas." : "Activas:", ...active.map(activeLine)];
  if (resolved.length > 0) {
    lines.push(
      `Resueltas en los últimos ${RECENTLY_RESOLVED_DAYS} días:`,
      ...resolved.map((i) => `- ${i.zone} (id ${i.id}): resuelta el ${i.resolvedOn}. ${i.description}.`),
    );
  }
  return { title: "Lesiones", body: lines.join("\n") };
}

const dayName = (day: RoutineDay) => (day.weekday === undefined ? day.name : `${day.name} (${DAY_ES[day.weekday]})`);

const activityText = (activity: NonNullable<RoutineDay["activity"]>) =>
  `${cautionLabel(activity.type, activity.caution)}, ${activity.durationMin} min, intensidad ${INTENSITY_LABELS[activity.intensity]}${activity.details === undefined ? "" : ` (${activity.details})`}`;

/** One line per day; an exercise with a caution carries its asterisk. */
function dayLine(day: RoutineDay): string {
  const parts = day.exercises.map((e) => cautionLabel(e.exercise, e.caution));
  if (day.activity !== undefined) parts.push(activityText(day.activity));
  return `- ${dayName(day)}: ${parts.join(", ")}`;
}

/** The draft under review, day by day, one exercise per line with its sets and reps, named as the concerns must name them. */
function draftSection(plan: RoutinePlan): Section {
  const lines = plan.days.flatMap((day) => [
    `${dayName(day)}:`,
    ...day.exercises.map((e) => {
      const rir = e.rir === undefined ? "" : `, RIR ${e.rir}`;
      const notes = e.notes === undefined ? "" : ` (${e.notes})`;
      const how = methodDetails(e, day.exercises).map((text) => `, ${text}`).join("");
      return `- ${e.exercise}: ${e.sets} × ${repsText(e)}${rir}${how}${notes}`;
    }),
    ...(day.activity === undefined ? [] : [`- ${activityText(day.activity)}`]),
  ]);
  return { title: "Rutina borrador que revisas", body: lines.join("\n") };
}

/** Only the active injuries: a review is about them. */
function activeInjuriesSection(all: Injury[]): Section {
  const active = all.filter((i) => i.status === "active");
  return { title: "Lesiones activas", body: active.length === 0 ? "Sin lesiones activas." : active.map(activeLine).join("\n") };
}

/**
 * What the physio's review returns, as structured output. `suggestion` is nullable rather than
 * optional so the schema also works with providers that require every property (OpenAI strict mode).
 */
export const routineReviewSchema = z.object({
  concerns: z
    .array(
      z.object({
        day: z.string().trim().min(1).describe("Nombre del día tal como aparece en la rutina"),
        exercise: z.string().trim().min(1).describe("Nombre del ejercicio, o de la actividad del día, tal como aparece"),
        reason: z.string().trim().min(1).describe("El reparo, concreto y ligado a una lesión activa, en una frase"),
        suggestion: z.string().trim().min(1).nullable().describe("Qué cambiar o cómo hacerlo, o null"),
      }),
    )
    .describe("Reparos por ejercicio; vacía si la rutina está bien"),
});

/** The physio's review of a routine draft: the concerns about exercises it has (empty: all is fine) and the tokens used. */
export type PhysioReview = { concerns: RoutineConcern[]; tokens: { input: number; output: number } };

const REVIEW_REQUEST =
  "Revisa la rutina borrador de «Rutina borrador que revisas» frente a las lesiones activas, siguiendo «Revisar una " +
  "rutina». Devuelve solo los reparos, por ejercicio; una lista vacía si está bien.";

/** The active routine, day by day, so the restrictions can be proposed with it in view. */
function routineSection(plans: PlansRepo): Section {
  const active = plans.getActive("training");
  if (active === null) return { title: "Rutina", body: "Sin rutina activa." };
  const { plan } = active.content as StoredRoutinePlan;
  return { title: "Rutina", body: [`Rutina activa: versión ${active.version}.`, ...plan.days.map(dayLine)].join("\n") };
}

export type PhysioDeps = PhysioToolDeps & {
  model: LanguageModel;
  knowledge: AgentKnowledge;
  maxSteps: number;
};

/** The physio searches only about an injury already named by a professional: never from symptoms. */
const NO_DIAGNOSIS =
  "Solo puedes buscar en internet si hay una lesión activa con un diagnóstico escrito que haya dado el usuario, y con " +
  "un término de ese diagnóstico en la consulta. Nunca por síntomas. Si no es el caso, responde sin buscar.";

const words = (text: string) => foodKey(text).match(/[\p{L}\d]{3,}/gu) ?? [];
const COMMON_WORDS = new Set(words("del las los con por una sin dolor molestia lesion derecho derecha izquierdo izquierda grado"));

/** Whether a query has a word of the written diagnosis of an active injury. */
function namesDiagnosis(query: string, active: Injury[]): boolean {
  const asked = new Set(words(query));
  return active.some(
    (i) => i.diagnosed && i.diagnosis !== null && words(i.diagnosis).some((word) => !COMMON_WORDS.has(word) && asked.has(word)),
  );
}

/** What the manager gets back: the physio's answer and, from code, the injuries recorded or changed and the web pages behind it. */
export type PhysioAnswer = { reply: string; injuryIds: number[]; webSources?: WebSources };

/**
 * The physio is a tool of the manager: it gets one request, reads what it needs with its tools
 * (never the conversation) and answers once. It never calls another agent and never diagnoses.
 */
export function createPhysio(deps: PhysioDeps) {
  return {
    async ask(request: string): Promise<PhysioAnswer> {
      const injuryIds = new Set<number>();
      const tools = createPhysioTools(deps, (id) => injuryIds.add(id));
      const web = deps.webSearch
        ? createWebSession({
            source: deps.webSearch,
            maxSearches: PHYSIO_WEB_SEARCHES,
            agent: "physio",
            request,
            logger: deps.logger,
            blocked: (query) => (namesDiagnosis(query, deps.injuries.listActive()) ? null : NO_DIAGNOSIS),
          })
        : null;
      const now = deps.now();
      const instructions = buildInstructions({
        knowledge: deps.knowledge,
        sections: [
          profileSection(deps.profiles.get()),
          injuriesSection(deps.injuries.list(), localIsoDate(now, deps.timezone)),
          routineSection(deps.plans),
        ],
        now,
        timezone: deps.timezone,
      });
      const agent = new ToolLoopAgent({
        model: deps.model,
        instructions: systemMessages(instructions),
        tools: { ...tools, ...webSearchTools(web) },
        stopWhen: isStepCount(deps.maxSteps),
      });
      // An injury recorded before a failure stays: its restrictions protect from the start.
      const result = await agent.generate({ prompt: request });
      deps.logger.info("specialist_completed", {
        agent: "physio",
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
        reply: withSources(
          withProfessionalAdvice(reply ?? "El fisioterapeuta no ha llegado a una respuesta; prueba a concretar la petición."),
          sources,
        ),
        injuryIds: [...injuryIds],
        ...(sources === null ? {} : { webSources: sources }),
      };
    },

    /**
     * Reviews a routine draft against the active injuries, with no tools: structured output validated
     * with Zod. A concern about a day or an exercise the routine lacks is dropped by code. It never
     * changes the routine: the code that coordinates the review asks the trainer to.
     */
    async review(plan: RoutinePlan): Promise<PhysioReview> {
      const now = deps.now();
      const instructions = buildInstructions({
        knowledge: deps.knowledge,
        sections: [activeInjuriesSection(deps.injuries.list()), draftSection(plan)],
        now,
        timezone: deps.timezone,
      });
      const result = await generateText({
        model: deps.model,
        instructions: systemMessages(instructions),
        output: Output.object({
          schema: routineReviewSchema,
          name: "revision_rutina",
          description: "Reparos del fisioterapeuta a la rutina borrador, por ejercicio",
        }),
        prompt: REVIEW_REQUEST,
      });
      const proposed = result.output.concerns.map(({ suggestion, ...concern }) =>
        suggestion === null ? concern : { ...concern, suggestion },
      );
      const concerns = knownConcerns(plan, proposed);
      const tokens = { input: result.usage.inputTokens ?? 0, output: result.usage.outputTokens ?? 0 };
      deps.logger.info("specialist_completed", {
        agent: "physio",
        mode: "review",
        inputTokens: result.usage.inputTokens,
        cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens,
        cacheWriteTokens: result.usage.inputTokenDetails.cacheWriteTokens,
        outputTokens: result.usage.outputTokens,
        concerns: concerns.length,
        dropped: proposed.length - concerns.length,
      });
      return { concerns, tokens };
    },
  };
}

export type Physio = ReturnType<typeof createPhysio>;
