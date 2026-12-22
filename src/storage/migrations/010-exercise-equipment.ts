// What each exercise is done with (barbell, dumbbell…). NULL when the catalog does not say: then the
// load goes up by the body part's step, as before.
export const sql = `
ALTER TABLE exercises ADD COLUMN equipment TEXT;
`;
