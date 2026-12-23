// What the user weighs and measures on one local day, starting with the weights of the check-ins. The derived figures are computed when they are shown.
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
INSERT INTO body_measurements (user_id, date, weight_kg, updated_at)
SELECT user_id, date, json_extract(answers, '$.weightKg'), coalesce(answered_at, asked_at) FROM checkins
WHERE id IN (SELECT max(id) FROM checkins WHERE json_extract(answers, '$.weightKg') IS NOT NULL GROUP BY user_id, date);
`;
