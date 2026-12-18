import type { DatabaseSync } from "node:sqlite";
import { profileSchema, type Profile } from "../../domain/profile.ts";

export class ProfileRepo {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  get(): Profile | null {
    const row = this.db.prepare("SELECT data FROM profile WHERE id = 1").get();
    if (row === undefined) return null;
    return profileSchema.parse(JSON.parse(String(row.data)));
  }

  /** Validates and replaces the single profile row. Throws if the profile is invalid. */
  save(profile: Profile, now: Date = new Date()): void {
    const data = JSON.stringify(profileSchema.parse(profile));
    this.db
      .prepare(
        `INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(data, now.toISOString());
  }
}
