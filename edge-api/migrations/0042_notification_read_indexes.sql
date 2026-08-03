CREATE INDEX IF NOT EXISTS idx_notifications_user_role_id
  ON notifications(user_id, target_role, id);

CREATE INDEX IF NOT EXISTS idx_notifications_user_role_read
  ON notifications(user_id, target_role, is_read);

