import { tool } from "ai";
import { z } from "zod";
import {
  ADJUSTMENT_AREAS,
  checkinAnswersSchema,
  evaluateWeightGoal,
  type CheckinAnswers,
  type GoalEvaluation,
} from "../../../domain/checkin.ts";
import type { Criteria } from "../../../domain/criteria.ts";
import { localIsoDate } from "../../../domain/dates.ts";
import { shiftDate } from "../../../domain/schedule.ts";
import type { Logger } from "../../../logger.ts";
import type { MeasurementsRepo } from "../../../storage/repos/measurements-repo.ts";
import { recordBody } from "../../../progress/record.ts";
import { evolutionLines, fullHistory } from "../../../progress/evolution.ts";
import type { ProgressSource } from "../../../progress/progress-source.ts";
import { weekLines } from "../../../scheduler/jobs.ts";
import { closedWithoutWeight, openCheckin, type Checkin, type CheckinsRepo } from "../../../storage/repos/checkins-repo.ts";
import type { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import type { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { Section } from "../../shared/context.ts";
import type { ToolResult } from "../../shared/types.ts";

export type CheckinToolDeps = {
  checkins: CheckinsRepo;
  progress: ProgressSource;
  measurements: MeasurementsRepo;
  profiles: ProfileRepo;
  goals: GoalsRepo;
  plans: PlansRepo;
  criteria: Criteria | null;
  timezone: string;
  logger: Logger;
  turnStartedAt: Date;
};

/** Two check-ins count as weeks in a row within these days: the user may move one of them. */
const WEEK_MIN_DAYS = 5;
const WEEK_MAX_DAYS = 13;
const kg = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

/** The manager only hears of the check-in while there is one under way. */
export function checkinSection(deps: Pick<CheckinToolDeps, "checkins" | "timezone">, now: Date): Section[] {
  const current = openCheckin(deps.checkins, localIsoDate(now, deps.timezone));
  if (current === null) return [];
  const state =
    current.answers === null
      ? "Esperando la respuesta del usuario."
      : `Sin cerrar. Respuestas ya dadas: ${JSON.stringify(current.answers)}. Para terminarlo, llama a record_checkin_answers con lo que añada ahora (o repite una) y sigue los pasos.`;
  return [{ title: "Check-in semanal", body: [`Check-in del ${current.date} (semana del ${current.week.from} al ${current.week.to}).`, ...weekLines(current.week), state].join("\n") }];
}

const STATUS_ES: Record<GoalEvaluation["status"], string> = { achieved: "cumplido", on_track: "en curso", at_risk: "en riesgo" };

/** The data every specialist gets with a request of the check-in: written by code, so no figure is lost on the way. */
function briefOf(current: Checkin, answers: CheckinAnswers, evaluation: GoalEvaluation | null): string {
  const scores = ([["adherence", "adherencia"], ["energy", "energía"], ["hunger", "hambre"], ["sleep", "sueño"]] as const).flatMap(([key, name]) =>
    answers[key] === undefined ? [] : [`${name} ${answers[key]}`],
  );
  return [
    `Datos del check-in semanal, calculados por el código (del ${current.week.from} al ${current.week.to}):`,
    ...weekLines(current.week),
    ...(answers.weightKg === undefined ? [] : [`- Peso de hoy: ${kg.format(answers.weightKg)} kg.`]),
    ...(scores.length === 0 ? [] : [`- Del 1 (muy bajo) al 5 (muy alto): ${scores.join(", ")}.`]),
    ...(answers.discomfort === undefined ? [] : [`- Molestias que cuenta: «${answers.discomfort}».`]),
    ...(answers.notes === undefined ? [] : [`- Además cuenta: «${answers.notes}».`]),
    ...(evaluation === null ? [] : [`- Objetivo de peso: ${STATUS_ES[evaluation.status]}. ${evaluation.reasons.join(" ")}`.trimEnd()]),
  ].join("\n");
}

type Specialist = "dietitian" | "trainer";
const NAMES: Record<Specialist, string> = { dietitian: "dietista (ask_dietitian)", trainer: "entrenador (ask_trainer)" };

/**
 * The check-in of one turn: its answers, who has been consulted since and the drafts they made. The
 * code adds the data to each request and does not close the check-in until both have answered.
 */
export function createCheckinTurn(deps: CheckinToolDeps) {
  let active: { id: number; brief: string; mustAdjust: boolean } | null = null;
  const consulted = new Set<Specialist>();
  const planIds: number[] = [];
  const today = localIsoDate(deps.turnStartedAt, deps.timezone);
  const no = (name: string, error: string) => {
    deps.logger.info("tool_called", { tool: name, ok: false });
    return { ok: false as const, error };
  };
  const guarded = async <T extends object>(name: string, action: () => ToolResult<T> | Promise<ToolResult<T>>): Promise<ToolResult<T>> => {
    try {
      return await action();
    } catch (error) {
      deps.logger.error("tool_failed", { tool: name, detail: (error as Error).message });
      return { ok: false, error: "No se pudo completar la operación con el check-in." };
    }
  };

  function evaluate(weightKg: number | undefined, earlier: Checkin[]): GoalEvaluation | null {
    const goal = deps.goals.listCurrent().find((g) => g.status === "active" && g.metric === "weight");
    if (goal === undefined || weightKg === undefined || deps.criteria === null) return null;
    // A weight from before the goal says nothing about it: then its starting weight counts, once it has had time.
    const since = localIsoDate(new Date(goal.confirmedAt ?? goal.proposedAt), deps.timezone);
    const weighed = earlier.findLast((c) => c.answers?.weightKg !== undefined && c.date >= since);
    const previousKg = weighed?.answers?.weightKg ?? (since <= shiftDate(today, -WEEK_MIN_DAYS) ? goal.startValue : null);
    return evaluateWeightGoal({ goal, weightKg, previousKg, today, limits: deps.criteria.goals });
  }

  const recordAnswers = (input: unknown) =>
    guarded("record_checkin_answers", () => {
      const late = (input as CheckinAnswers | null)?.weightKg === undefined ? null : closedWithoutWeight(deps.checkins, today);
      const current = openCheckin(deps.checkins, today) ?? late;
      if (current === null) return no("record_checkin_answers", "No hay ningún check-in abierto: el usuario puede lanzarlo con /checkin.");
      const parsed = checkinAnswersSchema.safeParse(input);
      if (!parsed.success) {
        return no("record_checkin_answers", `Respuestas no válidas. ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      }
      const given = parsed.data;
      const measured = deps.measurements.list().find((m) => m.date === today)?.weightKg;
      const answers: CheckinAnswers = { ...(measured === undefined ? {} : { weightKg: measured }), ...current.answers, ...given };
      const earlier = deps.checkins.answered().filter((c) => c.date <= shiftDate(today, -WEEK_MIN_DAYS));
      const evaluation = evaluate(answers.weightKg, earlier);
      const before = earlier.at(-1);
      const mustAdjust =
        evaluation?.status === "at_risk" &&
        before?.evaluation?.status === "at_risk" &&
        before.evaluation.goalId === evaluation.goalId &&
        before.date >= shiftDate(today, -WEEK_MAX_DAYS);
      // Only a weight given now: an earlier one may have been corrected in the profile since.
      if (given.weightKg !== undefined) recordBody(deps, today, { weightKg: given.weightKg }, { today, now: deps.turnStartedAt });
      deps.checkins.recordAnswers(current.id, answers, evaluation, deps.turnStartedAt);
      const closed = current.status === "done";
      active = closed ? null : { id: current.id, brief: briefOf(current, answers, evaluation), mustAdjust };
      consulted.clear();
      deps.logger.info("tool_called", { tool: "record_checkin_answers", ok: true, goal: evaluation?.status ?? null });
      return {
        ok: true as const,
        closed,
        week: weekLines(current.week),
        goal: evaluation,
        mustAdjust,
        previous: before === undefined ? null : { date: before.date, answers: before.answers, summary: before.summary },
      };
    });

  const saveSchema = z.object({
    summary: z.string().trim().min(1).max(1000),
    adjustments: z.array(z.object({ area: z.enum(ADJUSTMENT_AREAS), change: z.string().trim().min(1).max(300) })).max(6),
  });
  const save = (input: unknown) =>
    guarded("save_checkin", () => {
      if (active === null) return no("save_checkin", "Primero guarda las respuestas del usuario con record_checkin_answers.");
      const missing = (["dietitian", "trainer"] as const).filter((who) => !consulted.has(who)).map((who) => NAMES[who]);
      if (missing.length > 0) {
        return no("save_checkin", `Falta la respuesta de: ${missing.join(" y ")}. Si no puede responder, díselo al usuario: el check-in queda abierto.`);
      }
      const parsed = saveSchema.safeParse(input);
      if (!parsed.success) return no("save_checkin", `Check-in no válido. ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      if (active.mustAdjust && parsed.data.adjustments.length === 0) {
        return no("save_checkin", "El objetivo de peso lleva dos semanas seguidas en riesgo: hay que proponer un ajuste del plan o del propio objetivo.");
      }
      deps.checkins.complete(active.id, { ...parsed.data, planIds }, deps.turnStartedAt);
      deps.logger.info("tool_called", { tool: "save_checkin", ok: true, adjustments: parsed.data.adjustments.length });
      active = null;
      return { ok: true as const, saved: true };
    });

  const recent = (input: { limit?: unknown }) =>
    guarded("get_recent_checkins", () => {
      const limit = typeof input.limit === "number" ? Math.min(12, Math.max(1, Math.trunc(input.limit))) : 4;
      deps.logger.info("tool_called", { tool: "get_recent_checkins", ok: true });
      return {
        ok: true as const,
        checkins: deps.checkins.recent(limit).map(({ date, answers, evaluation, summary, adjustments, planIds: drafts, week }) => ({
          date,
          week: weekLines(week),
          answers,
          goal: evaluation,
          summary,
          adjustments,
          plans: drafts.map((id) => ({ id, accepted: (deps.plans.get(id)?.activatedAt ?? null) !== null })),
        })),
      };
    });

  const progress = () =>
    guarded("get_progress", async () => {
      const history = await fullHistory(deps.progress, deps.turnStartedAt);
      const weights = history.flatMap(({ date, weightKg }) => (weightKg === undefined ? [] : [{ date, weightKg }]));
      const [first, last] = [weights[0], weights.at(-1)];
      deps.logger.info("tool_called", { tool: "get_progress", ok: true });
      return {
        ok: true as const,
        weights: weights.slice(-12),
        changeKg: first === undefined || last === undefined ? null : Math.round((last.weightKg - first.weightKg) * 10) / 10,
        since: first?.date ?? null,
        evolution: evolutionLines(history),
      };
    });

  return {
    /** Wraps a specialist: during a check-in, its requests carry the data and its answer counts as consulted. */
    consulting<A extends { draftPlanId: number | null }, O>(who: Specialist, specialist: { ask(request: string, options: O): Promise<A> }) {
      return {
        ask: async (request: string, options: O): Promise<A> => {
          const checkin = active;
          const answer = await specialist.ask(checkin === null ? request : `${request}\n\n${checkin.brief}`, options);
          if (checkin !== null) {
            consulted.add(who);
            if (answer.draftPlanId !== null) planIds.push(answer.draftPlanId);
          }
          return answer;
        },
      };
    },
    tools: {
      record_checkin_answers: tool({
        description:
          "Guarda lo que el usuario responde al check-in semanal, y su peso en el perfil. Envía solo lo que ha dicho: se suma a lo anterior. Un check-in ya cerrado admite el peso que faltaba (closed: true). Devuelve la " +
          "semana, el check-in anterior y cómo va el objetivo de peso (achieved, on_track o at_risk), calculado por código.",
        inputSchema: z.object({
          weightKg: z.number().optional(),
          adherence: z.number().optional().describe("Cuánto ha seguido la dieta y la rutina, del 1 al 5"),
          energy: z.number().optional().describe("Del 1 al 5"),
          hunger: z.number().optional().describe("Del 1 al 5"),
          sleep: z.number().optional().describe("Del 1 al 5"),
          discomfort: z.string().optional().describe("Molestias o dolor, con sus palabras"),
          notes: z.string().optional().describe("Cualquier otra cosa que cuente de la semana"),
        }),
        execute: async (input) => recordAnswers(input),
      }),
      save_checkin: tool({
        description:
          "Cierra el check-in, en el mismo turno que record_checkin_answers y después de que respondan el dietista y el entrenador. " +
          "Guarda el resumen y los ajustes propuestos; la lista vacía si no hace falta ninguno.",
        inputSchema: z.object({
          summary: z.string().describe("La semana en dos o tres frases"),
          adjustments: z.array(z.object({ area: z.string().describe("diet, training, goal u other"), change: z.string() })),
        }),
        execute: async (input) => save(input),
      }),
      get_recent_checkins: tool({
        description: "Los últimos check-ins cerrados, con sus respuestas, su resumen, sus ajustes y si el usuario aceptó cada plan.",
        inputSchema: z.object({ limit: z.number().optional().describe("Cuántos, hasta 12; por defecto 4") }),
        execute: async (input) => recent(input),
      }),
      get_progress: tool({
        description: "Los pesos de los check-ins y de las medidas, con su fecha, y la evolución del peso, la cintura, la cadera y la grasa medida, calculada por código.",
        inputSchema: z.object({}),
        execute: async () => progress(),
      }),
    },
  };
}
