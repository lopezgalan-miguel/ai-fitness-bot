// Exercise catalog, training log (sets and other activities) and injuries with their restrictions.
// Lists and restrictions are JSON in TEXT; session dates are the local calendar date (AAAA-MM-DD).
export const sql = `
CREATE TABLE exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  aliases TEXT NOT NULL,
  muscle_group TEXT NOT NULL,
  secondary_groups TEXT NOT NULL,
  patterns TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('seed', 'user')),
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, name_key)
);

CREATE TABLE workout_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  routine_day TEXT,
  notes TEXT,
  perceived_effort INTEGER CHECK (perceived_effort IS NULL OR perceived_effort BETWEEN 1 AND 10),
  created_at TEXT NOT NULL
);
CREATE INDEX workout_sessions_by_date ON workout_sessions (user_id, date);

CREATE TABLE workout_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  session_id INTEGER NOT NULL REFERENCES workout_sessions (id),
  exercise_id INTEGER NOT NULL REFERENCES exercises (id),
  set_number INTEGER NOT NULL,
  reps INTEGER NOT NULL,
  load_kg REAL,
  rir REAL
);
CREATE INDEX workout_sets_by_exercise ON workout_sets (user_id, exercise_id);
CREATE INDEX workout_sets_by_session ON workout_sets (session_id);

CREATE TABLE activity_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  duration_min INTEGER NOT NULL,
  intensity TEXT NOT NULL CHECK (intensity IN ('low', 'moderate', 'high')),
  routine_day TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX activity_sessions_by_date ON activity_sessions (user_id, date);

CREATE TABLE injuries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  zone TEXT NOT NULL,
  description TEXT NOT NULL,
  diagnosed INTEGER NOT NULL,
  diagnosis TEXT,
  restrictions TEXT NOT NULL,
  restrictions_confirmed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('active', 'resolved')),
  started_on TEXT,
  resolved_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX injuries_by_status ON injuries (user_id, status);
`;
