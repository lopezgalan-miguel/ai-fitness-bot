import type { MockLanguageModelV4 } from "ai/test";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { specialistChatDeps } from "../../../../tests/helpers/specialist-chat.ts";
import type { RoutineConcern } from "../../../domain/training.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { ProposalsRepo } from "../../../storage/repos/proposals-repo.ts";
import { PROFESSIONAL_ADVICE } from "../../physio/agent.ts";
import { loadTrainerKnowledge } from "../agent.ts";
import { createTrainerChat, UNREVIEWED_ROUTINE_REPLY } from "../chat.ts";
import { routine, trainerFixture, USER_ID } from "./fixtures.ts";

const SETUP = { goal: "strength", availableEquipment: ["gym"] };
const save = (plan = routine()) => toolCallResult("save_plan", { plan, reason: "Primera rutina", ...SETUP });
const SHOULDER = { zone: "Hombro", description: "Molestia", diagnosed: false, restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: [] } };

function setup(model: MockLanguageModelV4, options: Parameters<typeof trainerFixture>[0] = {}) {
  const { db, deps: tools } = trainerFixture(options);
  let clock = tools.now();
  const now = () => clock;
  const chat = specialistChatDeps("trainer", db, USER_ID, { model, logger: tools.logger, now });
  const deps = { ...tools, ...chat };
  const agent = createTrainerChat(deps);
  /** A message of the user, delivered or not, five minutes after the last one. */
  const say = async (text: string) => {
    clock = new Date(clock.getTime() + 300_000);
    deps.proposals.begin("trainer", clock);
    const reply = await agent.runTurn(text);
    deps.proposals.seal()?.();
    return reply;
  };
  return { db, deps, say };
}
const toolsOf = (model: MockLanguageModelV4) => (model.doGenerateCalls[0]?.tools ?? []).map((t) => t.name);

describe("the trainer's chat", () => {
  it("has its own tools and only what the spec shares, never the manager's nor the dietitian's", async () => {
    const model = scriptedModel([textResult("Hola.")]);
    await setup(model).say("hola");
    const names = toolsOf(model);
    for (const name of ["save_plan", "log_workout", "log_activity", "activate_plan", "ask_physio", "confirm_injury_restrictions", "update_profile", "mark_day", "pause_body_report", "accept_generic_plan"]) {
      expect(names).toContain(name);
    }
    for (const name of ["ask_dietitian", "ask_trainer", "confirm_meal", "delete_meal", "log_meal", "save_goal_phases", "create_reminder", "send_email", "save_body_measurements"]) {
      expect(names).not.toContain(name);
    }
    const schemas = JSON.stringify(model.doGenerateCalls[0]?.tools);
    expect(schemas).not.toContain("mealsClosed");
  });

  it("creates a routine and activates it with a later yes", async () => {
    const model = scriptedModel([
      save(),
      toolCallResult("activate_plan", { planId: 1 }),
      textResult("Tres días. ¿La activo?"),
      toolCallResult("activate_plan", { planId: 1 }),
      textResult("Activa."),
    ]);
    const { deps, say } = setup(model);
    expect(await say("Hazme una rutina")).toEqual({ text: "Tres días. ¿La activo?", activatedPlanIds: [] });
    expect(deps.plans.getActive("training")).toBeNull();
    expect(await say("sí")).toEqual({ text: "Activa.", activatedPlanIds: [1] });
    expect(JSON.stringify(model.doGenerateCalls[3]?.prompt)).toContain("Hazme una rutina");
  });

  it("never activates a diet", async () => {
    const { db, deps, say } = setup(scriptedModel([toolCallResult("activate_plan", { planId: 1, named: true }), textResult("Eso no me toca.")]));
    // Without criteria no diet is retired for its values: only the tool stands in the way.
    deps.criteria = null;
    const { id } = deps.plans.saveDraft("diet", {}, "Dieta", deps.now());
    // Seen in this very chat: only its type stands in the way.
    new ProposalsRepo(db, USER_ID).markShown([{ kind: "plan", id, changedAt: deps.plans.get(id)!.createdAt }], "trainer", deps.now());
    expect((await say("activa la dieta")).activatedPlanIds).toEqual([]);
    expect(deps.plans.get(1)?.status).toBe("draft");
  });

  it("a generic routine needs the user to have accepted it", async () => {
    const { deps, say } = setup(scriptedModel([save(), textResult("Falta el objetivo."), toolCallResult("accept_generic_plan", {}), save(), textResult("Genérica.")]), { smartGoal: false });
    await say("rutina");
    expect(deps.plans.getLatestDraft("training")).toBeNull();
    await say("vale, genérica");
    expect(deps.plans.getLatestDraft("training")?.content).toMatchObject({ generic: true });
  });

  it("sees what was said in the main chat, and the active diet", async () => {
    const model = scriptedModel([textResult("Hola.")]);
    const { db, say } = setup(model);
    new MessageRepo(db, USER_ID).append([{ role: "user", message: { role: "user", content: "el jueves no puedo entrenar" } }]);
    await say("hola");
    expect(systemPromptOf(model, 0)).toContain("el jueves no puedo entrenar");
    expect(systemPromptOf(model, 0)).toContain("Sin dieta activa.");
  });

  it("an injury reaches the physio, and the reply always sends to a professional", async () => {
    const { say } = setup(scriptedModel([toolCallResult("ask_physio", { request: "Le duele el hombro" }), textResult("Para. ¿Confirmas las restricciones?")]));
    expect((await say("me duele el hombro")).text).toContain(PROFESSIONAL_ADVICE);
  });

  describe("with an active injury", () => {
    const concern: RoutineConcern = { day: "Torso", exercise: "Press banca", reason: "carga el hombro" };
    const injured = (model: MockLanguageModelV4, concerns: RoutineConcern[][] | Error) => {
      const env = setup(model);
      env.deps.injuries.record(SHOULDER, env.deps.now());
      env.deps.physio.review = async () => {
        if (concerns instanceof Error) throw concerns;
        return { concerns: concerns.shift() ?? [], tokens: { input: 0, output: 0 } };
      };
      // The deps are read when the chat is created.
      const agent = createTrainerChat(env.deps);
      return { ...env, run: (text: string) => agent.runTurn(text) };
    };

    it("the user only reads the answer after the corrections, and so does the history", async () => {
      const model = scriptedModel([save(), textResult("Versión con press banca."), save(), textResult("Versión corregida. ¿La activo?")]);
      const { deps, run } = injured(model, [[concern], []]);
      const { text } = await run("Hazme una rutina");
      expect(text).toContain("Versión corregida.");
      expect(text).not.toContain("Versión con press banca.");
      expect(JSON.stringify(model.doGenerateCalls[2]?.prompt)).toContain("El fisioterapeuta ha revisado");
      const kept = deps.messages.unsummarized().map((m) => m.message.content);
      expect(kept).toEqual(["Hazme una rutina", text]);
      expect(deps.plans.get(1)?.status).toBe("archived");
      expect(deps.plans.getLatestDraft("training")?.id).toBe(2);
    });

    it("the concerns that are left go in the reply, written by code", async () => {
      const { run } = injured(scriptedModel([save(), textResult("Rutina."), textResult("La dejo igual.")]), [[concern]]);
      const { text } = await run("Hazme una rutina");
      expect(text).toContain("Con cuidado, según el fisioterapeuta:\n- Torso: Press banca.");
      expect(text).toContain("carga el hombro");
    });

    it("without a review there is no routine", async () => {
      const { deps, run } = injured(scriptedModel([save(), textResult("Rutina con press banca.")]), new Error("sin respuesta"));
      const { text } = await run("Hazme una rutina");
      expect(text).toContain(UNREVIEWED_ROUTINE_REPLY);
      expect(text).toContain(PROFESSIONAL_ADVICE);
      expect(text).not.toContain("está guardado");
      expect(deps.plans.getLatestDraft("training")).toBeNull();
      expect(deps.messages.unsummarized().map((m) => m.message.content)).toEqual(["Hazme una rutina", text]);
    });

    it("a failed review does not take the workout told in the same message", async () => {
      const { deps, run } = injured(
        scriptedModel([toolCallResult("log_activity", { type: "Judo", durationMin: 60, intensity: "high" }), save(), textResult("Apuntado, y la rutina.")]),
        new Error("sin respuesta"),
      );
      expect((await run("una hora de judo, y hazme una rutina")).text).toContain("está guardado");
      expect(deps.workouts.activities({ fromDate: "2026-01-01" })).toHaveLength(1);
    });

    it("knows that the active routine clashes with it", async () => {
      const model = scriptedModel([textResult("Hola.")]);
      const { deps, run } = injured(model, []);
      deps.plans.activate(deps.plans.saveDraft("training", { plan: routine(), phase: "Fuerza", generic: false, weeklySets: {}, lowVolume: [] }, "Rutina", deps.now()).id);
      deps.injuries.record({ ...SHOULDER, restrictions: { avoidPatterns: ["horizontal_push"], avoidMuscleGroups: [] } }, deps.now());
      await run("hola");
      expect(systemPromptOf(model, 0)).toMatch(/La rutina activa choca[^]*Press banca/);
    });

    it("an injury told in the same message is reviewed too", async () => {
      const model = scriptedModel([toolCallResult("ask_physio", { request: "hombro" }), save(), textResult("Rutina.")]);
      const env = setup(model);
      let reviews = 0;
      env.deps.physio.ask = async () => ({ reply: "Registrada.", injuryIds: [env.deps.injuries.record(SHOULDER, env.deps.now())] });
      env.deps.physio.review = async () => ((reviews += 1), { concerns: [], tokens: { input: 0, output: 0 } });
      await createTrainerChat(env.deps).runTurn("Me duele el hombro, hazme una rutina");
      expect(reviews).toBe(1);
    });
  });

  it("a diet out of the healthy ranges is retired here too", async () => {
    const { deps, say } = setup(scriptedModel([textResult("Hola.")]));
    deps.plans.activate(deps.plans.saveDraft("diet", {}, "Antigua", deps.now()).id);
    await say("hola");
    expect(deps.plans.getActive("diet")).toBeNull();
  });

  it("a failed turn leaves no draft, no log and no message", async () => {
    const model = scriptedModel([save(), toolCallResult("log_activity", { type: "Judo", durationMin: 60, intensity: "high" })]);
    const { deps, say } = setup(model);
    await expect(say("rutina y judo")).rejects.toThrow();
    expect(deps.plans.getLatestDraft("training")).toBeNull();
    expect(deps.workouts.activities({ fromDate: "2026-01-01" })).toEqual([]);
    expect(deps.messages.unsummarized()).toEqual([]);
  });

  it("only its chat loads the voice; both modes say who it is talking to", () => {
    const dir = fileURLToPath(new URL("../../../../knowledge", import.meta.url));
    const chat = loadTrainerKnowledge(dir, "chat");
    const request = loadTrainerKnowledge(dir);
    expect(chat.role).toContain("# Tu voz");
    expect(request.role).not.toContain("# Tu voz");
    expect(chat.prompt).toContain("Este es tu propio chat");
    expect(request.prompt).toContain("Te escribe el manager");
    expect(request.prompt).not.toContain("Este es tu propio chat");
    // What only holds with the manager in between.
    expect(chat.prompt).not.toMatch(/Tú no activas|tú no lo activas|no le llamas/);
    expect(request.prompt).toContain("Tú no activas la rutina");
  });
});
