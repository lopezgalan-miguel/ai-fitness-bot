// Foods (one table per source: Open Food Facts data is ODbL and is not mixed), search and
// price caches, and versioned plans. Every table carries user_id.
export const sql = `
CREATE TABLE foods_own (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  aliases TEXT NOT NULL,
  kcal REAL NOT NULL,
  protein_g REAL NOT NULL,
  carbs_g REAL NOT NULL,
  fat_g REAL NOT NULL,
  price_per_kg REAL,
  exchange_group TEXT,
  shop_section TEXT,
  raw_food_name TEXT,
  cooked_yield REAL,
  open_prices_category TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('seed', 'user', 'estimated')),
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, name_key)
);
CREATE TABLE foods_usda (
  user_id INTEGER NOT NULL,
  fdc_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  kcal REAL NOT NULL,
  protein_g REAL NOT NULL,
  carbs_g REAL NOT NULL,
  fat_g REAL NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (user_id, fdc_id)
);
CREATE TABLE foods_off (
  user_id INTEGER NOT NULL,
  barcode TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity_g REAL,
  kcal REAL NOT NULL,
  protein_g REAL NOT NULL,
  carbs_g REAL NOT NULL,
  fat_g REAL NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (user_id, barcode)
);
CREATE TABLE food_search_cache (
  user_id INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('usda', 'off')),
  query_key TEXT NOT NULL,
  refs TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (user_id, source, query_key)
);
CREATE TABLE prices_open (
  user_id INTEGER NOT NULL,
  price_key TEXT NOT NULL,
  price_per_kg REAL,
  samples INTEGER NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (user_id, price_key)
);
CREATE TABLE plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('diet', 'training')),
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'archived')),
  content TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  activated_at TEXT,
  UNIQUE (user_id, type, version)
);
CREATE UNIQUE INDEX plans_one_active ON plans (user_id, type) WHERE status = 'active';
`;
