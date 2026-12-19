import type {
  CaseResult,
  Evidence,
  FeedbackItem,
  Publication,
  ReportRevision,
  ReviewedCriterionResult,
  RuleSnapshot,
  TaskPackManifest,
} from "@codelab/contracts/v2";
import type { AnalysisRecord } from "../review-analysis-progress";

export interface TeacherJudgmentDraft {
  enabled: boolean;
  targetType: "case" | "manualCriterion";
  targetId: string;
  verdict: "passed" | "failed" | "not_run" | "manual";
  reason: string;
  verificationNote: string;
  verificationMethod: "evidence_review" | "manual_reproduction" | "other_documented";
  evidenceRefs: Array<{ scope: string; manifestId?: string; evidenceId: string }>;
}

export interface TaskOverviewPendingReview {
  submissionId: string;
  runId: string;
  studentName: string;
}

export interface TaskOverviewSummary {
  pendingReviewCount?: number;
  submittedStudents?: number;
  pendingReviews?: TaskOverviewPendingReview[];
  latestSubmission?: {
    submissionId: string;
    runId?: string;
    publicationId?: string;
    status: string;
  } | null;
  latestPublication?: {
    publicationId: string;
    publicationNo: number;
    submissionId?: string;
  } | null;
  latestEvaluation?: {
    outcome?: string;
  } | null;
}

export interface TaskRuleScope {
  caseCount: number;
  criteria: Array<{ id?: string; title: string; mode: "auto" | "manual" | string }>;
}

export interface TaskListItem {
  id: string;
  title: string;
  description: string;
  class_id: string;
  class_name: string;
  kind?: "project" | "template" | string;
  dueAt?: string | null;
  rule_version?: number | null;
  ruleScope?: TaskRuleScope | null;
  overview?: TaskOverviewSummary | null;
}

export interface ClassListItem {
  id: string;
  name: string;
  student_count?: number;
}

export interface TaskV2SubmissionRun {
  runId: string;
  status: string;
  createdAt?: string;
  finishedAt?: string | null;
  publicationId?: string | null;
}

export interface TaskV2SubmissionItem {
  submissionId: string;
  studentName?: string;
  createdAt: string;
  sourceManifestSha256?: string;
  latestRun?: TaskV2SubmissionRun | null;
}

export interface TaskV2Detail {
  id: string;
  title: string;
  description: string;
  class_name?: string;
  className?: string;
  kind?: string;
  personalModelBilling?: boolean;
  executionAvailable?: boolean;
  template?: {
    available?: boolean;
    downloadUrl?: string;
  };
  currentRule?: RuleSnapshot | null;
  activeRule?: RuleSnapshot | null;
  rules?: RuleSnapshot[];
  availablePacks?: TaskPackManifest[];
  packs?: TaskPackManifest[];
}

export interface PublicationOptionItem {
  publicationId: string;
  publicationNo: number;
  submittedAt: string;
  publishedAt: string;
}

export interface PublicationCaseDiff {
  caseId: string;
  before: string;
  after: string;
  change: string;
}

export interface PublicationJudgmentDiff {
  targetType: string;
  targetId: string;
  before: string;
  after: string;
  changed: boolean;
}

export interface PublicationFeedbackEntry {
  observation: string;
  possibleCause?: string;
  nextStep: string;
}

export interface PublicationFeedbackDiff {
  criterionId: string;
  changed: boolean;
  before?: PublicationFeedbackEntry | null;
  after?: PublicationFeedbackEntry | null;
}

export interface PublicationComparisonResult {
  before: { publicationId: string; publishedAt: string };
  after: { publicationId: string; publishedAt: string };
  sameSubmission: boolean;
  automatic: {
    status: string;
    caseDiffs: PublicationCaseDiff[];
  };
  teacherJudgments: PublicationJudgmentDiff[];
  feedback: PublicationFeedbackDiff[];
}

export interface RunV2Record {
  runId: string;
  taskId: string;
  submissionId?: string;
  status: string;
  baseSealed: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string;
  finishedAt?: string | null;
  report?: {
    latestPublication?: Publication | null;
  } | null;
}

export interface ReviewCandidateItem {
  candidateId: string;
  strategy: string;
  feedback: FeedbackItem[];
}

export interface SupplementalManifest {
  manifestId: string;
  evidence: Evidence[];
}

export interface RunComparisonPayload {
  status: string;
  reasonCode?: string;
  beforeRunId?: string;
  caseDiffs?: PublicationCaseDiff[];
}

export type ReviewAnalysisRecord = AnalysisRecord & {
  paired_with_analysis_id?: string | null;
  base_input_hash?: string | null;
};

export interface ReviewV2Payload {
  run: RunV2Record;
  rule: RuleSnapshot;
  revision: ReportRevision;
  baseResults?: CaseResult[];
  results?: CaseResult[];
  reviewedResults?: ReviewedCriterionResult[];
  criterionResults?: ReviewedCriterionResult[];
  criterionContentHashes: Record<string, string>;
  baseManifest?: { evidence: Evidence[] } | null;
  evidence?: Evidence[];
  supplementalManifests?: SupplementalManifest[];
  analyses: ReviewAnalysisRecord[];
  candidates: ReviewCandidateItem[];
  publications?: Publication[];
  latestPublication?: Publication | null;
  analysisAvailable: boolean;
  personalModelBilling?: boolean;
}
