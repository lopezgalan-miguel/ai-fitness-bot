// SMART goals of every agent. A row without metric, target or deadline cannot exist.
export const sql = `
CREATE TABLE goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  agent TEXT NOT NULL CHECK (agent IN ('manager', 'dietitian', 'trainer')),
  phase_index INTEGER NOT NULL,
  metric TEXT NOT NULL,
  start_value REAL NOT NULL,
  target_value REAL NOT NULL,
  unit TEXT NOT NULL,
  deadline TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'active', 'achieved', 'missed', 'replaced')),
  proposed_at TEXT NOT NULL,
  confirmed_at TEXT
);
CREATE INDEX goals_by_user ON goals (user_id, status);
`;
