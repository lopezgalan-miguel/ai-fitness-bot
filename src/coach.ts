import type { Agent } from "./agents/manager/agent.ts";
import { userFacingError } from "./agents/shared/errors.ts";
import { formatReply } from "./agents/shared/speakers.ts";
import type { IncomingMessage, MessageHandler, OutgoingDocument, OutgoingMessage } from "./channels/channel.ts";
import {
  isProfileTemplate,
  parseProfileFormData,
  parseProfileTemplate,
  renderProfileTemplate,
  type FormResult,
} from "./domain/profile-form.ts";
import { mergeProfile, missingProfileFields } from "./domain/profile.ts";
import type { Logger } from "./logger.ts";
import { SerialQueue } from "./queue.ts";
import type { ProfileRepo } from "./storage/repos/profile-repo.ts";
import type { SettingsRepo } from "./storage/repos/settings-repo.ts";
import type { MessageRepo } from "./storage/repos/message-repo.ts";
import type { PlansRepo } from "./storage/repos/plans-repo.ts";
import type { WorkoutsRepo } from "./storage/repos/workouts-repo.ts";
import { todayWorkout } from "./agents/trainer/today.ts";
import type { PdfService } from "./pdf/service.ts";
import type { DocumentTrigger } from "./storage/repos/documents-repo.ts";
import type { PlanType, StoredPlan } from "./storage/repos/plans-repo.ts";

/** Short version of the README notice, shown with the first message on an installation. */
export const START_DISCLAIMER =
  "Aviso: soy un proyecto personal configurado por y para mi autor, dietista y entrenador. " +
  "No soy un producto sanitario ni sustituyo a un profesional, y mis estimaciones de calorías " +
  "y macros son aproximadas. Consulta a un profesional antes de cambiar tu dieta o tu " +
  "entrenamiento, sobre todo si tienes una patología, tomas medicación, estás embarazada o eres " +
  "menor de edad.";

export const FORM_BUTTON = "📝 Rellenar mi perfil";
export const FILE_BUTTON = "No se abre el formulario";
const FILE_ONLY_BUTTON = "📄 Recibir el formulario";
/** What the manager reads, as the user's message, once the form is saved: one turn to move on. */
export const FORM_RECEIVED = "[He enviado el formulario del perfil y ya está guardado.]";
/** The injuries of the form are not stored in the profile: the manager gets them to send to the physio. */
const formReceived = (injuries: string | undefined) =>
  injuries === undefined ? FORM_RECEIVED : `${FORM_RECEIVED}\n[Lesiones o molestias que cuento en el formulario: ${injuries}]`;

const DISCLAIMER_SETTING = "disclaimer_shown";
const KEYBOARD_SETTING = "profile_keyboard_shown";
const START_COMMAND = /^\/start(@\w+)?(\s|$)/;
const WORKOUT_COMMAND = /^\/entreno(@\w+)?(\s|$)/;
const PDF_COMMAND = /^\/pdf(@\w+)?(\s|$)/;

/** After the reply of a turn that activated a plan whose PDF could not be prepared. */
export const PDF_FAILED_NOTE =
  "No he podido preparar el PDF del plan, pero el plan sí está activo. Pídemelo más tarde con /pdf.";
export const NO_ACTIVE_PLANS_REPLY =
  "Todavía no tienes una dieta ni una rutina activas. Cuando confirmes una, te envío su PDF; también puedes pedírmelo con /pdf.";
const PLAN_NAME: Record<PlanType, string> = { diet: "tu dieta", training: "tu rutina" };

export type CoachDeps = {
  agent: Agent;
  settings: SettingsRepo;
  profiles: ProfileRepo;
  /** HTTPS page of the profile form (Telegram Mini App); without it only the .txt is offered. */
  formUrl: string | null;
  /** /entreno: today's session of the active routine, by code, stored in the history for the manager. */
  messages: MessageRepo;
  plans: PlansRepo;
  workouts: WorkoutsRepo;
  /** The PDF of a plan, by code: sent when a turn activates a plan and with /pdf. */
  pdfs: PdfService;
  timezone: string;
  now?: () => Date;
  logger: Logger;
};

/**
 * The channel's message handler: one turn at a time, notice on the first /start, short error
 * replies. The profile form is handled by code: the model only takes the turn after it is saved.
 */
export function createCoachHandler(deps: CoachDeps): MessageHandler {
  const { agent, settings, profiles, formUrl, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const queue = new SerialQueue();
  const profileComplete = () => missingProfileFields(profiles.get()).length === 0;

  const formKeyboard = (): OutgoingMessage["keyboard"] => {
    settings.set(KEYBOARD_SETTING, new Date().toISOString());
    return {
      buttons: formUrl === null ? [{ text: FILE_ONLY_BUTTON }] : [{ text: FORM_BUTTON, webAppUrl: formUrl }, { text: FILE_BUTTON }],
    };
  };
  /** Removes the buttons once the profile is complete, if they were shown. */
  const keyboardAfterTurn = (force: boolean): Pick<OutgoingMessage, "keyboard"> => {
    if (!profileComplete() || (!force && settings.get(KEYBOARD_SETTING) === null)) return {};
    settings.delete(KEYBOARD_SETTING);
    return { keyboard: "remove" };
  };

  /** The PDFs of some plans, and the plans whose PDF failed: logged, never fatal to the reply. */
  async function plansPdfs<P extends { id: number }>(plans: P[], trigger: DocumentTrigger) {
    const documents: OutgoingDocument[] = [];
    const failed: P[] = [];
    for (const plan of plans) {
      try {
        const file = await deps.pdfs.forPlan(plan.id, trigger);
        documents.push({ name: file.name, content: file.content });
      } catch (error) {
        logger.error("pdf_failed", {
          trigger,
          planId: plan.id,
          error: error instanceof Error ? error.name : typeof error,
          detail: error instanceof Error ? error.message : undefined,
        });
        failed.push(plan);
      }
    }
    return { documents, failed };
  }

  async function managerTurn(text: string, prefix: string, force = false, onError?: string): Promise<OutgoingMessage> {
    let reply: Awaited<ReturnType<Agent["runTurn"]>>;
    try {
      reply = await agent.runTurn(text);
    } catch (error) {
      logger.error("turn_failed", {
        error: error instanceof Error ? error.name : typeof error,
        statusCode: (error as { statusCode?: number }).statusCode,
      });
      if (onError !== undefined) return { text: prefix + onError, ...keyboardAfterTurn(force) };
      return { text: prefix + userFacingError(error) };
    }
    // A plan activated in the turn: its PDF goes with the reply. If it fails, the plan stays active.
    const { documents, failed } = await plansPdfs((reply.activatedPlanIds ?? []).map((id) => ({ id })), "activation");
    const note = failed.length === 0 ? "" : `\n\n${PDF_FAILED_NOTE}`;
    return {
      text: prefix + formatReply(reply.speaker, reply.text) + note,
      ...(documents.length === 0 ? {} : { documents }),
      ...keyboardAfterTurn(force),
    };
  }

  /** /pdf without the model: the PDFs of the active diet and routine, stored in the history for the manager. */
  async function activePdfs(prefix: string): Promise<OutgoingMessage> {
    let active: StoredPlan[];
    try {
      active = deps.pdfs.activePlans();
    } catch (error) {
      logger.error("pdf_command_failed", { error: error instanceof Error ? error.name : typeof error });
      return { text: prefix + userFacingError(error) };
    }
    const { documents, failed } = await plansPdfs(active, "command");
    const named = (plans: StoredPlan[]) => plans.map((p) => `${PLAN_NAME[p.type]} (versión ${p.version})`);
    const sent = named(active.filter((p) => !failed.some((f) => f.id === p.id)));
    const lines: string[] = [];
    if (active.length === 0) lines.push(NO_ACTIVE_PLANS_REPLY);
    if (sent.length === 1) lines.push(`Aquí tienes el PDF de ${sent[0]}.`);
    if (sent.length > 1) lines.push(`Aquí tienes los PDF de ${sent.slice(0, -1).join(", de ")} y de ${sent.at(-1)}.`);
    for (const plan of failed) {
      lines.push(`No he podido preparar el PDF de ${PLAN_NAME[plan.type]}; inténtalo de nuevo en un rato.`);
    }
    const text = lines.join("\n\n");
    deps.messages.append([
      { role: "user", message: { role: "user", content: "/pdf" } },
      { role: "assistant", message: { role: "assistant", content: text } },
    ]);
    logger.info("pdf_command", { sent: documents.length, failed: failed.length });
    return {
      text: prefix + formatReply("manager", text),
      ...(documents.length === 0 ? {} : { documents }),
      ...keyboardAfterTurn(false),
    };
  }

  /** /entreno without the model: the session that comes today, with the trainer's label. */
  function workoutToday(prefix: string): OutgoingMessage {
    try {
      const text = todayWorkout({ plans: deps.plans, workouts: deps.workouts, timezone: deps.timezone, now: now() });
      // In the history, so the manager knows what the user was shown.
      deps.messages.append([
        { role: "user", message: { role: "user", content: "/entreno" } },
        { role: "assistant", message: { role: "assistant", content: text } },
      ]);
      logger.info("workout_today_shown", {});
      return { text: prefix + formatReply("trainer", text), ...keyboardAfterTurn(false) };
    } catch (error) {
      logger.error("workout_today_failed", { error: error instanceof Error ? error.name : typeof error });
      return { text: prefix + userFacingError(error) };
    }
  }

  function readForm(msg: IncomingMessage): { source: string; result: FormResult } | "not_a_form" | null {
    const { attachment } = msg;
    if (attachment?.kind === "form") return { source: "form", result: parseProfileFormData(attachment.data) };
    if (attachment?.kind === "file") {
      return isProfileTemplate(attachment.content)
        ? { source: "file", result: parseProfileTemplate(attachment.content, profiles.get() ?? {}) }
        : "not_a_form";
    }
    if (isProfileTemplate(msg.text)) return { source: "text", result: parseProfileTemplate(msg.text, profiles.get() ?? {}) };
    return null;
  }

  async function saveForm(source: string, { patch, errors, injuries }: FormResult): Promise<OutgoingMessage> {
    const fields = Object.keys(patch);
    logger.info("profile_form_received", { source, fields, errors: errors.length, injuries: injuries !== undefined });
    const problems = errors.length === 0 ? "" : `No he podido leer:\n${errors.map((e) => `- ${e}`).join("\n")}\n\n`;
    if (fields.length === 0 && injuries === undefined) {
      return { text: errors.length === 0 ? "El formulario no trae cambios: tu perfil sigue igual." : problems.trimEnd() };
    }
    if (fields.length > 0) profiles.save(mergeProfile(profiles.get(), patch));
    // If the summary fails, the user must still know the form arrived, or they send it again.
    const saved =
      "He guardado tu perfil. No he podido preparar el resumen ahora mismo; no hace falta que lo reenvíes: " +
      "escríbeme en un rato y seguimos.";
    return managerTurn(formReceived(injuries), problems, true, saved);
  }

  return (msg) =>
    queue.run(async () => {
      const form = readForm(msg);
      if (form === "not_a_form") return { text: "Ese archivo no es el formulario del perfil." };
      if (form !== null) return saveForm(form.source, form.result);

      const text = msg.text.trim();
      // FORM_BUTTON arrives as text from a client without Mini Apps: the .txt is the way out.
      if (text === FILE_BUTTON || text === FILE_ONLY_BUTTON || text === FORM_BUTTON) {
        return {
          text:
            "Te envío el formulario como archivo. Ábrelo, completa cada línea y envíamelo aquí adjunto. " +
            "Si no puedes editarlo, copia el texto, rellénalo y pégalo en un mensaje.",
          documents: [{ name: "perfil.txt", content: renderProfileTemplate(profiles.get()) }],
        };
      }

      // The health notice goes with the first message of any kind, before anything else.
      let prefix = "";
      if (settings.get(DISCLAIMER_SETTING) === null) {
        settings.set(DISCLAIMER_SETTING, new Date().toISOString());
        prefix = `${START_DISCLAIMER}\n\n`;
      }
      // With the profile incomplete, the first message (or /start) gets the form, not the model.
      const firstContact = settings.get(KEYBOARD_SETTING) === null;
      if ((START_COMMAND.test(text) || firstContact) && !profileComplete()) {
        const how =
          formUrl === null
            ? `pulsa «${FILE_ONLY_BUTTON}», aquí abajo, y te lo envío como archivo para que lo rellenes.`
            : `pulsa «${FORM_BUTTON}», aquí abajo, y completa el formulario: son un par de minutos. ` +
              `Si no se abre, pulsa «${FILE_BUTTON}» y te lo envío como archivo.`;
        return { text: `${prefix}Hola. Para preparar tu plan necesito conocerte: ${how}`, keyboard: formKeyboard() };
      }
      if (WORKOUT_COMMAND.test(text)) return workoutToday(prefix);
      if (PDF_COMMAND.test(text)) return activePdfs(prefix);
      return managerTurn(msg.text, prefix);
    });
}
