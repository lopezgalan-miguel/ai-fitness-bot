import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

export type BackupDeps = {
  db: DatabaseSync;
  /** Must exist: a folder that is not mounted is a failure to report, not one to create. */
  dir: string;
  configDir: string;
  knowledgeDir: string;
};

const KEEP = 14;
const DATED = /^\d{4}-\d{2}-\d{2}$/;
/** Where a copy is written: it only gets its date once it is whole. */
const UNFINISHED = ".a-medias";

const copies = (dir: string) => readdirSync(dir).filter((name) => DATED.test(name)).sort();

/** Whether there is a copy of a date. */
export const hasBackup = (dir: string, date: string): boolean => existsSync(join(dir, date, "coach.sqlite"));

function copyFiles(from: string, to: string, wanted: (name: string) => boolean): void {
  mkdirSync(to, { mode: 0o700 });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".") || entry.name.includes(".example.") || !wanted(entry.name)) continue;
    copyFileSync(join(from, entry.name), join(to, entry.name));
    chmodSync(join(to, entry.name), 0o600);
  }
}

/**
 * Copies the database, while in use, and the author's files that are not in git into `dir/<date>`,
 * and removes the oldest copies. The secrets of `.env` are not copied.
 */
export async function createBackup({ db, dir, configDir, knowledgeDir }: BackupDeps, date: string): Promise<void> {
  const work = join(dir, UNFINISHED);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { mode: 0o700 });
  try {
    const file = join(work, "coach.sqlite");
    await backup(db, file);
    const copy = new DatabaseSync(file);
    try {
      // One file, without the -wal and -shm of a database in use.
      copy.exec("PRAGMA journal_mode = DELETE");
      const check = copy.prepare("PRAGMA integrity_check").get()?.integrity_check;
      if (check !== "ok") throw new Error("La copia de la base de datos no es íntegra");
    } finally {
      copy.close();
    }
    chmodSync(file, 0o600);
    copyFiles(configDir, join(work, "config"), () => true);
    copyFiles(knowledgeDir, join(work, "knowledge"), (name) => name.startsWith("criterios-"));
    renameSync(work, join(dir, date));
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
  for (const old of copies(dir).slice(0, -KEEP)) rmSync(join(dir, old), { recursive: true, force: true });
}
