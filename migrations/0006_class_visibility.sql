-- 0006: student class membership and per-class course visibility.
-- `users.class_name` is only meaningful for students; teachers/admins ignore it.
-- `courses.visible_classes` NULL means all classes; otherwise a JSON array of class names.
ALTER TABLE users ADD COLUMN class_name TEXT;
ALTER TABLE courses ADD COLUMN visible_classes TEXT;

CREATE INDEX IF NOT EXISTS idx_users_role_class ON users(role, class_name);
