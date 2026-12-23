// Whether an exercise is mobility or stretching. NULL is strength: only that counts as sets of a muscle group.
export const sql = `ALTER TABLE exercises ADD COLUMN kind TEXT;`;
