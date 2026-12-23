// What the bot sends on its own. `since` of a reminder: it only counts what falls due after it, so a
// restart neither repeats nor invents a message. A check-in goes from asked to answered to done; one
// left unanswered when the next arrives is skipped.
export const sql = `
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('workout', 'meal', 'log', 'checkin')),
  cron TEXT NOT NULL,
  text TEXT,
  ignore_quiet INTEGER NOT NULL,
  active INTEGER NOT NULL,
  since TEXT NOT NULL
);
CREATE UNIQUE INDEX one_checkin_reminder ON reminders (user_id) WHERE type = 'checkin';

CREATE TABLE checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('asked', 'answered', 'done', 'skipped')),
  week TEXT NOT NULL,
  answers TEXT,
  evaluation TEXT,
  summary TEXT,
  adjustments TEXT,
  plan_ids TEXT,
  asked_at TEXT NOT NULL,
  answered_at TEXT,
  completed_at TEXT
);
CREATE INDEX checkins_by_date ON checkins (user_id, status, date);
`;
