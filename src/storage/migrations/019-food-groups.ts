// What each food is (domain/food-groups.ts), for the weekly frequencies of a diet, and its family
// (pasta, rice), for the variety. The author's list gives them; other foods get them the first time
// the dietitian uses them in a diet.
export const sql = `
ALTER TABLE foods_own ADD COLUMN food_group TEXT;
ALTER TABLE foods_own ADD COLUMN food_family TEXT;
ALTER TABLE foods_usda ADD COLUMN food_group TEXT;
ALTER TABLE foods_usda ADD COLUMN food_family TEXT;
ALTER TABLE foods_off ADD COLUMN food_group TEXT;
ALTER TABLE foods_off ADD COLUMN food_family TEXT;
`;
