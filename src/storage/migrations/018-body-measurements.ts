// What the user measures on one local day. The derived figures are computed when they are shown.
export const sql = `
CREATE TABLE body_measurements (
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  weight_kg REAL,
  waist_cm REAL,
  hip_cm REAL,
  body_fat_pct REAL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
`;
