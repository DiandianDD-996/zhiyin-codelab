-- UX Friction Removal: class invite codes and course-level AI review consent preferences.

CREATE TABLE IF NOT EXISTS class_invites (
  class_id uuid PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
  code text UNIQUE NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS course_class_ai_consents (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_hash text NOT NULL,
  recipient jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  PRIMARY KEY (class_id, user_id, recipient_hash)
);
CREATE INDEX IF NOT EXISTS course_class_ai_consents_active_idx
  ON course_class_ai_consents(class_id, recipient_hash)
  WHERE revoked_at IS NULL;
