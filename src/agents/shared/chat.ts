import { tool, type LanguageModel, type ToolSet } from "ai";
import { z } from "zod";
import type { Criteria } from "../../domain/criteria.ts";
import { localIsoDate } from "../../domain/dates.ts";
import { onboardingStatus } from "../../domain/onboarding.ts";
import { dateProfileChange } from "../../progress/record.ts";
import type { DayMarksRepo } from "../../storage/repos/day-marks-repo.ts";
import type { ExercisesRepo } from "../../storage/repos/exercises-repo.ts";
import type { GoalPhasesRepo } from "../../storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../storage/repos/goals-repo.ts";
import type { InjuriesRepo } from "../../storage/repos/injuries-repo.ts";
import type { MealsRepo } from "../../storage/repos/meals-repo.ts";
import type { MeasurementsRepo } from "../../storage/repos/measurements-repo.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../../storage/repos/profile-repo.ts";
import type { MessageRepo } from "../../storage/repos/message-repo.ts";
import type { SettingsRepo } from "../../storage/repos/settings-repo.ts";
import type { WorkoutsRepo } from "../../storage/repos/workouts-repo.ts";
import { retireOutOfRangeDiets } from "../dietitian/safety.ts";
import { pauseBodyReport } from "../manager/tools/body.ts";
import { injuryTools } from "../manager/tools/injuries.ts";
import { activatePlanTool } from "../manager/tools/plans.ts";
import { markDay } from "../manager/tools/reports.ts";
import { physioTool, type PhysioToolDeps } from "../manager/tools/specialists.ts";
import { profileInput, updateProfile } from "../manager/tools/update-profile.ts";
import { withProfessionalAdvice } from "../physio/advice.ts";
import { buildInstructions, type AgentKnowledge, type Section } from "./context.ts";
import { onboardingSection } from "./onboarding-section.ts";
import { otherChatsSection, type OtherChat } from "./other-chats.ts";
import { showProposalTool, type ProposalCheck } from "./proposals.ts";
import { INCOMPLETE_TURN_REPLY, loadHistory, openTurn, type Turn, type TurnDeps } from "./turn.ts";
import { withSources, type WebSources } from "./web-search.ts";

/** What a specialist needs to talk with the user in its own chat, besides what it needs for a request. */
export type SpecialistChatDeps = TurnDeps &
  PhysioToolDeps & {
    chat: "trainer" | "dietitian";
    model: LanguageModel;
    /** Loaded with its voice, for the chat. */
    knowledge: AgentKnowledge;
    otherChats: OtherChat[];
    profiles: ProfileRepo;
    goalPhases: GoalPhasesRepo;
    goals: GoalsRepo;
    plans: PlansRepo;
    injuries: InjuriesRepo;
    exercises: ExercisesRepo;
    workouts: WorkoutsRepo;
    meals: MealsRepo;
    marks: DayMarksRepo;
    measurements: MeasurementsRepo;
    settings: SettingsRepo;
    criteria: Criteria | null;
    proposals: ProposalCheck;
    timezone: string;
    now: () => Date;
  };

/** `stored`: what stays in the history as the user's message, when the model reads something else (a photo). */
export type ChatOptions = { stored?: string };
export type ChatReply = { text: string; activatedPlanIds: number[] };
export type ChatAgent = { runTurn(text: string, options?: ChatOptions): Promise<ChatReply> };

/** The user's own words a figure can come from: this message and the recent ones of this chat, never an agent's. */
export const userWords = (messages: MessageRepo, text: string) =>
  [...messages.recentTexts(10).flatMap((m) => (m.role === "user" ? [m.text] : [])), text].join("\n");

/** The tools that ask another agent. */
const ASKED = new Set(["ask_physio", "consult_dietitian", "consult_trainer"]);

const PLAN_TYPE = { trainer: "training", dietitian: "diet" } as const;

/** What both specialists can do in their chat beyond their own trade. `acceptGeneric`: the user took a generic plan. */
export function chatTools(deps: SpecialistChatDeps, turnStartedAt: Date, acceptGeneric: () => void) {
  const turn = { ...deps, turnStartedAt };
  const today = localIsoDate(turnStartedAt, deps.timezone);
  return {
    activate_plan: activatePlanTool({ ...turn, planType: PLAN_TYPE[deps.chat] }),
    show_proposal: showProposalTool(deps.proposals),
    ask_physio: physioTool(deps),
    ...injuryTools(turn),
    update_profile: tool({
      description:
        "Guarda en el perfil los datos duraderos que el usuario ha dado. Solo los campos nuevos o corregidos; las listas y otherNotes " +
        "se sustituyen enteras. Fechas en AAAA-MM-DD, altura en cm, peso en kg, días como mon…sun. La meta se cambia en el chat principal.",
      inputSchema: profileInput.omit({ goal: true }),
      execute: async (patch) => updateProfile(deps, patch, (given) => dateProfileChange(deps, given, { today, now: turnStartedAt })),
    }),
    mark_day:
      deps.chat === "trainer"
        ? tool({
            description: "Apunta que el usuario no ha entrenado un día, solo si lo dice: no se le vuelve a preguntar. Con noTraining: false, lo deshace.",
            inputSchema: z.object({ date: z.string().optional().describe("AAAA-MM-DD; sin él, hoy"), noTraining: z.boolean() }),
            execute: async (input) => markDay(turn, input),
          })
        : tool({
            description: "Apunta que el usuario no va a contar más comidas de un día, solo si lo dice. Con mealsClosed: false, lo deshace.",
            inputSchema: z.object({ date: z.string().optional().describe("AAAA-MM-DD; sin él, hoy"), mealsClosed: z.boolean() }),
            execute: async (input) => markDay(turn, input),
          }),
    pause_body_report: tool({
      description:
        "Pone en pausa las medidas y el informe corporal con señales de un trastorno de la conducta alimentaria, un embarazo o un posparto " +
        "reciente. Solo se reactiva en el chat principal.",
      inputSchema: z.object({}),
      execute: async () => pauseBodyReport(turn, { paused: true }),
    }),
    accept_generic_plan: tool({
      description:
        "Permite guardar un plan genérico en este mensaje con la entrevista pendiente. Úsala solo si el usuario lo ha aceptado en su último mensaje, " +
        "después de que se lo ofrecieras.",
      inputSchema: z.object({}),
      execute: async () => {
        acceptGeneric();
        deps.logger.info("tool_called", { tool: "accept_generic_plan", ok: true });
        return { ok: true as const };
      },
    }),
  };
}

/** `withheld`: the model's text never reaches the user, nor stays in the history; what it proposed was not shown. */
export type SpecialistReply = { text: string | undefined; injuryRelated: boolean; withheld?: boolean };

type TurnSpec = {
  text: string;
  options: ChatOptions | undefined;
  startedAt: Date;
  /** Built once a diet out of range is gone, so nobody sees it as the active one. */
  sections: () => Section[] | Promise<Section[]>;
  tools: ToolSet;
  /** The trainer has its routines reviewed before anyone reads them. Without it, the model's answer is the reply. */
  reply?: (turn: Turn) => Promise<SpecialistReply>;
  /** Whether a tool of the specialist's touched an injury. */
  injuryRelated?: () => boolean;
  webSources: () => WebSources | null;
};

/** A turn in a specialist's chat, with the same protections as the manager's. */
export async function runSpecialistTurn(deps: SpecialistChatDeps, spec: TurnSpec): Promise<ChatReply> {
  const { plans, criteria, logger, timezone, messages } = deps;
  const retired = criteria === null ? [] : retireOutOfRangeDiets(plans, criteria, logger, deps.profiles.get()?.sex);
  const history = await loadHistory(deps);
  const others = otherChatsSection(deps.otherChats, timezone);
  const instructions = buildInstructions({
    knowledge: deps.knowledge,
    sections: [
      ...(await spec.sections()),
      onboardingSection(
        onboardingStatus({ profile: deps.profiles.get(), phases: deps.goalPhases.get(), goals: deps.goals.listCurrent(), criteriaAvailable: criteria !== null }),
      ),
      ...(retired.length === 0 ? [] : [{ title: "Aviso de seguridad", body: retired.join("\n") }]),
      { title: "Resumen de la conversación anterior", body: messages.getSummary()?.text ?? "Sin conversación anterior resumida." },
      ...(others === null ? [] : [others]),
    ],
    now: spec.startedAt,
    timezone,
  });
  const turn = openTurn(deps, { history, text: spec.text, instructions, tools: spec.tools });
  let answer: SpecialistReply;
  try {
    answer = spec.reply === undefined ? { text: await turn.answer(), injuryRelated: false } : await spec.reply(turn);
  } catch (error) {
    // As in the manager's: the user saw nothing of it and will tell it again. Injuries stay, because they protect.
    plans.discardDraftsSince(spec.startedAt);
    deps.workouts.discardSince(spec.startedAt);
    deps.meals.discardPendingSince(spec.startedAt);
    deps.marks.discardSince(spec.startedAt);
    throw error;
  }
  const reply = answer.text ?? INCOMPLETE_TURN_REPLY;
  if (answer.text === undefined || answer.withheld === true) deps.proposals.failed();
  const results = turn.toolResults().map((r) => ({ name: r.toolName, output: r.output as { ok?: boolean; injuryRelated?: boolean; plan?: { id: number } } }));
  const aboutInjury =
    answer.injuryRelated ||
    spec.injuryRelated?.() === true ||
    turn.toolCalls().some((call) => call.toolName === "ask_physio") ||
    results.some((r) => r.name === "activate_plan" && r.output.injuryRelated === true);
  // The pages read by whoever was asked stand behind the answer too.
  const asked = turn.toolResults().flatMap((r) => (ASKED.has(r.toolName) ? ((r.output as { webSources?: WebSources }).webSources ?? []) : []));
  const text = [...asked, spec.webSources()].reduce<string>(withSources, aboutInjury ? withProfessionalAdvice(reply) : reply);
  turn.save(text, { stored: spec.options?.stored, onlyReply: answer.withheld === true });
  return { text, activatedPlanIds: results.flatMap((r) => (r.name === "activate_plan" && r.output.ok === true && r.output.plan !== undefined ? [r.output.plan.id] : [])) };
}
