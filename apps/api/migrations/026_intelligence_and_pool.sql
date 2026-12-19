-- Intelligence, Class Shared Model Quota Pool & Evidence-Only Similarity Signals.

CREATE TABLE IF NOT EXISTS class_model_pools (
  class_id uuid PRIMARY KEY REFERENCES classes(id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL REFERENCES users(id),
  enabled boolean NOT NULL DEFAULT false,
  daily_limit_per_student int NOT NULL DEFAULT 5 CHECK (daily_limit_per_student BETWEEN 1 AND 50),
  allow_l3_code boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS class_model_usage_daily (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date date NOT NULL,
  used_count int NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  PRIMARY KEY (class_id, user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS course_task_insights (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES course_tasks(task_id),
  teacher_id uuid NOT NULL REFERENCES users(id),
  mode text NOT NULL CHECK (mode IN ('statistical', 'ai_assisted')),
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS course_task_insights_task_idx
  ON course_task_insights(task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS course_similarity_signals (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES course_tasks(task_id),
  left_submission_id uuid NOT NULL REFERENCES course_submissions(id),
  right_submission_id uuid NOT NULL REFERENCES course_submissions(id),
  score numeric(5,4) NOT NULL CHECK (score >= 0 AND score <= 1),
  matched_files jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (task_id, left_submission_id, right_submission_id)
);
CREATE INDEX IF NOT EXISTS course_similarity_signals_task_idx
  ON course_similarity_signals(task_id, score DESC);
