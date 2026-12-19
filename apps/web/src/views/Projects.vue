<script setup lang="ts">
import { citationRange } from '../lib/source-evidence';
import { computed, onMounted, onUnmounted, ref, nextTick, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { apiV2 } from "../api";
import SourceAnalysisControls from "../components/SourceAnalysisControls.vue";
import SourceCostControls from '../components/SourceCostControls.vue';
import AnalysisModelSummary from '../components/AnalysisModelSummary.vue';
import StudioSelect from '../components/StudioSelect.vue';
import StudioSearch from '../components/StudioSearch.vue';
import PersonalModelDialog from "../components/PersonalModelDialog.vue";
import SourceProjectReport from "../components/SourceProjectReport.vue";
import type { SourceCitation as Citation, SourceProjectReportData as Report } from '@codelab/contracts/source';
import SourceFileTree from '../components/SourceFileTree.vue';
import AnalysisProgress from '../components/AnalysisProgress.vue';
import SourceImportCoverage from '../components/SourceImportCoverage.vue';
import SourceEvidenceReader from '../components/SourceEvidenceReader.vue';
import AnalysisDetailsSections from '../components/AnalysisDetailsSections.vue';
import WorkspaceSkeleton from '../components/WorkspaceSkeleton.vue';
import ProjectCostReceipt from '../components/projects/ProjectCostReceipt.vue';
import ProjectEventLedger from '../components/projects/ProjectEventLedger.vue';
import ProjectScopeCoverage from '../components/projects/ProjectScopeCoverage.vue';
import ProjectUsageSummary from '../components/projects/ProjectUsageSummary.vue';
import { analysisStage, analysisStages, readableHistory } from '../lib/analysis-progress';
import { archiveSourceFolder } from '../lib/source-folder-archive';
import { useLiveClock, useVisibilityPolling } from '../composables/useVisibilityPolling';
import {
  sourceImportLimits,
  sourceAnalysisProfiles,
  sourceReportQuality,
  type SourceAnalysisMode,
  type SourceAnalysisOptions,
  type SourceModule,
  type SourceCoverage,
  type SourceContextSummary,
  type SourceUsageSummary,
} from "@codelab/contracts/source";
import {
  ArrowUpRight,
  Upload,
  FileCode2,
  Check,
  Square,
  RotateCcw,
  ChevronRight,
  FolderOpen,
  Info,
  ArrowRight,
  X,
  Compass,
  MessagesSquare,
} from "lucide-vue-next";
import {
  sourceAnalysisModeLabel,
  type SourceProjectAnalysis as Analysis,
  type SourceProjectDetail as Project,
  type SourceProjectListItem,
} from '../lib/source-project-types';
const route = useRoute(),
  router = useRouter();
const projects = ref<SourceProjectListItem[]>([]),
  project = ref<Project>(),
  available = ref(false),
  busy = ref(false),
  error = ref(""),
  stale = ref(false),
  selected = ref(""),
  drag = ref(false);
const projectQuery = ref('');
const filteredProjects = computed(() => projects.value.filter(item =>
  item.name.toLocaleLowerCase().includes(projectQuery.value.trim().toLocaleLowerCase()),
));
const importExpanded = ref(false);
const importPanel = ref<HTMLElement>();
const importTrigger = ref<HTMLButtonElement>();
const showImport = computed(() => importExpanded.value || (libraryLoaded.value && !projects.value.length));
async function toggleImport() {
  importExpanded.value = !importExpanded.value;
  await nextTick();
  if (importExpanded.value) {
    importPanel.value?.focus({ preventScroll: true });
    importPanel.value?.scrollIntoView({ block: 'start', behavior: 'instant' });
  } else importTrigger.value?.focus({ preventScroll: true });
}
const pendingFile = ref<File>();
const fileInput = ref<HTMLInputElement>();
const folderInput = ref<HTMLInputElement>();
const folderPreparing = ref(false);
const folderProgress = ref("");
const importNote = ref("");
let confirmAfterImport = false;
const analysisDetails = ref<HTMLDetailsElement>();
const omittedDetails = ref<HTMLDetailsElement>();
let folderRevision = 0;
let folderController: AbortController | undefined;
const modelDialog = ref<InstanceType<typeof PersonalModelDialog>>();
const mode = ref<SourceAnalysisMode>("quick");
const focusModules = ref<string[]>([]);
const costPolicy = ref<SourceAnalysisOptions['cost']>();
const costValid = ref(true), reuseReport = ref(true), analysisNotice = ref('');
const incrementalFrom = ref('');
const priceRevision = ref(0);
const modelConfirmed = ref(false);
function modelChanged() { priceRevision.value++; void load(); }
const modeLabel = sourceAnalysisModeLabel;
const omittedLimit = ref(100);
let loadController: AbortController | undefined;
let mutationController: AbortController | undefined;
let loadPromise: Promise<void> | undefined;
const loading = ref(false);
const connectionError = ref("");
const rerunPanel = ref<HTMLDetailsElement>();
const setupVisible = ref(false);
const setupMounted = ref(false);
const moreMenu = ref<HTMLDetailsElement>();
const readingRoot = ref<HTMLElement>();
const expandedName = ref(false);
watch(() => project.value?.id, () => { expandedName.value = false; });
let auxiliaryTrigger: HTMLElement | undefined;
let auxiliaryScroll = 0;
function rememberReadingPosition() {
  auxiliaryTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  auxiliaryScroll = window.scrollY;
}
function closeAuxiliary() {
  setupVisible.value = false;
  if (analysisDetails.value) analysisDetails.value.open = false;
  void nextTick(() => {
    window.scrollTo({ top: auxiliaryScroll, behavior: 'instant' });
    if (auxiliaryTrigger?.isConnected && auxiliaryTrigger.closest('.reading-more')) moreMenu.value?.querySelector('summary')?.focus({ preventScroll: true });
    else if (auxiliaryTrigger?.isConnected) auxiliaryTrigger.focus({ preventScroll: true });
  });
}
let disposed = false;
const current = computed(
  () =>
    project.value?.analyses.find((a) => a.id === selected.value) ??
    project.value?.analyses[0],
);
const active = computed(() =>
  project.value?.analyses.find((a) => ["queued", "running"].includes(a.status)),
);
const now = useLiveClock(
  () => !!active.value || !!project.value?.analyses.some((a) => !a.finished_at),
);
const report = computed(() => current.value?.report?.report);
const newReadableReport = computed(() => project.value?.analyses.find(a => a.report && a.id !== current.value?.id && a.created_at > (current.value?.created_at ?? '')));
const latestUnsuccessful = computed(() => {
  const latest = project.value?.analyses[0];
  return report.value && latest && latest.id !== current.value?.id && ['failed', 'cancelled'].includes(latest.status) ? latest : undefined;
});
const previousReport = computed(() => readableHistory(project.value?.analyses ?? [], current.value?.id));
const events = computed(() => current.value?.events ?? []);
const rounds = computed(() =>
  [1, 2].map((round) => ({
    round,
    started: events.value.some(
      (e) => e.kind === "investigate_plan" && e.round === round,
    ),
    done: events.value.some(
      (e) => e.kind === "investigate_done" && e.round === round,
    ),
    goal: events.value.find(
      (e) => e.kind === "investigate" && e.round === round,
    )?.label,
    result: events.value.find(
      (e) => e.kind === "investigate_done" && e.round === round,
    )?.label,
  })),
);
const reads = computed(() => [
  ...new Map(
    events.value
      .filter((e) => e.kind === "read" || e.kind === "read_verify")
      .map((e) => [e.path, e]),
  ).values(),
]);
const searchCount = computed(
  () => events.value.filter((e) => e.kind === "search").length,
);
const coverage = computed(() => current.value?.report?.coverage);
const contextBudget = computed(() => current.value?.report?.context);
// Presentation only: chart stations use the project's real module labels when present.
const chartLabels = computed(() => project.value?.modules?.length ? project.value.modules.slice(0, 5).map(m => m.label) : undefined);
const libraryStats = computed(() => ({
  total: projects.value.length,
  read: projects.value.filter(p => p.status === 'succeeded').length,
  running: projects.value.filter(p => p.status === 'running' || p.status === 'queued').length,
}));
const libraryLoaded = ref(false);
// Logbook strip (presentation only): every figure is read from the loaded project list or project record.
const logDate = computed(() => { const d = new Date(now.value); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; });
const logStrip = computed(() => project.value
  ? [`项目 · ${project.value.id.slice(0, 8)}`, `${project.value.files.length} 份源码 · ${project.value.files.reduce((sum, f) => sum + f.lines, 0).toLocaleString('zh-CN')} 行`, `${project.value.analyses.length} 次分析记录 · ${logDate.value}`]
  : [`${logDate.value} · 第 ${libraryStats.value.total} 份项目`, '静态阅读 · 不运行项目脚本', '知因 CodeLab · 项目航海日志']);
const readLinesShare = computed(() => coverage.value?.totalLines ? Math.min(100, coverage.value.readLines / coverage.value.totalLines * 100) : undefined);
const omittedGroups = computed(() => {
  const groups = new Map<string, number>();
  for (const file of project.value?.omitted ?? [])
    groups.set(file.reason, (groups.get(file.reason) ?? 0) + 1);
  return [...groups].map(([reason, count]) => ({ reason, count }));
});
const title = computed(() =>
  stale.value
    ? "连接暂时中断"
    : ({
        queued: "已排队，等待分析",
        running: analysisStages[analysisStage(events.value)],
        succeeded: "项目分析已完成",
        failed: "本次分析未完成",
        cancelled: "分析已停止",
      }[current.value?.status ?? ""] ?? "准备认识你的项目"),
);
const activeElapsed = computed(() => {
  const start = active.value?.started_at ?? active.value?.created_at;
  const seconds = start ? Math.max(0, Math.floor((now.value - new Date(start).getTime()) / 1000)) : 0;
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
});
const elapsed = computed(() => {
  const a = current.value;
  if (!a) return "00:00";
  const secs = Math.max(
    0,
    Math.floor(
      ((a.finished_at ? new Date(a.finished_at).getTime() : now.value) -
        new Date(a.started_at ?? a.created_at).getTime()) /
        1000,
    ),
  );
  return `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
});
const states: Record<string, string> = {
  queued: "排队中",
  running: "分析中",
  succeeded: "报告可读",
  failed: "未完成",
  cancelled: "已停止",
};
function reportStatus(status: string, quality?: 'complete' | 'limited' | 'unknown') {
  if (status !== 'succeeded') return states[status] ?? '已保存 · 未分析';
  return quality === 'limited' ? '报告可读 · 范围受限' : quality === 'complete' ? '报告可读' : '历史报告 · 质量未记录';
}
const failureReasons: Record<string, string> = {
  SOURCE_COST_BUDGET: '单次预算不足以覆盖下一轮请求，已停止后续模型调用。已产生的用量保留；未完成的草稿不作为正式报告。可缩小分析范围或调整预算后重新分析。',
  SOURCE_BASELINE_UNAVAILABLE: '对比版本已不可用，未继续调用模型。请重新选择仍可访问的项目版本。',
  INTERRUPTED: "服务中断，本次请求没有自动重放。",
  TIME_LIMIT: "本次分析达到时间上限。",
  MODEL_OUTPUT_LIMIT: "模型输出达到上限，报告不完整，因此没有发布结果。",
  MODEL_EMPTY_OUTPUT: "模型返回了空内容，未形成报告。",
  MODEL_JSON_INVALID: "模型返回格式不完整，未形成可读取的报告。",
  INVALID_SOURCE_CITATION: "报告引用了未读或超出范围的代码，已拦截该结果。",
  MISSING_FINDING_VERIFICATION: "模型没有完整复核初步问题，已拦截该结果。",
  MISSING_VERIFIED_FINDING: "复核结果缺少完整建议，已拦截该结果。",
  REPORT_SCHEMA_INVALID: "模型输出未通过报告结构校验。",
  SOURCE_PLAN_INVALID:
    "源码调查计划未通过校验，且本次格式修正额度已用完，未生成报告。",
  MODEL_TRANSPORT_UNKNOWN: "模型连接中断，远端请求结果不明，没有自动重试。",
  MODEL_HTTP_429: "模型服务暂时限流，本次请求未自动重试。",
  MODEL_HTTP_403:
    "模型服务拒绝了请求（403），请检查服务商账号权限、额度和模型可用性。本次没有自动重试。",
  MODEL_CONTEXT_BUDGET: "本次上下文达到处理上限。可缩小重点目录后重新分析。",
  SOURCE_CONFIGURATION_CHANGED:
    "模型或容量设置在排队后发生了变化，本次分析已停止。确认当前设置后可重新分析；已有报告不受影响。",
  INVALID_SOURCE_MODULE: "关注目录已不匹配，请刷新页面后重新选择。",
};
function load(): Promise<void> {
  if (disposed) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = readProject().finally(() => { loadPromise = undefined; });
  return loadPromise;
}
async function readProject() {
  const controller = new AbortController();
  loadController = controller;
  loading.value = true;
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    if (route.params.id) {
      const d = await apiV2<Project>(`/projects/${route.params.id}`, {signal:controller.signal});
      controller.signal.throwIfAborted();
      if (!disposed) {
        const readingId = current.value?.id;
        project.value = d;
        if (readingId && d.analyses.some(a => a.id === readingId)) selected.value = readingId;
        available.value = d.available;
        if (confirmAfterImport) {
          confirmAfterImport = false;
          await nextTick();
          await revealAnalysisOptions();
        }
      }
    } else {
      const d = await apiV2("/projects", {signal:controller.signal});
      controller.signal.throwIfAborted();
      if (!disposed) {
        projects.value = d.projects;
        libraryLoaded.value = true;
        available.value = d.available;
      }
    }
    if (!disposed) {
      connectionError.value = "";
      stale.value = false;
    }
  } catch (e) {
    if (!disposed) {
      stale.value = true;
      connectionError.value = controller.signal.aborted
        ? "项目状态读取超过15秒，将自动尝试恢复连接；也可点击重新连接。不会重新发起分析。"
        : "项目状态暂时无法读取，将自动尝试恢复连接。已有项目和分析记录不会因此删除。";
    }
  } finally {
    window.clearTimeout(timeout);
    if (!disposed) loading.value = false;
  }
}
const polling = useVisibilityPolling(load, {
  intervalMs: 2500,
  mode: "after-settle",
  immediate: true,
});
onMounted(() => {
  const importResult = window.history.state;
  if (importResult?.sourceImportProjectId === route.params.id) {
    confirmAfterImport = importResult.sourceImportConfirm === true;
    if (typeof importResult.sourceImportMessage === 'string') analysisNotice.value = importResult.sourceImportMessage;
    if (typeof importResult.sourceImportAnalysisId === 'string') selected.value = importResult.sourceImportAnalysisId;
    const { sourceImportProjectId, sourceImportMessage, sourceImportAnalysisId, sourceImportConfirm, ...historyState } = importResult;
    window.history.replaceState(historyState, '');
  }
  polling.start();
});
onUnmounted(() => {
  disposed = true;
  folderRevision++;
  folderController?.abort();
  loadController?.abort();
  mutationController?.abort();
  polling.stop();
});
async function mutate(url: string, body: BodyInit, importing = false, analyzingImport = true) {
  const controller = new AbortController();
  mutationController = controller;
  // Import includes the server's two-minute upload allowance and response time.
  const timeout = window.setTimeout(() => controller.abort(), importing ? 135000 : 15000);
  try {
    const result = await apiV2(url, {method: 'POST', body, signal: controller.signal});
    controller.signal.throwIfAborted();
    return result;
  } catch (failure) {
    if (controller.signal.aborted || !(failure as {status?: number})?.status)
      throw new Error(importing
        ? (analyzingImport ? '导入结果尚未确认，服务器可能已保存项目并开始分析。请先查看下方「我的项目」，不要立即重复上传；系统不会自动重发。' : '保存结果尚未确认，服务器可能已保存项目。请先查看下方「我的项目」，不要立即重复上传；本次未请求 AI 分析，系统不会自动重发。')
        : '操作结果尚未确认，正在重新读取分析状态。服务器可能已接受请求并产生模型费用；请先核对记录，不要立即重复分析。');
    throw failure;
  } finally {
    window.clearTimeout(timeout);
    if (mutationController === controller) mutationController = undefined;
  }
}
function chooseFile(file?: File) {
  if (!file || busy.value) return;
  folderRevision++;
  folderController?.abort();
  folderPreparing.value = false;
  error.value = "";
  importNote.value = "";
  if (!file.name.toLowerCase().endsWith('.zip') || file.size > sourceImportLimits.zipBytes) {
    pendingFile.value = undefined;
    error.value = '请选择不超过 100 MB 的 ZIP 项目压缩包，或使用「选择文件夹」。';
    return;
  }
  pendingFile.value = file;
}
async function chooseFolder(fileList: FileList | null) {
  if (!fileList?.length || busy.value) return;
  const revision = ++folderRevision;
  folderController?.abort();
  const controller = new AbortController();
  folderController = controller;
  error.value = "";
  pendingFile.value = undefined;
  importNote.value = "";
  folderPreparing.value = true;
  folderProgress.value = '正在准备文件夹…';
  try {
    const result = await archiveSourceFolder(Array.from(fileList), {
      signal: controller.signal,
      onProgress: (current, total) => {
        if (revision === folderRevision && !disposed) folderProgress.value = `正在本地打包 ${current} / ${total} 个文件`;
      },
    });
    if (!result || revision !== folderRevision || disposed) return;
    pendingFile.value = result.file;
    importNote.value = `已在本地打包 ${result.fileCount} 个文件${result.skippedCount ? `，跳过 ${result.skippedCount} 个依赖、构建产物或常见敏感文件` : ''}。尚未上传。`;
  } catch (failure) {
    if (revision === folderRevision && !disposed) error.value = (failure as Error).message;
  } finally {
    if (revision === folderRevision) { folderController = undefined; folderPreparing.value = false; }
  }
}
async function revealAnalysisOptions() {
  rememberReadingPosition();
  setupMounted.value = true;
  setupVisible.value = true;
  if (moreMenu.value) moreMenu.value.open = false;
  if (analysisDetails.value) analysisDetails.value.open = false;
  await nextTick();
  if (rerunPanel.value) rerunPanel.value.open = true;
  await nextTick();
  if (rerunPanel.value) {
    const r = rerunPanel.value.getBoundingClientRect();
    if (r.top < 64 || r.bottom > window.innerHeight) {
      rerunPanel.value.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    rerunPanel.value.querySelector('summary')?.focus({ preventScroll: true });
  }
}
function revealDetails() {
  rememberReadingPosition();
  setupVisible.value = false;
  if (analysisDetails.value) analysisDetails.value.open = true;
  analysisDetails.value?.scrollIntoView({ block: 'start', behavior: 'instant' });
  analysisDetails.value?.querySelector('summary')?.focus({ preventScroll: true });
}
async function revealActiveDetails() {
  if (active.value) selected.value = active.value.id;
  await nextTick();
  revealDetails();
}
async function revealOmitted() {
  rememberReadingPosition();
  setupVisible.value = false;
  if (analysisDetails.value) analysisDetails.value.open = true;
  if (omittedDetails.value) omittedDetails.value.open = true;
  await nextTick();
  // Let the browser expose descendants of the newly opened native details
  // before scrolling/focusing them (Vue's nextTick only flushes DOM updates).
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  omittedDetails.value?.scrollIntoView({ block: 'start', behavior: 'instant' });
  omittedDetails.value?.querySelector('summary')?.focus({ preventScroll: true });
}
async function upload(continueToConfirmation = false) {
  // Saving source never starts a model request, even on the primary path.
  const analyze = false;
  const file = pendingFile.value;
  if (!file || busy.value || folderPreparing.value) return;
  error.value = "";
  if (
    !file.name.toLowerCase().endsWith(".zip") ||
    file.size > sourceImportLimits.zipBytes
  ) {
    error.value = "请选择不超过 100 MB 的 ZIP 项目压缩包";
    return;
  }
  busy.value = true;
  try {
    const form = new FormData();
    form.append("file", file);
    const query = new URLSearchParams({analyze: String(analyze)});
    const d = await mutate(`/projects?${query}`, form, true, analyze);
    if (disposed) return;
    const projectId = d.projectId ?? d.id;
    const dispositionMessages: Record<string, string> = {
      queued: '项目已保存，本次分析已排队。完成后会在这里显示报告。',
      active: '这份项目已有分析正在进行，已打开现有进度。本次没有重复发起分析。',
      reused: '已打开这份项目已有的兼容报告，本次没有新模型调用。报告中的用量属于原分析。',
      not_requested: '项目已保存，本次未请求 AI 分析。可以直接关联实训任务，或稍后再分析。',
    };
    const message = typeof d.message === 'string' && d.message.trim()
      ? d.message
      : dispositionMessages[d.analysisDisposition] ?? (analyze ? '项目已保存，请查看下方分析状态。' : dispositionMessages.not_requested);
    await router.push({
      path: `/projects/${projectId}`,
      state: {
        sourceImportProjectId: projectId,
        sourceImportConfirm: continueToConfirmation,
        sourceImportMessage: message,
        sourceImportAnalysisId: d.analysisId ?? '',
      },
    });
  } catch (e) {
    if (!disposed) { error.value = (e as Error).message; await load(); }
  } finally {
    busy.value = false;
  }
}
function clearSelectedFile() {
  if (busy.value || folderPreparing.value) return;
  pendingFile.value = undefined;
  importNote.value = "";
  if (fileInput.value) fileInput.value.value = "";
  if (folderInput.value) folderInput.value.value = "";
}
const comparisonError = ref("");
async function loadComparisonProjects() {
  if (projects.value.length) return;
  try {
    const result = await apiV2("/projects");
    if (!disposed) projects.value = result.projects;
  } catch {
    if (!disposed) comparisonError.value = "历史版本暂时无法读取；不影响解读当前项目。";
  }
}
function dropped(e: DragEvent) {
  drag.value = false;
  chooseFile(e.dataTransfer?.files[0]);
}
async function act(kind: "analyze" | "cancel") {
  if (busy.value || !project.value || (kind === 'cancel' && !active.value?.canCancel)) return;
  if (kind === 'analyze' && (stale.value || active.value)) { error.value = '请先恢复连接并核对现有分析状态，不会重复提交。'; return; }
  if (kind === 'analyze' && !available.value) { void modelDialog.value?.open(); return; }
  if (kind === 'analyze' && !modelConfirmed.value) { error.value = '请先核对本次模型，再确认开始解读。'; return; }
  if (kind === 'analyze' && !costValid.value) { error.value = '请填写有效的单价和预算。'; return; }
  busy.value = true;
  error.value = "";
  try {
    const response = await mutate(`/projects/${project.value!.id}/${kind}`, JSON.stringify(
        kind === "cancel"
          ? { analysisId: active.value!.id }
          : {
              version: 1,
              mode: mode.value,
              modules: mode.value === "deep" ? focusModules.value : [],
              cost: costPolicy.value,
              reuse: reuseReport.value,
              ...(incrementalFrom.value ? { incrementalFrom: incrementalFrom.value } : {}),
            },
      ));
    if (disposed) return;
    selected.value = report.value ? current.value!.id : response.id ?? '';
    analysisNotice.value = response.reused
      ? '源码、分析范围和模型配置均未变化，已打开已有报告。本次没有新模型调用；下方用量属于原报告。'
      : response.active ? '这份项目已有分析正在进行，已打开现有进度。本次没有重复发起分析。' : '';
    if (kind === "analyze") setupVisible.value = false;
    await load();
  } catch (e) {
    if (!disposed) { error.value = (e as Error).message; await load(); }
  } finally {
    busy.value = false;
  }
}
const evidenceReader = ref<InstanceType<typeof SourceEvidenceReader>>();
function loadEvidence(c: Citation, full: boolean, signal: AbortSignal) {
  return apiV2<{ path: string; content: string }>(
    `/projects/${project.value!.id}/source?path=${encodeURIComponent(c.path)}${current.value?.id ? `&analysisId=${encodeURIComponent(current.value.id)}` : ''}${citationRange(c, full)}`,
    { signal },
  );
}
function open(c: Citation) { return evidenceReader.value?.openCitation(c); }
function openFile(path: string) { return evidenceReader.value?.openFile(path); }

</script>

<template>
  <div class="project-studio compact-studio" :class="{ 'reading-complete': !!report, 'analysis-active': !!active }" ref="readingRoot">
    <header class="studio-header" :class="{ 'reading-header': !!report }">
      <div class="studio-header-content">
        <RouterLink v-if="report" to="/projects" class="reading-breadcrumb" aria-label="我的项目">我的项目 / 项目解读</RouterLink>
        <div class="studio-header-row">
          <div class="studio-title">
            <h1 :class="{ 'name-collapsed': (report || active) && project && project.name.length > 48 && !expandedName }">
              {{
                project
                  ? project.name
                  : "AI 项目解读"
              }}
            </h1>
            <button v-if="(report || active) && project && project.name.length > 48" type="button" class="name-disclosure" :aria-expanded="expandedName" @click="expandedName = !expandedName">{{ expandedName ? '收起完整名称' : '展开完整名称' }}</button>
            <p v-if="!report && !active">
              {{
                project
                  ? "每个判断均对应已导入源码中的具体文件路径与行号。"
                  : "上传项目源码包，静态梳理入口模块、业务路径与可核对代码出处。"
              }}
            </p>
          </div>
          <div class="studio-header-actions">
            <button v-if="!route.params.id && projects.length" ref="importTrigger" type="button" :aria-expanded="showImport" aria-controls="project-import-panel" :disabled="busy || folderPreparing" @click="toggleImport">{{ showImport ? '收起导入' : '导入新项目' }}</button>
            <button v-if="project" type="button" class="details-trigger" @click="revealDetails"><Info aria-hidden="true" :size="16" />分析详情</button>
            <details v-if="report" ref="moreMenu" class="reading-more"><summary>更多</summary><button type="button" @click="revealAnalysisOptions">重新解读</button></details>
            <RouterLink v-if="project" to="/projects" class="nb-btn">我的项目 <ArrowRight aria-hidden="true" :size="15" /></RouterLink>
            <RouterLink v-else to="/tasks" class="nb-btn">前往实训任务 <ArrowRight aria-hidden="true" :size="15" /></RouterLink>
          </div>
        </div>
      </div>
    </header>
    <PersonalModelDialog ref="modelDialog" @changed="modelChanged" />
    <p v-if="error" class="studio-error" role="alert">
      {{ error }}
    </p>
    <p v-if="connectionError" class="studio-error" role="alert">
      {{ connectionError }} <button :disabled="loading" @click="load">{{ loading ? '正在重新连接…' : '重新连接' }}</button>
    </p>
    <template v-if="!route.params.id">
      <WorkspaceSkeleton v-if="!libraryLoaded && !connectionError" variant="list" :rows="4" label="正在读取我的项目…" />
      <section v-if="libraryLoaded && projects.length" class="project-history">
        <div class="project-library-heading"><div><h2>我的项目 <span>{{ projects.length }}</span></h2><p>继续阅读已有报告，或关联实训任务。</p></div><StudioSearch v-if="projects.length" v-model="projectQuery" label="搜索我的项目" /></div>
        <p v-if="!projects.length" class="quiet">
          添加第一份作品后，可以随时回到这里阅读、关联实训或继续分析。
        </p>
        <p v-else-if="!filteredProjects.length" class="project-search-empty" role="status">没有找到「{{ projectQuery }}」相关项目。<button type="button" @click="projectQuery = ''">清空搜索</button></p>
        <RouterLink v-for="(p, i) in filteredProjects" :key="p.id" :to="`/projects/${p.id}`"
          ><span class="log-no" aria-hidden="true">{{ String(i + 1).padStart(2, '0') }}</span><FileCode2 aria-hidden="true" :size="18" /><strong>{{ p.name }}<small class="project-list-dates"><span v-if="p.created_at">导入于 {{ new Date(p.created_at).toLocaleDateString() }}</span><span v-if="p.last_analyzed_at">最近解读 {{ new Date(p.last_analyzed_at).toLocaleDateString() }}</span><span v-else>暂无已完成解读</span></small></strong
          ><span class="project-list-status" :class="{ 'has-report': p.status === 'succeeded', 'in-progress': p.status === 'running' || p.status === 'queued' }">{{ reportStatus(p.status, p.report_quality) }}</span
          ><ArrowUpRight aria-hidden="true" :size="16"
        /></RouterLink>
      </section>

      <section v-show="showImport" id="project-import-panel" ref="importPanel" class="upload-stage compact-upload" tabindex="-1" aria-label="导入项目">
        <div class="upload-story">
          <h2>{{ projects.length ? '导入新项目' : '导入项目源码' }}</h2>
          <p>先保存源码快照，下一步再确认模型与预算；未配置模型也可仅保存源码。</p>
        </div>
        <div class="upload-workspace">
        <div
          class="zip-drop"
          :class="{ drag, busy: busy || folderPreparing }"
          @dragover.prevent="drag = true"
          @dragleave.prevent="drag = false"
          @drop.prevent="dropped"
        >
          <input ref="fileInput" class="file-picker-input" aria-label="选择项目 ZIP" type="file" accept=".zip" tabindex="-1" :disabled="busy || folderPreparing" @change="chooseFile(($event.target as HTMLInputElement).files?.[0])" />
          <input ref="folderInput" class="file-picker-input" aria-label="选择项目文件夹" type="file" webkitdirectory multiple tabindex="-1" :disabled="busy || folderPreparing" @change="chooseFolder(($event.target as HTMLInputElement).files)" />
          <span class="upload-symbol"><Upload aria-hidden="true" :size="24" /></span
          ><strong>{{
            folderPreparing ? folderProgress : busy ? "正在保存项目…" : pendingFile ? pendingFile.name : "拖入项目 ZIP，或选择文件夹"
          }}</strong
          ><span>{{ pendingFile ? `${(pendingFile.size / 1024 / 1024).toFixed(2)} MB · 已选择，尚未保存` : '普通项目即可 · ZIP 最大 100 MB' }}</span>
          <div class="file-picker-actions"><button type="button" :disabled="busy || folderPreparing" @click="fileInput?.click()"><Upload aria-hidden="true" :size="16" />选择 ZIP</button><button type="button" :disabled="busy || folderPreparing" @click="folderInput?.click()"><FolderOpen aria-hidden="true" :size="16" />选择文件夹</button></div>
        </div>
        <p v-if="importNote" class="import-note" role="status">{{ importNote }}</p>
        <div v-if="pendingFile" class="import-actions">
          <button type="button" :disabled="busy || folderPreparing" @click="upload(true)">
            {{ busy ? '正在保存…' : '保存并继续' }} <ArrowRight aria-hidden="true" :size="16" />
          </button>
          <button class="save-project" type="button" :disabled="busy || folderPreparing" @click="upload(false)">
            仅保存源码
          </button>
          <button type="button" :disabled="busy || folderPreparing" @click="clearSelectedFile">
            移除文件
          </button>
        </div>
        <p class="import-separation">
          {{ pendingFile ? '下一步确认模型与费用，当前不会调用 AI；无需模型账户也可仅保存源码。' : '选择 ZIP 或文件夹后，即可保存源码并进入 AI 结构解读；保存本身不会调用付费模型。' }}
        </p>
        <details class="import-boundaries"><summary>可读取内容与导入范围</summary><p>支持常见语言的 UTF-8 源码与配置，不要求项目可运行。AI 仅做静态阅读，不运行项目脚本。</p><p>请先移除私人数据。依赖、构建产物和常见敏感配置会跳过；文件夹在本地打包后再上传。展开总量 ≤ 500 MB，最多 20,000 项；保留源码 ≤ 16 MB，单文件 ≤ 512 KB。项目页会列出未保留的文件与原因。</p></details>
        </div>
      </section>

    </template>
    <template v-else-if="project">
      <div v-if="current" class="project-record-strip" role="group" aria-label="当前分析记录">
        <div class="project-record-copy"><span class="project-record-status" :class="{ complete: current.status === 'succeeded' }"><Check aria-hidden="true" v-if="current.status === 'succeeded'" :size="13" />{{ reportStatus(current.status, sourceReportQuality(current.report?.report ?? {})) }}</span><span>{{ modeLabel(current) }}</span><time :datetime="current.created_at">{{ new Date(current.created_at).toLocaleString() }}</time></div>
        <label v-if="project.analyses.length > 1" class="project-record-select" for="project-analysis-record">分析记录<StudioSelect id="project-analysis-record" v-model="selected"><option value="">最新分析</option><option v-for="a in project.analyses" :key="a.id" :value="a.id">{{ new Date(a.created_at).toLocaleString() }} · {{ modeLabel(a) }} · {{ reportStatus(a.status, sourceReportQuality(a.report?.report ?? {})) }}</option></StudioSelect></label>
        <span v-if="report" class="quiet">静态源码解读 · 未执行项目或测试<span v-if="current.id !== project.analyses[0]?.id"> · 正在查看历史报告</span></span>
      </div>
      <AnalysisProgress v-if="active" :analysis-id="active.id" :events="active.events" :elapsed="active.id === current?.id ? elapsed : activeElapsed" :stale="stale" :queued="active.status === 'queued'" :can-cancel="active.canCancel" :busy="busy" :model="active.execution_snapshot?.model.model" :mode="modeLabel(active)" :cost="active.costSummary" @cancel="act('cancel')" @details="revealActiveDetails" />
      <div v-if="report && active" class="analysis-running-note" role="status"><span>{{ active.id === current?.id ? '本次分析仍在处理中。' : '另一份分析正在处理中，当前报告仍可阅读。' }}<template v-if="active.canCancel === false"> 本次分析由其他账号发起。</template></span></div>
      <p v-if="analysisNotice" class="reuse-notice" role="status">{{ analysisNotice }}</p>
      <p v-if="newReadableReport" class="reuse-notice" role="status">新报告已生成，当前阅读保持不变。<button type="button" @click="selected = newReadableReport!.id">查看新报告</button></p>
      <p v-if="latestUnsuccessful" class="reuse-notice" role="status">最新解读{{ latestUnsuccessful.status === 'failed' ? '未完成' : '已停止' }}，已有报告仍可阅读。<span v-if="latestUnsuccessful.code">{{ failureReasons[latestUnsuccessful.code] ?? '请查看记录核对原因与费用。' }}</span><button type="button" @click="selected = latestUnsuccessful!.id">查看最新记录</button></p>
      <details v-if="setupMounted" v-show="setupVisible" ref="rerunPanel" class="next-analysis">
        <summary><span>{{ current ? '确认新的项目解读' : '确认并开始解读' }}</span><small>模型、阅读范围与本次预算</small></summary>
        <button type="button" @click="closeAuxiliary">关闭解读配置</button>
        <section class="personal-model-bar" aria-label="个人模型配置"><div><strong>{{ available ? '使用我的模型账户' : '分析前连接自己的 AI 模型' }}</strong><span>{{ available ? '新分析调用费用由 API Key 所属账户承担；历史报告保留原模型信息。' : '源码已保存。你可以稍后配置个人密钥，或先关联实训任务。' }}</span></div><button type="button" @click="modelDialog?.open()">{{ available ? '模型设置' : '配置我的模型' }} <ArrowUpRight aria-hidden="true" :size="16" /></button></section>
        <p class="quiet">本次范围：{{ sourceAnalysisProfiles[mode].label }} · {{ focusModules.length ? focusModules.join('、') : '全项目入口与核心场景' }}。仅静态阅读，不运行项目。</p>
        <details class="advanced-analysis"><summary>高级选项：深入解读、重点目录与版本比较</summary>
        <SourceAnalysisControls
          v-model:mode="mode"
          v-model:modules="focusModules"
          :catalog="project.modules"
          context="rerun"
          :disabled="busy || !!active"
        />
        <label for="project-baseline">对比版本<StudioSelect id="project-baseline" v-model="incrementalFrom" :disabled="busy || !!active" @focus="loadComparisonProjects"><option value="">不对比，解读当前项目</option><option v-for="p in projects.filter(p => p.id !== project?.id)" :key="p.id" :value="p.id">{{ p.name }} · {{ p.id.slice(0,8) }}</option></StudioSelect></label>
        <p v-if="comparisonError" role="status">{{ comparisonError }}</p>
        </details>
        <AnalysisModelSummary :revision="priceRevision" :available="available" @ready="modelConfirmed = $event" />
        <SourceCostControls :revision="priceRevision" :mode="mode" :available="available" :disabled="busy || !!active" @change="costPolicy=$event" @valid="costValid=$event" />
        <label class="reuse-option"><input type="checkbox" v-model="reuseReport" :disabled="busy || !!active"/>相同源码、模型与分析范围，优先复用已验证报告（不新增费用）</label>
        <p class="quiet">仅兼容新版报告可直接复用；没有匹配结果时会按本次预算重新分析，并可能产生费用。</p>
        <p v-if="active" class="quiet">
          {{ active.canCancel ? '当前分析的模式和关注目录已经确定；完成或停止后可调整下一次分析。' : '当前分析由其他账号发起，完成后可调整下一次分析。' }}
        </p>
        <button v-else :disabled="busy || stale || !available || !costValid || !modelConfirmed" @click="act('analyze')">
          <RotateCcw aria-hidden="true" :size="15" />{{ current ? '确认并重新解读' : '确认并开始解读' }} ·
          {{ sourceAnalysisProfiles[mode].label }}
        </button>
      </details>
      <section v-if="!report && previousReport" class="reuse-notice" aria-label="可用历史报告">
        <strong>已有报告仍可阅读</strong>
        <p>当前记录没有可读报告；同一份已保存源码的历史解读仍保留，生成于 {{ new Date(previousReport.created_at).toLocaleString() }}。</p>
        <button type="button" @click="selected = previousReport!.id">阅读历史报告</button>
      </section>
      <p v-if="current && (!current.costSummary || current.costSummary.unknownCalls)" class="cost-unknown">{{ current.costSummary ? `${current.costSummary.unknownCalls} 次请求用量待确认，以服务商账单为准。` : '此记录未提供费用估算，不代表零费用。' }}</p>
      <SourceImportCoverage important-only :omitted="project.omitted" @details="revealOmitted" />
      <SourceEvidenceReader ref="evidenceReader" :identity="`${project.id}:${current?.id ?? ''}`" :version-label="`源码版本 ${project.id.slice(0, 8)} · 报告 ${current?.id ?? '无'}`" :load-source="loadEvidence">
      <SourceProjectReport v-if="report" boundary-in-metadata :key="current?.id" :report="report" :project-name="project.name" :files="project.files" :indexed-files="project.files.length" :read-files="coverage?.readFiles ?? Object.keys(current?.report?.read ?? {}).length" @citation="open" @file="openFile" @evidence="evidenceReader?.openEvidence($event)" @context-change="evidenceReader?.close(false)" />
      </SourceEvidenceReader>
      <section v-if="!report && !active" class="project-reading-state compact-reading-state" aria-label="项目分析状态">
        <div class="reading-state-copy">
          <h2 role="status" aria-live="polite">{{ current ? title : '先保存作品，准备好时再读懂它。' }}</h2>
          <p v-if="current?.status === 'failed'">{{ failureReasons[current.code ?? ''] ?? '本次分析未形成可发布的报告。已有源码与历史记录均保留。' }}</p>
          <p v-else-if="current?.status === 'cancelled'">已保留本次分析记录。可以调整范围后重新开始；停止后的请求仍可能收到用量回执。</p>
          <p v-else>项目已可供查看与关联实训。选择分析范围并确认模型与预算后，才会开始 AI 阅读；保存不会自动发起分析。</p>
          <div class="reading-state-actions"><button type="button" class="reading-state-primary" :disabled="busy" @click="revealAnalysisOptions">{{ current ? '调整范围并重新分析' : '开始解读' }} <ArrowRight aria-hidden="true" :size="16" /></button><button type="button" class="reading-state-secondary" @click="revealDetails">查看已保存的源码 <ArrowUpRight aria-hidden="true" :size="15" /></button></div>
        </div>
      </section>
      <p class="reading-training"><RouterLink to="/tasks">前往实训任务 <ArrowRight aria-hidden="true" :size="16" /></RouterLink></p>
      <details ref="analysisDetails" class="analysis-details">
      <summary><span>分析详情</span><small>源码范围、分析过程与费用依据</small></summary>
      <div class="analysis-details-body">
      <button type="button" @click="closeAuxiliary">关闭分析详情</button>
      <AnalysisDetailsSections>
      <template #model>
      <section class="reading-metadata" aria-label="报告版本与费用摘要">
        <h3>模型与费用</h3>
        <span>源码版本 {{ project.id.slice(0, 8) }} · 原始名称 {{ project.name }} · 项目 ID {{ project.id }}</span>
        <span v-if="current?.execution_snapshot">历史模型 {{ current.execution_snapshot.model.model }}</span>
        <span v-if="current?.costSummary">已知用量估算 ¥{{ current.costSummary.knownCny.toFixed(4) }} · {{ current.costSummary.unknownCalls }} 次请求用量待确认 · 以服务商账单为准</span>
        <span v-else>此记录未提供费用估算，不代表零费用</span>
      </section>
      </template>
      <template #history><p v-if="!project.analyses.length">尚无分析记录。</p><ul><li v-for="a in project.analyses" :key="a.id"><button type="button" @click="selected = a.id; closeAuxiliary()">{{ new Date(a.created_at).toLocaleString() }} · {{ modeLabel(a) }} · {{ reportStatus(a.status, sourceReportQuality(a.report?.report ?? {})) }}</button></li></ul></template>
      <template #process>
      <section
        v-if="current"
        class="investigation"
        :class="{ moving: current?.status === 'running' && !stale }"
      >
        <div class="investigation-main">
          <div class="live-label">
            <span class="live-dot" />源码调查 <time>{{ elapsed }}</time
            ><span>{{ modeLabel(current) }} · 静态分析</span>
          </div>
          <ol
            v-if="current?.analysis_options?.mode === 'deep'"
            class="round-track"
            aria-label="深入调查进度"
          >
            <li
              v-for="r in rounds"
              :key="r.round"
              :class="{ reached: r.started, complete: r.done }"
            >
              <span class="round-mark"
                ><Check aria-hidden="true" v-if="r.done" :size="15" /><span v-else>{{
                  r.round
                }}</span></span
              >
              <div>
                <strong
                  >调查 {{ r.round }}
                  <small>{{
                    r.done
                      ? "已返回"
                      : r.started
                        ? current?.status === "running"
                          ? "进行中"
                          : "未完成"
                        : "尚未开始"
                  }}</small></strong
                >
                <p>
                  {{
                    r.goal ??
                    (r.round === 1
                      ? "从入口追踪服务与数据层"
                      : "沿上一轮线索填补缺口、寻找反证")
                  }}
                </p>
                <small v-if="r.result">{{ r.result }}</small>
              </div>
            </li>
          </ol>
          <p
            v-if="current?.analysis_options?.modules.length"
            class="investigation-counts"
          >
            本次重点：{{ current.analysis_options.modules.join(" · ") }}
          </p>
          <h2 role="status" aria-live="polite">{{ title }}</h2>
          <p v-if="current?.execution_snapshot" class="execution-snapshot">
            本次模型：{{ current.execution_snapshot.model.model }} ·
            设置已在提交时固定
          </p>
          <p v-if="current?.status === 'running'">
            正在根据源码建立项目理解。模型响应时间不固定，以下轨迹来自实际分析事件。
          </p>
          <p v-else-if="current?.status === 'succeeded'">
            {{
              sourceReportQuality(report ?? {}) === 'limited'
                ? '本次报告范围受限。已保留通过结构与源码引用校验的内容，请先查看报告限制，未完成的核查不能视为通过。'
                : report?.verification
                ? "已查阅关联实现并复核初步判断，报告保留可回看的源码依据。"
                : "已核对报告引用。这份历史报告未执行跨文件反证复核，可重新分析。"
            }}
          </p>
          <p v-else-if="current?.status === 'failed'">
            {{
              failureReasons[current.code ?? ""] ??
              "模型请求或报告校验未成功，未生成可信报告。"
            }}可以重新发起分析，已有记录会保留。
          </p>
          <p v-else-if="current?.status === 'cancelled'">
            已保留本次分析轨迹，可以随时重新开始。
          </p>
          <p v-else>源码已保存，任务会自动开始。离开页面不会取消分析。</p>
          <div class="stage-track">
            <span :class="{ done: events.some((e) => e.kind === 'map') }"
              >文件地图</span
            ><i /><span :class="{ done: reads.length }">源码阅读</span
            ><i /><span
              :class="{ done: events.some((e) => e.kind === 'synthesize') }"
              >关联分析</span
            ><i /><span
              :class="{ done: events.some((e) => e.kind === 'verified') }"
              >反证复核</span
            ><i /><span :class="{ done: current?.status === 'succeeded' }"
              >引用校验</span
            >
          </div>
          <p v-if="searchCount" class="investigation-counts">
            已执行 {{ searchCount }} 次源码搜索 · 阅读
            {{ reads.length }} 个文件的部分行段
          </p>
          <div class="analysis-actions">
            <button v-if="active?.canCancel" :disabled="busy" @click="act('cancel')">
              <Square aria-hidden="true" :size="14" />停止当前分析</button
            >
          </div>
        </div>
      </section>
      </template>
      <template #receipt>
        <ProjectCostReceipt v-if="current?.costSummary" :cost-summary="current.costSummary" />
      </template>
      <template #scope>
        <ProjectScopeCoverage
          :changes="current?.report?.changes"
          :imported-file-count="project.files.length"
          :omitted-file-count="project.omitted.length"
          :read-file-count="reads.length"
          :coverage="coverage"
          :read-lines-share="readLinesShare"
          :analysis-status="current?.status"
        />
      </template>
      <template #usage>
        <ProjectUsageSummary
          :model-usage="current?.modelUsage"
          :has-cost-summary="!!current?.costSummary"
          :context-budget="contextBudget"
        />
      </template>
      <template #directory>
        <details v-if="omittedGroups.length">
          <summary>查看跳过原因</summary>
          <ul>
            <li v-for="g in omittedGroups" :key="g.reason">
              {{ g.reason }}：{{ g.count }} 个
            </li>
          </ul>
        </details>
      <details v-if="current?.report?.sourceMap?.length" class="directory-map">
        <summary>
          目录阅读地图 · {{ current.report.sourceMap.length }} 个区域
        </summary>
        <p class="quiet">
          按目录和项目配置归组，帮助定位阅读范围；业务关系以报告中的代码依据为准。
        </p>
        <ul>
          <li v-for="m in current.report.sourceMap" :key="m.id">
            <code>{{ m.label }}</code
            ><span
              >已读 {{ m.readFiles }} / {{ m.fileCount }} 个文件的片段</span
            >
          </li>
        </ul>
      </details>
      </template>
      <template #events>
        <ProjectEventLedger :events="events" @open-citation="open" />
      </template>
      <template #files>
          <details>
            <summary>文件地图 · {{ project.files.length }} 个文件</summary>
            <SourceFileTree :files="project.files" :selected-path="evidenceReader?.citation?.path" @select="openFile" />
          </details>
          <details v-if="project.omitted.length" ref="omittedDetails">
            <summary tabindex="0">已跳过 {{ project.omitted.length }} 个文件</summary>
            <p
              v-for="o in project.omitted.slice(0, omittedLimit)"
              :key="o.path"
              class="omitted"
            >
              {{ o.path }}<br /><span>{{ o.reason }}</span>
            </p>
            <button
              v-if="project.omitted.length > omittedLimit"
              @click="omittedLimit += 100"
            >
              再显示 100 个跳过文件
            </button>
          </details>
      </template>
      </AnalysisDetailsSections>
      </div>
      </details>
    </template>
    <WorkspaceSkeleton v-else variant="detail" label="正在读取项目…" />

  </div>
</template>

<style scoped src="./Projects.css"></style>
