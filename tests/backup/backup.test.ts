import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createBackup, hasBackup } from "../../src/backup/backup.ts";
import { createNightly, type NightlyDeps } from "../../src/backup/nightly.ts";
import { createLogger } from "../../src/logger.ts";
import { SerialQueue } from "../../src/queue.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { UsageRepo } from "../../src/storage/repos/usage-repo.ts";

const USER_ID = 111111111;
let root: string;
let dir: string;
let db: ReturnType<typeof openDatabase>;
let sent: string[];
let lines: string[];
let clock: Date;
let deps: NightlyDeps;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fitness-backup-"));
  dir = join(root, "copias");
  for (const folder of ["copias", "config", "knowledge"]) mkdirSync(join(root, folder));
  writeFileSync(join(root, "config/criteria.json"), "{}");
  writeFileSync(join(root, "config/criteria.example.json"), "{}");
  writeFileSync(join(root, "knowledge/criterios-nutricion.md"), "propio");
  writeFileSync(join(root, "knowledge/criterios-nutricion.example.md"), "plantilla");
  writeFileSync(join(root, "knowledge/persona.md"), "en git");
  db = openDatabase(join(root, "coach.sqlite"));
  new ProfileRepo(db, USER_ID).save({ goal: "Ganar fuerza" });
  sent = [];
  lines = [];
  clock = new Date("2026-01-15T03:00:30Z");
  deps = {
    backup: (date) => createBackup({ db, dir, configDir: join(root, "config"), knowledgeDir: join(root, "knowledge") }, date),
    hasBackup: (date) => hasBackup(dir, date),
    usage: new UsageRepo(db, USER_ID), settings: new SettingsRepo(db, USER_ID), queue: new SerialQueue(),
    send: async ({ text }) => void sent.push(text), timezone: "Europe/Madrid", now: () => clock,
    logger: createLogger("info", (line) => lines.push(line)),
  };
});
const tickAt = async (iso: string, nightly = createNightly(deps)) => {
  clock = new Date(iso);
  await nightly.tick();
  return nightly;
};

describe("createBackup", () => {
  const backup = (date: string) => deps.backup(date);

  it("copies the database, in one readable file, and the author's files that are not in git", async () => {
    await backup("2026-01-15");
    const copy = join(dir, "2026-01-15");
    expect(readdirSync(copy).sort()).toEqual(["coach.sqlite", "config", "knowledge"]);
    expect(readdirSync(join(copy, "config"))).toEqual(["criteria.json"]);
    expect(readdirSync(join(copy, "knowledge"))).toEqual(["criterios-nutricion.md"]);
    expect(statSync(copy).mode & 0o777).toBe(0o700);
    expect(statSync(join(copy, "coach.sqlite")).mode & 0o777).toBe(0o600);
    expect(new ProfileRepo(openDatabase(join(copy, "coach.sqlite")), USER_ID).get()).toEqual({ goal: "Ganar fuerza" });
  });

  it("keeps the last 14 and touches nothing else in the folder", async () => {
    writeFileSync(join(dir, ".gitkeep"), "");
    mkdirSync(join(dir, "mía"));
    for (let day = 1; day <= 16; day += 1) await backup(`2026-01-${String(day).padStart(2, "0")}`);
    const names = readdirSync(dir).sort();
    expect(names).toHaveLength(16);
    expect(names).toEqual(expect.arrayContaining([".gitkeep", "mía", "2026-01-03", "2026-01-16"]));
    expect(names).not.toContain("2026-01-02");
  });

  it("leaves nothing that looks like a copy when it fails, and clears what a cut one left", async () => {
    mkdirSync(join(dir, ".a-medias"));
    writeFileSync(join(dir, ".a-medias", "resto"), "");
    const broken = createBackup({ db, dir, configDir: join(root, "no-existe"), knowledgeDir: root }, "2026-01-15");
    await expect(broken).rejects.toThrow();
    expect(readdirSync(dir).filter((n) => !n.startsWith("."))).toEqual([]);
    await backup("2026-01-15");
    expect(readdirSync(dir)).toEqual(["2026-01-15"]);
  });
});

describe("nightly", () => {
  it("makes one copy a day at four in Madrid", async () => {
    await tickAt("2026-01-14T10:00:00Z");
    expect(readdirSync(dir)).toEqual(["2026-01-14"]);
    await tickAt("2026-01-15T02:59:00Z");
    expect(readdirSync(dir)).toEqual(["2026-01-14"]);
    await tickAt("2026-01-15T03:00:10Z");
    const { mtimeMs } = statSync(join(dir, "2026-01-15"));
    await tickAt("2026-01-15T03:01:10Z");
    expect(statSync(join(dir, "2026-01-15")).mtimeMs).toBe(mtimeMs);
    expect(sent).toEqual([]);
  });

  it("logs the use of the day before, per agent, without the user's data", async () => {
    deps.usage.begin("2026-01-14", "manager");
    deps.usage.finish("2026-01-14", "manager", { inputTokens: 100, cacheReadTokens: 50, outputTokens: 20 });
    await tickAt("2026-01-15T03:00:10Z");
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(
      expect.objectContaining({ msg: "daily_usage", date: "2026-01-14", agent: "manager", calls: 1, inputTokens: 100, outputTokens: 20, failures: 0 }),
    );
  });

  it("if it fails, tries every hour and tells the user once, not at night", async () => {
    const works = deps.backup;
    let tries = 0;
    deps.backup = async () => { tries += 1; throw new Error("EACCES"); };
    const nightly = await tickAt("2026-01-15T03:00:10Z");
    await tickAt("2026-01-15T03:01:10Z", nightly);
    expect(tries).toBe(1);
    expect(sent).toEqual([]);
    await tickAt("2026-01-15T07:30:00Z", nightly);
    await tickAt("2026-01-15T08:31:00Z", nightly);
    expect(tries).toBe(3);
    expect(sent).toEqual([expect.stringMatching(/copia/)]);
    deps.backup = works;
    await tickAt("2026-01-15T09:32:00Z", nightly);
    expect(readdirSync(dir)).toEqual(["2026-01-15"]);
  });

  it("says nothing if a later try worked before the morning", async () => {
    const works = deps.backup;
    deps.backup = async () => { throw new Error("EACCES"); };
    const nightly = await tickAt("2026-01-15T03:00:10Z");
    deps.backup = works;
    await tickAt("2026-01-15T04:01:00Z", nightly);
    await tickAt("2026-01-15T08:00:00Z", nightly);
    expect(sent).toEqual([]);
  });

  it("a missing folder is a failure, not a crash", async () => {
    dir = join(root, "no-montada");
    await tickAt("2026-01-15T10:00:00Z");
    expect(sent).toHaveLength(1);
  });

  it("a later folder, or an empty one, is not the copy of today", async () => {
    mkdirSync(join(dir, "2027-12-31"));
    mkdirSync(join(dir, "2026-01-15"));
    await tickAt("2026-01-15T10:00:00Z");
    expect(readdirSync(join(dir, "2026-01-15"))).toContain("coach.sqlite");
  });

  it("stopping does not wait for a turn, and the notice does not go out afterwards", async () => {
    deps.backup = async () => { throw new Error("EACCES"); };
    let finish = () => {};
    const turn = deps.queue.run(() => new Promise<void>((resolve) => (finish = resolve)));
    clock = new Date("2026-01-15T10:00:00Z");
    const nightly = createNightly(deps);
    const tick = nightly.tick();
    await new Promise((resolve) => setImmediate(resolve));
    await nightly.stop();
    finish();
    await Promise.all([turn, tick]);
    expect(sent).toEqual([]);
  });

  it("stopping waits for the copy under way", async () => {
    let finish = () => {};
    let done = false;
    deps.backup = () => new Promise<void>((resolve) => (finish = () => { done = true; resolve(); }));
    const nightly = createNightly(deps);
    void nightly.tick();
    await new Promise((resolve) => setImmediate(resolve));
    const stopping = nightly.stop();
    finish();
    await stopping;
    expect(done).toBe(true);
  });
});
