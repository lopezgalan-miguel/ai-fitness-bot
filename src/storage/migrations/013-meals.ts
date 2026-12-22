// Meals the user ate, from a photo or described in words. A meal is pending until the user confirms
// it; only confirmed meals count in the day's totals. `items` keeps each food with the values per
// 100 g it was counted with, and where they came from (its reference; estimated or not).
export const sql = `
CREATE TABLE meals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  eaten_at TEXT NOT NULL,
  description TEXT NOT NULL,
  items TEXT NOT NULL,
  kcal REAL NOT NULL,
  protein_g REAL NOT NULL,
  carbs_g REAL NOT NULL,
  fat_g REAL NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('photo', 'text')),
  confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed')),
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);
CREATE INDEX meals_by_date ON meals (user_id, status, eaten_at);
`;
