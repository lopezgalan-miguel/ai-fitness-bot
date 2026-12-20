// Spanish name of a food -> the external candidates found for it, so a food already looked up is
// found by its name next time, whatever English wording the model writes for the search.
export const sql = `
CREATE TABLE food_name_cache (
  user_id INTEGER NOT NULL,
  name_key TEXT NOT NULL,
  refs TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  PRIMARY KEY (user_id, name_key)
);
`;
