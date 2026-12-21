// The PDFs sent to the user: which plan and version, the file name, and why (activation or /pdf).
// The file itself is not stored: it is regenerated from the plan, which is never overwritten.
export const sql = `
CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('diet', 'training')),
  plan_id INTEGER NOT NULL REFERENCES plans (id),
  plan_version INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('activation', 'command')),
  created_at TEXT NOT NULL
);
CREATE INDEX documents_by_date ON documents (user_id, created_at);
`;
