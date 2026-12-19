-- Grading Workbench v2: structured rubric reviews, inline code comments,
-- teacher comment templates, batch AI pre-analysis tracking and trace events.

ALTER TABLE course_evaluations
  ADD COLUMN IF NOT EXISTS criterion_reviews jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS inline_comments jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS score numeric(6,2),
  ADD COLUMN IF NOT EXISTS max_score numeric(6,2);

CREATE TABLE IF NOT EXISTS teacher_comment_templates (
  id uuid PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  class_id uuid REFERENCES classes(id) ON DELETE CASCADE,
  label text NOT NULL,
  content text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  use_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS teacher_comment_templates_teacher_idx
  ON teacher_comment_templates(teacher_id, use_count DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS course_analysis_batches (
  id uuid PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES course_tasks(task_id),
  teacher_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('running', 'completed', 'cancelled')),
  total_count int NOT NULL CHECK (total_count >= 0),
  skipped_items jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS course_analysis_batches_task_idx
  ON course_analysis_batches(task_id, created_at DESC);

ALTER TABLE course_analyses
  ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES course_analysis_batches(id),
  ADD COLUMN IF NOT EXISTS trace_events jsonb NOT NULL DEFAULT '[]';
CREATE INDEX IF NOT EXISTS course_analyses_batch_idx
  ON course_analyses(batch_id) WHERE batch_id IS NOT NULL;
