// Every data table carries user_id: v1 has a single user, but the door to more stays open.
export const sql = `
CREATE TABLE profile (
  user_id INTEGER PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  tokens INTEGER
);
CREATE INDEX messages_by_user ON messages (user_id, id);

CREATE TABLE conversation_summary (
  user_id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  covers_up_to_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE settings (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
`;
