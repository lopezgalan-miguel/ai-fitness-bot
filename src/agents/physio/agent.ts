import { fileURLToPath } from "node:url";
import { isStepCount, ToolLoopAgent, type LanguageModel } from "ai";
import { localIsoDate } from "../../domain/dates.ts";
import { describeRestrictions, type Injury } from "../../domain/injuries.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import { INTENSITY_LABELS, type RoutineDay } from "../../domain/training.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import { buildInstructions, loadAgentKnowledge, profileSection, type AgentKnowledge, type Section } from "../shared/context.ts";
import { systemMessages } from "../shared/model.ts";
import type { StoredRoutinePlan } from "../trainer/tools/index.ts";
import { createPhysioTools, type PhysioToolDeps } from "./tools/index.ts";

/** Shared persona, the role file with the health notice, the author's criteria and the physio's own prompt.md. */
export function loadPhysioKnowledge(knowledgeDir: string): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
    roleFile: "fisioterapeuta.md",
    criteriaFile: "criterios-fisioterapia.md",
  });
}

/**
 * Safety net of the health notice. The rule lives in the fixed prompt; if an answer still leaves it
 * out, the code adds this line.
 */
export const PROFESSIONAL_ADVICE = "Consulta a un profesional sanitario (fisioterapeuta o médico) para que valore la lesión o la molestia.";

/** The answer with the professional advice, added only when it does not mention a professional already. */
export function withProfessionalAdvice(reply: string): string {
  return /profesional/i.test(reply) ? reply : `${reply}\n\n${PROFESSIONAL_ADVICE}`;
}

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

function dayLine(day: RoutineDay): string {
  const label = day.weekday === undefined ? day.name : `${day.name} (${DAY_ES[day.weekday]})`;
  const parts = day.exercises.map((e) => e.exercise);
  if (day.activity !== undefined) {
    parts.push(`${day.activity.type}, ${day.activity.durationMin} min, intensidad ${INTENSITY_LABELS[day.activity.intensity]}`);
  }
  return `- ${label}: ${parts.join(", ")}`;
}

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

/** What the manager gets back: the physio's answer and, from code, the injuries recorded or changed. */
export type PhysioAnswer = { reply: string; injuryIds: number[] };

/**
 * The physio is a tool of the manager: it gets one request, reads what it needs with its tools
 * (never the conversation) and answers once. It never calls another agent and never diagnoses.
 */
export function createPhysio(deps: PhysioDeps) {
  return {
    async ask(request: string): Promise<PhysioAnswer> {
      const injuryIds = new Set<number>();
      const tools = createPhysioTools(deps, (id) => injuryIds.add(id));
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
        tools,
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
      return {
        reply: withProfessionalAdvice(reply ?? "El fisioterapeuta no ha llegado a una respuesta; prueba a concretar la petición."),
        injuryIds: [...injuryIds],
      };
    },
  };
}

export type Physio = ReturnType<typeof createPhysio>;
