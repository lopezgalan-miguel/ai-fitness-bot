// One conversation per chat (the one so far is the manager's) and which proposals the user has seen, when and
// where: a yes only confirms what had already reached them. What was pending counts as seen in the manager's chat.
export const sql = `
ALTER TABLE messages ADD COLUMN chat TEXT NOT NULL DEFAULT 'manager' CHECK (chat IN ('manager', 'dietitian', 'trainer'));
DROP INDEX messages_by_user;
CREATE INDEX messages_by_chat ON messages (user_id, chat, id);

CREATE TABLE conversation_summary_new (
  user_id INTEGER NOT NULL,
  chat TEXT NOT NULL CHECK (chat IN ('manager', 'dietitian', 'trainer')),
  text TEXT NOT NULL,
  covers_up_to_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, chat)
);
INSERT INTO conversation_summary_new (user_id, chat, text, covers_up_to_id, updated_at)
  SELECT user_id, 'manager', text, covers_up_to_id, updated_at FROM conversation_summary;
DROP TABLE conversation_summary;
ALTER TABLE conversation_summary_new RENAME TO conversation_summary;

CREATE TABLE shown_proposals (
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'meal', 'meal_deletion', 'injury')),
  ref_id INTEGER NOT NULL,
  changed_at TEXT NOT NULL,
  chat TEXT NOT NULL CHECK (chat IN ('manager', 'dietitian', 'trainer')),
  shown_at TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, ref_id)
);
INSERT INTO shown_proposals (user_id, kind, ref_id, changed_at, chat, shown_at)
  SELECT user_id, 'plan', id, created_at, 'manager', created_at FROM plans WHERE status = 'draft'
  UNION ALL
  SELECT user_id, 'meal', id, created_at, 'manager', created_at FROM meals WHERE status = 'pending'
  UNION ALL
  SELECT user_id, 'meal_deletion', id, delete_requested_at, 'manager', delete_requested_at FROM meals WHERE delete_requested_at IS NOT NULL
  UNION ALL
  SELECT user_id, 'injury', id, updated_at, 'manager', updated_at FROM injuries WHERE status = 'active' AND restrictions_confirmed = 0;
`;
