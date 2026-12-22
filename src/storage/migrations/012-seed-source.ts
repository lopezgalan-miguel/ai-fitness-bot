// The source of an own food's values, to cite it: the USDA food a seed entry was taken from
// (source_ref usda:<fdcId>, source_name its English description). NULL for the user's own values.
export const sql = `
ALTER TABLE foods_own ADD COLUMN source_ref TEXT;
ALTER TABLE foods_own ADD COLUMN source_name TEXT;
`;
