// Calls to the language models per local day and agent: the daily limit counts them, so it survives a
// restart. `input_tokens` includes those read from the prompt cache.
export const sql = `
CREATE TABLE model_usage (
  user_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  agent TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date, agent)
);
`;
