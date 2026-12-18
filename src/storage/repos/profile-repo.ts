import type { DatabaseSync } from "node:sqlite";
import { profileSchema, type Profile } from "../../domain/profile.ts";

export class ProfileRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  get(): Profile | null {
    const row = this.db.prepare("SELECT data FROM profile WHERE user_id = ?").get(this.userId);
    if (row === undefined) return null;
    return profileSchema.parse(JSON.parse(String(row.data)));
  }

  /** Validates and replaces the user's profile row. Throws if the profile is invalid. */
  save(profile: Profile, now: Date = new Date()): void {
    const data = JSON.stringify(profileSchema.parse(profile));
    this.db
      .prepare(
        `INSERT INTO profile (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(this.userId, data, now.toISOString());
  }
}
