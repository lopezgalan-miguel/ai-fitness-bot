// Grams of one piece of a food counted by units (an egg, a banana). For an own food it is the
// author's or the user's; for a USDA food it comes from its portions, and unit_checked_at says they
// were already looked at (NULL weight after a check: no piece to count).
export const sql = `
ALTER TABLE foods_own ADD COLUMN unit_weight_g REAL;
ALTER TABLE foods_usda ADD COLUMN unit_weight_g REAL;
ALTER TABLE foods_usda ADD COLUMN unit_checked_at TEXT;
`;
