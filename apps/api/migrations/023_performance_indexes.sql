-- Phase 3 performance & concurrency indexes.
-- Strictly additive migration; never alters 001-022 historical schemas.

CREATE INDEX IF NOT EXISTS idx_course_assignments_class_status
  ON course_assignments (class_id, status);

CREATE INDEX IF NOT EXISTS idx_course_tasks_assignment
  ON course_tasks (assignment_id);

CREATE INDEX IF NOT EXISTS idx_course_imports_task_owner_created
  ON course_imports (task_id, owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_course_submissions_task_subject_accepted
  ON course_submissions (task_id, subject_id, accepted_at DESC);

CREATE INDEX IF NOT EXISTS idx_course_analyses_billing_status
  ON course_analyses (billing_user_id, status);

CREATE INDEX IF NOT EXISTS idx_course_analyses_submission
  ON course_analyses (submission_id)
  WHERE submission_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_course_analyses_self_check
  ON course_analyses (self_check_id)
  WHERE self_check_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_course_model_consents_active_lookup
  ON course_model_consents (snapshot_id, recipient_hash)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_course_audit_object_created
  ON course_audit (object_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_runs_active_status
  ON runs (status)
  WHERE status IN ('queued', 'preparing', 'building', 'checking', 'analyzing');

CREATE INDEX IF NOT EXISTS idx_analysis_attempts_active_requester
  ON analysis_attempts (requested_by, status)
  WHERE status IN ('queued', 'running');
