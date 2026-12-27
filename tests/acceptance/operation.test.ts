// Phase 8 acceptance (SPEC «Fases de implementación»): a copy made by the bot is restored with
// deploy/restore.sh in a clean installation, and the daily limit cuts the calls of the whole team.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { createBackup } from "../../src/backup/backup.ts";
import { createDietitian } from "../../src/agents/dietitian/agent.ts";
import { dietFixture } from "../../src/agents/dietitian/tests/fixtures.ts";
import { createAgent } from "../../src/agents/manager/agent.ts";
import { createSpend } from "../../src/agents/shared/spend.ts";
import { createCoachHandler } from "../../src/coach.ts";
import { exportData } from "../../src/export.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { UsageRepo } from "../../src/storage/repos/usage-repo.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";
import { idleTrainingChannel, idleTrainingTeam } from "../helpers/team.ts";

const USER_ID = 111111111;
const script = fileURLToPath(new URL("../../deploy/restore.sh", import.meta.url));

describe("restoring a copy", () => {
  let copy: string;
  let app: string;
  let original: string;
  const now = new Date("2026-01-15T12:00:00Z");
  const restore = (...args: string[]) => spawnSync("bash", [script, "--sin-arrancar", ...args], { env: { PATH: process.env.PATH, APP_DIR: app }, encoding: "utf8" });

  beforeEach(async () => {
    const root = mkdtempSync(join(tmpdir(), "fitness-restore-"));
    for (const folder of ["config", "copias"]) mkdirSync(join(root, folder));
    writeFileSync(join(root, "config/criteria.json"), "criterios");
    const db = openDatabase(join(root, "coach.sqlite"));
    new ProfileRepo(db, USER_ID).save({ goal: "Ganar fuerza", weightKg: 61 });
    idleTrainingTeam(db, USER_ID).reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false }, now);
    await createBackup({ db, dir: join(root, "copias"), configDir: join(root, "config") }, "2026-01-15");
    original = exportData(db, USER_ID, now);
    copy = join(root, "copias/2026-01-15");
    // A clean installation: what git clone leaves.
    app = join(root, "nueva");
    for (const folder of ["", "config", "knowledge"]) mkdirSync(join(app, folder));
    writeFileSync(join(app, "docker-compose.yml"), "");
    db.close();
  });

  it("brings back every table and the author's files in a clean installation", () => {
    const result = restore(copy);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const db = openDatabase(join(app, "data/coach.sqlite"));
    expect(exportData(db, USER_ID, now)).toBe(original);
    expect(JSON.parse(original).tables.reminders).toHaveLength(1);
    expect(readFileSync(join(app, "config/criteria.json"), "utf8")).toBe("criterios");
    db.close();
  });

  it("sets aside what there was, with its WAL, instead of deleting it", () => {
    mkdirSync(join(app, "data"));
    for (const name of ["coach.sqlite", "coach.sqlite-wal"]) writeFileSync(join(app, "data", name), "anterior");
    writeFileSync(join(app, "config/criteria.json"), "anteriores");
    expect(restore(copy).status).toBe(0);
    const aside = readdirSync(join(app, "data")).find((name) => name.startsWith("antes-de-restaurar-"))!;
    expect(readdirSync(join(app, "data", aside)).sort()).toEqual(["coach.sqlite", "coach.sqlite-wal", "config"]);
    expect(readFileSync(join(app, "data", aside, "config/criteria.json"), "utf8")).toBe("anteriores");
    expect(existsSync(join(app, "data/coach.sqlite-wal"))).toBe(false);
  });

  it("leaves alone the criteria that come with the code, even with a copy from when they were not in git", () => {
    mkdirSync(join(copy, "knowledge"));
    writeFileSync(join(copy, "knowledge/criterios-nutricion.md"), "de la copia");
    writeFileSync(join(app, "knowledge/criterios-nutricion.md"), "del repositorio");
    expect(restore(copy).status).toBe(0);
    expect(readFileSync(join(app, "knowledge/criterios-nutricion.md"), "utf8")).toBe("del repositorio");
  });

  it("refuses what is not a copy, without touching anything", () => {
    const broken = join(app, "rota");
    for (const folder of ["", "config", "knowledge"]) mkdirSync(join(broken, folder));
    writeFileSync(join(broken, "coach.sqlite"), "basura");
    // The right header, but cut short.
    const cut = join(app, "cortada");
    for (const folder of ["", "config", "knowledge"]) mkdirSync(join(cut, folder));
    writeFileSync(join(cut, "coach.sqlite"), readFileSync(join(copy, "coach.sqlite")).subarray(0, 50_000));
    for (const args of [[], [join(app, "no-existe")], [app], [broken], [cut]]) {
      const result = restore(...args);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/copia/);
    }
    expect(existsSync(join(app, "data"))).toBe(false);
  });
});

describe("daily limit", () => {
  it("cuts the whole team in the middle of a turn, says why, and what the code answers still works", async () => {
    const db = openDatabase(":memory:");
    const now = () => new Date("2026-01-15T12:00:00Z");
    const { deps } = dietFixture();
    const { logger } = deps;
    const usage = new UsageRepo(db, USER_ID);
    const spend = createSpend({ usage, dailyCallLimit: 3, maxTurnTokens: 1_000_000, timezone: "Europe/Madrid", now, logger });
    const profiles = new ProfileRepo(db, USER_ID);
    profiles.save(deps.profiles.get()!);
    const channel = idleTrainingChannel(db, USER_ID);
    channel.settings.set("disclaimer_shown", "x");
    const managerModel = scriptedModel([toolCallResult("ask_dietitian", { request: "¿Qué ceno?" }), textResult("no debería llegar")]);
    const dietitianModel = scriptedModel([toolCallResult("get_active_plan", {}), textResult("Una tortilla."), textResult("no")]);
    const goals = new GoalsRepo(db, USER_ID);
    const goalPhases = new GoalPhasesRepo(db, USER_ID);
    const dietitian = createDietitian({
      ...deps, now, profiles, plans: channel.plans, meals: channel.meals, model: spend.meter("dietitian", dietitianModel),
      knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 6,
    });
    const agent = createAgent({
      ...idleTrainingTeam(db, USER_ID), model: spend.meter("manager", managerModel), profiles, goals, goalPhases,
      messages: channel.messages, plans: channel.plans, dietitian, criteria: TEST_CRITERIA,
      knowledge: { persona: "P", prompt: "M", criteria: null }, logger, maxSteps: 8, historyMaxMessages: 30, timezone: "Europe/Madrid", now,
    });
    const handler = createCoachHandler({ ...channel, agent, profiles, formUrl: null, spend, exportData: () => exportData(db, USER_ID, now()), now, logger });
    const say = async (text: string) => ((await handler({ userId: USER_ID, chatId: 1, text, receivedAt: now() })) as { text: string }).text;

    expect(await say("¿Qué ceno?")).toMatch(/tope de 3 llamadas/);
    expect(managerModel.doGenerateCalls.length + dietitianModel.doGenerateCalls.length).toBe(3);
    expect(await say("¿Y ahora?")).toMatch(/tope de 3 llamadas/);
    expect(usage.ofDay("2026-01-15").reduce((sum, { calls }) => sum + calls, 0)).toBe(3);
    expect(await say("/hoy")).not.toMatch(/tope/);
    expect(await say("/gasto")).toMatch(/3 de 3 llamadas/);
  });
});
