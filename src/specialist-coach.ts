import { todayMeals } from "./agents/dietitian/today.ts";
import type { PhotoAnalysis, PhotoInput } from "./agents/dietitian/vision.ts";
import type { ChatAgent, ChatOptions, ChatReply } from "./agents/shared/chat.ts";
import { spendLimitOf, userFacingError } from "./agents/shared/errors.ts";
import type { ProposalTracker } from "./agents/shared/proposals.ts";
import type { Spend } from "./agents/shared/spend.ts";
import type { Transcriber } from "./agents/transcriber/agent.ts";
import { UnreviewedRoutineError } from "./agents/trainer/chat.ts";
import { DIETITIAN_TEXTS, todayWorkout, TRAINER_TEXTS } from "./agents/trainer/today.ts";
import type { IncomingMessage, MessageHandler, OutgoingMessage } from "./channels/channel.ts";
import { AUDIO_FAILED_REPLY, AUDIO_OFF_REPLY, AUDIO_UNHEARD_REPLY, PDF_FAILED_NOTE, START_DISCLAIMER } from "./coach.ts";
import { isProfileTemplate } from "./domain/profile-form.ts";
import { missingProfileFields } from "./domain/profile.ts";
import type { Logger } from "./logger.ts";
import type { PdfService } from "./pdf/service.ts";
import { mealRequest, otherPhoto, photoOf, saveLabel } from "./photos.ts";
import { createPlanPdfs } from "./plan-pdfs.ts";
import type { SerialQueue } from "./queue.ts";
import type { FoodsRepo } from "./storage/repos/foods-repo.ts";
import type { MealsRepo } from "./storage/repos/meals-repo.ts";
import type { MessageRepo } from "./storage/repos/message-repo.ts";
import type { PlansRepo } from "./storage/repos/plans-repo.ts";
import type { ProfileRepo } from "./storage/repos/profile-repo.ts";
import type { SettingsRepo } from "./storage/repos/settings-repo.ts";
import type { WorkoutsRepo } from "./storage/repos/workouts-repo.ts";

export type SpecialistChat = "trainer" | "dietitian";

export type SpecialistCoachDeps = {
  chat: SpecialistChat;
  agent: ChatAgent;
  /** Shared with the other chats and the scheduler: one turn at a time in the whole team. */
  queue: SerialQueue;
  proposals: ProposalTracker;
  spend: Pick<Spend, "beginTurn">;
  settings: SettingsRepo;
  profiles: ProfileRepo;
  /** The history of this chat. */
  messages: MessageRepo;
  plans: PlansRepo;
  workouts: WorkoutsRepo;
  meals: MealsRepo;
  foods: FoodsRepo;
  pdfs: PdfService;
  photos: { analyze(input: PhotoInput): Promise<PhotoAnalysis> };
  transcriber: Transcriber | null;
  timezone: string;
  logger: Logger;
  now?: () => Date;
};

const COMMAND = /^\/([a-z]+)(?:@\w+)?(?:\s|$)/i;

const CHATS = {
  trainer: {
    planType: "training",
    planName: "tu rutina",
    todayCommands: ["entreno", "workout"],
    today: "/entreno",
    greeting:
      "Aquí se entrena. Pídeme una rutina, cuéntame lo que has hecho o pregúntame por un ejercicio. Con /entreno te digo qué toca hoy y con /pdf te mando tu rutina.",
    noPlan: "Todavía no tienes una rutina activa. Pídemela y, cuando la confirmes, te mando el PDF.",
  },
  dietitian: {
    planType: "diet",
    planName: "tu dieta",
    todayCommands: ["hoy", "today"],
    today: "/hoy",
    greeting:
      "Hola. Por aquí hablamos de comer: cuéntame lo que comes o mándame una foto, y si quieres te preparo la dieta. Con /hoy ves lo que llevas y con /pdf te mando tu dieta.",
    noPlan: "Todavía no tienes una dieta activa. Pídemela y, cuando la confirmes, te mando el PDF.",
  },
} as const;

export const ELSEWHERE_REPLY = "Ese comando está en el chat principal: escríbelo allí.";
export const FORM_ELSEWHERE_REPLY = "Los archivos y el formulario del perfil van por el chat principal: envíamelo allí y yo también lo veré.";
export const MEAL_PHOTO_ELSEWHERE_REPLY = "De la comida no me encargo yo: manda esa foto al chat principal o a la nutricionista y te la apuntan.";
export const UNREVIEWED_ROUTINE_REPLY =
  "El fisioterapeuta no ha podido revisar la rutina y, con una lesión de por medio, no te la doy sin que la vea. Pídemela otra vez en un momento.";
const INCOMPLETE_PROFILE = "Antes de prepararte un plan necesito tu perfil: escribe /start en el chat principal y rellena el formulario. Lo demás ya puedes contármelo.";

/** The handler of a specialist's own chat: like the manager's, without what belongs to the main chat. */
export function createSpecialistHandler(deps: SpecialistCoachDeps): MessageHandler {
  const { chat, agent, settings, plans, logger } = deps;
  const own = CHATS[chat];
  const now = deps.now ?? (() => new Date());
  const plansPdfs = createPlanPdfs(deps);
  const errorText = (error: unknown) =>
    error instanceof UnreviewedRoutineError
      ? UNREVIEWED_ROUTINE_REPLY
      : userFacingError(error, `Mientras tanto funcionan aquí ${own.today} y /pdf, y los comandos del chat principal.`);
  const errorFields = (error: unknown) => ({
    chat,
    error: error instanceof Error ? error.name : typeof error,
    statusCode: (error as { statusCode?: number }).statusCode,
  });

  function remember(user: string, reply: string) {
    deps.messages.append([
      { role: "user", message: { role: "user", content: user } },
      { role: "assistant", message: { role: "assistant", content: reply } },
    ]);
  }

  async function agentTurn(text: string, prefix: string, options?: ChatOptions): Promise<OutgoingMessage> {
    const activeBefore = plans.getActive(own.planType)?.id;
    let reply: ChatReply;
    try {
      reply = await agent.runTurn(text, options);
    } catch (error) {
      deps.proposals.failed();
      logger.error("turn_failed", errorFields(error));
      // The plan the user had just confirmed is active even if the turn failed afterwards.
      const active = plans.getActive(own.planType)?.id;
      if (active === undefined || active === activeBefore) return { text: prefix + errorText(error) };
      const { documents, failed } = await plansPdfs([{ id: active }], "activation");
      return {
        text: `${prefix}${errorText(error)}\n\nEl plan que has confirmado sí está activo.${failed.length === 0 ? "" : " Pídeme su PDF más tarde con /pdf."}`,
        ...(documents.length === 0 ? {} : { documents }),
      };
    }
    const { documents, failed } = await plansPdfs(reply.activatedPlanIds.map((id) => ({ id })), "activation");
    return {
      text: prefix + reply.text + (failed.length === 0 ? "" : `\n\n${PDF_FAILED_NOTE}`),
      ...(documents.length === 0 ? {} : { documents }),
    };
  }

  /** /entreno or /hoy, without the model. */
  function today(): string {
    const at = now();
    const workout = todayWorkout({ plans, workouts: deps.workouts, timezone: deps.timezone, now: at, texts: chat === "trainer" ? TRAINER_TEXTS : DIETITIAN_TEXTS });
    return chat === "trainer"
      ? workout
      : `${todayMeals({ meals: deps.meals, plans, timezone: deps.timezone, now: at })}\n\nEntreno de hoy: ${workout}`;
  }

  async function planPdf(): Promise<OutgoingMessage> {
    const active = plans.getActive(own.planType);
    if (active === null) return { text: own.noPlan };
    const { documents, failed } = await plansPdfs([active], "command");
    return failed.length > 0
      ? { text: `No he podido preparar el PDF de ${own.planName}; inténtalo de nuevo en un rato.` }
      : { text: `Aquí tienes el PDF de ${own.planName} (versión ${active.version}).`, documents };
  }

  async function command(name: string, prefix: string): Promise<OutgoingMessage> {
    try {
      const known = name === "start" || name === "pdf" || (own.todayCommands as readonly string[]).includes(name);
      if (!known) return { text: prefix + ELSEWHERE_REPLY };
      const reply: OutgoingMessage =
        name === "pdf"
          ? await planPdf()
          : name === "start"
            ? { text: missingProfileFields(deps.profiles.get()).length === 0 ? own.greeting : `${own.greeting}\n\n${INCOMPLETE_PROFILE}` }
            : { text: today() };
      // In the history, so the agent knows what the user was shown.
      remember(`/${name}`, reply.text);
      logger.info("specialist_command", { chat, command: name });
      return { ...reply, text: prefix + reply.text };
    } catch (error) {
      logger.error("specialist_command_failed", { ...errorFields(error), command: name });
      return { text: prefix + errorText(error) };
    }
  }

  async function photoTurn(image: NonNullable<IncomingMessage["image"]>, caption: string, prefix: string): Promise<OutgoingMessage> {
    let analysis: PhotoAnalysis;
    try {
      analysis = await deps.photos.analyze({ image: image.data, mediaType: image.mediaType, caption });
    } catch (error) {
      logger.error("photo_failed", { ...errorFields(error), stage: "analysis" });
      return { text: prefix + errorText(error) };
    }
    if (analysis.kind === "other") return agentTurn(otherPhoto(analysis.description, caption), prefix);
    const shown = photoOf(analysis.kind === "meal" ? "una comida" : "una etiqueta nutricional", caption);
    if (chat === "trainer") {
      remember(shown, MEAL_PHOTO_ELSEWHERE_REPLY);
      return { text: prefix + MEAL_PHOTO_ELSEWHERE_REPLY };
    }
    if (analysis.kind === "meal") return agentTurn(mealRequest(analysis, caption), prefix, { stored: shown });
    const text = saveLabel(deps.foods, analysis.label);
    remember(shown, text);
    logger.info("photo_label_saved", { chat });
    return { text: prefix + text };
  }

  async function voiceTurn(audio: Uint8Array, caption: string, prefix: string): Promise<OutgoingMessage> {
    if (deps.transcriber === null) return { text: prefix + AUDIO_OFF_REPLY };
    let said: string | null;
    try {
      said = await deps.transcriber.transcribe(audio);
    } catch (error) {
      logger.error("audio_failed", errorFields(error));
      return { text: prefix + (spendLimitOf(error) === null ? AUDIO_FAILED_REPLY : errorText(error)) };
    }
    if (said === null) return { text: prefix + AUDIO_UNHEARD_REPLY };
    return agentTurn(`[Nota de voz] ${said}${caption === "" ? "" : `\n${caption}`}`, `${prefix}🎤 «${said}»\n\n`);
  }

  async function answer(msg: IncomingMessage): Promise<OutgoingMessage> {
    const text = msg.text.trim();
    // The health notice goes with the first message of any kind of each chat.
    const noticeShown = `disclaimer_shown_${chat}`;
    let prefix = "";
    if (settings.get(noticeShown) === null) {
      settings.set(noticeShown, now().toISOString());
      prefix = `${START_DISCLAIMER}\n\n`;
    }
    if (msg.attachment !== undefined || isProfileTemplate(text)) return { text: prefix + FORM_ELSEWHERE_REPLY };
    if (msg.image !== undefined) return photoTurn(msg.image, text.slice(0, 500), prefix);
    if (msg.audio !== undefined) return voiceTurn(msg.audio.data, text, prefix);
    const name = COMMAND.exec(text)?.[1]?.toLowerCase();
    return name === undefined ? agentTurn(msg.text, prefix) : command(name, prefix);
  }

  return (msg) =>
    deps.queue.run(async () => {
      deps.spend.beginTurn();
      deps.proposals.begin(chat, msg.receivedAt);
      const reply = await answer(msg);
      const onDelivered = deps.proposals.seal();
      return onDelivered === undefined ? reply : { ...reply, onDelivered };
    });
}
