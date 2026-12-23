// What else an exercise needs (JSON list), whether it is measured in seconds, whether it is explosive, and
// its place among the variants of a movement.
export const sql = `
ALTER TABLE exercises ADD COLUMN needs TEXT;
ALTER TABLE exercises ADD COLUMN measure TEXT;
ALTER TABLE exercises ADD COLUMN explosive INTEGER NOT NULL DEFAULT 0;
ALTER TABLE exercises ADD COLUMN family TEXT;
ALTER TABLE exercises ADD COLUMN level INTEGER;
`;
