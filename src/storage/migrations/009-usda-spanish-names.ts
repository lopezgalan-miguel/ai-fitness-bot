// Spanish name of each cached USDA food, written by the translator agent. NULL until translated:
// the English description stays in `name`, to search and to cite the source.
export const sql = `
ALTER TABLE foods_usda ADD COLUMN name_es TEXT;
`;
