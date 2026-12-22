// Data read on the web: always an estimate, with the address of its page. Prices saved by chat (the
// user's corrections and web estimates) go apart from the food list and from Open Prices (ODbL), by
// food reference, because a USDA or Open Food Facts food can have one too.
export const sql = `
ALTER TABLE foods_own ADD COLUMN source_url TEXT;
CREATE TABLE food_prices (
  user_id INTEGER NOT NULL,
  food_ref TEXT NOT NULL,
  price_per_kg REAL NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('user', 'web')),
  source_url TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, food_ref),
  CHECK ((origin = 'web') = (source_url IS NOT NULL))
);
`;
