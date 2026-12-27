// Which meal of the day each one is (NULL: logged before the types), the confirmed meal a pending
// correction takes the place of, and when the user was asked about deleting a confirmed meal.
export const sql = `
ALTER TABLE meals ADD COLUMN meal_type TEXT CHECK (meal_type IN ('breakfast', 'mid_morning', 'lunch', 'snack', 'dinner', 'extra'));
ALTER TABLE meals ADD COLUMN replaces_id INTEGER;
ALTER TABLE meals ADD COLUMN delete_requested_at TEXT;
`;
