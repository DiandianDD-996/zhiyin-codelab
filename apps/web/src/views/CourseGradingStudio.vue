<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  Check,
  Pencil,
  X,
  GitCompare,
  Lock,
  Copy,
  BookmarkPlus,
  MessageSquarePlus,
  Send,
  MoreHorizontal,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowDown,
} from "lucide-vue-next";
import { apiV2, useSession } from "../api";
import { useBreadcrumb } from "../composables/useBreadcrumb";
import { useToast } from "../composables/useToast";
import { accountDisplayName } from "../lib/account-display";
import CodeViewer, { type InlineCodeComment } from "../components/code/CodeViewer.vue";
import AgentTraceTimeline from "../components/AgentTraceTimeline.vue";
import type { QueueStudentItem } from "../components/grading/TaskGradebookTable.vue";

const CodeDiffViewer = defineAsyncComponent(
  () => import("../components/code/CodeDiffViewer.vue"),
);
const BatchAnalysisModal = defineAsyncComponent(
  () => import("../components/grading/BatchAnalysisModal.vue"),
);
const TaskGradebookTable = defineAsyncComponent(
  () => import("../components/grading/TaskGradebookTable.vue"),
);
import type {
  CourseDiffResponse,
  CourseReportFinding,
  CourseSubmissionDetailResponse,
  CourseTaskConfig,
} from "../lib/types/coursework";

interface GradingQueueItem extends QueueStudentItem {
  latestSubmission: (NonNullable<QueueStudentItem["latestSubmission"]> & {
    previousSubmissionId?: string | null;
  }) | null;
  versions?: Array<{ id: string; sequence: number }>;
}

interface GradingQueueResponse {
  task: {
    id: string;
    assignment_id?: string;
    assignment?: {
      id?: string;
      class_name?: string;
      title?: string;
    };
    config: CourseTaskConfig;
  };
  summary: {
    published: number;
    submitted: number;
    expected: number;
    pendingReview?: number;
    draft?: number;
    unsubmitted?: number;
  };
  teacherRecipient?: {
    provider: string;
    model: string;
    endpoint: string;
    hash: string;
  } | null;
  items: GradingQueueItem[];
}

interface CommentTemplateItem {
  id: string;
  label: string;
  content: string;
  category?: string;
}

type CandidateDecision = "adopted" | "revised" | "rejected" | "pending";

interface CriterionReviewDraft {
  requirementId: string;
  title: string;
  status: "achieved" | "partial" | "needs_revision" | "pending";
  score: number | null;
  maxScore: number | null;
  comment: string;
  source: "manual" | "ai_adopted" | "ai_edited";
  decision: CandidateDecision;
  originalAiText?: string;
  revisedBy?: string;
  revisedAt?: string;
  evidence: Array<{ path: string; start: number; end: number }>;
}

interface LocalGradingDraft {
  feedback?: string;
  outcome?: "achieved" | "needs_revision" | "pending";
  manualScore?: number | null;
  manualMaxScore?: number | null;
  criterionReviews?: CriterionReviewDraft[];
  inlineComments?: InlineCodeComment[];
  selectedAnalysisId?: string | null;
}

const route = useRoute();
const router = useRouter();
const session = useSession();
const toast = useToast();
const { setBreadcrumbs } = useBreadcrumb();

const taskId = computed(() => String(route.params.taskId));
const isTeacher = computed(() => session.user?.role === "teacher");
const teacherName = computed(() => accountDisplayName(session.user?.name) || "教师");
const teacherShort = computed(() => teacherName.value.slice(0, 1) || "师");

const viewMode = ref<"studio" | "gradebook">("studio");
const batchModalOpen = ref(false);
const receiptOpen = ref(false);
const rosterCollapsed = ref(false);
let rosterCollapsedBeforeDiff: boolean | null = null;
const reviewColRef = ref<HTMLElement | null>(null);

const queueLoading = ref(true);
const queueError = ref("");
const queueData = ref<GradingQueueResponse | null>(null);
const queueSearch = ref("");
const queueFilter = ref<"all" | "pending" | "published" | "unsubmitted">("all");

const selectedSubmissionId = ref(
  typeof route.query.submission === "string" ? route.query.submission : "",
);
const subLoading = ref(false);
const subData = ref<CourseSubmissionDetailResponse | null>(null);

const centerTab = ref<"code" | "prev_diff" | "base_diff">("code");
const activePath = ref("");
const fileContents = ref<Record<string, string>>({});
const fileLoading = ref(false);
const highlightRange = ref<{ start: number; end: number } | null>(null);
const activeCardId = ref("");
const deskRef = ref<HTMLElement | null>(null);
const tetherPath = ref("");
const tetherEndpoints = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
let tetherRaf: number | null = null;
let tetherFollowUntil = 0;
const diffData = ref<CourseDiffResponse | null>(null);
const diffLoading = ref(false);
const codeCopied = ref(false);

const criterionReviews = ref<CriterionReviewDraft[]>([]);
const inlineComments = ref<InlineCodeComment[]>([]);
const feedback = ref("");
const outcome = ref<"achieved" | "needs_revision" | "pending">("pending");
const manualScore = ref<number | null>(null);
const manualMaxScore = ref<number>(100);
const selectedAnalysisId = ref<string | null>(null);
const saving = ref(false);
const analyzingSingle = ref(false);

// 修订编辑器状态
const editingReqId = ref("");
const reviseBuffer = ref("");

// 常用评语模板
const templates = ref<CommentTemplateItem[]>([]);
const showAddTemplate = ref(false);
const newTemplateLabel = ref("");
const newTemplateContent = ref("");
const defaultQuickSnippets = [
  { label: "空状态缺失", content: "无匹配结果时缺少明确的空状态提示与重置入口，建议补全。" },
  { label: "边界校验不足", content: "对首尾空格或特殊输入未做归一化处理，建议补充边界测试。" },
  { label: "实现清晰", content: "状态派生与视图职责划分清晰，可读性良好。" },
];
const filteredDefaultSnippets = computed(() => {
  const customLabels = new Set(templates.value.map((t) => t.label.trim()));
  return defaultQuickSnippets.filter((s) => !customLabels.has(s.label));
});

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatLineRange(start: number, end?: number): string {
  return !end || end === start ? `${start}` : `${start}–${end}`;
}

const queueItems = computed<GradingQueueItem[]>(() => queueData.value?.items ?? []);

const filterCounts = computed(() => ({
  all: queueItems.value.length,
  pending: queueItems.value.filter(
    (i) => i.queueState === "pending_review" || i.queueState === "draft",
  ).length,
  published: queueItems.value.filter((i) => i.queueState === "published").length,
  unsubmitted: queueItems.value.filter((i) => i.queueState === "unsubmitted").length,
}));

const filteredQueue = computed(() => {
  const q = queueSearch.value.trim().toLowerCase();
  return queueItems.value.filter((item) => {
    if (q && !`${item.subjectName} ${item.email ?? ""}`.toLowerCase().includes(q)) return false;
    if (queueFilter.value === "pending")
      return item.queueState === "pending_review" || item.queueState === "draft";
    if (queueFilter.value === "published") return item.queueState === "published";
    if (queueFilter.value === "unsubmitted") return item.queueState === "unsubmitted";
    return true;
  });
});

const submittedQueue = computed(() =>
  filteredQueue.value.filter((item) => item.latestSubmission),
);

const currentQueueItem = computed(
  () =>
    queueItems.value.find((item) => item.latestSubmission?.id === selectedSubmissionId.value) ??
    queueItems.value.find((item) =>
      item.versions?.some((v) => v.id === selectedSubmissionId.value),
    ),
);

const latestAnalysis = computed(() => subData.value?.analyses?.[0] ?? null);
const latestSucceededAnalysis = computed(
  () => subData.value?.analyses?.find((a) => a.status === "succeeded") ?? null,
);

const findingsByReq = computed(() => {
  const map = new Map<string, CourseReportFinding>();
  for (const f of latestSucceededAnalysis.value?.report?.findings ?? []) {
    map.set(f.requirementId, f);
  }
  return map;
});

const snapshotTotalBytes = computed(() => {
  const files = subData.value?.snapshot?.manifest ?? [];
  return files.reduce((sum, f) => sum + (f.bytes ?? 0), 0);
});

const activeFileMarkers = computed(() => {
  const markers: Record<number, string> = {};
  const lines = new Set<number>();
  if (!activePath.value) return { markers, lines: [] as number[] };
  for (const r of criterionReviews.value) {
    const f = findingsByReq.value.get(r.requirementId);
    const refs = r.evidence?.length ? r.evidence : f?.evidence ?? [];
    for (const ev of refs) {
      if (ev.path !== activePath.value) continue;
      if (!markers[ev.start]) markers[ev.start] = r.requirementId;
      for (let ln = ev.start; ln <= Math.min(ev.end || ev.start, ev.start + 40); ln++) {
        lines.add(ln);
      }
    }
  }
  return { markers, lines: [...lines] };
});

const activeCiteHint = computed(() => {
  if (!activePath.value) return "";
  if (highlightRange.value) {
    const owner = criterionReviews.value.find((r) => {
      const refs = r.evidence?.length
        ? r.evidence
        : findingsByReq.value.get(r.requirementId)?.evidence ?? [];
      return refs.some(
        (e) => e.path === activePath.value && e.start === highlightRange.value?.start,
      );
    });
    return `${owner ? `${owner.requirementId} 引用 ` : "定位 "}${highlightRange.value.start}–${highlightRange.value.end} 行`;
  }
  for (const r of criterionReviews.value) {
    const refs = r.evidence?.length
      ? r.evidence
      : findingsByReq.value.get(r.requirementId)?.evidence ?? [];
    const hit = refs.find((e) => e.path === activePath.value);
    if (hit) return `${r.requirementId} 引用 ${hit.start}–${hit.end} 行`;
  }
  return "";
});

const decisionStats = computed(() => {
  let adopted = 0;
  let revised = 0;
  let rejected = 0;
  let pending = 0;
  for (const r of criterionReviews.value) {
    if (r.decision === "adopted") adopted++;
    else if (r.decision === "revised") revised++;
    else if (r.decision === "rejected") rejected++;
    else pending++;
  }
  return { adopted, revised, rejected, pending };
});

const shortHash = computed(() => {
  const h = subData.value?.snapshot?.content_hash ?? subData.value?.snapshot?.hash ?? "";
  if (!h) return "—";
  return h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h;
});

const consentedCount = computed(
  () => queueItems.value.filter((i) => i.latestSubmission?.hasAiConsent).length,
);

const fmtTime = (v?: string | null) =>
  v
    ? new Date(v).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";

const nowClock = () =>
  new Date().toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

const shortFileName = (p: string) => {
  const parts = p.split("/");
  return parts[parts.length - 1] || p;
};

watch(
  () => queueData.value,
  (q) => {
    if (!q) return;
    const assignId = q.task.assignment?.id ?? q.task.assignment_id;
    const assignTitle = q.task.assignment?.title ?? "作业详情";
    const shortTask = q.task.config.title.split("：")[0] || q.task.config.title;
    setBreadcrumbs([
      { label: "课程作业", to: "/assignments" },
      ...(assignId ? [{ label: assignTitle, to: `/assignments/${assignId}` }] : []),
      { label: `${shortTask} · 批改` },
    ]);
  },
  { immediate: true },
);

function draftStorageKey(subId: string) {
  return `codelab:grading-draft:${session.user?.id ?? "t"}:${subId}`;
}

function saveLocalDraft() {
  if (!selectedSubmissionId.value) return;
  try {
    localStorage.setItem(
      draftStorageKey(selectedSubmissionId.value),
      JSON.stringify({
        feedback: feedback.value,
        outcome: outcome.value,
        manualScore: manualScore.value,
        manualMaxScore: manualMaxScore.value,
        criterionReviews: criterionReviews.value,
        inlineComments: inlineComments.value,
        selectedAnalysisId: selectedAnalysisId.value,
      } satisfies LocalGradingDraft),
    );
  } catch {
    /* ignore storage quota */
  }
}

function clearLocalDraft(subId: string) {
  try {
    localStorage.removeItem(draftStorageKey(subId));
  } catch {
    /* ignore */
  }
}

function hasLocalDraft(subId?: string): boolean {
  if (!subId) return false;
  try {
    return !!localStorage.getItem(draftStorageKey(subId));
  } catch {
    return false;
  }
}

async function loadQueue(preserveSelection = true) {
  queueLoading.value = true;
  queueError.value = "";
  try {
    const res = (await apiV2(
      `/course-tasks/${taskId.value}/grading-queue`,
    )) as GradingQueueResponse;
    queueData.value = res;
    if (!preserveSelection || !selectedSubmissionId.value) {
      const firstTarget =
        res.items.find((i) => i.queueState === "pending_review" && i.latestSubmission) ??
        res.items.find((i) => i.queueState === "draft" && i.latestSubmission) ??
        res.items.find((i) => i.latestSubmission);
      if (firstTarget?.latestSubmission) {
        await selectSubmission(firstTarget.latestSubmission.id);
      }
    }
  } catch (e) {
    queueError.value = (e as Error).message;
  } finally {
    queueLoading.value = false;
  }
}

async function loadTemplates() {
  try {
    const res = await apiV2("/teacher/comment-templates");
    templates.value = res.items ?? [];
  } catch {
    templates.value = [];
  }
}

function mapVerdictToStatus(verdict?: string): CriterionReviewDraft["status"] {
  if (verdict === "met") return "achieved";
  if (verdict === "partial") return "partial";
  if (verdict === "unmet") return "needs_revision";
  return "pending";
}

function inferDecision(
  src: Partial<CriterionReviewDraft> | undefined,
  hasFinding: boolean,
): CandidateDecision {
  if (src?.decision) return src.decision;
  if (src?.source === "ai_adopted") return "adopted";
  if (src?.source === "ai_edited") return "revised";
  if (!hasFinding && src?.status && src.status !== "pending") return "adopted";
  return "pending";
}

function initFormFromSubmission(detail: CourseSubmissionDetailResponse) {
  const reqs = detail.task?.config?.requirements ?? [];
  const latestEval = detail.evaluations?.[0] ?? null;
  const subId = detail.submission.id;
  const succeeded = detail.analyses?.find((a) => a.status === "succeeded") ?? null;
  const findingMap = new Map<string, CourseReportFinding>();
  for (const f of succeeded?.report?.findings ?? []) {
    findingMap.set(f.requirementId, f);
  }

  let local: LocalGradingDraft | null = null;
  try {
    const raw = localStorage.getItem(draftStorageKey(subId));
    if (raw) local = JSON.parse(raw) as LocalGradingDraft;
  } catch {
    local = null;
  }

  const serverReviews = Array.isArray(latestEval?.criterion_reviews)
    ? latestEval.criterion_reviews
    : [];

  criterionReviews.value = reqs.map((req) => {
    const fromLocal = local?.criterionReviews?.find((x) => x.requirementId === req.id);
    const fromServer = serverReviews.find((x) => x.requirementId === req.id);
    const src = fromLocal ?? fromServer;
    const f = findingMap.get(req.id);
    return {
      requirementId: req.id,
      title: req.title,
      status: src?.status ?? (f ? mapVerdictToStatus(f.verdict) : "pending"),
      score: toFiniteNumber(src?.score),
      maxScore: toFiniteNumber(src?.maxScore ?? req.maxScore),
      comment: src?.comment ?? "",
      source: src?.source ?? "manual",
      decision: inferDecision(src, !!f),
      originalAiText: src?.originalAiText ?? (f?.suggestion ? `建议：${f.suggestion}` : f?.explanation),
      revisedBy: src?.revisedBy ?? undefined,
      revisedAt: src?.revisedAt ?? undefined,
      evidence: Array.isArray(src?.evidence) && src.evidence.length
        ? src.evidence
        : Array.isArray(f?.evidence)
          ? f.evidence
          : [],
    };
  });

  inlineComments.value = local?.inlineComments
    ? [...local.inlineComments]
    : Array.isArray(latestEval?.inline_comments)
      ? [...latestEval.inline_comments]
      : [];
  feedback.value = local?.feedback ?? latestEval?.feedback ?? "";
  outcome.value = local?.outcome ?? latestEval?.outcome ?? "pending";
  manualScore.value =
    local?.manualScore !== undefined
      ? toFiniteNumber(local.manualScore)
      : toFiniteNumber(latestEval?.score);
  manualMaxScore.value =
    toFiniteNumber(local?.manualMaxScore) ?? toFiniteNumber(latestEval?.max_score) ?? 100;
  selectedAnalysisId.value =
    local?.selectedAnalysisId ?? latestEval?.analysis_id ?? succeeded?.id ?? null;
  editingReqId.value = "";
  const queryReq = typeof route.query.req === "string" ? route.query.req : "";
  const matchedQueryReq = queryReq
    ? criterionReviews.value.find((c) => c.requirementId === queryReq)?.requirementId
    : undefined;
  activeCardId.value =
    matchedQueryReq ??
    criterionReviews.value.find((c) => c.decision === "revised")?.requirementId ??
    criterionReviews.value[0]?.requirementId ??
    "";
}

async function selectSubmission(subId: string) {
  if (!subId) return;
  if (selectedSubmissionId.value && selectedSubmissionId.value !== subId) {
    if (feedback.value.trim() || inlineComments.value.length) saveLocalDraft();
  }
  selectedSubmissionId.value = subId;
  void router.replace({ query: { ...route.query, submission: subId } });
  subLoading.value = true;
  centerTab.value = "code";
  diffData.value = null;
  highlightRange.value = null;
  fileContents.value = {};
  receiptOpen.value = false;

  try {
    const detail = (await apiV2(
      `/course-submissions/${subId}`,
    )) as CourseSubmissionDetailResponse;
    subData.value = detail;
    initFormFromSubmission(detail);
    const firstFile = detail.snapshot?.manifest?.[0]?.path ?? "";
    activePath.value = firstFile;
    if (firstFile) await loadFileContent(subId, firstFile);

    const queryReq = typeof route.query.req === "string" ? route.query.req : "";
    if (queryReq) {
      const targetCrit = criterionReviews.value.find((c) => c.requirementId === queryReq);
      const firstEv = targetCrit?.evidence?.[0];
      if (targetCrit && firstEv) {
        await jumpToEvidence(targetCrit.requirementId, firstEv.path, firstEv.start, firstEv.end);
      } else if (targetCrit) {
        activeCardId.value = targetCrit.requirementId;
        await nextTick();
        deskRef.value
          ?.querySelector<HTMLElement>(`[data-req-card="${targetCrit.requirementId}"]`)
          ?.scrollIntoView({ block: "nearest" });
      }
    }
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    subLoading.value = false;
  }
}

async function loadFileContent(subId: string, path: string) {
  if (!path) return;
  activePath.value = path;
  if (Object.hasOwn(fileContents.value, path)) return;
  fileLoading.value = true;
  try {
    const res = await apiV2(
      `/course-submissions/${subId}/source?path=${encodeURIComponent(path)}`,
    );
    fileContents.value = { ...fileContents.value, [path]: res.content };
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    fileLoading.value = false;
  }
}

function computeTetherNow() {
  const desk = deskRef.value;
  if (
    !desk ||
    viewMode.value !== "studio" ||
    centerTab.value !== "code" ||
    !activeCardId.value ||
    !highlightRange.value ||
    window.innerWidth <= 1180
  ) {
    tetherPath.value = "";
    tetherEndpoints.value = null;
    return;
  }

  const cardEl = desk.querySelector<HTMLElement>(`[data-req-card="${activeCardId.value}"]`);
  const lineEl = desk.querySelector<HTMLElement>(
    `.code-pane [data-line="${highlightRange.value.start}"]`,
  );
  const codePane = desk.querySelector<HTMLElement>(".code-pane");
  const rvPane = desk.querySelector<HTMLElement>(".rv");
  if (!cardEl || !lineEl || !codePane || !rvPane) {
    tetherPath.value = "";
    tetherEndpoints.value = null;
    return;
  }

  const deskRect = desk.getBoundingClientRect();
  const cardRect = cardEl.getBoundingClientRect();
  const lineRect = lineEl.getBoundingClientRect();
  const codePaneRect = codePane.getBoundingClientRect();
  const rvPaneRect = rvPane.getBoundingClientRect();

  const visibleCardTop = Math.max(cardRect.top, rvPaneRect.top);
  const visibleCardBot = Math.min(cardRect.bottom, rvPaneRect.bottom);
  const y2Raw = lineRect.top + lineRect.height * 0.5;

  // 若任一端完全滚出其容器视口则隐藏光束，避免穿模到表头或签发栏
  if (
    visibleCardBot - visibleCardTop < 20 ||
    y2Raw < codePaneRect.top + 4 ||
    y2Raw > codePaneRect.bottom - 4
  ) {
    tetherPath.value = "";
    tetherEndpoints.value = null;
    return;
  }

  const y1Raw = Math.min(visibleCardBot - 10, visibleCardTop + Math.min(32, (visibleCardBot - visibleCardTop) * 0.45));
  const x1 = cardRect.left - deskRect.left;
  const y1 = y1Raw - deskRect.top;
  const x2 = Math.max(codePaneRect.left - deskRect.left + 56, codePaneRect.right - deskRect.left - 8);
  const y2 = y2Raw - deskRect.top;
  const ctrlSpan = Math.max(36, Math.abs(x1 - x2) * 0.55);

  tetherEndpoints.value = { x1, y1, x2, y2 };
  tetherPath.value = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 - ctrlSpan).toFixed(1)} ${y1.toFixed(1)}, ${(x2 + ctrlSpan).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

function scheduleTetherSync(followMs = 0) {
  if (followMs > 0) {
    tetherFollowUntil = Math.max(tetherFollowUntil, performance.now() + followMs);
  }
  if (tetherRaf !== null) return;
  const tick = () => {
    computeTetherNow();
    if (performance.now() < tetherFollowUntil) {
      tetherRaf = window.requestAnimationFrame(tick);
    } else {
      tetherRaf = null;
    }
  };
  tetherRaf = window.requestAnimationFrame(tick);
}

async function jumpToEvidence(reqId: string, path: string, start: number, end: number) {
  activeCardId.value = reqId;
  centerTab.value = "code";
  highlightRange.value = null;
  if (selectedSubmissionId.value) {
    await loadFileContent(selectedSubmissionId.value, path);
  }
  highlightRange.value = { start, end: end || start };
  await nextTick();
  const cardEl = deskRef.value?.querySelector<HTMLElement>(`[data-req-card="${reqId}"]`);
  cardEl?.scrollIntoView({ block: "nearest" });
  scheduleTetherSync(680);
}

async function selectCandidateCard(item: CriterionReviewDraft) {
  activeCardId.value = item.requirementId;
  const refs = item.evidence.length
    ? item.evidence
    : findingsByReq.value.get(item.requirementId)?.evidence ?? [];
  if (refs.length && centerTab.value === "code") {
    const first = refs[0];
    await jumpToEvidence(item.requirementId, first.path, first.start, first.end);
  } else {
    highlightRange.value = null;
    scheduleTetherSync(120);
  }
}

function toggleRosterCollapsed() {
  rosterCollapsed.value = !rosterCollapsed.value;
  rosterCollapsedBeforeDiff = null;
  void nextTick(() => scheduleTetherSync(180));
}

function scrollToReviewPane() {
  reviewColRef.value?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function switchCenterTab(tab: "code" | "prev_diff" | "base_diff") {
  centerTab.value = tab;
  if (tab === "code") {
    if (rosterCollapsedBeforeDiff !== null) {
      rosterCollapsed.value = rosterCollapsedBeforeDiff;
      rosterCollapsedBeforeDiff = null;
      void nextTick(() => scheduleTetherSync(180));
    }
    return;
  }
  if (window.innerWidth <= 1480 && !rosterCollapsed.value) {
    rosterCollapsedBeforeDiff = false;
    rosterCollapsed.value = true;
  }
  const baseId =
    tab === "prev_diff"
      ? currentQueueItem.value?.latestSubmission?.previousSubmissionId
      : subData.value?.submission?.base_submission_id;
  if (!baseId || !selectedSubmissionId.value) {
    diffData.value = null;
    return;
  }
  diffLoading.value = true;
  try {
    diffData.value = await apiV2(
      `/course-submissions/${selectedSubmissionId.value}/diff?base=${baseId}`,
    );
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    diffLoading.value = false;
  }
}

async function copyActiveSource() {
  const code = activePath.value ? fileContents.value[activePath.value] : "";
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    codeCopied.value = true;
    setTimeout(() => {
      codeCopied.value = false;
    }, 1600);
  } catch {
    codeCopied.value = false;
  }
}

function autoRecalcOutcome() {
  if (!criterionReviews.value.length) return;
  if (
    criterionReviews.value.some(
      (c) => c.status === "needs_revision" || c.status === "partial",
    )
  ) {
    outcome.value = "needs_revision";
  } else if (criterionReviews.value.every((c) => c.status === "achieved")) {
    outcome.value = "achieved";
  }
}

function cycleCriterionStatus(item: CriterionReviewDraft) {
  const order: Array<CriterionReviewDraft["status"]> = [
    "achieved",
    "partial",
    "needs_revision",
  ];
  const idx = order.indexOf(item.status);
  item.status = order[(idx + 1) % order.length];
  autoRecalcOutcome();
  saveLocalDraft();
}

function decideAdopt(item: CriterionReviewDraft, finding?: CourseReportFinding) {
  activeCardId.value = item.requirementId;
  editingReqId.value = "";
  item.decision = "adopted";
  if (finding) {
    item.status = mapVerdictToStatus(finding.verdict);
    item.source = "ai_adopted";
    item.evidence = Array.isArray(finding.evidence) ? finding.evidence : item.evidence;
    item.comment = finding.suggestion
      ? `${finding.explanation} 建议：${finding.suggestion}`
      : finding.explanation;
    if (latestSucceededAnalysis.value) {
      selectedAnalysisId.value = latestSucceededAnalysis.value.id;
    }
  } else if (item.status === "pending") {
    item.status = "achieved";
    item.source = "manual";
  }
  autoRecalcOutcome();
  saveLocalDraft();
}

function startRevise(item: CriterionReviewDraft, finding?: CourseReportFinding) {
  activeCardId.value = item.requirementId;
  editingReqId.value = item.requirementId;
  const aiLine = finding?.suggestion
    ? `建议：${finding.suggestion}`
    : finding?.explanation ?? "";
  if (!item.originalAiText && aiLine) {
    item.originalAiText = aiLine;
  }
  reviseBuffer.value =
    item.decision === "revised" && item.comment
      ? item.comment
      : finding?.suggestion
        ? `建议：${finding.suggestion}`
        : item.comment;
}

function confirmRevise(item: CriterionReviewDraft, finding?: CourseReportFinding) {
  const text = reviseBuffer.value.trim();
  if (!text) {
    toast.warning("请填写修订后的意见");
    return;
  }
  const aiLine = finding?.suggestion
    ? `建议：${finding.suggestion}`
    : finding?.explanation ?? "";
  item.decision = "revised";
  item.source = finding ? "ai_edited" : "manual";
  if (aiLine && !item.originalAiText) item.originalAiText = aiLine;
  item.comment = text;
  item.revisedBy = teacherShort.value;
  item.revisedAt = nowClock();
  if (item.status === "pending") {
    item.status = finding ? mapVerdictToStatus(finding.verdict) : "achieved";
  }
  if (finding && latestSucceededAnalysis.value) {
    selectedAnalysisId.value = latestSucceededAnalysis.value.id;
  }
  editingReqId.value = "";
  autoRecalcOutcome();
  saveLocalDraft();
}

function decideReject(item: CriterionReviewDraft) {
  activeCardId.value = item.requirementId;
  editingReqId.value = "";
  item.decision = "rejected";
  item.source = "manual";
  item.comment = "";
  saveLocalDraft();
}

function adoptAllFindings() {
  const report = latestSucceededAnalysis.value?.report;
  if (!report?.findings?.length) return;
  for (const r of criterionReviews.value) {
    const f = findingsByReq.value.get(r.requirementId);
    if (f && r.decision === "pending") {
      decideAdopt(r, f);
    }
  }
  if (!feedback.value.trim()) {
    feedback.value = report.summary;
  }
  autoRecalcOutcome();
  saveLocalDraft();
  toast.success("已将待定候选采纳至草稿，请复核后签发");
}

function convertFindingToInlineComment(item: CriterionReviewDraft, finding?: CourseReportFinding) {
  const first = item.evidence?.[0] ?? finding?.evidence?.[0];
  if (!first) {
    toast.warning("该条候选暂无源码行号定位");
    return;
  }
  const body =
    item.decision === "revised" && item.comment
      ? `[${item.requirementId}] ${item.comment}`
      : `[${item.requirementId}] ${finding?.explanation ?? item.title}${finding?.suggestion ? `\n建议：${finding.suggestion}` : ""}`;
  const comment: InlineCodeComment = {
    id: crypto.randomUUID(),
    path: first.path,
    startLine: first.start,
    endLine: first.end || first.start,
    body,
    severity:
      item.status === "needs_revision"
        ? "issue"
        : item.status === "achieved"
          ? "info"
          : "warning",
    origin: item.decision === "revised" ? "teacher" : "ai_adopted",
  };
  inlineComments.value = [...inlineComments.value, comment];
  saveLocalDraft();
  void jumpToEvidence(item.requirementId, first.path, first.start, first.end);
  toast.success(`已在 ${shortFileName(first.path)}:${first.start} 添加行内批注`);
}

function onAddInlineComment(comment: Omit<InlineCodeComment, "id">) {
  inlineComments.value = [
    ...inlineComments.value,
    { ...comment, id: crypto.randomUUID() },
  ];
  saveLocalDraft();
  toast.success(`已在 ${shortFileName(comment.path)}:${comment.startLine} 添加批注`);
}

function onRemoveInlineComment(id: string) {
  inlineComments.value = inlineComments.value.filter((c) => c.id !== id);
  saveLocalDraft();
}

function insertSnippet(content: string, templateId?: string) {
  feedback.value = feedback.value.trim() ? `${feedback.value.trim()}\n${content}` : content;
  saveLocalDraft();
  if (templateId) {
    void apiV2(`/teacher/comment-templates/${templateId}/use`, { method: "POST" }).catch(() => {});
  }
}

async function createTemplate() {
  if (!newTemplateLabel.value.trim() || !newTemplateContent.value.trim()) return;
  try {
    const created = await apiV2("/teacher/comment-templates", {
      method: "POST",
      body: JSON.stringify({
        label: newTemplateLabel.value.trim(),
        content: newTemplateContent.value.trim(),
        category: "general",
      }),
    });
    templates.value = [created, ...templates.value];
    newTemplateLabel.value = "";
    newTemplateContent.value = "";
    showAddTemplate.value = false;
    toast.success("已保存为常用评语");
  } catch (e) {
    toast.error((e as Error).message);
  }
}

async function deleteTemplate(id: string) {
  try {
    await apiV2(`/teacher/comment-templates/${id}`, { method: "DELETE" });
    templates.value = templates.value.filter((t) => t.id !== id);
    toast.info("已移除该常用评语");
  } catch (e) {
    toast.error((e as Error).message);
  }
}

async function triggerSingleAnalysis() {
  const recipient = queueData.value?.teacherRecipient;
  if (!recipient || !selectedSubmissionId.value || analyzingSingle.value) return;
  analyzingSingle.value = true;
  try {
    await apiV2(`/course-submissions/${selectedSubmissionId.value}/analyses`, {
      method: "POST",
      body: JSON.stringify({
        recipientHash: recipient.hash,
        confirmed: true,
      }),
    });
    toast.info("已发起 AI 候选生成");
    const detail = (await apiV2(
      `/course-submissions/${selectedSubmissionId.value}`,
    )) as CourseSubmissionDetailResponse;
    subData.value = detail;
    void loadQueue(true);
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    analyzingSingle.value = false;
  }
}

async function onAnalysisStreamDone(payload: { status: string }) {
  if (!selectedSubmissionId.value) return;
  const detail = (await apiV2(
    `/course-submissions/${selectedSubmissionId.value}`,
  )) as CourseSubmissionDetailResponse;
  subData.value = detail;
  if (payload.status === "succeeded") {
    initFormFromSubmission(detail);
    toast.success("AI 候选已生成，请逐条采纳、修订或驳回");
  }
  void loadQueue(true);
}

function buildSynthesizedFeedback(): string {
  if (feedback.value.trim()) return feedback.value.trim();
  const filled = criterionReviews.value
    .filter((c) => c.decision !== "rejected" && (c.comment.trim() || c.status !== "pending"))
    .map((c) => {
      const st =
        ({
          achieved: "符合",
          partial: "部分符合",
          needs_revision: "需修改",
          pending: "待定",
        })[c.status];
      return `${c.requirementId}（${st}）${c.comment.trim() ? `：${c.comment.trim()}` : ""}`;
    });
  return filled.join("\n");
}

async function submitEvaluation(publishImmediately: boolean, advanceNext = false) {
  if (!selectedSubmissionId.value || saving.value) return;
  const finalFeedback = buildSynthesizedFeedback();
  if (!finalFeedback) {
    toast.warning("请先填写教师总评，或对至少一条候选执行「采纳 / 修订」");
    return;
  }
  if (outcome.value === "pending" && publishImmediately) {
    autoRecalcOutcome();
    if (outcome.value === "pending") outcome.value = "achieved";
  }
  saving.value = true;
  try {
    const cleanScore = toFiniteNumber(manualScore.value);
    const cleanMaxScore = toFiniteNumber(manualMaxScore.value) ?? 100;
    const cleanCriteria = criterionReviews.value.map((c) => {
      const entry: Record<string, unknown> = {
        requirementId: c.requirementId,
        status: c.status,
        score: toFiniteNumber(c.score),
        maxScore: toFiniteNumber(c.maxScore),
        comment: typeof c.comment === "string" ? c.comment : "",
        source: c.source,
        decision: c.decision,
        evidence: (c.evidence ?? [])
          .filter((ev) => ev && typeof ev.path === "string" && ev.path.trim())
          .slice(0, 10)
          .map((ev) => ({
            path: ev.path.trim(),
            start: Math.max(1, Math.trunc(Number(ev.start) || 1)),
            end: Math.max(1, Math.trunc(Number(ev.end || ev.start) || 1)),
          })),
      };
      if (typeof c.originalAiText === "string" && c.originalAiText.length > 0) {
        entry.originalAiText = c.originalAiText.slice(0, 3000);
      }
      if (typeof c.revisedBy === "string" && c.revisedBy.length > 0) {
        entry.revisedBy = c.revisedBy.slice(0, 80);
      }
      if (typeof c.revisedAt === "string" && c.revisedAt.length > 0) {
        entry.revisedAt = c.revisedAt.slice(0, 64);
      }
      return entry;
    });
    const cleanInlineComments = inlineComments.value
      .filter((ic) => ic && ic.path && ic.body?.trim())
      .map((ic) => ({
        id: String(ic.id),
        path: String(ic.path),
        startLine: Math.max(1, Math.trunc(Number(ic.startLine) || 1)),
        endLine: Math.max(1, Math.trunc(Number(ic.endLine || ic.startLine) || 1)),
        body: ic.body.trim().slice(0, 2000),
        severity: ic.severity ?? "warning",
        origin: ic.origin ?? "teacher",
      }));
    await apiV2(`/course-submissions/${selectedSubmissionId.value}/evaluations`, {
      method: "POST",
      body: JSON.stringify({
        feedback: finalFeedback,
        outcome: outcome.value,
        analysisId: selectedAnalysisId.value || null,
        criterionReviews: cleanCriteria,
        inlineComments: cleanInlineComments,
        score: cleanScore,
        maxScore: cleanScore !== null ? cleanMaxScore : null,
        publishImmediately,
      }),
    });
    clearLocalDraft(selectedSubmissionId.value);
    const studentName = currentQueueItem.value?.subjectName ?? "当前学生";
    toast.success(
      publishImmediately
        ? `已签发 ${studentName} 的评价`
        : `已保存 ${studentName} 的草稿`,
    );
    await loadQueue(true);
    if (advanceNext) {
      const nextPending =
        queueItems.value.find(
          (i) =>
            i.latestSubmission &&
            i.latestSubmission.id !== selectedSubmissionId.value &&
            i.queueState !== "published",
        ) ?? null;
      if (nextPending?.latestSubmission) {
        await selectSubmission(nextPending.latestSubmission.id);
      } else {
        const detail = await apiV2(`/course-submissions/${selectedSubmissionId.value}`);
        subData.value = detail;
        toast.info("本任务所有已提交作业均已签发完毕");
      }
    } else {
      const detail = await apiV2(`/course-submissions/${selectedSubmissionId.value}`);
      subData.value = detail;
    }
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    saving.value = false;
  }
}

function stepStudent(delta: 1 | -1) {
  const list = submittedQueue.value;
  if (!list.length) return;
  const idx = list.findIndex((i) => i.latestSubmission?.id === selectedSubmissionId.value);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  const nextId = list[nextIdx]?.latestSubmission?.id;
  if (nextId) void selectSubmission(nextId);
}

// 三栏自由拖拽分栏状态（持久化至 localStorage）
const PANE_STORAGE_KEY = "codelab.grading.panes.v1";
const DEFAULT_ROSTER_W = 228;
const DEFAULT_REVIEW_W = 406;
const rosterWidth = ref(DEFAULT_ROSTER_W);
const reviewWidth = ref(DEFAULT_REVIEW_W);
const draggingPane = ref<"roster" | "review" | null>(null);

function loadPaneWidths() {
  try {
    const raw = window.localStorage.getItem(PANE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { roster?: number; review?: number };
    if (typeof parsed.roster === "number") {
      rosterWidth.value = Math.min(340, Math.max(180, Math.round(parsed.roster)));
    }
    if (typeof parsed.review === "number") {
      reviewWidth.value = Math.min(620, Math.max(320, Math.round(parsed.review)));
    }
  } catch {
    /* ignore storage error */
  }
}

function savePaneWidths() {
  try {
    window.localStorage.setItem(
      PANE_STORAGE_KEY,
      JSON.stringify({ roster: rosterWidth.value, review: reviewWidth.value }),
    );
  } catch {
    /* ignore storage error */
  }
}

function resetPaneWidth(pane: "roster" | "review") {
  if (pane === "roster") rosterWidth.value = DEFAULT_ROSTER_W;
  else reviewWidth.value = DEFAULT_REVIEW_W;
  savePaneWidths();
  void nextTick(() => scheduleTetherSync(120));
}

function startPaneDrag(pane: "roster" | "review", event: PointerEvent) {
  if (window.innerWidth <= 1180) return;
  event.preventDefault();
  draggingPane.value = pane;
  const startX = event.clientX;
  const startW = pane === "roster" ? rosterWidth.value : reviewWidth.value;
  document.body.style.cursor = "col-resize";
  document.body.style.userSelect = "none";

  const onMove = (e: PointerEvent) => {
    const dx = e.clientX - startX;
    if (pane === "roster") {
      rosterWidth.value = Math.min(340, Math.max(180, Math.round(startW + dx)));
    } else {
      reviewWidth.value = Math.min(620, Math.max(320, Math.round(startW - dx)));
    }
    scheduleTetherSync();
  };

  const onUp = () => {
    draggingPane.value = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    savePaneWidths();
    scheduleTetherSync(100);
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function onSplitterKeydown(pane: "roster" | "review", event: KeyboardEvent) {
  const step = event.shiftKey ? 32 : 16;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    if (pane === "roster") rosterWidth.value = Math.max(180, rosterWidth.value - step);
    else reviewWidth.value = Math.min(620, reviewWidth.value + step);
    savePaneWidths();
    scheduleTetherSync(100);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    if (pane === "roster") rosterWidth.value = Math.min(340, rosterWidth.value + step);
    else reviewWidth.value = Math.max(320, reviewWidth.value - step);
    savePaneWidths();
    scheduleTetherSync(100);
  } else if (event.key === "Home") {
    event.preventDefault();
    resetPaneWidth(pane);
  }
}

const deskGridStyle = computed(() => ({
  "--desk-roster-w": rosterCollapsed.value ? "0px" : `${rosterWidth.value}px`,
  "--desk-review-w": `${reviewWidth.value}px`,
}));

function focusCriterionByIndex(idx: number) {
  const crit = criterionReviews.value[idx];
  if (!crit) return;
  activeCardId.value = crit.requirementId;
  const ev = crit.evidence?.[0];
  if (ev) {
    void jumpToEvidence(crit.requirementId, ev.path, ev.start, ev.end);
  } else {
    void nextTick(() => {
      deskRef.value
        ?.querySelector<HTMLElement>(`[data-req-card="${crit.requirementId}"]`)
        ?.scrollIntoView({ block: "nearest" });
      scheduleTetherSync(160);
    });
  }
}

function onKeydown(event: KeyboardEvent) {
  if (viewMode.value !== "studio" || batchModalOpen.value) return;
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    void submitEvaluation(true, true);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    void submitEvaluation(false, false);
    return;
  }
  const tag = (document.activeElement as HTMLElement | null)?.tagName;
  if (tag && ["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  if (event.key === "j" || event.key === "J") {
    event.preventDefault();
    stepStudent(1);
  } else if (event.key === "k" || event.key === "K") {
    event.preventDefault();
    stepStudent(-1);
  } else if (event.key === "d" || event.key === "D") {
    if (currentQueueItem.value?.latestSubmission?.previousSubmissionId) {
      event.preventDefault();
      void switchCenterTab(centerTab.value === "prev_diff" ? "code" : "prev_diff");
    }
  } else if (/^[1-9]$/.test(event.key)) {
    const idx = Number(event.key) - 1;
    if (idx < criterionReviews.value.length) {
      event.preventDefault();
      focusCriterionByIndex(idx);
    }
  }
}

watch(
  () => [feedback.value, outcome.value, manualScore.value],
  () => {
    if (selectedSubmissionId.value && subData.value) saveLocalDraft();
  },
);

const onDeskScrollOrResize = () => scheduleTetherSync();

watch(
  () => [activeCardId.value, highlightRange.value, centerTab.value, viewMode.value],
  () => {
    void nextTick(() => scheduleTetherSync(300));
  },
);

onMounted(async () => {
  loadPaneWidths();
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("resize", onDeskScrollOrResize, { passive: true });
  document.addEventListener("scroll", onDeskScrollOrResize, { capture: true, passive: true });
  await Promise.all([loadQueue(!!selectedSubmissionId.value), loadTemplates()]);
  if (selectedSubmissionId.value) {
    await selectSubmission(selectedSubmissionId.value);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("resize", onDeskScrollOrResize);
  document.removeEventListener("scroll", onDeskScrollOrResize, { capture: true });
  if (tetherRaf !== null) window.cancelAnimationFrame(tetherRaf);
});

const statusTagLabel: Record<CriterionReviewDraft["status"], string> = {
  achieved: "符合",
  partial: "部分",
  needs_revision: "需修改",
  pending: "待定",
};
const statusTagClass: Record<CriterionReviewDraft["status"], string> = {
  achieved: "pass",
  partial: "wait",
  needs_revision: "fix",
  pending: "mute",
};
</script>

<template>
  <div v-if="!isTeacher" class="studio-forbidden">
    <p>批改台仅对任课教师开放。</p>
    <RouterLink :to="`/course-tasks/${taskId}`" class="nb-btn primary">返回任务</RouterLink>
  </div>

  <section v-else class="grading-studio" aria-label="课程作业批改台">
    <!-- 顶部任务栏 -->
    <div class="taskbar">
      <RouterLink :to="`/course-tasks/${taskId}`" class="nb-btn quiet sm">
        <ChevronLeft :size="15" aria-hidden="true" />返回任务
      </RouterLink>
      <template v-if="queueData">
        <h1>{{ queueData.task.config.title }}</h1>
        <span class="meta">
          应交 <b>{{ queueData.summary.expected }}</b> · 已交
          <b>{{ queueData.summary.submitted }}</b> · 已发布
          <b>{{ queueData.summary.published }}</b>
          <template v-if="queueData.task.config.dueAt">
            · 截止 {{ fmtTime(queueData.task.config.dueAt) }}
          </template>
        </span>
      </template>
      <div class="right">
        <div v-sliding-pill class="nb-seg" role="group" aria-label="视图">
          <button
            type="button"
            class="nb-seg-btn"
            :aria-pressed="viewMode === 'studio'"
            @click="viewMode = 'studio'"
          >
            逐份批改
          </button>
          <button
            type="button"
            class="nb-seg-btn"
            :aria-pressed="viewMode === 'gradebook'"
            @click="viewMode = 'gradebook'"
          >
            成绩表
          </button>
        </div>
        <button
          v-if="!session.teacherTrial"
          type="button"
          class="nb-btn sm"
          @click="batchModalOpen = true"
        >
          批量生成 AI 候选
        </button>
        <a
          v-if="viewMode === 'studio'"
          :href="`/api/v2/course-tasks/${taskId}/export`"
          class="nb-btn sm"
        >
          <Download :size="14" aria-hidden="true" />导出 CSV
        </a>
      </div>
    </div>

    <p v-if="queueError" class="gs-error" role="alert">
      {{ queueError }}
      <button type="button" class="nb-btn sm" @click="loadQueue(true)">重试</button>
    </p>

    <!-- 全班成绩表模式 -->
    <div v-if="viewMode === 'gradebook'" class="gs-gradebook-shell">
      <TaskGradebookTable
        :task-id="taskId"
        :items="queueItems"
        @pick="(id) => { viewMode = 'studio'; selectSubmission(id); }"
      />
    </div>

    <!-- 逐份批改三栏模式 -->
    <template v-else>
      <div
        ref="deskRef"
        class="desk"
        :class="{ 'is-resizing': !!draggingPane, 'is-roster-collapsed': rosterCollapsed }"
        :style="deskGridStyle"
      >
        <!-- 实时动态 SVG 贝塞尔光学证据连线层（连接激活评语卡与目标源码行） -->
        <svg v-if="tetherPath && tetherEndpoints" class="desk-tether-svg" aria-hidden="true">
          <path :d="tetherPath" class="tether-halo" fill="none" />
          <path :d="tetherPath" class="tether-core fx-beam-line" fill="none" />
          <circle :cx="tetherEndpoints.x1" :cy="tetherEndpoints.y1" r="4" class="tether-node" />
          <circle :cx="tetherEndpoints.x2" :cy="tetherEndpoints.y2" r="4" class="tether-node" />
        </svg>

        <!-- 左栏：学生行列表 -->
        <section class="col col-roster" aria-label="学生">
          <div class="roster-tools">
            <label class="nb-field">
              <Search :size="15" aria-hidden="true" />
              <input
                v-model="queueSearch"
                type="search"
                class="nb-bare-input"
                placeholder="搜索学生"
                aria-label="搜索学生"
              />
            </label>
            <div v-sliding-pill class="chips" role="group" aria-label="筛选">
              <button
                type="button"
                class="chip"
                :aria-pressed="queueFilter === 'all'"
                @click="queueFilter = 'all'"
              >
                全部<span class="n">{{ filterCounts.all }}</span>
              </button>
              <button
                type="button"
                class="chip"
                :aria-pressed="queueFilter === 'pending'"
                @click="queueFilter = 'pending'"
              >
                待评<span class="n">{{ filterCounts.pending }}</span>
              </button>
              <button
                type="button"
                class="chip"
                :aria-pressed="queueFilter === 'published'"
                @click="queueFilter = 'published'"
              >
                已发布<span class="n">{{ filterCounts.published }}</span>
              </button>
              <button
                type="button"
                class="chip"
                :aria-pressed="queueFilter === 'unsubmitted'"
                @click="queueFilter = 'unsubmitted'"
              >
                未交<span class="n">{{ filterCounts.unsubmitted }}</span>
              </button>
            </div>
          </div>

          <ul class="roster">
            <li v-if="queueLoading" class="roster-empty">正在读取全班提交…</li>
            <li v-else-if="!filteredQueue.length" class="roster-empty">没有匹配的学生</li>
            <li v-for="item in filteredQueue" :key="item.subjectId ?? item.subjectName">
              <button
                type="button"
                class="roster-row"
                :aria-current="item.latestSubmission?.id === selectedSubmissionId ? 'true' : undefined"
                :disabled="!item.latestSubmission"
                @click="item.latestSubmission && selectSubmission(item.latestSubmission.id)"
              >
                <span class="name">{{ item.subjectName }}</span>
                <span class="ver">{{ item.latestSubmission ? `V${item.latestSubmission.sequence}` : "—" }}</span>
                <span class="st">
                  <span
                    class="nb-tag"
                    :class="
                      item.queueState === 'published'
                        ? 'pass'
                        : item.queueState === 'pending_review' || item.queueState === 'draft'
                          ? 'wait'
                          : 'mute'
                    "
                  >
                    {{
                      ({
                        published: "已发布",
                        draft: "待复核",
                        pending_review: "待复核",
                        unsubmitted: "未提交",
                      })[item.queueState]
                    }}
                  </span>
                  <span v-if="item.queueState !== 'published' && item.latestAnalysis?.summary">
                    候选 {{ item.latestAnalysis.summary.total }} 条
                  </span>
                  <span v-if="hasLocalDraft(item.latestSubmission?.id)">· 草稿未存</span>
                  <span
                    v-if="item.latestEvaluation?.score !== null && item.latestEvaluation?.score !== undefined"
                    class="score"
                  >
                    {{ item.latestEvaluation.score }}
                  </span>
                </span>
              </button>
            </li>
          </ul>

          <div class="keys">
            <kbd>J</kbd> <kbd>K</kbd> 切学生 · <kbd>1</kbd>–<kbd>9</kbd> 定位标准 · <kbd>D</kbd> 对比<br />
            <kbd>Ctrl</kbd>+<kbd>S</kbd> 存草稿 · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> 签发下一位
          </div>
          <div
            class="pane-splitter splitter-roster"
            :class="{ 'is-dragging': draggingPane === 'roster' }"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖拽调整学生列表栏宽度（双击复原）"
            :aria-valuenow="rosterWidth"
            aria-valuemin="180"
            aria-valuemax="340"
            tabindex="0"
            title="拖拽调整栏宽 · 双击复原"
            @pointerdown="startPaneDrag('roster', $event)"
            @dblclick="resetPaneWidth('roster')"
            @keydown="onSplitterKeydown('roster', $event)"
          />
        </section>

        <!-- 中栏：固定版本源码与版本对比 -->
        <section class="col col-source" aria-label="提交源码">
          <div v-if="!selectedSubmissionId" class="col-empty">
            <p>{{ queueLoading ? "正在读取提交记录…" : "从左侧选择一位已提交的学生开始复核。" }}</p>
          </div>

          <template v-else-if="subData">
            <div class="src-head">
              <button
                type="button"
                class="step-icon-btn roster-toggle-btn"
                :aria-label="rosterCollapsed ? '展开学生列表' : '收起学生列表'"
                :title="rosterCollapsed ? '展开学生列表' : '收起学生列表以扩大代码区'"
                @click="toggleRosterCollapsed"
              >
                <PanelLeftOpen v-if="rosterCollapsed" :size="15" aria-hidden="true" />
                <PanelLeftClose v-else :size="15" aria-hidden="true" />
              </button>
              <div class="step-pair" role="group" aria-label="切换学生">
                <button
                  type="button"
                  class="step-icon-btn"
                  aria-label="上一位"
                  title="上一位学生 (K)"
                  @click="stepStudent(-1)"
                >
                  <ChevronLeft :size="15" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="step-icon-btn"
                  aria-label="下一位"
                  title="下一位学生 (J)"
                  @click="stepStudent(1)"
                >
                  <ChevronRight :size="15" aria-hidden="true" />
                </button>
              </div>
              <div class="src-who-wrap">
                <div class="who">
                  {{ subData.submission.subject_name }} · V{{ subData.submission.sequence }}
                </div>
                <div class="sub">
                  {{ fmtTime(subData.submission.accepted_at) }} 固定 ·
                  {{ subData.snapshot.manifest.length }} 个文件
                  <template v-if="snapshotTotalBytes"> · {{ snapshotTotalBytes.toLocaleString() }} B</template>
                </div>
              </div>

              <div class="right">
                <button
                  type="button"
                  class="nb-btn sm jump-review-btn"
                  @click="scrollToReviewPane"
                >
                  <ArrowDown :size="13" aria-hidden="true" />
                  {{ decisionStats.pending > 0 ? `复核区（待定 ${decisionStats.pending}）` : "前往复核" }}
                </button>
                <button
                  type="button"
                  class="nb-btn sm receipt-trigger"
                  :aria-expanded="receiptOpen"
                  @click="receiptOpen = !receiptOpen"
                >
                  <Lock :size="13" aria-hidden="true" />已存证
                </button>
                <button
                  v-if="currentQueueItem?.latestSubmission?.previousSubmissionId"
                  type="button"
                  class="nb-btn sm"
                  :aria-pressed="centerTab === 'prev_diff'"
                  @click="switchCenterTab(centerTab === 'prev_diff' ? 'code' : 'prev_diff')"
                >
                  <GitCompare :size="14" aria-hidden="true" />
                  {{ centerTab === "prev_diff" ? "返回源码" : `对比 V${subData.submission.sequence - 1}` }}
                </button>
                <button
                  v-else-if="subData.submission.base_submission_id"
                  type="button"
                  class="nb-btn sm"
                  :aria-pressed="centerTab === 'base_diff'"
                  @click="switchCenterTab(centerTab === 'base_diff' ? 'code' : 'base_diff')"
                >
                  <GitCompare :size="14" aria-hidden="true" />
                  {{ centerTab === "base_diff" ? "返回源码" : "对比基线" }}
                </button>
                <button
                  v-if="centerTab === 'code'"
                  type="button"
                  class="nb-btn sm quiet"
                  @click="copyActiveSource"
                >
                  <Copy :size="14" aria-hidden="true" />{{ codeCopied ? "已复制" : "复制" }}
                </button>
              </div>
            </div>

            <!-- 展开式存证凭条 -->
            <div v-if="receiptOpen" class="receipt-strip">
              <span>提交备注：{{ subData.submission.note || "无" }}</span>
              <span class="mono">快照 {{ subData.snapshot.id.slice(0, 8) }}</span>
              <span class="mono">SHA-256 {{ (subData.snapshot.content_hash ?? "").slice(0, 16) }}…</span>
              <a :href="`/api/v2/course-submissions/${selectedSubmissionId}/download`">下载 ZIP</a>
              <RouterLink :to="`/course-submissions/${selectedSubmissionId}`">完整提交记录</RouterLink>
            </div>

            <template v-if="centerTab === 'code'">
              <div class="files" role="tablist" aria-label="提交文件">
                <button
                  v-for="f in subData.snapshot.manifest"
                  :key="f.path"
                  type="button"
                  role="tab"
                  class="file-tab"
                  :aria-selected="activePath === f.path"
                  @click="
                    highlightRange = null;
                    loadFileContent(selectedSubmissionId, f.path);
                  "
                >
                  {{ f.path }}
                </button>
                <span v-if="activeCiteHint" class="lines">{{ activeCiteHint }}</span>
              </div>

              <div class="code-pane">
                <p v-if="fileLoading" class="pane-note">正在读取源码…</p>
                <CodeViewer
                  v-else-if="activePath && Object.hasOwn(fileContents, activePath)"
                  :code="fileContents[activePath]"
                  :path="activePath"
                  :highlight-range="highlightRange"
                  :referenced-lines="activeFileMarkers.lines"
                  :line-markers="activeFileMarkers.markers"
                  :comments="inlineComments"
                  commentable
                  borderless
                  max-height="100%"
                  @add-comment="onAddInlineComment"
                  @remove-comment="onRemoveInlineComment"
                />
              </div>
            </template>

            <div v-else class="diff-pane">
              <p v-if="diffLoading" class="pane-note">正在比对两个版本的源码差异…</p>
              <CodeDiffViewer
                v-else-if="diffData"
                :files="diffData.files"
                :added="diffData.added"
                :modified="diffData.modified"
                :removed="diffData.removed"
              />
            </div>
          </template>
        </section>

        <!-- 右栏：候选复核与修订痕迹 -->
        <section ref="reviewColRef" class="col col-review" aria-label="复核">
          <div
            class="pane-splitter splitter-review"
            :class="{ 'is-dragging': draggingPane === 'review' }"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖拽调整评语复核栏宽度（双击复原）"
            :aria-valuenow="reviewWidth"
            aria-valuemin="320"
            aria-valuemax="620"
            tabindex="0"
            title="拖拽调整栏宽 · 双击复原"
            @pointerdown="startPaneDrag('review', $event)"
            @dblclick="resetPaneWidth('review')"
            @keydown="onSplitterKeydown('review', $event)"
          />
          <div v-if="!subData" class="col-empty">
            <p>选择左侧提交记录后，在此处复核候选意见并签发反馈。</p>
          </div>

          <template v-else>
            <div class="rv-head">
              <h2>复核</h2>
              <span class="aside">
                <template v-if="latestSucceededAnalysis">
                  AI 候选 {{ latestSucceededAnalysis.report?.findings?.length ?? 0 }} 条 ·
                  <span class="mono">{{ latestSucceededAnalysis.model_config?.model }}</span>
                </template>
                <template v-else>人工复核</template>
              </span>

              <details
                v-if="!session.teacherTrial && (latestSucceededAnalysis?.report?.findings?.length || queueData?.teacherRecipient)"
                class="rv-more"
              >
                <summary aria-label="更多候选操作">
                  <MoreHorizontal :size="15" aria-hidden="true" />
                </summary>
                <div class="rv-more-menu">
                  <button
                    v-if="latestSucceededAnalysis?.report?.findings?.length"
                    type="button"
                    @click="adoptAllFindings"
                  >
                    全部采纳待定项
                  </button>
                  <button
                    v-if="queueData?.teacherRecipient && currentQueueItem?.latestSubmission?.hasAiConsent"
                    type="button"
                    :disabled="analyzingSingle"
                    @click="triggerSingleAnalysis"
                  >
                    {{ analyzingSingle ? "生成中…" : "重新生成 AI 候选" }}
                  </button>
                </div>
              </details>
            </div>

            <div class="rv">
              <!-- 一行式候选生成记录 -->
              <AgentTraceTimeline
                v-if="!session.teacherTrial && latestAnalysis && (['queued', 'running'].includes(latestAnalysis.status) || latestAnalysis.trace_events?.length)"
                :analysis-id="latestAnalysis.id"
                :status="latestAnalysis.status"
                :initial-events="latestAnalysis.trace_events ?? []"
                @done="onAnalysisStreamDone"
              />

              <!-- 无候选时的单份生成入口 -->
              <div
                v-if="!session.teacherTrial && !latestSucceededAnalysis && (!latestAnalysis || ['failed', 'cancelled'].includes(latestAnalysis.status))"
                class="rv-trigger"
              >
                <span v-if="latestAnalysis?.failure_code" class="rv-fail">
                  上次生成未完成（{{ latestAnalysis.failure_code }}）。
                </span>
                <span v-else-if="!queueData?.teacherRecipient">
                  未配置模型，可直接逐项复核并签发。
                </span>
                <span v-else-if="!currentQueueItem?.latestSubmission?.hasAiConsent">
                  该提交尚未授权外发至模型，可直接人工复核。
                </span>
                <template v-else>
                  <span>当前提交尚无 AI 候选意见。</span>
                  <button
                    type="button"
                    class="nb-btn sm"
                    :disabled="analyzingSingle"
                    @click="triggerSingleAnalysis"
                  >
                    {{ analyzingSingle ? "排队中…" : `用 ${queueData.teacherRecipient.model} 生成候选` }}
                  </button>
                </template>
              </div>

              <p v-if="latestSucceededAnalysis?.report?.summary" class="summary">
                {{ latestSucceededAnalysis.report.summary }}
              </p>

              <!-- 逐项评价标准与 AI 候选修订卡片 -->
              <article
                v-for="item in criterionReviews"
                :key="item.requirementId"
                :data-req-card="item.requirementId"
                class="cand"
                :class="{ active: activeCardId === item.requirementId }"
                @click="selectCandidateCard(item)"
              >
                <div class="cand-head">
                  <span class="rid">{{ item.requirementId }}</span>
                  <span class="crit" :title="item.title">{{ item.title }}</span>
                  <button
                    :key="`${item.requirementId}-${item.status}`"
                    type="button"
                    class="nb-tag status-cycle fx-badge-pop"
                    :class="statusTagClass[item.status]"
                    :title="'点击切换该项结论（符合 / 部分 / 需修改）'"
                    @click.stop="cycleCriterionStatus(item)"
                  >
                    {{ statusTagLabel[item.status] }}
                  </button>
                </div>

                <div class="cand-body">
                  <template v-if="findingsByReq.get(item.requirementId)">
                    <p>{{ findingsByReq.get(item.requirementId)!.explanation }}</p>

                    <!-- ★ 签名动作 1：AI 原句红线划掉 + 教师红字修订 + 署名时间签 -->
                    <template v-if="item.decision === 'revised' && editingReqId !== item.requirementId">
                      <p v-if="item.originalAiText" class="adv">
                        <span class="src">AI</span>
                        <span class="struck">{{ item.originalAiText }}</span>
                      </p>
                      <p class="adv">
                        <span class="revised">{{ item.comment }}</span>
                        <span class="initials">
                          {{ item.revisedBy || teacherShort }} 修订 {{ item.revisedAt || "" }}
                        </span>
                      </p>
                    </template>

                    <!-- 正在修订中编辑器 -->
                    <div
                      v-else-if="editingReqId === item.requirementId"
                      class="revise-editor"
                      @click.stop
                    >
                      <p v-if="item.originalAiText" class="adv">
                        <span class="src">AI</span>
                        <span class="struck">{{ item.originalAiText }}</span>
                      </p>
                      <textarea
                        v-model="reviseBuffer"
                        rows="2"
                        aria-label="教师修订内容"
                        placeholder="写下你的修订意见（原文将划线保留，修订附署名）…"
                      />
                      <div class="revise-actions">
                        <button type="button" class="nb-btn sm" @click="editingReqId = ''">取消</button>
                        <button
                          type="button"
                          class="nb-btn sm primary"
                          @click="confirmRevise(item, findingsByReq.get(item.requirementId))"
                        >
                          确认修订并署名
                        </button>
                      </div>
                    </div>

                    <!-- 已驳回态 -->
                    <p v-else-if="item.decision === 'rejected'" class="adv">
                      <span class="src">AI</span>
                      <span class="struck">
                        {{
                          findingsByReq.get(item.requirementId)!.suggestion
                            ? `建议：${findingsByReq.get(item.requirementId)!.suggestion}`
                            : "此条候选已被教师驳回"
                        }}
                      </span>
                      <span class="initials">已驳回</span>
                    </p>

                    <!-- 待定或已采纳态 -->
                    <p
                      v-else-if="findingsByReq.get(item.requirementId)!.suggestion"
                      class="adv"
                    >
                      <span class="src">AI</span>建议：{{
                        findingsByReq.get(item.requirementId)!.suggestion
                      }}
                    </p>
                  </template>

                  <!-- 无 AI 候选时的人工单项备注 -->
                  <template v-else>
                    <input
                      v-model="item.comment"
                      type="text"
                      class="manual-crit-input"
                      :placeholder="`填写 ${item.requirementId} 的复核备注（可选）`"
                      @input="
                        item.decision = item.comment.trim() ? 'revised' : item.decision;
                        saveLocalDraft();
                      "
                    />
                  </template>
                </div>

                <div class="cand-foot" @click.stop>
                  <template
                    v-if="(item.evidence.length ? item.evidence : findingsByReq.get(item.requirementId)?.evidence ?? []).length"
                  >
                    <button
                      v-for="(ev, ei) in (item.evidence.length ? item.evidence : findingsByReq.get(item.requirementId)?.evidence ?? []).slice(0, 2)"
                      :key="ei"
                      type="button"
                      class="nb-cite"
                      @click="jumpToEvidence(item.requirementId, ev.path, ev.start, ev.end)"
                    >
                      {{ shortFileName(ev.path) }}:{{ formatLineRange(ev.start, ev.end) }}
                    </button>
                    <button
                      type="button"
                      class="inline-pin-btn"
                      title="插入为源码行内批注"
                      aria-label="插入为源码行内批注"
                      @click="convertFindingToInlineComment(item, findingsByReq.get(item.requirementId))"
                    >
                      <MessageSquarePlus :size="13" aria-hidden="true" />
                    </button>
                  </template>
                  <span v-else class="xs muted">无指定行号</span>

                  <span class="state">
                    <span class="decide" role="group" :aria-label="`${item.requirementId} 处理`">
                      <button
                        type="button"
                        class="ok"
                        :aria-pressed="item.decision === 'adopted'"
                        @click="decideAdopt(item, findingsByReq.get(item.requirementId))"
                      >
                        <Check :size="13" aria-hidden="true" />采纳
                      </button>
                      <button
                        type="button"
                        class="rev"
                        :aria-pressed="item.decision === 'revised' || editingReqId === item.requirementId"
                        @click="startRevise(item, findingsByReq.get(item.requirementId))"
                      >
                        <Pencil :size="13" aria-hidden="true" />
                        {{ item.decision === "revised" ? "已修订" : "修订" }}
                      </button>
                      <button
                        type="button"
                        class="rej"
                        :aria-pressed="item.decision === 'rejected'"
                        @click="decideReject(item)"
                      >
                        <X :size="13" aria-hidden="true" />驳回
                      </button>
                    </span>
                  </span>
                </div>
              </article>

              <!-- 教师总评与常用评语 -->
              <div class="overall">
                <div class="overall-head">
                  <label for="ov">教师总评</label>
                  <button
                    type="button"
                    class="tpl-toggle"
                    @click="
                      showAddTemplate = !showAddTemplate;
                      if (showAddTemplate && feedback.trim()) newTemplateContent = feedback.trim();
                    "
                  >
                    <BookmarkPlus :size="13" aria-hidden="true" />存为常用评语
                  </button>
                </div>

                <form v-if="showAddTemplate" class="tpl-form" @submit.prevent="createTemplate">
                  <input
                    v-model="newTemplateLabel"
                    type="text"
                    placeholder="评语短名（如：缺少边界判断）"
                    maxlength="40"
                    required
                  />
                  <textarea
                    v-model="newTemplateContent"
                    rows="2"
                    placeholder="常用评语正文…"
                    required
                  />
                  <div class="revise-actions">
                    <button type="button" class="nb-btn sm" @click="showAddTemplate = false">取消</button>
                    <button type="submit" class="nb-btn sm primary">保存</button>
                  </div>
                </form>

                <div class="snippet-row">
                  <span v-for="t in templates" :key="t.id" class="snippet-wrap">
                    <button
                      type="button"
                      class="snippet-chip"
                      :title="t.content"
                      @click="insertSnippet(t.content, t.id)"
                    >
                      + {{ t.label }}
                    </button>
                    <button
                      type="button"
                      class="snippet-del"
                      aria-label="删除常用评语"
                      @click="deleteTemplate(t.id)"
                    >
                      <Trash2 :size="11" aria-hidden="true" />
                    </button>
                  </span>
                  <button
                    v-for="s in filteredDefaultSnippets"
                    :key="s.label"
                    type="button"
                    class="snippet-chip"
                    :title="s.content"
                    @click="insertSnippet(s.content)"
                  >
                    + {{ s.label }}
                  </button>
                </div>

                <textarea
                  id="ov"
                  v-model="feedback"
                  rows="3"
                  placeholder="填写给学生的总体反馈意见…"
                />

                <div class="score-outcome-bar">
                  <div class="score">
                    <label for="sc">分数</label>
                    <input
                      id="sc"
                      v-model.number="manualScore"
                      type="number"
                      min="0"
                      :max="manualMaxScore || 100"
                      placeholder="—"
                    />
                    <span>/ {{ manualMaxScore }}</span>
                  </div>

                  <div class="nb-seg outcome-seg" role="group" aria-label="总体结论">
                    <button
                      type="button"
                      :aria-pressed="outcome === 'achieved'"
                      @click="outcome = 'achieved'"
                    >
                      符合
                    </button>
                    <button
                      type="button"
                      :aria-pressed="outcome === 'needs_revision'"
                      @click="outcome = 'needs_revision'"
                    >
                      需修改
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </section>
      </div>

      <!-- ★ 签名动作 2：底部常驻三方签发栏（记录 │ 候选 │ 复核 │ 发布） -->
      <dl v-if="subData" class="signoff" aria-label="签发栏">
        <div>
          <dt>记录</dt>
          <dd>
            {{ subData.submission.subject_name }} · V{{ subData.submission.sequence }} ·
            {{ fmtTime(subData.submission.accepted_at) }} 固定 ·
            <span class="mono">{{ shortHash }}</span>
          </dd>
        </div>
        <div>
          <dt>候选</dt>
          <dd>
            <template v-if="latestSucceededAnalysis">
              <span class="mono">{{ latestSucceededAnalysis.model_config?.model }}</span> ·
              {{ latestSucceededAnalysis.report?.findings?.length ?? 0 }} 条 · 行号校验通过
            </template>
            <template v-else>未调用模型 · 人工复核</template>
          </dd>
        </div>
        <div>
          <dt>复核</dt>
          <dd class="signoff-review-dd">
            <span class="rv-stat-text">
              {{ teacherName }} · 采纳 {{ decisionStats.adopted }} · 修订 {{ decisionStats.revised }}
              <template v-if="decisionStats.rejected"> · 驳回 {{ decisionStats.rejected }}</template>
            </span>
            <span aria-hidden="true" class="rv-stat-dot">·</span>
            <b v-if="decisionStats.pending > 0" class="pending-warn">
              待定 {{ decisionStats.pending }}
            </b>
            <span v-else class="done-ok fx-seal-stamp">已全部确认</span>
          </dd>
        </div>
        <div class="sign">
          <button
            type="button"
            class="nb-btn"
            :disabled="saving"
            @click="submitEvaluation(false, false)"
          >
            存草稿
          </button>
          <button
            type="button"
            class="nb-btn quiet"
            :disabled="saving"
            @click="submitEvaluation(true, false)"
          >
            仅发布
          </button>
          <button
            v-magnetic
            type="button"
            class="nb-btn primary"
            :disabled="saving"
            aria-describedby="signoff-pending-sr"
            @click="submitEvaluation(true, true)"
          >
            <Send :size="14" aria-hidden="true" />
            {{ saving ? "正在签发…" : "发布并下一位" }}
          </button>
          <span id="signoff-pending-sr" class="sr-only">
            {{ decisionStats.pending > 0 ? `还有 ${decisionStats.pending} 条待定` : "所有标准已确认" }}
          </span>
        </div>
      </dl>
    </template>

    <BatchAnalysisModal
      :open="batchModalOpen"
      :task-id="taskId"
      :recipient="queueData?.teacherRecipient ?? null"
      :unreviewed-count="(queueData?.summary?.pendingReview ?? 0) + (queueData?.summary?.draft ?? 0)"
      :all-submitted-count="queueData?.summary?.submitted ?? 0"
      :consented-count="consentedCount"
      @close="batchModalOpen = false"
      @updated="loadQueue(true)"
    />
  </section>
</template>

<style scoped>
.studio-forbidden {
  padding: 40px 24px;
  display: grid;
  justify-items: start;
  gap: 12px;
}

.grading-studio {
  display: flex;
  flex-direction: column;
  height: calc(100dvh - var(--banner-height, 52px));
  min-height: 560px;
  min-width: 0;
  background: var(--page);
  color: var(--ink);
}

/* 顶部任务栏 */
.taskbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-3);
  padding: 9px var(--sp-6);
  border-bottom: 1px solid var(--rule);
  background: var(--sheet);
  flex: none;
}
.taskbar h1 {
  font-size: var(--fs-16);
  font-weight: 700;
  margin: 0;
}
.taskbar .meta {
  color: var(--ink-3);
  font-size: var(--fs-13);
}
.taskbar .meta b {
  color: var(--ink);
  font-weight: 600;
  font-family: var(--font-mono);
}
.taskbar .right {
  margin-left: auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
}

.gs-error {
  margin: 12px var(--sp-6);
  padding: 10px 14px;
  border: 1px solid var(--red);
  border-radius: var(--r-ctl);
  background: var(--red-tint);
  color: var(--red);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.gs-gradebook-shell {
  flex: 1;
  overflow: auto;
  padding: var(--sp-6);
}

/* 三栏主体 */
.desk {
  position: relative;
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: var(--desk-roster-w, 228px) minmax(0, 1fr) var(--desk-review-w, 406px);
  background: var(--sheet);
}
.desk.is-resizing {
  user-select: none;
}
.desk.is-roster-collapsed .col-roster {
  overflow: hidden;
  border-right: 0;
  pointer-events: none;
  opacity: 0;
}
.desk-tether-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 18;
  overflow: visible;
  transition: opacity 160ms var(--ease);
}
.tether-halo {
  stroke: rgb(var(--gl-c1-rgb) / 0.2);
  stroke-width: 5px;
}
.tether-core {
  stroke: var(--pen);
  stroke-width: 1.8px;
}
.tether-node {
  fill: var(--sheet);
  stroke: var(--pen);
  stroke-width: 2.2px;
}
.col {
  position: relative;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--rule);
  background: var(--sheet);
}
.col:last-child {
  border-right: 0;
}

/* 可拖拽分栏细线手柄 */
.pane-splitter {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 9px;
  z-index: 22;
  cursor: col-resize;
  touch-action: none;
}
.splitter-roster {
  right: -5px;
}
.splitter-review {
  left: -5px;
}
.pane-splitter::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 4px;
  width: 2px;
  background: transparent;
  transition: background-color 140ms var(--ease);
}
.pane-splitter:hover::after,
.pane-splitter:focus-visible::after,
.pane-splitter.is-dragging::after {
  background: var(--pen);
}
.col-empty {
  flex: 1;
  display: grid;
  place-items: center;
  padding: var(--sp-6);
  color: var(--ink-3);
  font-size: var(--fs-13);
  text-align: center;
}

/* 左栏：学生队列行列表 */
.roster-tools {
  padding: var(--sp-3);
  display: grid;
  gap: var(--sp-2);
  border-bottom: 1px solid var(--rule);
}
.chips {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  padding: 2px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--rule-strong);
  background: var(--sheet-2);
}
.chip {
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  min-height: 26px;
  min-width: 0;
  padding: 0 3px;
  gap: 2px;
  border-radius: 4px;
  border: 0;
  background: transparent;
  box-shadow: none;
  color: var(--ink-2);
  cursor: pointer;
  white-space: nowrap;
}
.chip:hover:not([aria-pressed="true"]) {
  color: var(--ink);
  background: color-mix(in srgb, var(--sheet) 60%, transparent);
}
.chip[aria-pressed="true"] {
  background: transparent;
  color: var(--pen);
  font-weight: 600;
}
.chip .n {
  font-family: var(--font-mono);
  margin-left: 3px;
  opacity: 0.75;
}

.roster {
  list-style: none;
  margin: 0;
  padding: 0 0 16px;
  overflow: auto;
  flex: 1;
}
.roster-empty {
  padding: var(--sp-5) var(--sp-3);
  color: var(--ink-3);
  font-size: var(--fs-13);
  text-align: center;
}
.roster-row {
  width: 100%;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 3px 8px;
  padding: 10px var(--sp-3);
  border: 0;
  border-bottom: 1px solid var(--rule);
  border-radius: 0;
  background: transparent;
  color: var(--ink);
  text-align: left;
  font-weight: 400;
  cursor: pointer;
}
.roster-row:hover:not(:disabled):not([aria-current="true"]) {
  background: var(--sheet-2);
}
.roster-row[aria-current="true"] {
  background: var(--pen-tint);
}
.roster-row:disabled {
  color: var(--ink-3);
  background: color-mix(in srgb, var(--sheet-2) 55%, var(--sheet));
  opacity: 0.72;
  cursor: not-allowed;
}
.roster-row .name {
  font-weight: 600;
  font-size: var(--fs-14);
}
.roster-row .ver {
  font-family: var(--font-mono);
  font-size: var(--fs-12);
  color: var(--ink-3);
  text-align: right;
}
.roster-row .st {
  grid-column: 1 / -1;
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.roster-row .score {
  font-family: var(--font-mono);
  color: var(--ink);
  font-size: var(--fs-13);
  font-weight: 600;
  margin-left: auto;
}

.keys {
  padding: 10px var(--sp-3);
  border-top: 1px solid var(--rule);
  font-size: var(--fs-12);
  color: var(--ink-3);
  line-height: 1.85;
  background: var(--sheet);
}
kbd {
  font-family: var(--font-mono);
  font-size: 11px;
  border: 1px solid var(--rule-strong);
  border-bottom-width: 2px;
  border-radius: 3px;
  padding: 0 4px;
  background: var(--sheet);
  color: var(--ink-2);
}

/* 中栏：固定版本源码 */
.src-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px var(--sp-3);
  border-bottom: 1px solid var(--rule);
  background: var(--sheet);
}
.step-pair {
  display: inline-flex;
  align-items: center;
  flex: none;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  overflow: hidden;
  background: var(--sheet);
}
.step-icon-btn {
  width: 28px;
  height: 28px;
  min-width: 28px;
  min-height: 28px;
  padding: 0;
  display: inline-grid;
  place-items: center;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--ink-2);
}
.step-icon-btn + .step-icon-btn {
  border-left: 1px solid var(--rule);
}
.step-icon-btn:hover {
  background: var(--sheet-2);
  color: var(--ink);
}
.roster-toggle-btn {
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  background: var(--sheet);
  flex: none;
}
.jump-review-btn {
  display: none;
}
.src-who-wrap {
  min-width: 0;
}
.src-head .who {
  font-weight: 700;
  font-size: var(--fs-14);
  line-height: 1.3;
}
.src-head .sub {
  font-size: var(--fs-12);
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.src-head .right {
  margin-left: auto;
  display: flex;
  gap: 6px;
  align-items: center;
  flex: none;
}
.receipt-trigger[aria-expanded="true"] {
  border-color: var(--pen);
  background: var(--pen-tint);
  color: var(--pen);
}
.receipt-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  padding: 8px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  background: var(--sheet-2);
  font-size: var(--fs-12);
  color: var(--ink-2);
}

.files {
  display: flex;
  align-items: center;
  overflow-x: auto;
  border-bottom: 1px solid var(--rule);
  background: var(--sheet-2);
  padding: 0 var(--sp-2);
  flex: none;
}
.file-tab {
  font-family: var(--font-mono);
  font-size: var(--fs-12);
  font-weight: 500;
  color: var(--ink-2);
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  min-height: 34px;
  min-width: 0;
  padding: 0 12px;
  margin-bottom: -1px;
  white-space: nowrap;
  cursor: pointer;
}
.file-tab:hover {
  color: var(--ink);
  background: transparent;
}
.file-tab[aria-selected="true"] {
  color: var(--ink);
  background: var(--sheet);
  border-bottom-color: var(--ink);
  font-weight: 600;
}
.files .lines {
  margin-left: auto;
  font-size: var(--fs-12);
  color: var(--ink-3);
  padding: 0 var(--sp-2);
  white-space: nowrap;
}

.code-pane,
.diff-pane {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--sheet);
}
.diff-pane {
  padding: var(--sp-3);
}
.pane-note {
  padding: var(--sp-5);
  color: var(--ink-3);
  font-size: var(--fs-13);
}

/* 右栏：候选复核与修订 */
.rv-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 10px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  background: var(--sheet);
  flex: none;
}
.rv-head h2 {
  font-size: var(--fs-16);
  margin: 0;
}
.rv-head .aside {
  margin-left: auto;
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.rv-more {
  position: relative;
  border: 0;
  background: transparent;
}
.rv-more summary {
  list-style: none;
  width: 28px;
  height: 28px;
  min-height: 28px;
  display: grid;
  place-items: center;
  border-radius: var(--r-ctl);
  color: var(--ink-2);
  cursor: pointer;
}
.rv-more summary::-webkit-details-marker {
  display: none;
}
.rv-more summary:hover {
  background: var(--sheet-2);
}
.rv-more-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  z-index: 20;
  min-width: 160px;
  padding: 4px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  background: var(--sheet);
  box-shadow: var(--shadow-pop);
  display: grid;
  gap: 2px;
}
.rv-more-menu button {
  width: 100%;
  justify-content: flex-start;
  min-height: 32px;
  padding: 0 10px;
  border: 0;
  background: transparent;
  font-size: var(--fs-13);
  font-weight: 500;
}
.rv-more-menu button:hover {
  background: var(--sheet-2);
}

.rv {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--sp-3) var(--sp-4) var(--sp-5);
}
.rv-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  border: 1px dashed var(--rule-strong);
  border-radius: var(--r-ctl);
  font-size: var(--fs-12);
  color: var(--ink-2);
  margin-bottom: var(--sp-3);
}
.rv-fail {
  color: var(--red);
}
.summary {
  margin: var(--sp-3) 0;
  font-size: var(--fs-14);
  color: var(--ink-2);
  line-height: 1.6;
}

/* 候选与标准卡片 */
.cand {
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  margin-top: var(--sp-3);
  box-shadow: var(--shadow-card);
  transition: border-color 220ms var(--ease), box-shadow 240ms var(--ease);
}
.cand:hover {
  border-color: color-mix(in srgb, var(--pen) 28%, var(--rule-strong));
}
.cand.active {
  border-color: var(--pen);
  box-shadow: 0 0 0 1px var(--pen), 0 6px 18px -6px rgb(var(--gl-c1-rgb) / 0.18);
}
.cand-body .struck {
  text-decoration: line-through;
  text-decoration-color: var(--red);
  text-decoration-thickness: 1.5px;
  text-decoration-skip-ink: none;
  color: var(--ink-3);
}
.cand-body .revised,
.cand-body .initials,
.revise-editor {
  animation: nb-revision-settle 280ms var(--ease-expo) both;
}
.receipt-strip {
  animation: nb-revision-settle 220ms var(--ease-expo) both;
}
.cand-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 0;
}
.cand-head .rid {
  font-family: var(--font-mono);
  font-weight: 700;
  font-size: var(--fs-13);
  color: var(--ink);
}
.cand-head .crit {
  font-size: var(--fs-13);
  color: var(--ink-2);
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.status-cycle {
  min-height: 22px;
  min-width: 0;
  padding: 0 7px;
  cursor: pointer;
}
.cand-body {
  padding: 8px 12px 10px;
  font-size: var(--fs-14);
  line-height: 1.65;
  color: var(--ink);
}
.cand-body p {
  margin: 0;
}
.cand-body .adv {
  margin-top: 6px;
}
.cand-body .src {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-3);
  margin-right: 5px;
}
.manual-crit-input {
  width: 100%;
  min-height: 34px;
  padding: 4px 10px;
  font-size: var(--fs-13);
}

/* 修订编辑器 */
.revise-editor {
  margin-top: 6px;
  display: grid;
  gap: 6px;
}
.revise-editor textarea {
  width: 100%;
  min-height: 58px;
  padding: 6px 10px;
  font-size: var(--fs-13);
  color: var(--red);
  border-color: var(--red);
}
.revise-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.cand-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px;
  border-top: 1px solid var(--rule);
}
.cand-foot .nb-cite {
  min-height: 24px;
  min-width: 0;
  max-width: 165px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.inline-pin-btn {
  width: 26px;
  height: 26px;
  min-width: 26px;
  min-height: 26px;
  padding: 0;
  display: inline-grid;
  place-items: center;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-tag);
  background: var(--sheet);
  color: var(--ink-3);
}
.inline-pin-btn:hover {
  color: var(--pen);
  border-color: var(--pen);
}
.cand-foot .state {
  margin-left: auto;
  flex: none;
}

/* 三段决策控件：采纳 / 修订 / 驳回 */
.decide {
  display: inline-flex;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  overflow: hidden;
  background: var(--sheet);
}
.decide button {
  white-space: nowrap;
  font: inherit;
  font-size: var(--fs-12);
  font-weight: 500;
  border: 0;
  border-right: 1px solid var(--rule-strong);
  border-radius: 0;
  background: var(--sheet);
  color: var(--ink-2);
  min-height: 28px;
  min-width: 0;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
}
.decide button:last-child {
  border-right: 0;
}
.decide button:hover:not([aria-pressed="true"]) {
  background: var(--sheet-2);
}
.decide button[aria-pressed="true"].ok {
  background: var(--green-tint);
  color: var(--green);
  font-weight: 600;
}
.decide button[aria-pressed="true"].rev {
  background: var(--red-tint);
  color: var(--red);
  font-weight: 600;
}
.decide button[aria-pressed="true"].rej {
  background: var(--sheet-2);
  color: var(--ink);
  font-weight: 600;
}

/* 教师总评与分数 */
.overall {
  margin-top: var(--sp-4);
  padding-top: var(--sp-3);
  border-top: 1px solid var(--rule);
}
.overall-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.overall-head label {
  font-weight: 700;
  font-size: var(--fs-14);
}
.tpl-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 26px;
  min-width: 0;
  padding: 0 6px;
  border: 0;
  background: transparent;
  color: var(--pen);
  font-size: var(--fs-12);
  font-weight: 500;
}
.tpl-toggle:hover {
  background: var(--pen-tint);
}
.tpl-form {
  display: grid;
  gap: 6px;
  padding: 10px;
  margin-bottom: 8px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  background: var(--sheet-2);
}
.snippet-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 8px;
}
.snippet-wrap {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-tag);
  overflow: hidden;
}
.snippet-chip {
  min-height: 24px;
  min-width: 0;
  padding: 0 7px;
  font-size: var(--fs-12);
  font-weight: 400;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-tag);
  background: var(--sheet-2);
  color: var(--ink-2);
}
.snippet-wrap .snippet-chip {
  border: 0;
  border-radius: 0;
}
.snippet-del {
  min-height: 24px;
  min-width: 22px;
  padding: 0 4px;
  border: 0;
  border-left: 1px solid var(--rule);
  border-radius: 0;
  background: var(--sheet-2);
  color: var(--ink-3);
}
.snippet-del:hover {
  color: var(--red);
}
.overall textarea {
  width: 100%;
  min-height: 76px;
  resize: vertical;
  font: inherit;
  color: var(--ink);
  background: var(--sheet);
  border: 1px solid var(--control);
  border-radius: var(--r-ctl);
  padding: 8px 10px;
}
.score-outcome-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.overall .score {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-13);
  color: var(--ink-2);
}
.overall .score input {
  width: 88px;
  min-height: 32px;
  font: inherit;
  font-family: var(--font-mono);
  text-align: right;
  border: 1px solid var(--control);
  border-radius: var(--r-ctl);
  padding: 4px 10px;
  background: var(--sheet);
  color: var(--ink);
  appearance: textfield;
  -moz-appearance: textfield;
}
.overall .score input::-webkit-outer-spin-button,
.overall .score input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.outcome-seg button {
  min-height: 28px;
  padding: 0 10px;
  font-size: var(--fs-12);
}

/* 底部常驻签发栏细节 */
.signoff-review-dd {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
}
.rv-stat-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rv-stat-dot {
  flex: none;
  color: var(--ink-3);
}
.pending-warn {
  flex: none;
  white-space: nowrap;
  color: var(--amber);
  font-weight: 700;
}
.done-ok {
  flex: none;
  white-space: nowrap;
  color: var(--green);
  font-weight: 600;
}
.xs {
  font-size: var(--fs-12);
}

@media (max-width: 1180px) {
  .grading-studio {
    height: auto;
    min-height: calc(100dvh - 52px);
  }
  .desk,
  .desk.is-roster-collapsed {
    grid-template-columns: 210px minmax(0, 1fr);
  }
  .desk.is-roster-collapsed .col-roster {
    overflow: visible;
    border-right: 1px solid var(--rule);
    pointer-events: auto;
    opacity: 1;
  }
  .roster-toggle-btn {
    display: none;
  }
  .jump-review-btn {
    display: inline-flex;
  }
  .pane-splitter {
    display: none;
  }
  .col-review {
    grid-column: 1 / -1;
    border-top: 1px solid var(--rule-strong);
  }
  .signoff {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .signoff > div {
    border-bottom: 1px dashed var(--rule);
  }
}

@media (hover: none) {
  .keys {
    display: none;
  }
}

@media (max-width: 760px) {
  .keys {
    display: none;
  }
  .taskbar {
    padding: 10px var(--sp-4);
  }
  .taskbar .right {
    margin-left: 0;
    width: 100%;
  }
  .src-head {
    flex-wrap: wrap;
    gap: 8px 10px;
  }
  .src-who-wrap {
    flex: 1 1 180px;
  }
  .src-head .right {
    margin-left: 0;
    width: 100%;
    flex-wrap: wrap;
  }
  .roster-tools .nb-field input,
  .manual-crit-input,
  .revise-editor textarea,
  .overall textarea,
  .overall .score input {
    font-size: 16px;
    min-height: 44px;
  }
  .desk,
  .desk.is-roster-collapsed {
    grid-template-columns: minmax(0, 1fr);
  }
  .col {
    border-right: 0;
    border-bottom: 1px solid var(--rule-strong);
  }
  .roster {
    max-height: 220px;
  }
  .signoff {
    grid-template-columns: minmax(0, 1fr);
  }
  .signoff > div {
    border-right: 0;
    border-bottom: 1px dashed var(--rule);
  }
  .signoff .sign {
    flex-wrap: wrap;
  }
}
</style>
