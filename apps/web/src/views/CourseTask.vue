<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useSession } from "../api";
import { createCourseworkApi } from "../lib/coursework-api";
import CourseworkWriteRecovery from "../components/CourseworkWriteRecovery.vue";
import CourseTaskBrief from "../components/CourseTaskBrief.vue";
import SourceEvidenceReader from "../components/SourceEvidenceReader.vue";
import WorkspaceSkeleton from "../components/WorkspaceSkeleton.vue";
import CourseRepoAndImportsPanel from "../components/coursework/CourseRepoAndImportsPanel.vue";
import CourseSelfCheckPanel from "../components/coursework/CourseSelfCheckPanel.vue";
import CourseTeacherControlsPanel from "../components/coursework/CourseTeacherControlsPanel.vue";
import { parseGitRepositoryInput } from "../lib/git-url-parser";
import { useToast } from "../composables/useToast";
import { useVisibilityPolling } from "../composables/useVisibilityPolling";
import type { SourceCitation } from "../lib/source-evidence";
import { courseDeadline } from "../coursework-time";
import type {
  CourseGitConnection,
  CourseGitIdentity,
  CourseImportRecord,
  CourseModelRecipient,
  CourseSelfCheckDetailResponse,
  CourseSelfCheckRecord,
  CourseSnapshotRecord,
  CourseTaskConfig,
  CourseTaskDetailResponse,
} from "../lib/types/coursework";

const route = useRoute(),
  router = useRouter(),
  session = useSession(),
  toast = useToast(),
  id = String(route.params.id),
  teacher = computed(() => session.user?.role === "teacher");
const writes = createCourseworkApi(`${session.user?.id}/course-tasks/${id}`);
const { request: apiV2, uncertain, checking, checked } = writes;

async function reconcileWrite() {
  error.value = "";
  try {
    await writes.reconcile(async () => {
      await load();
      if (check.value) {
        const current = await apiV2(`/self-checks/${check.value.check.id}`);
        if (alive) check.value = current;
      }
    });
  } catch (e) {
    if (alive) error.value = (e as Error).message;
  }
}
function resumeWrites() {
  writes.resume();
  error.value = "";
}

const data = ref<CourseTaskDetailResponse | null>(null),
  error = ref(""),
  message = ref(""),
  busy = ref(false),
  imports = ref<CourseImportRecord[]>([]),
  checks = ref<CourseSelfCheckRecord[]>([]),
  check = ref<CourseSelfCheckDetailResponse | null>(null),
  snapshot = ref<CourseSnapshotRecord | null>(null),
  recipient = ref<CourseModelRecipient | null>(null),
  recipientMeta = ref<{
    source?: string;
    remainingToday?: number;
    dailyLimit?: number;
    allowL3Code?: boolean;
  }>({}),
  connections = ref<CourseGitConnection[]>([]),
  identities = ref<CourseGitIdentity[]>([]);
const sourceReader = ref<InstanceType<typeof SourceEvidenceReader>>(),
  readingSnapshotId = ref("");
const loadEvidence = (
  citation: SourceCitation,
  _full: boolean,
  signal: AbortSignal,
) =>
  apiV2(
    `/snapshots/${readingSnapshotId.value}/source?path=${encodeURIComponent(citation.path)}`,
    { signal },
  );

const inputType = ref("snippet"),
  filename = ref("solution.ts"),
  code = ref(""),
  uploaded = ref<{ path: string; content: string }[]>([]),
  zip = ref(""),
  subjectId = ref(""),
  baseline = ref(""),
  note = ref(""),
  confirmed = ref(false),
  modelConsent = ref(false),
  helpConsent = ref(false),
  question = ref("");

// Each confirmation applies only to the code and recipient shown beside it.
watch(
  [() => snapshot.value?.id, () => recipient.value?.hash],
  () => {
    modelConsent.value = false;
  },
  { flush: "sync" },
);
watch(
  [() => check.value?.check.id, () => recipient.value?.hash],
  () => {
    helpConsent.value = false;
  },
  { flush: "sync" },
);

const repository = ref({
  provider: "gitee",
  owner: "",
  name: "",
  ref: "main",
  connectionId: "",
});
const gitQuickUrl = ref("");
const gitUrlHint = ref("");
const dragging = ref(false);
const grantClassAiConsent = ref(false);
let quickSubmitKey = crypto.randomUUID();
let quickSubmitBody = "";

const sourceTypeLabels: Record<string, string> = {
  snippet: "代码片段",
  files: "文件 / 多文件",
  zip: "ZIP 压缩包",
  gitee: "Gitee 仓库",
  github: "GitHub 仓库",
};

function onGitQuickUrlInput() {
  const parsed = parseGitRepositoryInput(
    gitQuickUrl.value,
    inputType.value === "github" ? "github" : "gitee",
  );
  if (!parsed) {
    gitUrlHint.value = gitQuickUrl.value.trim()
      ? "未识别到完整链接，可手动填写下方字段"
      : "";
    return;
  }
  if (data.value?.task?.config?.allowedSources?.includes(parsed.provider)) {
    inputType.value = parsed.provider;
  }
  repository.value.provider = parsed.provider;
  repository.value.owner = parsed.owner;
  repository.value.name = parsed.name;
  repository.value.ref = parsed.ref;
  gitUrlHint.value = `已识别：${parsed.provider === "github" ? "GitHub" : "Gitee"} · ${parsed.owner}/${parsed.name} (${parsed.ref})`;
}

async function handleDrop(event: DragEvent) {
  dragging.value = false;
  const dropped = Array.from(event.dataTransfer?.files ?? []);
  if (!dropped.length) return;
  if (
    dropped.length === 1 &&
    /\.zip$/i.test(dropped[0].name) &&
    data.value?.task?.config?.allowedSources?.includes("zip")
  ) {
    inputType.value = "zip";
  }
  await readFileList(dropped);
}

async function readFileList(files: File[]) {
  error.value = "";
  try {
    if (inputType.value === "zip") {
      const file = files[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024)
        throw new Error("此入口 ZIP 最大 8 MB，请缩小材料");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      zip.value = btoa(binary);
      uploaded.value = [];
      toast.info(`已载入压缩包：${file.name}`);
    } else {
      if (
        files.length > 200 ||
        files.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024
      )
        throw new Error("最多 200 个文件，总量 4 MB");
      uploaded.value = await Promise.all(
        files.map(async (f) => ({
          path: f.webkitRelativePath || f.name,
          content: new TextDecoder("utf-8", { fatal: true }).decode(
            await f.arrayBuffer(),
          ),
        })),
      );
      zip.value = "";
      toast.info(`已载入 ${uploaded.value.length} 个源码文件`);
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}

interface QuickSubmitPayload {
  type: string;
  subjectId?: string;
  taskRevisionId: string;
  baseSubmissionId: string | null;
  note: string;
  grantClassAiConsent: boolean;
  recipientHash?: string;
  files?: { path: string; content: string }[];
  zipBase64?: string;
}

async function quickSubmit() {
  if (uncertain.value || !data.value) return;
  if (!["snippet", "files", "zip"].includes(inputType.value)) {
    await prepare();
    return;
  }
  await act(async () => {
    const payload: QuickSubmitPayload = {
      type: inputType.value,
      subjectId: subjectId.value || undefined,
      taskRevisionId: data.value!.task.current_revision_id,
      baseSubmissionId: baseline.value || null,
      note: note.value,
      grantClassAiConsent: grantClassAiConsent.value,
      ...(grantClassAiConsent.value && data.value!.teacherRecipient?.hash
        ? { recipientHash: data.value!.teacherRecipient.hash }
        : {}),
    };
    if (inputType.value === "snippet") {
      payload.files = [{ path: filename.value, content: code.value }];
    } else if (inputType.value === "files") {
      payload.files = uploaded.value;
    } else if (inputType.value === "zip") {
      payload.zipBase64 = zip.value;
    }
    const raw = JSON.stringify(payload);
    if (quickSubmitBody !== raw) {
      quickSubmitKey = crypto.randomUUID();
      quickSubmitBody = raw;
    }
    const r = await apiV2(`/course-tasks/${id}/quick-submit`, {
      method: "POST",
      headers: { "idempotency-key": quickSubmitKey },
      body: raw,
    });
    toast.success(`正式提交 V${r.submission.sequence} 已成功归档`);
    if (alive) await router.push(`/course-submissions/${r.submission.id}`);
  });
}

const showHistory = ref(false);
let alive = true,
  submitKey = crypto.randomUUID(),
  submitBody = "";
const activeSubject = computed(() =>
  data.value?.subjects.find((s) => s.id === subjectId.value),
);
const canSubmit = computed(
  () =>
    !!activeSubject.value &&
    (activeSubject.value.user_id === session.user?.id ||
      activeSubject.value.members.some(
        (m) =>
          m.userId === session.user?.id &&
          m.status === "active" &&
          m.role === "submitter",
      )),
);
const visibleSubmissions = computed(
  () =>
    data.value?.submissions.filter((s) => showHistory.value || s.latest) ?? [],
);
const selectedBase = computed(
  () =>
    data.value?.baselineOptions.filter(
      (s) => s.subject_id === subjectId.value,
    ) ?? [],
);
const fmt = (v?: string | null) =>
  v
    ? new Date(v).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      })
    : "不设截止";
const statuses: Record<string, string> = {
  created: "等待导入",
  fetching: "正在读取仓库",
  validating: "正在校验",
  ready: "快照已保存",
  failed: "失败",
  cancelled: "已取消",
  queued: "等待分析",
  running: "正在分析",
  succeeded: "分析完成",
};

async function load() {
  const result = (await apiV2(`/course-tasks/${id}`)) as CourseTaskDetailResponse;
  if (!alive) return;
  data.value = result;
  if (!result.task.config.allowedSources.includes(inputType.value))
    inputType.value = result.task.config.allowedSources[0];
  subjectId.value ||=
    result.subjects.find(
      (s) =>
        s.user_id === session.user?.id ||
        s.members.some(
          (m) => m.userId === session.user?.id && m.status === "active",
        ),
    )?.id ?? "";
  if (!teacher.value) {
    const classIdParam = result.task?.assignment?.class_id
      ? `?classId=${encodeURIComponent(result.task.assignment.class_id)}`
      : "";
    const [i, c, baseRecipient, conn, identity] = await Promise.all([
      apiV2(`/course-tasks/${id}/imports`),
      session.teacherTrial
        ? Promise.resolve({ items: [] })
        : apiV2(`/course-tasks/${id}/self-checks`),
      session.teacherTrial
        ? Promise.resolve({ recipient: null })
        : apiV2("/course-model-recipient"),
      session.teacherTrial
        ? Promise.resolve({ items: [] })
        : apiV2("/repository-connections"),
      session.teacherTrial
        ? Promise.resolve({ items: [] })
        : apiV2("/repository-identities"),
    ]);
    let r = baseRecipient;
    if (!session.teacherTrial && !r?.recipient && classIdParam) {
      try {
        r = await apiV2(`/course-model-recipient${classIdParam}`);
      } catch {
        /* 班级共享模型池读取失败时保持未配置状态 */
      }
    }
    if (!alive) return;
    imports.value = i.items;
    checks.value = c.items;
    recipient.value = r.recipient;
    recipientMeta.value = {
      source: r.source,
      remainingToday: r.remainingToday,
      dailyLimit: r.dailyLimit,
      allowL3Code: r.allowL3Code,
    };
    connections.value = conn.items;
    identities.value = identity.items;
  }
}

async function act(fn: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    await fn();
    if (alive) await load();
  } catch (e) {
    if (alive) {
      error.value = (e as Error).message;
      if (uncertain.value) {
        modelConsent.value = false;
        helpConsent.value = false;
        confirmed.value = false;
      }
    }
  } finally {
    if (alive) busy.value = false;
  }
}

const polling = useVisibilityPolling(
  async () => {
    try {
      if (!busy.value) {
        await load();
        if (check.value) {
          const r = await apiV2(`/self-checks/${check.value.check.id}`);
          if (alive) check.value = r;
        }
      }
    } catch {
      /* Explicit reads expose errors; polling keeps already read content. */
    }
  },
  { intervalMs: 4000, mode: "after-settle" },
);

async function readUpload(event: Event) {
  const files = Array.from((event.target as HTMLInputElement).files ?? []);
  error.value = "";
  try {
    if (inputType.value === "zip") {
      const file = files[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024)
        throw new Error("此入口 ZIP 最大 8 MB，请缩小材料");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      zip.value = btoa(binary);
      uploaded.value = [];
    } else {
      if (
        files.length > 200 ||
        files.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024
      )
        throw new Error("最多 200 个文件，总量 4 MB");
      uploaded.value = await Promise.all(
        files.map(async (f) => ({
          path: f.webkitRelativePath || f.name,
          content: new TextDecoder("utf-8", { fatal: true }).decode(
            await f.arrayBuffer(),
          ),
        })),
      );
      zip.value = "";
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}

interface PrepareImportBody {
  taskId: string;
  type: string;
  files?: { path: string; content: string }[];
  zipBase64?: string;
  repository?: {
    provider: string;
    owner: string;
    name: string;
    ref: string;
    connectionId?: string;
  };
}

async function prepare() {
  await act(async () => {
    const body: PrepareImportBody = { taskId: id, type: inputType.value };
    if (inputType.value === "snippet")
      body.files = [{ path: filename.value, content: code.value }];
    else if (inputType.value === "files") body.files = uploaded.value;
    else if (inputType.value === "zip") body.zipBase64 = zip.value;
    else {
      const repoPayload: NonNullable<PrepareImportBody["repository"]> = {
        ...repository.value,
        provider: inputType.value,
      };
      if (!repoPayload.connectionId) delete repoPayload.connectionId;
      body.repository = repoPayload;
    }
    const r = await apiV2("/imports", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (r.snapshot_id) await selectSnapshot(r.snapshot_id);
    message.value =
      r.status === "ready"
        ? "快照已保存，尚未正式提交。"
        : "仓库正在导入；可在下面查询进度。";
  });
}

async function selectSnapshot(snapshotId: string) {
  const r = await apiV2(`/snapshots/${snapshotId}`);
  if (!alive) return;
  snapshot.value = r;
  confirmed.value = false;
  sourceReader.value?.close(false);
}

async function readSource(
  path: string,
  start?: number,
  end?: number,
  snapshotId = snapshot.value?.id,
) {
  if (!snapshotId || !alive) return;
  readingSnapshotId.value = snapshotId;
  // Let the reader discard a previous identity before opening the next fixed snapshot.
  await nextTick();
  if (start)
    await sourceReader.value?.openCitation({ path, start, end: end ?? start });
  else await sourceReader.value?.openFile(path);
}

async function submit() {
  if (uncertain.value || !snapshot.value || !data.value) return;
  await act(async () => {
    const body = JSON.stringify({
      subjectId: subjectId.value,
      snapshotId: snapshot.value!.id,
      taskRevisionId: data.value!.task.current_revision_id,
      baseSubmissionId: baseline.value || null,
      note: note.value,
    });
    if (submitBody !== body) {
      submitKey = crypto.randomUUID();
      submitBody = body;
    }
    const r = await apiV2(`/course-tasks/${id}/submissions`, {
      method: "POST",
      headers: { "idempotency-key": submitKey },
      body,
    });
    if (alive) await router.push(`/course-submissions/${r.submission.id}`);
  });
}

async function startCheck() {
  if (!snapshot.value || !recipient.value) return;
  await act(async () => {
    const r = await apiV2(`/course-tasks/${id}/self-checks`, {
      method: "POST",
      body: JSON.stringify({
        snapshotId: snapshot.value!.id,
        recipientHash: recipient.value!.hash,
        confirmed: modelConsent.value,
      }),
    });
    const next = await apiV2(`/self-checks/${r.id}`);
    if (alive) check.value = next;
  });
}

async function help(level: number) {
  if (!check.value || !recipient.value) return;
  await act(() =>
    apiV2(`/self-checks/${check.value!.check.id}/messages`, {
      method: "POST",
      body: JSON.stringify({
        level,
        question: question.value,
        recipientHash: recipient.value!.hash,
        confirmed: helpConsent.value,
      }),
    }),
  );
}

async function saveConnection(payload: {
  provider: string;
  label: string;
  token: string;
  confirmed: boolean;
}) {
  await act(async () => {
    await apiV2("/repository-connections", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    message.value = "仓库授权已加密保存，可在来源中选择。";
  });
}

async function revise(config: CourseTaskConfig) {
  await act(async () => {
    await apiV2(`/course-tasks/${id}/revisions`, {
      method: "POST",
      body: JSON.stringify(config),
    });
    message.value = "新修订已保存，已提交版本仍绑定原要求。";
  });
}

async function openGrant(payload: {
  subjectId: string;
  opensAt: string;
  closesAt: string;
  reason: string;
}) {
  await act(() =>
    apiV2(`/course-tasks/${id}/late-grants`, {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        opensAt: courseDeadline(payload.opensAt),
        closesAt: courseDeadline(payload.closesAt),
      }),
    }),
  );
}

onMounted(async () => {
  try {
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  }
  if (alive) polling.start();
});
onUnmounted(() => {
  alive = false;
  writes.dispose();
  polling.stop();
});
</script>

<template>
  <section class="course-page">
    <SourceEvidenceReader
      ref="sourceReader"
      :identity="`${id}/${readingSnapshotId}`"
      :version-label="`固定快照 ${readingSnapshotId}`"
      :load-source="loadEvidence"
    >
      <p v-if="error" role="alert" class="error">
        {{ error }} <button @click="act(load)">重新读取</button>
      </p>
      <p v-if="message" role="status" class="course-notice">{{ message }}</p>
      <CourseworkWriteRecovery
        v-if="uncertain"
        :busy="busy"
        :checking="checking"
        :checked="checked"
        @check="reconcileWrite"
        @resume="resumeWrites"
      />
      <template v-if="data">
        <RouterLink :to="`/assignments/${data.task.assignment_id}`">
          ← {{ data.task.assignment.title }}
        </RouterLink>
        <header class="course-heading">
          <div>
            <h1>{{ data.task.config.title }}</h1>
            <p>{{ data.task.config.description }}</p>
            <p class="muted" style="margin-top: 6px; font-size: var(--fs-13)">
              {{ data.task.assignment.class_name }} · {{ data.task.assignment.title }} ·
              修订 {{ data.task.revision_sequence }} · 截止 {{ fmt(data.task.config.dueAt) }}
              <template v-if="!session.teacherTrial">
                · {{ data.task.config.allowCode ? "允许主动请求辅助代码" : "辅助代码已关闭" }}
              </template>
            </p>
          </div>
          <div v-if="teacher" class="course-head-actions">
            <a :href="`/api/v2/course-tasks/${id}/export`" class="nb-btn">
              导出 CSV
            </a>
            <RouterLink :to="`/course-tasks/${id}/grade`" class="nb-btn primary">
              进入批改
            </RouterLink>
          </div>
        </header>
        <CourseTaskBrief :task="data.task.config" :local-only="session.teacherTrial" />

        <!-- 学生已有正式提交时：优先置前直达反馈与版本历史 -->
        <section v-if="!teacher && data.submissions.length" class="course-panel">
          <header class="course-heading">
            <h2>我的正式提交与评价</h2>
            <label class="course-check">
              <input v-model="showHistory" type="checkbox" />显示历史版本
            </label>
          </header>
          <RouterLink
            v-for="s in visibleSubmissions"
            :key="s.id"
            class="course-row sub-entry-row"
            :to="`/course-submissions/${s.id}`"
          >
            <div>
              <strong>{{ s.subject_name }} · V{{ s.sequence }}</strong>
              <span v-if="s.late_grant_id" class="nb-tag wait" style="margin-left: 6px">补交</span>
              <span v-if="s.latest" class="nb-tag info" style="margin-left: 6px">最新有效版</span>
              <p class="muted" style="margin: 4px 0 0; font-size: var(--fs-12)">
                {{ s.submitted_name }} 提交于 {{ fmt(s.accepted_at) }}
              </p>
            </div>
            <span class="sub-entry-status">
              <span
                class="nb-tag"
                :class="s.evaluations?.some((e) => e.status === 'published') ? 'pass' : 'wait'"
              >
                {{
                  s.evaluations?.some((e) => e.status === "published")
                    ? "评价已发布"
                    : "待评价"
                }}
              </span>
              <span aria-hidden="true">→</span>
            </span>
          </RouterLink>
        </section>

        <template v-if="!teacher">
          <section class="course-panel course-form">
            <h2>{{ data.submissions.length ? "提交新版本" : "准备本次成果" }}</h2>
            <div class="task-form-grid">
              <label>
                提交主体
                <select v-model="subjectId">
                  <option value="">选择个人或已加入的团队</option>
                  <option v-for="s in data.subjects" :key="s.id" :value="s.id">
                    {{ s.name }}
                  </option>
                </select>
              </label>
              <label>
                {{
                  data.task.config.predecessorTaskId
                    ? "固定前置基线"
                    : "贡献比较起点（可选）"
                }}
                <select v-model="baseline">
                  <option value="">
                    {{
                      data.task.config.predecessorTaskId
                        ? "选择前置任务的成功提交"
                        : "不分析 Git 贡献区间"
                    }}
                  </option>
                  <option v-for="b in selectedBase" :key="b.id" :value="b.id">
                    版本 {{ b.sequence }} · {{ fmt(b.accepted_at) }} ·
                    {{ b.id.slice(0, 8) }}
                  </option>
                </select>
              </label>
              <label>
                成果来源
                <select
                  v-model="inputType"
                  @change="
                    snapshot = null;
                    confirmed = false;
                    uploaded = [];
                    zip = '';
                  "
                >
                  <option
                    v-for="type in data.task.config.allowedSources"
                    :key="type"
                    :value="type"
                  >
                    {{ sourceTypeLabels[type] ?? type }}
                  </option>
                </select>
              </label>
              <label v-if="inputType === 'snippet'">
                文件路径
                <input v-model="filename" placeholder="src/search.ts" />
              </label>
            </div>
            <p v-if="!canSubmit" class="course-notice">
              请先在作业页确认团队邀请；只有指定提交人可以正式提交。
            </p>
            <p v-if="baseline">
              <a :href="`/api/v2/course-submissions/${baseline}/download`">
                下载所选固定基线 ZIP
              </a>
              ·
              <RouterLink :to="`/course-submissions/${baseline}`">
                查看基线源码与回执
              </RouterLink>
            </p>
            <template v-if="inputType === 'snippet'">
              <label>
                一次性粘贴代码
                <textarea
                  v-model="code"
                  rows="9"
                  class="course-code"
                  spellcheck="false"
                />
              </label>
            </template>
            <template v-else-if="inputType === 'files' || inputType === 'zip'">
              <div
                class="course-dropzone"
                :class="{ 'is-dragging': dragging }"
                @dragover.prevent="dragging = true"
                @dragleave.prevent="dragging = false"
                @drop.prevent="handleDrop"
              >
                <p style="margin:0 0 8px;">
                  {{
                    inputType === "zip"
                      ? "拖拽 ZIP 压缩包到此处，或点击选择（8 MB 内）"
                      : "拖拽源码文件到此处，或点击下方选择文件/文件夹（UTF-8，4 MB 内）"
                  }}
                </p>
                <label>
                  {{
                    inputType === "zip"
                      ? "选择 ZIP（8 MB 内）"
                      : "选择文件（UTF-8 文本，总计 4 MB 内）"
                  }}
                  <input
                    :key="inputType"
                    type="file"
                    :multiple="inputType === 'files'"
                    :accept="inputType === 'zip' ? '.zip' : undefined"
                    @change="readUpload"
                  />
                </label>
                <p v-if="uploaded.length">已选择 {{ uploaded.length }} 个文件</p>
                <label v-if="inputType === 'files'">
                  或选择文件夹（保留相对目录）
                  <input type="file" webkitdirectory multiple @change="readUpload" />
                </label>
                <p v-if="zip">ZIP 已就绪</p>
              </div>
            </template>
            <template v-else>
              <label>
                快速粘贴仓库链接（自动拆分填充）
                <input
                  v-model="gitQuickUrl"
                  placeholder="https://github.com/owner/repo 或 https://gitee.com/owner/repo/tree/main"
                  @input="onGitQuickUrlInput"
                />
              </label>
              <p v-if="gitUrlHint" class="course-notice">{{ gitUrlHint }}</p>
              <label>
                仓库所属用户或组织
                <input v-model="repository.owner" placeholder="owner" />
              </label>
              <label>
                仓库名
                <input v-model="repository.name" placeholder="student-project" />
              </label>
              <label>
                分支、标签或完整提交标识
                <input v-model="repository.ref" />
              </label>
              <label>
                读取授权
                <select v-model="repository.connectionId">
                  <option value="">公开仓库，无令牌</option>
                  <option
                    v-for="c in connections.filter(
                      (c) => c.provider === inputType && !c.revoked_at,
                    )"
                    :key="c.id"
                    :value="c.id"
                  >
                    {{ c.label }}
                  </option>
                </select>
              </label>
              <p class="muted">
                首次解析后固定完整提交，重试不跟随新分支头。不会执行仓库代码、hooks、子模块或
                LFS。
              </p>
            </template>

            <template v-if="['snippet', 'files', 'zip'].includes(inputType)">
              <label>
                本次提交说明（可选）
                <input
                  v-model="note"
                  maxlength="2000"
                  placeholder="简述本次实现要点或修改内容…"
                />
              </label>
              <label
                v-if="!session.teacherTrial && data.teacherRecipient"
                class="course-check"
              >
                <input v-model="grantClassAiConsent" type="checkbox" />同时开启本课程一次性
                AI 评阅授权（允许教师用
                {{ data.teacherRecipient.model }}
                辅助审阅，后续提交免重复勾选，随时可在班级管理页撤销）
              </label>
            </template>

            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
              <button
                v-if="['snippet', 'files', 'zip'].includes(inputType)"
                type="button"
                class="primary"
                :disabled="
                  busy ||
                  uncertain ||
                  !canSubmit ||
                  (!!data.task.config.predecessorTaskId && !baseline) ||
                  (inputType === 'snippet' && (!filename.trim() || !code.trim())) ||
                  (inputType === 'files' && !uploaded.length) ||
                  (inputType === 'zip' && !zip)
                "
                @click="quickSubmit"
              >
                {{ busy ? "正在提交…" : "直接正式提交" }}
              </button>
              <button type="button" :disabled="busy || uncertain" @click="prepare">
                {{ busy ? "处理中…" : "准备固定快照" }}
              </button>
            </div>
          </section>

          <CourseRepoAndImportsPanel
            :teacher-trial="session.teacherTrial"
            :connections="connections"
            :identities="identities"
            :imports="imports"
            :statuses="statuses"
            :busy="busy"
            :uncertain="uncertain"
            @save-connection="saveConnection"
            @verify-connection="
              (cid) =>
                act(() =>
                  apiV2(`/repository-connections/${cid}/verify`, { method: 'POST' }),
                )
            "
            @revoke-connection="
              (cid) =>
                act(() =>
                  apiV2(`/repository-connections/${cid}/revoke`, { method: 'POST' }),
                )
            "
            @select-snapshot="(sid) => act(() => selectSnapshot(sid))"
            @retry-import="
              (iid) => act(() => apiV2(`/imports/${iid}/retry`, { method: 'POST' }))
            "
            @cancel-import="
              (iid) => act(() => apiV2(`/imports/${iid}/cancel`, { method: 'POST' }))
            "
          />

          <section v-if="snapshot" class="course-panel course-form">
            <h2>已保存的固定快照</h2>
            <p class="course-code">{{ snapshot.hash ?? snapshot.content_hash }}</p>
            <p v-if="snapshot.source?.commit">
              {{ snapshot.source.provider }} / {{ snapshot.source.owner }} /
              {{ snapshot.source.name }} / {{ snapshot.source.commit }}
            </p>
            <div>
              <button
                v-for="f in snapshot.manifest"
                :key="f.path"
                :disabled="busy"
                @click="act(() => readSource(f.path))"
              >
                {{ f.path }} · {{ f.bytes }} B
              </button>
            </div>
            <details v-if="snapshot.omitted.length">
              <summary>排除项 {{ snapshot.omitted.length }}</summary>
              <p v-for="o in snapshot.omitted" :key="o.path">
                {{ o.path }}：{{ o.reason }}
              </p>
            </details>
            <label>本次说明<textarea v-model="note" maxlength="2000" /></label>
            <label class="course-check">
              <input v-model="confirmed" type="checkbox" />确认提交到
              {{ data.task.assignment.title }} / {{ data.task.config.title }} /
              {{ activeSubject?.name || "请选择主体" }}。本次提交仅主体和授课教师可读。
            </label>
            <button
              class="primary"
              :disabled="
                busy ||
                uncertain ||
                !confirmed ||
                !canSubmit ||
                (!!data.task.config.predecessorTaskId && !baseline)
              "
              @click="submit"
            >
              确认正式提交
            </button>

            <template v-if="!session.teacherTrial">
              <hr />
              <h3>先做私人自查（可选）</h3>
              <p>
                自查不自动交作业，教师和队友不能读取。自查使用你本人的模型配置。
              </p>
              <template v-if="recipient">
                <p v-if="recipientMeta.source === 'class_pool'" class="course-notice">
                  正在使用本班教师共享 AI 额度池（今日剩余
                  {{ recipientMeta.remainingToday }} / {{ recipientMeta.dailyLimit }}
                  次{{ recipientMeta.allowL3Code ? "" : " · 仅 L1/L2" }}），无需自备 API Key。
                </p>
                <p>
                  接收方：{{ recipient.provider }} / {{ recipient.model }} /
                  {{ recipient.endpoint }}
                </p>
                <label class="course-check">
                  <input v-model="modelConsent" type="checkbox" />同意向上述模型发送当前快照范围内源码，用于本人的教学辅导。已发送内容无法通过撤销收回。
                </label>
                <button :disabled="busy || uncertain || !modelConsent" @click="startCheck">
                  开始 L1 问题与解释
                </button>
              </template>
              <p v-else>
                尚未配置本人模型，仍可正式提交。<RouterLink to="/settings">
                  前往模型设置
                </RouterLink>
              </p>
            </template>
          </section>

          <CourseSelfCheckPanel
            v-if="!session.teacherTrial"
            :checks="checks"
            :check="check"
            :recipient="recipient"
            :allow-code="data.task.config.allowCode"
            v-model:question="question"
            v-model:help-consent="helpConsent"
            :statuses="statuses"
            :fmt="fmt"
            :busy="busy"
            :uncertain="uncertain"
            @select-check="
              (cid) =>
                act(async () => {
                  check = await apiV2(`/self-checks/${cid}`);
                })
            "
            @reload="load"
            @evidence="(path, start, end, sid) => readSource(path, start, end, sid)"
            @cancel-analysis="
              (mid) =>
                act(() => apiV2(`/course-analyses/${mid}/cancel`, { method: 'POST' }))
            "
            @request-help="help"
          />
        </template>

        <section v-if="teacher || !data.submissions.length" class="course-panel">
          <header class="course-heading">
            <h2>{{ teacher ? "最新有效提交队列" : "正式提交与评价" }}</h2>
            <label class="course-check">
              <input v-model="showHistory" type="checkbox" />显示历史版本
            </label>
          </header>
          <p v-if="!data.submissions.length" class="muted">尚无正式提交。</p>
          <RouterLink
            v-for="s in visibleSubmissions"
            :key="s.id"
            class="course-row sub-entry-row"
            :to="`/course-submissions/${s.id}`"
          >
            <div>
              <strong>{{ s.subject_name }} · V{{ s.sequence }}</strong>
              <span v-if="s.late_grant_id" class="nb-tag wait" style="margin-left: 6px">补交</span>
              <span v-if="s.latest" class="nb-tag info" style="margin-left: 6px">最新有效版</span>
              <p class="muted" style="margin: 4px 0 0; font-size: var(--fs-12)">
                {{ s.submitted_name }} 提交于 {{ fmt(s.accepted_at) }}
              </p>
            </div>
            <span class="sub-entry-status">
              <span
                class="nb-tag"
                :class="s.evaluations?.some((e) => e.status === 'published') ? 'pass' : 'wait'"
              >
                {{
                  s.evaluations?.some((e) => e.status === "published")
                    ? "评价已发布"
                    : "待评价"
                }}
              </span>
              <span aria-hidden="true">→</span>
            </span>
          </RouterLink>
        </section>

        <CourseTeacherControlsPanel
          :teacher="teacher"
          :teacher-trial="session.teacherTrial"
          :task-config="data.task.config"
          :subjects="data.subjects"
          :grants="data.grants"
          :fmt="fmt"
          :busy="busy"
          :uncertain="uncertain"
          @revise="revise"
          @open-grant="openGrant"
          @revoke-grant="
            (gid) => act(() => apiV2(`/late-grants/${gid}/revoke`, { method: 'POST' }))
          "
        />
      </template>
      <WorkspaceSkeleton v-else-if="!error" variant="detail" label="正在读取子任务…" />
    </SourceEvidenceReader>
  </section>
</template>

<style scoped>
.task-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
  max-width: 780px;
}
.sub-entry-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.sub-entry-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
  color: var(--ink-3);
}
@media (max-width: 720px) {
  .task-form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
