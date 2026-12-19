<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  Download,
  Presentation,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  ScanSearch,
  ArrowRight,
} from "lucide-vue-next";
import { apiV2, useSession } from "../api";
import { useToast } from "../composables/useToast";

const CodeViewer = defineAsyncComponent(() => import("../components/code/CodeViewer.vue"));

const session = useSession();
const toast = useToast();
const isTeacher = computed(() => session.user?.role === "teacher");

interface AnalyticsTaskOption {
  task_id: string;
  class_name: string;
  assignment_title: string;
  task_title: string;
  submitted_subjects: number;
}

interface SimilarityMatchedFile {
  leftPath: string;
  rightPath: string;
  score: number;
}

interface SimilaritySignalItem {
  id: string;
  leftSubmissionId: string;
  rightSubmissionId: string;
  leftSubjectName: string;
  leftSequence: number;
  rightSubjectName: string;
  rightSequence: number;
  score: number;
  matchedFiles: SimilarityMatchedFile[];
}

interface InsightMisconception {
  rank: number;
  requirementId: string;
  title: string;
  affectedCount: number;
  diagnosis: string;
  teachingAction: string;
}

interface InsightLectureStep {
  minutes: string;
  topic: string;
  notes: string;
}

interface ClassAnalyticsPayload {
  kpis: {
    submissionRate: number;
    submittedCount: number;
    expectedCount: number;
    passRate: number;
    achievedCount: number;
    publishedCount: number;
    revisedCount: number;
    improvedCount: number;
    onTimeRate: number;
  };
  rubricBreakdown: Array<{
    requirementId: string;
    title: string;
    passRate: number | null;
    achieved: number;
    partial: number;
    unmet: number;
    sampleIssues: string[];
  }>;
  studentMatrix?: Array<{
    name: string;
    submissionId: string | null;
    sequence: number | null;
    evalStatus: "published" | "draft" | "none";
    score: number | null;
    cells: Record<
      string,
      { status: "achieved" | "partial" | "unmet" | "unknown" | "missing"; note?: string }
    >;
  }>;
  missingStudents: Array<{ name: string; email?: string }>;
  strugglingStudents: Array<{ submissionId: string; name: string; sequence: number }>;
  improvedStudents: Array<{
    submissionId: string;
    name: string;
    fromVersion: number;
    toVersion: number;
  }>;
  latestInsight?: {
    mode: string;
    report?: {
      headline: string;
      sampleSize: number;
      summary: string;
      topMisconceptions?: InsightMisconception[];
      lecturePlan?: InsightLectureStep[];
    } | null;
  } | null;
  similaritySignals: SimilaritySignalItem[];
}

const tasks = ref<AnalyticsTaskOption[]>([]);
const selectedTaskId = ref("");
const loading = ref(true);
const error = ref("");
const analytics = ref<ClassAnalyticsPayload | null>(null);

const expandedRubricId = ref<string | null>(null);
const followTab = ref<"all" | "missing" | "struggling" | "improved">("all");
const matrixFilter = ref<"all" | "attention">("all");
const inspectedCell = ref<{
  student: string;
  sequence: number | null;
  reqId: string;
  reqTitle: string;
  status: string;
  note?: string;
} | null>(null);

const matrixRows = computed(() => {
  const rows = analytics.value?.studentMatrix ?? [];
  if (matrixFilter.value === "all") return rows;
  return rows.filter(
    (row) =>
      !row.submissionId ||
      Object.values(row.cells).some((c) => c.status === "unmet" || c.status === "partial"),
  );
});

const matrixCellGlyph: Record<string, { glyph: string; label: string }> = {
  achieved: { glyph: "✓", label: "达标" },
  partial: { glyph: "◐", label: "部分达标" },
  unmet: { glyph: "✕", label: "未达标" },
  unknown: { glyph: "·", label: "待评定" },
  missing: { glyph: "—", label: "未提交" },
};

function inspectMatrixCell(
  student: string,
  sequence: number | null,
  reqId: string,
  reqTitle: string,
  cell?: { status: string; note?: string },
) {
  const status = cell?.status ?? "unknown";
  inspectedCell.value = {
    student,
    sequence,
    reqId,
    reqTitle,
    status,
    note: cell?.note,
  };
}

const generatingInsight = ref(false);
const useAiForInsight = ref(false);
const presentMode = ref(false);
const presentStepIdx = ref(0);

const scanning = ref(false);
const compareModal = ref<{
  left: { subjectName: string; sequence: number; path: string; content: string };
  right: { subjectName: string; sequence: number; path: string; content: string };
  score: number;
} | null>(null);
const compareLoading = ref(false);

const activeInsight = computed(() => analytics.value?.latestInsight ?? null);

const cohortSpectrum = computed(() => {
  const a = analytics.value;
  if (!a || !a.kpis.expectedCount) return null;
  const achieved = a.kpis.achievedCount;
  const needsFix = a.strugglingStudents.length;
  const pendingReview = Math.max(0, a.kpis.submittedCount - achieved - needsFix);
  const missing = Math.max(0, a.kpis.expectedCount - a.kpis.submittedCount);
  return { achieved, pendingReview, needsFix, missing, total: a.kpis.expectedCount };
});

const strugglingNamesText = computed(() => {
  const list = analytics.value?.strugglingStudents ?? [];
  if (!list.length) return "暂无标记为需修改的记录";
  const names = list.slice(0, 3).map((s) => s.name).join("、");
  return list.length > 3 ? `${names} 等 ${list.length} 人` : names;
});

const typicalIssuesNote = computed(() => {
  const rows = analytics.value?.rubricBreakdown ?? [];
  const withIssues = rows.filter((r) => r.unmet > 0 || r.partial > 0 || r.sampleIssues.length > 0);
  if (!withIssues.length) return "";
  const top = [...withIssues].sort((a, b) => b.unmet + b.partial - (a.unmet + a.partial))[0];
  if (!top) return "";
  const reason = top.sampleIssues[0] ?? top.title;
  const affected = top.unmet + top.partial;
  return `典型失分焦点：${top.requirementId} ${reason}${affected ? `（涉及 ${affected} 份）` : ""}。`;
});

const followCounts = computed(() => {
  const a = analytics.value;
  if (!a) return { all: 0, missing: 0, struggling: 0, improved: 0 };
  const missing = a.missingStudents.length;
  const struggling = a.strugglingStudents.length;
  const improved = a.improvedStudents.length;
  return {
    all: missing + struggling + improved,
    missing,
    struggling,
    improved,
  };
});

const hasFollowUpItems = computed(() => followCounts.value.all > 0);

function toggleRubricRow(reqId: string) {
  expandedRubricId.value = expandedRubricId.value === reqId ? null : reqId;
}

function passRateTagClass(rate: number, publishedCount: number): string {
  if (!publishedCount) return "mute";
  if (rate >= 80) return "pass";
  if (rate >= 60) return "wait";
  return "fix";
}

function onPresentKeydown(e: KeyboardEvent) {
  if (compareModal.value && e.key === "Escape") {
    compareModal.value = null;
    return;
  }
  if (!presentMode.value) return;
  const steps = activeInsight.value?.report?.lecturePlan ?? [];
  if (e.key === "Escape") {
    presentMode.value = false;
  } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    if (steps.length) presentStepIdx.value = (presentStepIdx.value + 1) % steps.length;
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    if (steps.length) presentStepIdx.value = (presentStepIdx.value - 1 + steps.length) % steps.length;
  }
}

async function loadTasks() {
  loading.value = true;
  error.value = "";
  try {
    const res = await apiV2("/analytics/tasks");
    tasks.value = res.items ?? [];
    if (!selectedTaskId.value && tasks.value.length) {
      selectedTaskId.value = tasks.value[0].task_id;
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function loadTaskAnalytics(taskId: string) {
  if (!taskId) {
    analytics.value = null;
    return;
  }
  loading.value = true;
  error.value = "";
  expandedRubricId.value = null;
  inspectedCell.value = null;
  try {
    analytics.value = await apiV2(`/course-tasks/${taskId}/analytics`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function runSimilarityScan() {
  if (!selectedTaskId.value || scanning.value) return;
  scanning.value = true;
  try {
    const res = await apiV2(`/course-tasks/${selectedTaskId.value}/similarity/scan`, {
      method: "POST",
      body: JSON.stringify({ threshold: 0.55 }),
    });
    toast.success(
      `已核对 ${res.scannedSubmissions} 份最新提交，记录 ${res.flaggedPairs} 组结构重合线索`,
    );
    await loadTaskAnalytics(selectedTaskId.value);
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    scanning.value = false;
  }
}

async function openSimilarityCompare(sig: SimilaritySignalItem, file: SimilarityMatchedFile) {
  if (!selectedTaskId.value) return;
  compareLoading.value = true;
  try {
    const qs = new URLSearchParams({
      left: sig.leftSubmissionId,
      right: sig.rightSubmissionId,
      leftPath: file.leftPath,
      rightPath: file.rightPath,
    });
    const res = await apiV2(`/course-tasks/${selectedTaskId.value}/similarity-compare?${qs}`);
    compareModal.value = {
      left: res.left,
      right: res.right,
      score: file.score,
    };
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    compareLoading.value = false;
  }
}

async function generateInsight() {
  if (!selectedTaskId.value || generatingInsight.value) return;
  generatingInsight.value = true;
  try {
    await apiV2(`/course-tasks/${selectedTaskId.value}/insights/generate`, {
      method: "POST",
      body: JSON.stringify({ useModel: useAiForInsight.value }),
    });
    toast.success("已更新 10 分钟讲评提纲");
    await loadTaskAnalytics(selectedTaskId.value);
  } catch (e) {
    toast.error((e as Error).message);
  } finally {
    generatingInsight.value = false;
  }
}

function openPresentStage() {
  presentStepIdx.value = 0;
  presentMode.value = true;
}

function groupSampleIssues(issues: string[]): { text: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const raw of issues) {
    const clean = raw.trim();
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([text, count]) => ({ text, count }));
}

function downloadInsightMarkdown() {
  const insight = activeInsight.value;
  const r = insight?.report;
  if (!r || !insight) return;
  const lines = [
    `# ${r.headline}`,
    "",
    `> 样本量：${r.sampleSize} 份最新提交 · 生成方式：${insight.mode === "ai_assisted" ? "教师模型聚合" : "结构化统计（未调用模型）"}`,
    "",
    "## 全班达成概况",
    r.summary,
    "",
    "## 集中问题与讲评要点",
    ...(r.topMisconceptions ?? []).flatMap((m) => [
      `### ${m.rank}. [${m.requirementId}] ${m.title}（涉及 ${m.affectedCount} 份）`,
      `- 问题表现：${m.diagnosis}`,
      `- 课堂演示与提问：${m.teachingAction}`,
      "",
    ]),
    "## 10 分钟讲评提纲",
    ...(r.lecturePlan ?? []).map((step) => `- **${step.minutes} · ${step.topic}**：${step.notes}`),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${r.headline}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

watch(selectedTaskId, (id) => {
  if (id) void loadTaskAnalytics(id);
});

onMounted(() => {
  void loadTasks();
  document.addEventListener("keydown", onPresentKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onPresentKeydown);
});
</script>

<template>
  <section v-if="!isTeacher" class="course-page">
    <p class="error">学情诊断仅对任课教师开放。</p>
  </section>

  <section v-else class="course-page analytics-page" aria-label="学情诊断">
    <header class="nb-page-head">
      <div>
        <h1>学情诊断</h1>
        <p>按评价标准查看全班达标分布，定位集中失分点，并一键生成 10 分钟课堂讲评提纲。</p>
      </div>
      <div v-if="selectedTaskId" class="actions">
        <a :href="`/api/v2/course-tasks/${selectedTaskId}/export`" class="nb-btn">
          <Download :size="15" aria-hidden="true" />导出成绩单
        </a>
        <RouterLink :to="`/course-tasks/${selectedTaskId}/grade`" class="nb-btn primary">
          进入批改<ArrowRight :size="15" aria-hidden="true" />
        </RouterLink>
      </div>
    </header>

    <div v-if="tasks.length" class="scope-bar">
      <label class="scope-label" for="analytics-task-select">当前诊断任务</label>
      <select id="analytics-task-select" v-model="selectedTaskId" class="nb-bare-input">
        <option v-for="t in tasks" :key="t.task_id" :value="t.task_id">
          {{ t.class_name }} / {{ t.assignment_title }} / {{ t.task_title }}（{{ t.submitted_subjects }} 份已交）
        </option>
      </select>
    </div>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-else-if="loading && !analytics" class="analytics-skeleton" role="status" aria-label="正在读取班级学情统计">
      <div class="skel-banner">
        <div class="skel-line w40" />
        <div class="skel-bar" />
      </div>
      <div class="skel-grid2">
        <div class="skel-card" />
        <div class="skel-card" />
      </div>
    </div>
    <div v-else-if="!tasks.length" class="empty-line">
      <p>当前还没有已布置的课程作业子任务。</p>
      <RouterLink to="/assignments" class="nb-btn primary">前往课程作业</RouterLink>
    </div>

    <template v-else-if="analytics">
      <!-- 全息学情总览带 + 全班状态光谱条 -->
      <div v-spotlight :key="selectedTaskId" class="cohort-banner fx-plate">
        <div class="fx-plate-marks" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
        <dl v-stagger="{ y: 12, stagger: 0.05 }" class="ledger" aria-label="班级学情摘要">
          <div>
            <dt>提交覆盖率</dt>
            <dd>
              <span class="v">{{ analytics.kpis.submittedCount }} / {{ analytics.kpis.expectedCount }}</span>
              <span class="d">{{ analytics.kpis.submissionRate }}% · {{ analytics.missingStudents.length }} 人未交</span>
            </dd>
          </div>
          <div>
            <dt>已签发评价达标</dt>
            <dd>
              <span class="v">{{ analytics.kpis.achievedCount }} / {{ analytics.kpis.publishedCount }}</span>
              <span
                class="nb-tag"
                :class="passRateTagClass(analytics.kpis.passRate, analytics.kpis.publishedCount)"
              >
                {{ analytics.kpis.passRate }}%
              </span>
            </dd>
          </div>
          <div>
            <dt>多轮复提跃迁</dt>
            <dd>
              <span class="v">{{ analytics.kpis.revisedCount }}</span>
              <span class="d">{{ analytics.kpis.improvedCount }} 人由需修改跃迁达标</span>
            </dd>
          </div>
          <div>
            <dt>重点待跟进</dt>
            <dd>
              <span class="v" :class="{ 'is-warn': analytics.strugglingStudents.length > 0 }">
                {{ analytics.strugglingStudents.length }}
              </span>
              <span class="d" :title="strugglingNamesText">{{ strugglingNamesText }}</span>
            </dd>
          </div>
        </dl>

        <!-- 全班人数比例光谱带 -->
        <div v-if="cohortSpectrum" class="spectrum-strip-wrap">
          <div class="spectrum-strip" aria-hidden="true">
            <i
              v-if="cohortSpectrum.achieved > 0"
              class="seg-pass fx-bar-grow"
              :style="{ flex: cohortSpectrum.achieved }"
            />
            <i
              v-if="cohortSpectrum.pendingReview > 0"
              class="seg-wait fx-bar-grow"
              :style="{ flex: cohortSpectrum.pendingReview }"
            />
            <i
              v-if="cohortSpectrum.needsFix > 0"
              class="seg-fix fx-bar-grow"
              :style="{ flex: cohortSpectrum.needsFix }"
            />
            <i
              v-if="cohortSpectrum.missing > 0"
              class="seg-mute"
              :style="{ flex: cohortSpectrum.missing }"
            />
          </div>
          <div class="spectrum-meta">
            <span><i class="dot pass" aria-hidden="true" />已达标 {{ cohortSpectrum.achieved }}</span>
            <span><i class="dot wait" aria-hidden="true" />待批改 {{ cohortSpectrum.pendingReview }}</span>
            <span><i class="dot fix" aria-hidden="true" />需修改 {{ cohortSpectrum.needsFix }}</span>
            <span><i class="dot mute" aria-hidden="true" />未提交 {{ cohortSpectrum.missing }}</span>
            <span class="on-time mono">按时提交率 {{ analytics.kpis.onTimeRate }}%</span>
          </div>
        </div>
      </div>

      <!-- 主体双栏：左交互式标准达成光谱矩阵，右三轨跟进看板与重合核查 -->
      <div class="grid2">
        <section class="nb-panel">
          <div class="nb-panel-head">
            <h2>评价标准掌握谱图</h2>
            <span class="aside">点击任意标准行可展开典型问题样本</span>
          </div>
          <div class="table-wrap">
            <table class="rubric-table">
              <thead>
                <tr>
                  <th>评价标准</th>
                  <th>光谱分布</th>
                  <th class="num">达标</th>
                  <th class="num">部分</th>
                  <th class="num">未达</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="r in analytics.rubricBreakdown" :key="r.requirementId">
                  <tr
                    class="rubric-row"
                    :class="{ 'is-open': expandedRubricId === r.requirementId }"
                    tabindex="0"
                    role="button"
                    :aria-expanded="expandedRubricId === r.requirementId"
                    @click="toggleRubricRow(r.requirementId)"
                    @keydown.enter.prevent="toggleRubricRow(r.requirementId)"
                    @keydown.space.prevent="toggleRubricRow(r.requirementId)"
                  >
                    <td>
                      <div class="crit-cell">
                        <ChevronDown
                          :size="14"
                          class="row-chev"
                          :class="{ 'is-rot': expandedRubricId === r.requirementId }"
                          aria-hidden="true"
                        />
                        <span class="rid">{{ r.requirementId }}</span>
                        <span class="rtitle">{{ r.title }}</span>
                      </div>
                    </td>
                    <td>
                      <div class="dist-cell">
                        <div
                          v-if="r.achieved + r.partial + r.unmet > 0"
                          class="split"
                          aria-hidden="true"
                        >
                          <i v-if="r.achieved > 0" class="a fx-bar-grow" :style="{ flex: r.achieved }" />
                          <i v-if="r.partial > 0" class="p fx-bar-grow" :style="{ flex: r.partial }" />
                          <i v-if="r.unmet > 0" class="n fx-bar-grow" :style="{ flex: r.unmet }" />
                        </div>
                        <span v-else class="muted xs">暂无样本</span>
                        <span v-if="r.passRate !== null" class="rate-pill mono">{{ r.passRate }}%</span>
                      </div>
                    </td>
                    <td class="num">{{ r.achieved }}</td>
                    <td class="num">{{ r.partial }}</td>
                    <td class="num" :class="{ 'num-alert': r.unmet > 0 }">{{ r.unmet }}</td>
                  </tr>
                  <tr v-if="expandedRubricId === r.requirementId" class="rubric-drawer-row">
                    <td colspan="5">
                      <div class="rubric-drawer">
                        <template v-if="r.sampleIssues.length">
                          <strong>抽样典型反馈线索：</strong>
                          <ul>
                            <li v-for="item in groupSampleIssues(r.sampleIssues)" :key="item.text">
                              {{ item.text }}
                              <span v-if="item.count > 1" class="issue-count mono">×{{ item.count }}</span>
                            </li>
                          </ul>
                        </template>
                        <span v-else class="muted">该标准下暂未记录集中失分评语样本。</span>
                      </div>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <div class="rubric-foot">
            <p v-if="typicalIssuesNote" class="typical-note">{{ typicalIssuesNote }}</p>
            <span v-else class="xs muted">各项评价标准均已统计完毕</span>
            <span class="split-legend" aria-label="图例：绿代表达标，琥珀代表部分，红代表未达">
              <span><i class="dot a" aria-hidden="true" />达标</span>
              <span><i class="dot p" aria-hidden="true" />部分</span>
              <span><i class="dot n" aria-hidden="true" />未达</span>
            </span>
          </div>
        </section>

        <div class="side-stack">
          <!-- 分轨行动跟进看板 -->
          <section class="nb-panel">
            <div class="nb-panel-head follow-head">
              <h2>行动跟进看板</h2>
              <div v-if="hasFollowUpItems" v-sliding-pill class="nb-seg follow-tabs" role="group" aria-label="跟进分类筛选">
                <button type="button" :aria-pressed="followTab === 'all'" @click="followTab = 'all'">
                  全部<span class="n">{{ followCounts.all }}</span>
                </button>
                <button type="button" :aria-pressed="followTab === 'missing'" @click="followTab = 'missing'">
                  未交<span class="n">{{ followCounts.missing }}</span>
                </button>
                <button type="button" :aria-pressed="followTab === 'struggling'" @click="followTab = 'struggling'">
                  待改<span class="n">{{ followCounts.struggling }}</span>
                </button>
                <button type="button" :aria-pressed="followTab === 'improved'" @click="followTab = 'improved'">
                  跃迁<span class="n">{{ followCounts.improved }}</span>
                </button>
              </div>
            </div>

            <p v-if="!hasFollowUpItems" class="panel-note" style="border-top: 0">
              全班均已提交且暂无标记为需修改的记录。
            </p>
            <ul v-else class="follow-list">
              <template v-if="followTab === 'all' || followTab === 'missing'">
                <li v-for="s in analytics.missingStudents" :key="`m-${s.email || s.name}`">
                  <span class="nb-tag mute">未交</span>
                  <strong>{{ s.name }}</strong>
                  <span v-if="s.email" class="right muted xs mono">{{ s.email }}</span>
                </li>
              </template>
              <template v-if="followTab === 'all' || followTab === 'struggling'">
                <li v-for="s in analytics.strugglingStudents" :key="`s-${s.submissionId}`">
                  <span class="nb-tag fix">需修改</span>
                  <span><strong>{{ s.name }}</strong> · <span class="mono">V{{ s.sequence }}</span></span>
                  <RouterLink
                    class="nb-btn sm quiet right"
                    :to="{ path: `/course-tasks/${selectedTaskId}/grade`, query: { submission: s.submissionId } }"
                  >
                    复查源码 →
                  </RouterLink>
                </li>
              </template>
              <template v-if="followTab === 'all' || followTab === 'improved'">
                <li v-for="s in analytics.improvedStudents" :key="`i-${s.submissionId}`">
                  <span class="nb-tag pass">复提达标</span>
                  <strong>{{ s.name }}</strong>
                  <span class="right nb-tag info mono">V{{ s.fromVersion }} → V{{ s.toVersion }}</span>
                </li>
              </template>
            </ul>
          </section>

          <!-- 结构重合线索（仅呈证据） -->
          <section class="nb-panel">
            <div class="nb-panel-head">
              <h2>结构重合线索</h2>
              <span class="aside">仅供人工核对，不判定抄袭</span>
              <button
                type="button"
                class="nb-btn sm"
                :disabled="scanning"
                @click="runSimilarityScan"
              >
                <ScanSearch :size="14" aria-hidden="true" />
                {{ scanning ? "核对中…" : "重新扫描" }}
              </button>
            </div>
            <p v-if="!analytics.similaritySignals.length" class="panel-note" style="border-top: 0">
              未发现高于 55% 结构重合度的提交对。
            </p>
            <template v-else>
              <ul class="follow-list">
                <li v-for="sig in analytics.similaritySignals" :key="sig.id" class="sim-item">
                  <div class="sim-top">
                    <span>
                      <strong>{{ sig.leftSubjectName }}</strong> <span class="mono">V{{ sig.leftSequence }}</span>
                      ↔
                      <strong>{{ sig.rightSubjectName }}</strong> <span class="mono">V{{ sig.rightSequence }}</span>
                    </span>
                    <span class="nb-tag wait mono">重合 {{ Math.round(sig.score * 100) }}%</span>
                  </div>
                  <div class="sim-files">
                    <button
                      v-for="(mf, idx) in sig.matchedFiles"
                      :key="idx"
                      type="button"
                      class="sim-file-btn"
                      :disabled="compareLoading"
                      @click="openSimilarityCompare(sig, mf)"
                    >
                      <span class="sim-file-paths"><code>{{ mf.leftPath }}</code> ↔ <code>{{ mf.rightPath }}</code></span>
                      <span class="sim-file-cta">并排对比 →</span>
                    </button>
                  </div>
                </li>
              </ul>
              <p class="panel-note">已自动剔除任务起始模板代码 · 点击文件路径并排核实原快照</p>
            </template>
          </section>
        </div>
      </div>

      <!-- 全班学生 × 评价标准交互式热力矩阵（Waffle / Cohort Matrix） -->
      <section
        v-if="analytics.studentMatrix?.length && analytics.rubricBreakdown.length"
        class="nb-panel matrix-panel"
        aria-label="全班学情热力矩阵"
      >
        <div class="nb-panel-head matrix-head">
          <h2>全班学情热力矩阵</h2>
          <span class="aside">色块 + 符号双编码 · 点击单元格直达该生该项批改源码</span>
          <div v-sliding-pill class="nb-seg matrix-seg" role="group" aria-label="热力矩阵筛选">
            <button type="button" :aria-pressed="matrixFilter === 'all'" @click="matrixFilter = 'all'">
              全部学生<span class="n">{{ analytics.studentMatrix.length }}</span>
            </button>
            <button type="button" :aria-pressed="matrixFilter === 'attention'" @click="matrixFilter = 'attention'">
              仅失分/未交
            </button>
          </div>
        </div>

        <div class="matrix-inspector" aria-live="polite">
          <template v-if="inspectedCell">
            <strong>{{ inspectedCell.student }}</strong>
            <span v-if="inspectedCell.sequence" class="mono muted">V{{ inspectedCell.sequence }}</span>
            <span class="sep">·</span>
            <span class="rid">{{ inspectedCell.reqId }}</span>
            <span class="insp-title">{{ inspectedCell.reqTitle }}</span>
            <span
              class="nb-tag"
              :class="
                inspectedCell.status === 'achieved'
                  ? 'pass'
                  : inspectedCell.status === 'unmet'
                    ? 'fix'
                    : inspectedCell.status === 'partial'
                      ? 'wait'
                      : 'mute'
              "
            >
              {{ matrixCellGlyph[inspectedCell.status]?.label ?? "待评定" }}
            </span>
            <span v-if="inspectedCell.note" class="insp-note">{{ inspectedCell.note }}</span>
          </template>
          <span v-else class="muted">悬停或键盘聚焦任意矩阵格可即时检视诊断详情；点击已提交格直达三栏源码批改台定位。</span>
        </div>

        <div class="matrix-scroll">
          <table class="cohort-matrix">
            <thead>
              <tr>
                <th class="m-student-col">学生 / 版本</th>
                <th
                  v-for="r in analytics.rubricBreakdown"
                  :key="r.requirementId"
                  class="m-req-col"
                  :title="`${r.requirementId}：${r.title}`"
                >
                  <span class="mono">{{ r.requirementId }}</span>
                  <small v-if="r.passRate !== null" class="mono">{{ r.passRate }}%</small>
                </th>
                <th class="m-score-col">总分</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!matrixRows.length">
                <td :colspan="analytics.rubricBreakdown.length + 2" class="matrix-empty">
                  当前筛选条件下暂无需要特别关注的学生。
                </td>
              </tr>
              <tr v-for="row in matrixRows" :key="row.name">
                <td class="m-student-cell">
                  <strong>{{ row.name }}</strong>
                  <span v-if="row.sequence" class="mono muted xs">V{{ row.sequence }}</span>
                  <span v-else class="nb-tag mute">未交</span>
                </td>
                <td
                  v-for="r in analytics.rubricBreakdown"
                  :key="`${row.name}-${r.requirementId}`"
                  class="m-grid-td"
                >
                  <RouterLink
                    v-if="row.submissionId"
                    class="m-cell"
                    :class="`is-${row.cells[r.requirementId]?.status ?? 'unknown'}`"
                    :to="{
                      path: `/course-tasks/${selectedTaskId}/grade`,
                      query: { submission: row.submissionId, req: r.requirementId },
                    }"
                    :aria-label="`${row.name} ${r.requirementId} ${r.title}：${matrixCellGlyph[row.cells[r.requirementId]?.status ?? 'unknown']?.label}，点击进入批改台`"
                    @mouseenter="inspectMatrixCell(row.name, row.sequence, r.requirementId, r.title, row.cells[r.requirementId])"
                    @focus="inspectMatrixCell(row.name, row.sequence, r.requirementId, r.title, row.cells[r.requirementId])"
                  >
                    <span aria-hidden="true">{{ matrixCellGlyph[row.cells[r.requirementId]?.status ?? "unknown"]?.glyph }}</span>
                  </RouterLink>
                  <span
                    v-else
                    class="m-cell is-missing"
                    tabindex="0"
                    :aria-label="`${row.name} ${r.requirementId}：未提交`"
                    @mouseenter="inspectMatrixCell(row.name, null, r.requirementId, r.title, { status: 'missing' })"
                    @focus="inspectMatrixCell(row.name, null, r.requirementId, r.title, { status: 'missing' })"
                  >
                    <span aria-hidden="true">—</span>
                  </span>
                </td>
                <td class="m-score-cell mono">
                  {{ row.score !== null ? row.score : "—" }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="matrix-foot">
          <span class="m-legend"><i class="m-chip is-achieved">✓</i>达标</span>
          <span class="m-legend"><i class="m-chip is-partial">◐</i>部分达标</span>
          <span class="m-legend"><i class="m-chip is-unmet">✕</i>未达标</span>
          <span class="m-legend"><i class="m-chip is-unknown">·</i>待评定</span>
          <span class="m-legend"><i class="m-chip is-missing">—</i>未提交</span>
        </div>
      </section>

      <!-- 10 分钟讲评提纲 -->
      <section class="nb-panel plan-panel">
        <div class="nb-panel-head plan-head">
          <h2>10 分钟课堂讲评提纲</h2>
          <span class="aside">
            <template v-if="activeInsight?.report">
              样本：{{ activeInsight.report.sampleSize }} 份最新提交 ·
              {{ activeInsight.mode === "ai_assisted" ? "教师模型聚合" : "结构化统计生成（零模型消耗）" }}
            </template>
            <template v-else>基于全班最新提交统计生成</template>
          </span>

          <div class="plan-actions">
            <label v-if="!session.teacherTrial" class="model-opt">
              <input v-model="useAiForInsight" type="checkbox" />调用教师模型深度总结
            </label>
            <button
              type="button"
              class="nb-btn sm"
              :disabled="generatingInsight"
              @click="generateInsight"
            >
              <Sparkles v-if="useAiForInsight" :size="13" aria-hidden="true" />
              {{ generatingInsight ? "生成中…" : activeInsight?.report ? "更新提纲" : "生成提纲" }}
            </button>
            <button
              v-if="activeInsight?.report"
              type="button"
              class="nb-btn sm primary"
              @click="openPresentStage"
            >
              <Presentation :size="14" aria-hidden="true" />开启投影舞台
            </button>
            <button
              v-if="activeInsight?.report"
              type="button"
              class="nb-btn sm"
              @click="downloadInsightMarkdown"
            >
              导出 Markdown
            </button>
          </div>
        </div>

        <template v-if="activeInsight?.report">
          <ol class="plan-list">
            <li v-for="(step, idx) in activeInsight.report.lecturePlan" :key="idx">
              <span class="time">{{ step.minutes }}</span>
              <div>
                <b>{{ step.topic }}</b>
                <p>{{ step.notes }}</p>
              </div>
            </li>
          </ol>
          <p v-if="activeInsight.report.summary" class="panel-note">
            {{ activeInsight.report.summary }}
          </p>
        </template>
        <p v-else class="panel-note plan-placeholder">
          点击右上角「生成提纲」，将按本班最新提交自动提炼高频失分项、课堂演示重点与 10 分钟时间轴，支持一键切换全屏阶梯教室投影舞台与导出 Markdown 讲义。
        </p>
      </section>
    </template>

    <!-- 阶梯教室深玄青聚光灯讲评舞台 -->
    <Teleport to="body">
      <div v-if="presentMode && activeInsight?.report" class="present-overlay" role="dialog" aria-modal="true" aria-label="课堂讲评投影舞台">
        <header class="present-head">
          <h1>{{ activeInsight.report.headline }}</h1>
          <div class="present-controls">
            <span class="present-sample">样本 {{ activeInsight.report.sampleSize }} 份</span>
            <template v-if="activeInsight.report.lecturePlan?.length">
              <button
                type="button"
                class="stage-ctl-btn"
                aria-label="上一讲评环节"
                @click="presentStepIdx = (presentStepIdx - 1 + activeInsight.report.lecturePlan.length) % activeInsight.report.lecturePlan.length"
              >
                <ChevronLeft :size="16" aria-hidden="true" />上一环节
              </button>
              <button
                type="button"
                class="stage-ctl-btn"
                aria-label="下一讲评环节"
                @click="presentStepIdx = (presentStepIdx + 1) % activeInsight.report.lecturePlan.length"
              >
                下一环节<ChevronRight :size="16" aria-hidden="true" />
              </button>
            </template>
            <button type="button" class="stage-exit-btn" @click="presentMode = false">
              <X :size="16" aria-hidden="true" />退出投影（Esc）
            </button>
          </div>
        </header>

        <div class="present-content">
          <p class="present-lead">{{ activeInsight.report.summary }}</p>

          <div v-if="activeInsight.report.topMisconceptions?.length" class="present-grid">
            <article
              v-for="m in activeInsight.report.topMisconceptions"
              :key="m.rank"
              class="present-card"
            >
              <div class="present-card-top">
                <span class="present-rid mono">{{ m.requirementId }}</span>
                <span class="present-count">涉及 {{ m.affectedCount }} 份提交</span>
              </div>
              <h2>{{ m.title }}</h2>
              <p>{{ m.diagnosis }}</p>
              <p class="present-tip">课堂互动与演示：{{ m.teachingAction }}</p>
            </article>
          </div>

          <ol v-if="activeInsight.report.lecturePlan?.length" class="present-steps">
            <li
              v-for="(step, idx) in activeInsight.report.lecturePlan"
              :key="idx"
              :class="{ 'is-spotlight': idx === presentStepIdx }"
              @click="presentStepIdx = idx"
            >
              <span class="step-min mono">{{ step.minutes }}</span>
              <div class="step-body">
                <strong>{{ step.topic }}</strong>
                <p>{{ step.notes }}</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </Teleport>

    <!-- 结构重合人工并排核实弹窗 -->
    <Teleport to="body">
      <div v-if="compareModal" class="sim-backdrop" @click.self="compareModal = null">
        <section class="sim-modal" role="dialog" aria-modal="true" aria-label="代码结构重合人工并排核实">
          <header class="sim-m-head">
            <div>
              <h2>结构重合人工核对（重合度 {{ Math.round(compareModal.score * 100) }}%）</h2>
              <p class="muted xs" style="margin-top: 2px">
                以下为两份固定快照的原文件，仅供人工比对，系统不作抄袭判定。
              </p>
            </div>
            <button type="button" class="nb-btn quiet icon-button" aria-label="关闭" @click="compareModal = null">
              <X :size="16" aria-hidden="true" />
            </button>
          </header>
          <div class="sim-m-grid">
            <div>
              <h3>
                {{ compareModal.left.subjectName }} · V{{ compareModal.left.sequence }} ·
                <code>{{ compareModal.left.path }}</code>
              </h3>
              <CodeViewer :code="compareModal.left.content" :path="compareModal.left.path" max-height="62vh" />
            </div>
            <div>
              <h3>
                {{ compareModal.right.subjectName }} · V{{ compareModal.right.sequence }} ·
                <code>{{ compareModal.right.path }}</code>
              </h3>
              <CodeViewer :code="compareModal.right.content" :path="compareModal.right.path" max-height="62vh" />
            </div>
          </div>
        </section>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.empty-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-3);
  padding: var(--sp-5);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
}

.scope-bar {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  margin-bottom: var(--sp-4);
  padding: 6px 12px 6px 14px;
  border: 0;
  border-radius: var(--r-panel);
  background: var(--sheet-2);
  box-shadow: none;
}
.scope-label {
  flex: none;
  font-size: var(--fs-12);
  font-weight: 700;
  color: var(--pen);
  margin: 0;
  white-space: nowrap;
}
.scope-bar select {
  flex: 1;
  min-width: 0;
  border: 0;
  box-shadow: none;
  background: transparent;
  min-height: 34px;
  font-weight: 600;
  color: var(--ink);
}

/* 全息总览台账 + 全班比例光谱带（无外框轻色通栏底板，避免与下方双栏面板框线叠加） */
.cohort-banner {
  border: 0;
  border-radius: var(--r-panel);
  background: var(--sheet-2);
  box-shadow: none;
  margin: 0 0 var(--sp-5);
  overflow: hidden;
}
.ledger {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0;
}
.ledger > div {
  padding: 16px var(--sp-5);
  border-right: 1px solid var(--rule);
  min-width: 0;
}
.ledger > div:last-child {
  border-right: 0;
}
.ledger dt {
  font-size: var(--fs-12);
  font-weight: 600;
  color: var(--ink-3);
}
.ledger dd {
  margin: 6px 0 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}
.ledger .v {
  font-size: var(--fs-24);
  font-weight: 700;
  font-family: var(--font-mono);
  letter-spacing: -0.02em;
  color: var(--ink);
}
.ledger .v.is-warn {
  color: var(--red);
}
.ledger .d {
  font-size: var(--fs-12);
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spectrum-strip-wrap {
  padding: 10px var(--sp-5) 12px;
  border-top: 1px solid var(--rule);
  background: color-mix(in srgb, var(--sheet-2) 55%, var(--sheet));
  display: grid;
  gap: 8px;
}
.spectrum-strip {
  display: flex;
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--rule);
  gap: 2px;
}
.spectrum-strip i {
  display: block;
  height: 100%;
}
.seg-pass { background: var(--green); }
.seg-wait { background: var(--amber); }
.seg-fix { background: var(--red); }
.seg-mute { background: var(--control); opacity: 0.55; }

.spectrum-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  font-size: var(--fs-12);
  color: var(--ink-2);
}
.spectrum-meta > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.spectrum-meta .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}
.spectrum-meta .dot.pass { background: var(--green); }
.spectrum-meta .dot.wait { background: var(--amber); }
.spectrum-meta .dot.fix { background: var(--red); }
.spectrum-meta .dot.mute { background: var(--control); }
.spectrum-meta .on-time {
  margin-left: auto;
  color: var(--ink-3);
}

/* 主体双栏 */
.grid2 {
  display: grid;
  grid-template-columns: minmax(0, 1.52fr) minmax(0, 1fr);
  gap: var(--sp-5);
  align-items: start;
}
.side-stack {
  display: grid;
  gap: var(--sp-5);
}

.table-wrap {
  overflow-x: auto;
}
.rubric-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-14);
}
.rubric-table th {
  text-align: left;
  font-weight: 600;
  font-size: var(--fs-12);
  color: var(--ink-3);
  padding: 9px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  background: var(--sheet-2);
  white-space: nowrap;
}
.rubric-table td {
  padding: 11px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  vertical-align: middle;
}
.rubric-row {
  cursor: pointer;
  transition: background-color var(--t-fast) var(--ease);
}
.rubric-row:hover,
.rubric-row.is-open {
  background: color-mix(in srgb, var(--pen-tint) 45%, var(--sheet));
}
.crit-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}
.row-chev {
  flex: none;
  color: var(--ink-3);
  transition: transform 200ms var(--ease-spring);
}
.row-chev.is-rot {
  transform: rotate(180deg);
  color: var(--pen);
}
.rid {
  font-family: var(--font-mono);
  font-weight: 700;
  color: var(--pen);
}
.rtitle {
  font-weight: 500;
  text-wrap: pretty;
}
.issue-count {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: var(--r-tag);
  font-size: 12px;
  color: var(--pen);
  background: var(--pen-tint);
}
.dist-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rate-pill {
  font-size: 12px;
  color: var(--ink-2);
  min-width: 36px;
  text-align: right;
}

.rubric-drawer-row td {
  padding: 0;
  background: var(--sheet-2);
}
.rubric-drawer {
  padding: 12px var(--sp-5) 14px 38px;
  font-size: var(--fs-13);
  color: var(--ink-2);
  animation: nb-revision-settle 220ms var(--ease-expo) both;
}
.rubric-drawer strong {
  color: var(--ink);
  display: block;
  margin-bottom: 4px;
}
.rubric-drawer ul {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
}

.rubric-table th.num,
.rubric-table td.num {
  text-align: right;
  font-family: var(--font-mono);
}
.num-alert {
  color: var(--red);
  font-weight: 700;
}

/* 加载骨架屏 */
.analytics-skeleton {
  display: grid;
  gap: var(--sp-5);
}
.skel-banner,
.skel-card {
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  padding: var(--sp-5);
}
.skel-banner {
  display: grid;
  gap: 14px;
}
.skel-line,
.skel-bar {
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    var(--sheet-2) 25%,
    color-mix(in srgb, var(--rule) 65%, var(--sheet-2)) 50%,
    var(--sheet-2) 75%
  );
  background-size: 200% 100%;
  animation: skel-shimmer 1.4s ease-in-out infinite;
}
.skel-line.w40 {
  height: 28px;
  width: 40%;
}
.skel-bar {
  height: 12px;
  width: 100%;
}
.skel-grid2 {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
  gap: var(--sp-5);
}
.skel-card {
  height: 240px;
}
@keyframes skel-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

/* 全班学情热力矩阵 */
.matrix-panel {
  overflow: hidden;
}
.matrix-head {
  flex-wrap: wrap;
}
.matrix-seg {
  margin-left: auto;
}
.matrix-inspector {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 8px;
  min-height: 40px;
  padding: 8px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  background: color-mix(in srgb, var(--pen-tint) 30%, var(--sheet-2));
  font-size: var(--fs-13);
}
.matrix-inspector .sep {
  opacity: 0.45;
}
.insp-title {
  color: var(--ink-2);
}
.insp-note {
  color: var(--ink-2);
  font-size: var(--fs-12);
}
.matrix-scroll {
  overflow-x: auto;
}
.cohort-matrix {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-13);
}
.cohort-matrix th {
  padding: 10px 12px;
  background: var(--sheet-2);
  border-bottom: 1px solid var(--rule);
  font-size: var(--fs-12);
  font-weight: 600;
  color: var(--ink-3);
  white-space: nowrap;
}
.m-student-col {
  text-align: left;
  min-width: 148px;
}
.m-req-col {
  text-align: center;
  min-width: 72px;
}
.m-req-col small {
  display: block;
  font-weight: 500;
  color: var(--ink-3);
  margin-top: 2px;
}
.m-score-col,
.m-score-cell {
  text-align: right;
  min-width: 64px;
  padding-right: var(--sp-4);
}
.cohort-matrix td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--rule);
  vertical-align: middle;
}
.cohort-matrix tbody tr:last-child td {
  border-bottom: 0;
}
.m-student-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
.m-grid-td {
  text-align: center;
}
.m-cell {
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 30px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
  border: 1px solid transparent;
  transition:
    transform 160ms var(--ease-spring),
    border-color 160ms var(--ease),
    box-shadow 160ms var(--ease);
}
a.m-cell:hover,
a.m-cell:focus-visible {
  transform: translateY(-1px) scale(1.06);
  border-color: var(--pen);
  box-shadow: 0 4px 12px -4px rgb(var(--gl-c1-rgb) / 0.35);
}
.m-cell.is-achieved,
.m-chip.is-achieved {
  background: color-mix(in srgb, var(--green) 16%, var(--sheet));
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 32%, transparent);
}
.m-cell.is-partial,
.m-chip.is-partial {
  background: color-mix(in srgb, var(--amber) 18%, var(--sheet));
  color: var(--amber);
  border-color: color-mix(in srgb, var(--amber) 34%, transparent);
}
.m-cell.is-unmet,
.m-chip.is-unmet {
  background: color-mix(in srgb, var(--red) 15%, var(--sheet));
  color: var(--red);
  border-color: color-mix(in srgb, var(--red) 32%, transparent);
}
.m-cell.is-unknown,
.m-chip.is-unknown {
  background: var(--sheet-2);
  color: var(--ink-3);
  border-color: var(--rule-strong);
}
.m-cell.is-missing,
.m-chip.is-missing {
  background: transparent;
  color: var(--ink-3);
  border: 1px dashed var(--rule-strong);
}
.matrix-empty {
  text-align: center;
  padding: 24px 16px;
  color: var(--ink-3);
}
.matrix-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 10px var(--sp-4);
  background: var(--sheet-2);
  border-top: 1px solid var(--rule);
  font-size: var(--fs-12);
  color: var(--ink-2);
}
.m-legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.m-chip {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 18px;
  border-radius: 4px;
  font-style: normal;
  font-size: 11px;
  font-weight: 700;
  border: 1px solid transparent;
}

.split {
  display: flex;
  flex: 1;
  height: 9px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--sheet-2);
  min-width: 108px;
  gap: 1.5px;
}
.split i {
  display: block;
}
.split .a { background: var(--green); }
.split .p { background: var(--amber); }
.split .n { background: var(--red); }

.rubric-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  padding: 10px var(--sp-4);
  border-top: 1px solid var(--rule);
  background: color-mix(in srgb, var(--sheet-2) 55%, var(--sheet));
}
.typical-note {
  margin: 0;
  font-size: var(--fs-12);
  color: var(--amber);
  font-weight: 600;
}
.split-legend {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  font-size: var(--fs-12);
  color: var(--ink-3);
  margin-left: auto;
}
.split-legend > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.split-legend .dot {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
}
.split-legend .dot.a { background: var(--green); }
.split-legend .dot.p { background: var(--amber); }
.split-legend .dot.n { background: var(--red); }

.follow-head {
  flex-wrap: wrap;
  justify-content: space-between;
}
.follow-tabs button {
  min-height: 28px;
  padding: 0 8px;
  font-size: var(--fs-12);
}

.panel-note {
  margin: 0;
  font-size: var(--fs-12);
  color: var(--ink-3);
  padding: 10px var(--sp-4);
  border-top: 1px solid var(--rule);
}
.plan-placeholder {
  border-top: 0;
  padding: 16px var(--sp-4);
  color: var(--ink-2);
  line-height: 1.65;
}

.follow-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.follow-list li {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: 10px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  font-size: var(--fs-14);
}
.follow-list li:last-child {
  border-bottom: 0;
}
.follow-list .right {
  margin-left: auto;
}

.follow-list li.sim-item {
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}
.sim-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sim-files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sim-file-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  gap: 10px;
  min-height: 34px;
  min-width: 0;
  padding: 6px 10px;
  font-size: var(--fs-12);
  font-weight: 400;
  border: 1px solid transparent;
  border-radius: var(--r-ctl);
  background: var(--sheet-2);
  color: var(--ink-2);
  box-shadow: none;
}
.sim-file-paths {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sim-file-cta {
  flex: none;
  color: var(--pen);
  font-weight: 600;
}
.sim-file-btn:hover {
  border-color: var(--pen);
  background: var(--pen-tint);
  color: var(--ink);
}

/* 10 分钟讲评提纲 */
.plan-panel {
  margin-top: var(--sp-5);
}
.plan-head {
  flex-wrap: wrap;
}
.plan-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-left: var(--sp-2);
}
.model-opt {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-12);
  font-weight: 500;
  color: var(--ink-2);
  cursor: pointer;
}
.plan-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.plan-list li {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: var(--sp-3);
  padding: 13px var(--sp-4);
  border-bottom: 1px solid var(--rule);
}
.plan-list li:last-child {
  border-bottom: 0;
}
.plan-list .time {
  font-family: var(--font-mono);
  font-size: var(--fs-12);
  font-weight: 600;
  color: var(--pen);
  padding-top: 2px;
}
.plan-list b {
  display: block;
  font-size: var(--fs-14);
}
.plan-list p {
  margin: 3px 0 0;
  color: var(--ink-2);
  font-size: var(--fs-13);
}

/* 阶梯教室深玄青聚光灯讲评舞台 */
.present-overlay {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: var(--cover-bg, #0d1d26);
  color: var(--on-cover, #f2f6f9);
  overflow-y: auto;
  padding: 36px clamp(20px, 5vw, 80px) 64px;
  display: grid;
  gap: 28px;
  align-content: start;
  animation: nb-backdrop-in 260ms var(--ease-expo) both;
}
.present-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 16px;
  border-bottom: 1px solid var(--cover-line);
  padding-bottom: 20px;
}
.present-head h1 {
  font-size: clamp(24px, 2.8vw, 36px);
  color: var(--on-cover);
  margin: 0;
}
.present-sample {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 12px;
  border-radius: var(--r-ctl);
  border: 1px solid rgb(255 255 255 / 0.16);
  background: rgb(255 255 255 / 0.06);
  font-size: 13px;
  color: var(--on-cover-muted, rgb(242 246 249 / 0.78));
}
.present-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.stage-ctl-btn,
.stage-exit-btn {
  background: rgb(255 255 255 / 0.1);
  border: 1px solid rgb(255 255 255 / 0.2);
  color: var(--on-cover);
  box-shadow: none;
}
.stage-ctl-btn:hover,
.stage-exit-btn:hover {
  background: rgb(255 255 255 / 0.18);
  color: #ffffff;
  border-color: rgb(255 255 255 / 0.36);
}
.present-content {
  display: grid;
  gap: 24px;
  max-width: 1320px;
}
.present-lead {
  font-size: 19px;
  line-height: 1.75;
  padding: 18px 22px;
  border-radius: var(--r-panel);
  border: 0;
  background: rgb(255 255 255 / 0.05);
  color: var(--on-cover);
  margin: 0;
}
.present-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 18px;
}
.present-card {
  padding: 22px 24px;
  border-radius: var(--r-panel);
  background: rgb(255 255 255 / 0.07);
  border: 1px solid rgb(255 255 255 / 0.16);
  display: grid;
  gap: 10px;
}
.present-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.present-rid {
  padding: 2px 8px;
  border-radius: 4px;
  background: rgb(255 255 255 / 0.14);
  color: #ffffff;
  font-weight: 700;
  font-size: 13px;
}
.present-count {
  color: #fcbf3a;
  font-weight: 600;
  font-size: 13px;
}
.present-card h2 {
  font-size: 21px;
  color: #ffffff;
}
.present-card p {
  margin: 0;
  font-size: 16px;
  line-height: 1.72;
  color: var(--on-cover-2);
}
.present-tip {
  color: var(--sidebar-accent-bar) !important;
  font-weight: 600;
}
.present-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}
.present-steps li {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr);
  gap: 16px;
  padding: 18px 22px;
  border-radius: var(--r-panel);
  border: 1px solid transparent;
  background: rgb(255 255 255 / 0.04);
  opacity: 0.62;
  cursor: pointer;
  transition:
    opacity 240ms var(--ease),
    transform 240ms var(--ease-expo),
    background-color 240ms var(--ease),
    border-color 240ms var(--ease);
}
.present-steps li.is-spotlight {
  opacity: 1;
  background: rgb(255 255 255 / 0.12);
  border-color: var(--sidebar-accent-bar);
  transform: scale(1.01);
}
.step-min {
  font-size: 15px;
  font-weight: 700;
  color: var(--sidebar-accent-bar);
}
.step-body strong {
  display: block;
  font-size: 19px;
  color: #ffffff;
  margin-bottom: 4px;
}
.step-body p {
  margin: 0;
  font-size: 16px;
  color: var(--on-cover-2);
  line-height: 1.68;
}

/* 结构重合核验弹窗 */
.sim-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--gl-z-dialog, 80);
  background: rgb(8 15 21 / 0.58);
  display: grid;
  place-items: center;
  padding: 16px;
}
.sim-modal {
  width: min(1240px, 100%);
  max-height: 92dvh;
  overflow-y: auto;
  padding: 20px;
  border-radius: var(--r-panel);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  color: var(--ink);
  box-shadow: var(--shadow-pop);
  display: grid;
  gap: 14px;
}
.sim-m-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}
.sim-m-head h2 {
  font-size: var(--fs-16);
}
.sim-m-head .icon-button {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
}
.sim-m-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.sim-m-grid > div {
  min-width: 0;
  overflow: hidden;
}
.sim-m-grid h3 {
  margin: 0 0 8px;
  font-size: var(--fs-13);
}
.xs {
  font-size: var(--fs-12);
}

@media (max-width: 960px) {
  .ledger {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ledger > div:nth-child(2) {
    border-right: 0;
  }
  .ledger > div:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rule);
  }
  .grid2,
  .sim-m-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 560px) {
  .ledger {
    grid-template-columns: minmax(0, 1fr);
  }
  .ledger > div {
    border-right: 0;
    border-bottom: 1px solid var(--rule);
  }
  .ledger > div:last-child {
    border-bottom: 0;
  }
  .plan-list li,
  .present-steps li {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
  .spectrum-meta .on-time {
    margin-left: 0;
  }
}
</style>
