export type CourseSourceKind = "snippet" | "files" | "zip" | "github" | "gitee";

export interface CourseClassItem {
  id: string;
  name: string;
}

export interface CourseStudentItem {
  id: string;
  name: string;
  email: string;
}

export interface CourseRequirementItem {
  id: string;
  title: string;
  maxScore?: number | null;
}

export interface CourseTaskOptionsModel {
  allowedSources: string[];
  requiredPaths: string[];
  scope: string[];
  starter: string;
}

export interface CourseTaskConfig extends CourseTaskOptionsModel {
  title: string;
  description: string;
  requirements: CourseRequirementItem[];
  dueAt: string | null;
  allowCode: boolean;
  predecessorTaskId?: string | null;
}

export interface CourseAssignmentSummary {
  id: string;
  class_id: string;
  class_name: string;
  title: string;
  subject_mode: "individual" | "team";
  status: "draft" | "published";
  task_count: number;
  expected_count?: number;
  submitted_count?: number;
  evaluated_count?: number;
  next_due_at?: string | null;
  pendingDueAt?: string | null;
  progress: {
    submitted: number;
    expected: number;
    reviewed: number;
  };
}

export interface CourseLegacyTaskSummary {
  id: string;
  title: string;
  class_name?: string;
  kind?: string;
}

export interface CourseSubjectMember {
  userId: string;
  name: string;
  role: "submitter" | "member" | string;
  status?: "active" | "invited" | "left" | string;
}

export interface CourseSubjectRecord {
  id: string;
  user_id?: string | null;
  name: string;
  kind?: string;
  members: CourseSubjectMember[];
}

export interface CourseAssignmentTaskSummary {
  task_id: string;
  revision_id: string;
  revision_sequence: number;
  config: CourseTaskConfig;
  progress: {
    submitted: number;
    expected: number;
    reviewed: number;
  };
}

export interface CourseAssignmentDetailResponse {
  assignment: {
    id: string;
    class_id: string;
    class_name: string;
    title: string;
    subject_mode: "individual" | "team";
    status: "draft" | "published";
  };
  tasks: CourseAssignmentTaskSummary[];
  subjects: CourseSubjectRecord[];
}

export interface CourseReportEvidenceRef {
  path: string;
  start: number;
  end: number;
}

export interface CourseReportFinding {
  requirementId: string;
  verdict: "met" | "partial" | "unmet" | "unknown" | string;
  explanation: string;
  impact?: string;
  evidence: CourseReportEvidenceRef[];
  suggestion: string;
  verification: string;
}

export interface CourseReportPayload {
  summary: string;
  budget?: {
    inputTokens: number;
    outputTokens: number;
    counting?: string;
  };
  coveredPaths?: string[];
  unreadPaths?: string[];
  findings: CourseReportFinding[];
  limitations?: string[];
  qualityReview?: {
    status: string;
    modelLimitations?: string[];
    codeDelivery?: {
      status?: string;
    };
  };
}

export interface CourseTraceEvent {
  seq?: number;
  stage: string;
  kind?: string;
  label: string;
  detail?: Record<string, unknown>;
  path?: string;
  at?: string;
}

export interface CourseAnalysisRecord {
  id: string;
  status: string;
  created_at: string;
  finished_at?: string | null;
  billing_user_id?: string;
  failure_code?: string | null;
  error_message?: string | null;
  usage?: {
    inputTokens: number;
    outputTokens: number;
  } | null;
  model_config: {
    provider?: string;
    model: string;
    baseUrl?: string;
  };
  trace_events?: CourseTraceEvent[];
  report?: CourseReportPayload | null;
}

export interface CourseCriterionReview {
  requirementId: string;
  status: "achieved" | "partial" | "needs_revision" | "pending";
  score?: number | null;
  maxScore?: number | null;
  comment?: string;
  source?: "manual" | "ai_adopted" | "ai_edited";
  decision?: "adopted" | "revised" | "rejected" | "pending";
  originalAiText?: string;
  revisedBy?: string;
  revisedAt?: string;
  evidence?: CourseReportEvidenceRef[];
}

export interface CourseInlineComment {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  body: string;
  severity?: "info" | "warning" | "issue";
  origin?: "teacher" | "ai_adopted";
}

export interface CourseEvaluationRecord {
  id: string;
  revision: number;
  status: "draft" | "published" | string;
  outcome: "achieved" | "needs_revision" | "pending";
  feedback: string;
  analysis_id?: string | null;
  score?: number | null;
  max_score?: number | null;
  criterion_reviews?: CourseCriterionReview[];
  inline_comments?: CourseInlineComment[];
  created_at?: string;
  published_at?: string | null;
}

export interface CourseSubmissionListItem {
  id: string;
  subject_id: string;
  subject_name?: string;
  sequence: number;
  latest?: boolean;
  accepted_at: string;
  submitted_at?: string;
  created_at?: string;
  late?: boolean;
  late_grant_id?: string | null;
  submitted_name?: string;
  note?: string;
  outcome?: string | null;
  evaluation_status?: string | null;
  evaluations?: Array<{ id?: string; status: string }>;
}

export interface CourseModelRecipient {
  hash: string;
  provider?: string;
  model?: string;
  endpoint?: string;
  baseUrl?: string;
  label?: string;
  configured?: boolean;
}

export interface CourseSnapshotFileSummary {
  path: string;
  lines?: number;
  bytes?: number;
}

export interface CourseSnapshotRecord {
  id: string;
  hash?: string;
  content_hash?: string;
  source_type?: string;
  source_ref?: string;
  commit_sha?: string | null;
  sha256?: string;
  created_at?: string;
  source?: {
    type?: string;
    provider?: string;
    owner?: string;
    name?: string;
    ref?: string;
    commit?: string | null;
  };
  manifest: CourseSnapshotFileSummary[];
  files?: CourseSnapshotFileSummary[];
  omitted: Array<{ path: string; reason: string }>;
  missingRequired?: string[];
  file_count?: number;
  total_lines?: number;
}

export interface CourseImportRecord {
  id: string;
  source_type: string;
  status: string;
  resolved_commit?: string | null;
  failure_code?: string | null;
  snapshot_id?: string | null;
  created_at?: string | null;
}

export interface CourseLateGrantRecord {
  id: string;
  subject_id: string;
  opens_at: string;
  closes_at: string;
  reason: string;
  revoked_at?: string | null;
}

export interface CourseConsentRecord {
  id: string;
  actor_id: string;
  revoked_at?: string | null;
  recipient: {
    model: string;
    provider?: string;
    endpoint?: string;
  };
}

export interface CourseSubmissionDetailResponse {
  submission: {
    id: string;
    task_id: string;
    assignment_id?: string;
    subject_id: string;
    subject_name: string;
    sequence: number;
    accepted_at: string;
    created_at?: string;
    submitted_at?: string;
    submitted_by?: string;
    submitted_name: string;
    late?: boolean;
    late_grant_id?: string | null;
    base_submission_id?: string | null;
    note?: string;
    source_type?: string;
    snapshot_id: string;
    task_revision_id?: string;
    task_revision_sequence?: number;
    commit_sha?: string | null;
    repository?: { provider?: string; owner?: string; name?: string; ref?: string } | null;
    member_snapshot: CourseSubjectMember[];
  };
  task: {
    id?: string;
    assignment: {
      class_name: string;
      title: string;
    };
    config: CourseTaskConfig;
  };
  snapshot: CourseSnapshotRecord;
  consents: CourseConsentRecord[];
  analyses: CourseAnalysisRecord[];
  evaluations: CourseEvaluationRecord[];
  statements: Array<{ user_id: string; statement: string; updated_at?: string }>;
  canAnalyze?: boolean;
  canEvaluate?: boolean;
}

export interface CourseDiffFileChange {
  path: string;
  status: "added" | "removed" | "modified";
  before: string | null;
  after: string | null;
  added?: number;
  removed?: number;
}

export interface CourseDiffResponse {
  sameSnapshot?: boolean;
  base?: { id: string; sequence?: number };
  target?: { id: string; sequence?: number };
  summary?: string;
  added: string[];
  modified: string[];
  removed: string[];
  files: CourseDiffFileChange[];
}

export interface CourseContributionCommit {
  sha: string;
  author: string;
  verifiedIdentity?: boolean;
  memberName?: string;
  merge?: boolean;
  message: string;
}

export interface CourseContributionResponse {
  limitation?: string;
  evidence?: {
    limitation?: string;
    commits?: CourseContributionCommit[];
  };
}

export interface CourseSelfCheckRecord {
  id: string;
  status: string;
  level?: string;
  created_at: string;
  finished_at?: string | null;
  snapshot_id: string;
  error_message?: string | null;
  trace_events?: CourseTraceEvent[];
  report?: CourseReportPayload | null;
}

export interface CourseSelfCheckMessage {
  id: string;
  level: number;
  status: string;
  failure_code?: string | null;
  model_config: {
    provider?: string;
    model: string;
  };
  usage?: {
    inputTokens: number;
    outputTokens: number;
  } | null;
  trace_events?: CourseTraceEvent[];
  report?: CourseReportPayload | null;
}

export interface CourseSelfCheckDetailResponse {
  check: CourseSelfCheckRecord;
  messages: CourseSelfCheckMessage[];
  helps?: Array<{
    id: string;
    question: string;
    answer?: string;
    status: string;
    level?: string;
    created_at?: string;
    error_message?: string | null;
  }>;
}

export interface CourseGitConnection {
  id: string;
  provider: string;
  account_name?: string;
  username?: string;
  label?: string;
  revoked_at?: string | null;
  created_at?: string;
}

export interface CourseGitIdentity {
  id?: string;
  email?: string;
  login?: string;
  verified?: boolean;
  provider?: string;
  revoked_at?: string | null;
}

export interface CourseTaskDetailResponse {
  assignment?: {
    id: string;
    class_id: string;
    class_name?: string;
    title: string;
    subject_mode: "individual" | "team";
    status: "draft" | "published";
  };
  task: {
    id: string;
    task_id?: string;
    assignment_id: string;
    current_revision_id: string;
    revision_id?: string;
    revision_sequence: number;
    assignment: {
      id?: string;
      class_id: string;
      class_name: string;
      title: string;
    };
    config: CourseTaskConfig;
  };
  subjects: CourseSubjectRecord[];
  submissions: CourseSubmissionListItem[];
  baselineOptions: CourseSubmissionListItem[];
  grants: CourseLateGrantRecord[];
  teacherRecipient?: CourseModelRecipient | null;
  predecessorSubmissions?: CourseSubmissionListItem[];
}
