// A proposed goal is confirmed like the rest: with a yes to what had already reached the user. The CHECK cannot be
// changed in place, so the table is rebuilt. The goal that was pending counts as seen in the manager's chat.
export const sql = `
CREATE TABLE shown_proposals_new (
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'meal', 'meal_deletion', 'injury', 'goal')),
  ref_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  chat TEXT NOT NULL CHECK (chat IN ('manager', 'dietitian', 'trainer')),
  shown_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, ref_id)
);
INSERT INTO shown_proposals_new (user_id, kind, ref_id, changed_at, chat, shown_at)
  SELECT user_id, kind, ref_id, changed_at, chat, shown_at FROM shown_proposals;
DROP TABLE shown_proposals;
ALTER TABLE shown_proposals_new RENAME TO shown_proposals;
INSERT INTO shown_proposals (user_id, kind, ref_id, changed_at, chat, shown_at)
  SELECT user_id, 'goal', id, proposed_at, 'manager', proposed_at FROM goals WHERE status = 'proposed';
`;
