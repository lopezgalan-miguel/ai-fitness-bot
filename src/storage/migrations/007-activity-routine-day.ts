// The routine day of an activity, so that /entreno moves the rotation past an activity day too.
// Separate from 006: that one was already applied in at least one installation.
export const sql = `
ALTER TABLE activity_sessions ADD COLUMN routine_day TEXT;
`;
