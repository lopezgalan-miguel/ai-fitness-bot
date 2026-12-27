// The report as a reminder of its own (the CHECK of the types needs the table again), what the user says of
// a day («no he entrenado», «hoy no apunto más comidas»), how long a workout took, and when a plan was retired.
export const sql = `
CREATE TABLE reminders_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('workout', 'meal', 'log', 'checkin', 'report')),
  cron TEXT NOT NULL,
  text TEXT,
  ignore_quiet INTEGER NOT NULL,
  active INTEGER NOT NULL,
  since TEXT NOT NULL
);
INSERT INTO reminders_new (id, user_id, type, cron, text, ignore_quiet, active, since)
  SELECT id, user_id, type, cron, text, ignore_quiet, active, since FROM reminders;
DROP TABLE reminders;
ALTER TABLE reminders_new RENAME TO reminders;
CREATE UNIQUE INDEX one_checkin_reminder ON reminders (user_id) WHERE type = 'checkin';
CREATE UNIQUE INDEX one_report_reminder ON reminders (user_id) WHERE type = 'report';

CREATE TABLE day_marks (
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('no_training', 'meals_closed')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date, kind)
);

ALTER TABLE workout_sessions ADD COLUMN duration_min INTEGER;
ALTER TABLE plans ADD COLUMN retired_at TEXT;
`;
