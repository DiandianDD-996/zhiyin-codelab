<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { api, apiV2, useSession } from "../api";
import StudioSearch from "../components/StudioSearch.vue";
import StudioSelect from "../components/StudioSelect.vue";
import WorkspaceSkeleton from "../components/WorkspaceSkeleton.vue";
import { accountDisplayName } from "../lib/account-display";
import { useFlipMorph } from "../glass/motion";
import type { ClassListItem, TaskListItem } from "../lib/types/review";
import { defaultCriteria } from "@codelab/contracts";
import {
  ArrowUpRight,
  ArrowRight,
  Plus,
  BookOpen,
  Users,
  ClipboardCheck,
  MessageSquareText,
  Award,
  RefreshCw,
  LayoutGrid,
  Rows3,
} from "lucide-vue-next";

const s = useSession(),
  tasks = ref<TaskListItem[]>([]),
  classes = ref<ClassListItem[]>([]),
  error = ref(""),
  loading = ref(true),
  show = ref(false),
  busy = ref(false),
  classForm = ref(false);
const router = useRouter();
const taskKind = ref<"project" | "template">("project");
const dueAt = ref("");
const rubric = ref([
  { id: "completion", title: "目标完成", description: "项目是否完成任务要求，能否清楚展示主要功能。" },
  { id: "implementation", title: "实现质量", description: "核心实现是否清晰合理，有哪些值得学习和改进的地方。" },
  { id: "communication", title: "表达与复用", description: "能否说明设计思路，让同学理解并借鉴。" },
]);
const title = ref(""),
  description = ref(""),
  classId = ref(""),
  className = ref(""),
  student = ref({ classId: "", email: "", name: "", password: "" }),
  message = ref("");
const query = ref("");
const ruleFilter = ref("all");
const workFilter = ref("all");
const layoutMode = ref<"stream" | "matrix">("stream");
const taskMorphHost = ref<HTMLElement | null>(null);
const { runMorph } = useFlipMorph(taskMorphHost);

function setLayoutMode(next: "stream" | "matrix") {
  if (layoutMode.value === next) return;
  void runMorph(() => {
    layoutMode.value = next;
  });
}

function setRuleFilter(next: string) {
  if (ruleFilter.value === next) return;
  void runMorph(() => {
    ruleFilter.value = next;
  });
}

function setWorkFilter(next: string) {
  if (workFilter.value === next) return;
  void runMorph(() => {
    workFilter.value = next;
  });
}

const progressLabels: Record<string, string> = {
  saved: "提交已保存，尚未创建检查",
  queued: "等待检查",
  preparing: "准备环境",
  building: "正在构建",
  checking: "正在检查",
  analyzing: "正在分析",
  completed: "检查结束，等待教师反馈",
  build_error: "构建未通过，等待教师反馈",
  infra_error: "执行环境异常",
  interrupted: "检查中断",
  cancelled: "检查已取消",
};
const pendingReviewCount = computed(() =>
  tasks.value.reduce((count, task) => count + (task.overview?.pendingReviewCount ?? 0), 0),
);
const overviewAvailable = computed(() => tasks.value.every((task) => task.overview));
const readyCount = computed(
  () => tasks.value.filter((t) => t.kind === "project" || t.rule_version).length,
);
const feedbackCount = computed(
  () => tasks.value.filter((task) => task.overview?.latestPublication || task.overview?.latestEvaluation).length,
);
const unsubmittedCount = computed(
  () => tasks.value.filter((task) => task.overview && !task.overview.latestSubmission).length,
);
const pendingTaskCount = computed(
  () => tasks.value.filter((task) => (task.overview?.pendingReviewCount ?? 0) > 0).length,
);
const workOptions = computed(() =>
  s.user?.role === "teacher"
    ? [
        { value: "all", label: "全部任务", count: tasks.value.length },
        { value: "review", label: "待我复核", count: pendingTaskCount.value },
      ]
    : [
        { value: "all", label: "全部任务", count: tasks.value.length },
        { value: "unsubmitted", label: "尚未提交", count: unsubmittedCount.value },
        { value: "feedback", label: "有已发布反馈", count: feedbackCount.value },
      ],
);
function selectQueue(value: string, rule = "all") {
  void runMorph(() => {
    workFilter.value = value;
    ruleFilter.value = rule;
    query.value = "";
  });
}
function hasCurrentFeedback(task: TaskListItem) {
  const overview = task.overview;
  return !!(
    overview?.latestEvaluation ||
    overview?.latestSubmission?.publicationId ||
    (overview?.latestSubmission?.submissionId &&
      overview.latestPublication?.submissionId === overview.latestSubmission.submissionId)
  );
}
function taskStatus(task: TaskListItem) {
  if (task.kind !== "project" && !task.rule_version) return { label: "等待发布要求", tone: "quiet" };
  if (!task.overview) return { label: "已开放", tone: "quiet" };
  if (s.user?.role === "teacher")
    return task.overview.pendingReviewCount
      ? { label: `${task.overview.pendingReviewCount} 份待${task.kind === "project" ? "反馈" : "复核"}`, tone: "attention" }
      : { label: task.overview.submittedStudents ? "暂无待复核" : "等待学生提交", tone: "quiet" };
  if (hasCurrentFeedback(task)) return { label: "本次反馈已发布", tone: "complete" };
  if (task.overview.latestPublication) return { label: "有历史反馈", tone: "quiet" };
  return task.overview.latestSubmission
    ? { label: "已提交", tone: "quiet" }
    : { label: "尚未提交", tone: "attention" };
}
const filteredTasks = computed(() =>
  tasks.value.filter(
    (t) =>
      (ruleFilter.value === "all" ||
        (ruleFilter.value === "ready" ? t.kind === "project" || !!t.rule_version : t.kind !== "project" && !t.rule_version)) &&
      (workFilter.value === "all" ||
        (workFilter.value === "review"
          ? (t.overview?.pendingReviewCount ?? 0) > 0
          : workFilter.value === "feedback"
            ? !!(t.overview?.latestPublication || t.overview?.latestEvaluation)
            : !!t.overview && !t.overview.latestSubmission)) &&
      [t.title, t.description, t.class_name].some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(query.value.trim().toLowerCase()),
      ),
  ),
);
let createKey = crypto.randomUUID();
let classKey = crypto.randomUUID();
watch(
  className,
  () => {
    classKey = crypto.randomUUID();
  },
  { flush: "sync" },
);
const members = ref<Array<{ id: string; name: string; email: string }>>([]),
  memberCursor = ref<string | null>(null),
  memberLoading = ref(false),
  memberError = ref(""),
  memberLoaded = ref(false),
  memberEmail = ref("");
let memberRequest = 0;
watch(
  () => [student.value.classId, memberEmail.value],
  () => {
    memberRequest++;
    members.value = [];
    memberCursor.value = null;
    memberLoaded.value = false;
    memberLoading.value = false;
    memberError.value = "";
  },
  { flush: "sync" },
);
async function loadMembers(more = false) {
  if (memberLoading.value || !student.value.classId) return;
  const sequence = ++memberRequest;
  memberLoading.value = true;
  memberError.value = "";
  const qs = new URLSearchParams();
  if (more && memberCursor.value) qs.set("after", memberCursor.value);
  if (memberEmail.value.trim()) qs.set("email", memberEmail.value.trim());
  try {
    const result = await api(`/classes/${student.value.classId}/students?${qs}`);
    if (sequence !== memberRequest) return;
    members.value = more ? [...members.value, ...result.items] : result.items;
    memberCursor.value = result.nextCursor;
    memberLoaded.value = true;
  } catch (e) {
    if (sequence === memberRequest) memberError.value = (e as Error).message;
  } finally {
    if (sequence === memberRequest) memberLoading.value = false;
  }
}
watch(
  () => JSON.stringify([title.value, description.value, classId.value, taskKind.value, dueAt.value, rubric.value]),
  () => {
    createKey = crypto.randomUUID();
  },
  { flush: "sync" },
);
let writeController: AbortController | undefined;
onUnmounted(() => {
  writeController?.abort();
  memberRequest++;
});
async function mutate(url: string, options: RequestInit, version: 1 | 2 = 1) {
  const controller = new AbortController();
  writeController = controller;
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const result = await api(url, { ...options, signal: controller.signal }, version);
    controller.signal.throwIfAborted();
    return result;
  } catch (failure) {
    if (controller.signal.aborted || failure instanceof TypeError)
      throw new Error(
        "尚未收到创建回执，结果未知；服务器可能已经创建。没有自动重试，请先刷新核对任务和班级；学生账号可在班级成员中按邮箱核对。输入仍保留。",
      );
    throw failure;
  } finally {
    window.clearTimeout(timeout);
    if (writeController === controller) writeController = undefined;
  }
}
interface RawTaskV2 {
  taskId: string;
  classId: string;
  ruleVersion?: number | null;
  title: string;
  description: string;
  kind?: string;
  dueAt?: string | null;
  ruleScope?: TaskListItem["ruleScope"];
  overview?: TaskListItem["overview"];
}
const taskTotal = ref(0),
  nextCursor = ref<string | null>(null),
  loadingMore = ref(false);
let refreshAfterPage = false;
const decorate = (task: RawTaskV2, items: ClassListItem[]): TaskListItem => ({
  ...task,
  id: task.taskId,
  class_id: task.classId,
  rule_version: task.ruleVersion,
  class_name: items.find((item) => item.id === task.classId)?.name ?? "",
});
async function loadMore() {
  if (loading.value || loadingMore.value || !nextCursor.value) return;
  loadingMore.value = true;
  try {
    const result = await apiV2<{ items: RawTaskV2[]; nextCursor: string | null; total: number }>(
      `/tasks?after=${encodeURIComponent(nextCursor.value)}`,
    );
    const seen = new Set(tasks.value.map((task) => task.id));
    tasks.value.push(
      ...result.items.filter((task) => !seen.has(task.taskId)).map((task) => decorate(task, classes.value)),
    );
    nextCursor.value = result.nextCursor;
    taskTotal.value = result.total;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loadingMore.value = false;
    if (refreshAfterPage) {
      refreshAfterPage = false;
      await load();
    }
  }
}
async function load() {
  if (loadingMore.value) {
    refreshAfterPage = true;
    return;
  }
  loading.value = true;
  error.value = "";
  const version = s.businessVersion;
  try {
    const [t, c] = await Promise.all([
      version === 2
        ? apiV2<{ items: RawTaskV2[]; nextCursor: string | null; total: number }>("/tasks")
        : api<{ items: TaskListItem[] }>("/tasks"),
      api<{ items: ClassListItem[] }>("/classes"),
    ]);
    if (version === 2) {
      const v2 = t as { items: RawTaskV2[]; nextCursor: string | null; total: number };
      let cursor = v2.nextCursor;
      while (cursor && v2.items.length < tasks.value.length) {
        const older = await apiV2<{ items: RawTaskV2[]; nextCursor: string | null }>(
          `/tasks?after=${encodeURIComponent(cursor)}`,
        );
        v2.items.push(...older.items);
        cursor = older.nextCursor;
      }
      nextCursor.value = cursor;
      taskTotal.value = v2.total;
      tasks.value = v2.items.map((task) => decorate(task, c.items));
    } else {
      const v1 = t as { items: TaskListItem[] };
      nextCursor.value = null;
      taskTotal.value = v1.items.length;
      tasks.value = v1.items;
    }
    classes.value = c.items;
    classId.value ||= c.items[0]?.id ?? "";
    student.value.classId ||= classId.value;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
async function create() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const created = await mutate(
      "/tasks",
      {
        method: "POST",
        headers: { "Idempotency-Key": createKey },
        body: JSON.stringify({
          title: title.value,
          description: description.value,
          classId: classId.value,
          ...(s.businessVersion === 1 ? { criteria: defaultCriteria } : {}),
          ...(s.businessVersion === 2
            ? {
                kind: taskKind.value,
                ...(taskKind.value === "project"
                  ? {
                      dueAt: dueAt.value ? new Date(dueAt.value).toISOString() : null,
                      rubric: rubric.value.map((item) => ({
                        ...item,
                        title: item.title.trim(),
                        description: item.description.trim(),
                      })),
                    }
                  : {}),
              }
            : {}),
        }),
      },
      s.businessVersion,
    );
    show.value = false;
    createKey = crypto.randomUUID();
    title.value = "";
    description.value = "";
    dueAt.value = "";
    message.value =
      taskKind.value === "project"
        ? "任务已发布，学生现在可以提交项目。"
        : "任务已创建，请继续发布模板验收要求。";
    await load();
    if (s.businessVersion === 2 && created.taskId) await router.push(`/tasks/${created.taskId}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function createClass() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    await mutate("/classes", {
      method: "POST",
      headers: { "Idempotency-Key": classKey },
      body: JSON.stringify({ name: className.value }),
    });
    className.value = "";
    await load();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function createStudent() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  message.value = "";
  try {
    await mutate(`/classes/${student.value.classId}/students`, {
      method: "POST",
      body: JSON.stringify(student.value),
    });
    message.value = "学生账号已创建，请通过课程约定方式告知学生。";
    student.value.password = "";
    memberEmail.value = student.value.email;
    await loadMembers();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="page-heading evidence-heading" :class="{ 'student-task-heading': s.user?.role !== 'teacher' }">
    <div>
      <h1>实训任务</h1>
      <p class="muted">
        {{
          s.businessVersion === 1
            ? "固定模板验收，按提交时的规则检查与反馈。"
            : s.user?.role === "teacher"
              ? "发布开放项目或固定模板验收，按提交版本核对证据与签发反馈。"
              : "开放项目与固定模板验收，提交作品后查看版本证据反馈。"
        }}
      </p>
    </div>
    <div class="actions">
      <button
        class="refresh-tasks"
        aria-label="刷新任务列表"
        :title="loading ? '正在读取任务' : '刷新任务列表'"
        :aria-busy="loading"
        :disabled="loading"
        @click="load"
      >
        <RefreshCw :size="17" aria-hidden="true" />
      </button>
      <button v-if="s.user?.role === 'teacher' && s.businessVersion === 1" :aria-expanded="classForm" @click="classForm = !classForm">
        <Users aria-hidden="true" :size="16" />班级与账号
      </button>
      <button
        v-if="s.user?.role === 'teacher'"
        type="button"
        class="nb-btn primary"
        :aria-expanded="show"
        @click="show = !show"
      >
        <Plus aria-hidden="true" :size="17" />创建任务
      </button>
    </div>
  </div>

  <p v-if="error" class="error" role="alert">{{ error }}</p>
  <p v-if="message && !classForm" class="notice" role="status">{{ message }}</p>

  <section v-if="classForm" class="panel admin-panel">
    <h2>班级与学生账号</h2>
    <form class="inline-form" @submit.prevent="createClass">
      <label>新班级名称<input v-model="className" :disabled="busy" required maxlength="120" /></label>
      <button :disabled="busy">创建班级</button>
    </form>
    <form class="form-grid" @submit.prevent="createStudent">
      <label>
        所属班级
        <StudioSelect v-model="student.classId" aria-label="所属班级" :disabled="busy" required>
          <option v-for="c in classes" :key="c.id" :value="c.id">{{ c.name }}</option>
        </StudioSelect>
      </label>
      <label>姓名<input v-model="student.name" :disabled="busy" required /></label>
      <label>邮箱<input v-model="student.email" :disabled="busy" required type="email" /></label>
      <label>
        初始密码
        <input
          v-model="student.password"
          :disabled="busy"
          required
          type="password"
          minlength="12"
          autocomplete="new-password"
        />
      </label>
      <button class="primary" :disabled="busy">创建学生账号</button>
    </form>
    <p role="status">{{ message }}</p>
    <section aria-label="班级成员核对" class="member-verify">
      <h3>核对班级成员</h3>
      <p class="muted">按上方所选班级查询。创建结果未确认时，可输入完整邮箱核对；不会显示或重置学生密码。</p>
      <div class="verify-row">
        <label>核对邮箱（留空查看成员）<input v-model="memberEmail" type="email" /></label>
        <button type="button" :disabled="memberLoading || !student.classId" @click="loadMembers()">
          {{ memberLoading ? "读取成员中…" : "查询班级成员" }}
        </button>
      </div>
      <p v-if="memberError" role="alert" class="error">{{ memberError }}</p>
      <p v-if="memberLoaded && !members.length">当前班级未找到符合条件的学生。尚未完成的创建请求可能稍后生效，可再次查询。</p>
      <ul v-if="members.length" class="member-list">
        <li v-for="member in members" :key="member.id">
          {{ accountDisplayName(member.name) }} · <span class="mono">{{ member.email }}</span>
        </li>
      </ul>
      <button v-if="memberCursor" type="button" :disabled="memberLoading" @click="loadMembers(true)">加载更多成员</button>
    </section>
  </section>

  <form v-if="show" class="panel form-grid create-task-panel" @submit.prevent="create">
    <h2 class="full">
      {{ s.businessVersion === 2 ? "发布一份实训任务" : "创建并发布首版规则" }}
    </h2>
    <label>任务名称<input v-model="title" :disabled="busy" required maxlength="120" /></label>
    <label>
      班级
      <StudioSelect v-model="classId" aria-label="班级" :disabled="busy" required>
        <option v-for="c in classes" :key="c.id" :value="c.id">{{ c.name }}</option>
      </StudioSelect>
    </label>
    <label class="full">
      任务说明
      <textarea
        v-model="description"
        :disabled="busy"
        :required="s.businessVersion === 2 && taskKind === 'project'"
        rows="3"
        maxlength="5000"
        placeholder="学生要完成什么？请写明主要功能和需要展示的成果。"
      ></textarea>
    </label>
    <label v-if="s.businessVersion === 2 && taskKind === 'project'">
      提交截止时间（可选）
      <input v-model="dueAt" type="datetime-local" :disabled="busy" />
      <small class="muted">按本地时间；未设置时可持续提交。</small>
    </label>
    <details v-if="s.businessVersion === 2" class="full task-creation-options">
      <summary>
        评价标准与任务方式
        <span class="muted small">{{ taskKind === "project" ? "开放项目 · 3 项参考标准" : "固定模板验收" }}</span>
      </summary>
      <div class="creation-opt-body">
        <label>
          任务方式
          <StudioSelect v-model="taskKind" aria-label="任务方式" :disabled="busy">
            <option value="project">开放项目 · 接收常见语言的项目</option>
            <option value="template">模板验收 · 使用课程模板运行检查</option>
          </StudioSelect>
        </label>
        <template v-if="taskKind === 'project'">
          <p class="muted small">教师和同学将参考这些标准交流。AI 帮助理解代码，教师确认最终反馈。</p>
          <div v-for="(item, index) in rubric" :key="item.id" class="rubric-editor">
            <label>标准 {{ index + 1 }}<input v-model="item.title" :disabled="busy" required maxlength="80" /></label>
            <label>说明<textarea v-model="item.description" :disabled="busy" rows="2" maxlength="500" /></label>
          </div>
        </template>
      </div>
    </details>
    <p class="hint full">
      {{
        s.businessVersion === 2
          ? taskKind === "project"
            ? "发布后即可收项目。学生无需配置 AI 模型也能提交；同班同学可交流学习，教师确认优秀作品。"
            : "创建后选择验收包并发布规则，学生使用固定模板提交。"
          : "首版采用模板的七项行为检查。创建后可在任务页调整条目并发布新规则版本。"
      }}
    </p>
    <div class="actions full">
      <button class="primary" :disabled="busy">
        {{ busy ? "正在保存…" : s.businessVersion === 2 && taskKind === "template" ? "创建任务并设置验收" : "发布任务" }}
      </button>
      <button type="button" :disabled="busy" @click="show = false">取消</button>
    </div>
  </form>

  <!-- 顶部三格高对比实训态势仪表盘 -->
  <section
    v-if="!loading && tasks.length"
    class="task-overview"
    :class="{ 'student-task-overview': s.user?.role !== 'teacher' }"
    aria-label="任务概览"
  >
    <div class="overview-heading">
      <span>{{ s.user?.role === "teacher" ? "教学实训态势" : "我的实训进展" }}</span>
      <span class="muted small">基于已加载的 {{ tasks.length }} 项任务</span>
    </div>
    <div v-stagger="{ y: 12, stagger: 0.05 }" class="overview-counts">
      <button
        v-if="s.businessVersion === 2"
        v-spotlight
        class="overview-item overview-priority"
        :disabled="!overviewAvailable"
        @click="selectQueue(s.user?.role === 'teacher' ? 'review' : 'unsubmitted')"
      >
        <span class="overview-metric">
          <ClipboardCheck aria-hidden="true" :size="17" />
          <span>{{ s.user?.role === "teacher" ? "待复核的最新提交" : "尚未提交的任务" }}</span>
        </span>
        <strong>
          {{ overviewAvailable ? (s.user?.role === "teacher" ? pendingReviewCount : unsubmittedCount) : "—" }}
          <small>{{ s.user?.role === "teacher" ? "份" : "项" }}</small>
        </strong>
        <span class="overview-action">
          {{ s.user?.role === "teacher" ? "筛选待复核队列" : "筛选待提交任务" }}
          <ArrowRight aria-hidden="true" :size="14" />
        </span>
      </button>

      <button
        v-if="s.user?.role !== 'teacher' && s.businessVersion === 2"
        v-spotlight
        class="overview-item"
        :disabled="!overviewAvailable"
        @click="selectQueue('feedback')"
      >
        <span class="overview-metric">
          <MessageSquareText aria-hidden="true" :size="17" />
          <span>有已发布反馈</span>
        </span>
        <strong>{{ overviewAvailable ? feedbackCount : "—" }}<small>项</small></strong>
        <span class="overview-action">阅读反馈与改进<ArrowRight aria-hidden="true" :size="14" /></span>
      </button>
      <button v-else v-spotlight class="overview-item" @click="selectQueue('all', 'draft')">
        <span class="overview-metric">
          <BookOpen aria-hidden="true" :size="17" />
          <span>待发布的验收要求</span>
        </span>
        <strong>{{ tasks.length - readyCount }}<small>项</small></strong>
        <span class="overview-action">完善任务要求<ArrowRight aria-hidden="true" :size="14" /></span>
      </button>

      <button v-spotlight class="overview-item" @click="selectQueue('all', 'ready')">
        <span class="overview-metric">
          <Users aria-hidden="true" :size="17" />
          <span>已开放任务</span>
        </span>
        <strong>{{ readyCount }}<small>/ {{ tasks.length }} 项</small></strong>
        <span class="overview-action">查看开放任务<ArrowRight aria-hidden="true" :size="14" /></span>
      </button>
    </div>
    <p v-if="s.businessVersion === 2 && !overviewAvailable" class="overview-notice">
      提交摘要暂不可用，请进入任务查看记录。
    </p>
  </section>

  <!-- 课程实训任务看板区 -->
  <section
    ref="taskMorphHost"
    class="task-collection"
    :class="{ panel: loading || tasks.length > 0, 'is-empty-host': !loading && !tasks.length }"
    aria-label="课程任务列表"
  >
    <div v-if="loading || tasks.length" class="section-heading">
      <div class="heading-left">
        <h2>
          课程任务 <span class="count-label mono">{{ taskTotal }}</span>
        </h2>
      </div>
      <div v-if="tasks.length" v-sliding-pill class="nb-seg layout-seg" role="group" aria-label="布局视图">
        <button type="button" :aria-pressed="layoutMode === 'stream'" @click="setLayoutMode('stream')">
          <Rows3 :size="14" aria-hidden="true" />详情流
        </button>
        <button type="button" :aria-pressed="layoutMode === 'matrix'" @click="setLayoutMode('matrix')">
          <LayoutGrid :size="14" aria-hidden="true" />矩阵卡
        </button>
      </div>
    </div>

    <div v-if="tasks.length && s.businessVersion === 2" class="work-filter">
      <div class="queue-filters" role="group" aria-label="按待办筛选">
        <span class="queue-label">我的待办</span>
        <div v-sliding-pill class="nb-seg" role="group" aria-label="待办筛选项">
          <button
            v-for="option in workOptions"
            :key="option.value"
            type="button"
            class="nb-seg-btn"
            :aria-pressed="workFilter === option.value"
            :disabled="loading || !overviewAvailable"
            @click="setWorkFilter(option.value)"
          >
            {{ option.label }}<span class="n">{{ option.count }}</span>
          </button>
        </div>
      </div>
      <span class="filter-result muted small" aria-live="polite">显示 {{ filteredTasks.length }} / {{ tasks.length }} 项</span>
    </div>

    <div v-if="tasks.length" class="collection-toolbar">
      <div v-sliding-pill class="nb-seg" role="group" aria-label="按规则状态筛选">
        <button type="button" class="nb-seg-btn" :aria-pressed="ruleFilter === 'all'" @click="setRuleFilter('all')">
          全部<span class="n">{{ tasks.length }}</span>
        </button>
        <button type="button" class="nb-seg-btn" :aria-pressed="ruleFilter === 'ready'" @click="setRuleFilter('ready')">
          已发布<span class="n">{{ readyCount }}</span>
        </button>
        <button type="button" class="nb-seg-btn" :aria-pressed="ruleFilter === 'draft'" @click="setRuleFilter('draft')">
          待发布<span class="n">{{ tasks.length - readyCount }}</span>
        </button>
      </div>
      <div class="task-search-box">
        <StudioSearch v-model="query" label="搜索任务或班级" />
      </div>
    </div>

    <p v-if="tasks.length" class="loaded-note muted small">
      已加载 {{ tasks.length }} / {{ taskTotal }} 项；搜索、筛选与统计仅针对已加载任务。
      <span v-if="s.businessVersion === 2 && s.user?.role === 'teacher'">待复核按每位学生的最新提交统计。</span>
    </p>

    <WorkspaceSkeleton v-if="loading" variant="list" :rows="3" label="正在读取任务…" />
    <div v-else-if="!tasks.length" class="empty">
      <h2>还没有实训任务</h2>
      <p>
        {{
          s.user?.role === "teacher"
            ? "常规课程编程作业请在「课程作业」管理；开放项目或模板验收任务可在此发布。"
            : "常规课程编程作业请前往「课程作业」查看与提交；教师发布实训任务后会显示在此。"
        }}
      </p>
      <div class="empty-actions">
        <RouterLink v-if="s.businessVersion === 2" to="/assignments" class="nb-btn primary">
          前往课程作业
        </RouterLink>
        <button v-if="s.user?.role === 'teacher'" type="button" class="nb-btn quiet" @click="show = true">
          创建实训任务
        </button>
      </div>
    </div>

    <div v-else class="task-list" :class="{ 'is-matrix': layoutMode === 'matrix' }">
      <article
        v-for="t in filteredTasks"
        :key="t.id"
        :data-flip-id="t.id"
        class="task-card"
      >
        <div class="task-icon" aria-hidden="true"><BookOpen :size="19" /></div>
        <div class="task-description">
          <div class="task-meta">
            <span class="task-class">{{ t.class_name || "课程任务" }}</span>
            <span class="task-kind">
              {{ t.kind === "project" ? "开放项目" : t.rule_version ? "模板验收 · v" + t.rule_version : "模板规则待发布" }}
            </span>
            <span class="task-state" :class="taskStatus(t).tone">{{ taskStatus(t).label }}</span>
          </div>

          <h2><RouterLink :to="'/tasks/' + t.id">{{ t.title }}</RouterLink></h2>
          <p v-if="t.description" class="task-excerpt">{{ t.description }}</p>

          <div v-if="t.kind === 'project' && t.overview" class="task-progress">
            <span v-if="s.user?.role === 'teacher'">{{ t.overview.submittedStudents ?? 0 }} 位学生已提交</span>
            <span v-else>
              {{ t.overview.latestEvaluation ? "教师反馈可阅读" : t.overview.latestSubmission ? "教师和同学可以阅读交流" : "上传 ZIP 或关联已有项目" }}
            </span>
            <span>
              {{
                t.dueAt
                  ? `截止 ${new Date(t.dueAt).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                  : "可持续提交"
              }}
            </span>
            <RouterLink :to="{ path: '/tasks/' + t.id, query: { tab: 'showcase' } }" class="featured-link">
              <Award aria-hidden="true" :size="14" />优秀作品
            </RouterLink>
          </div>

          <div v-else-if="t.overview" class="task-progress">
            <template v-if="s.user?.role === 'teacher'">
              <span>{{ t.overview.submittedStudents ? `${t.overview.submittedStudents} 位学生已提交` : "尚无学生提交" }}</span>
            </template>
            <template v-else>
              <span v-if="!t.overview.latestSubmission">{{ t.rule_version ? "查看要求后提交项目" : "教师发布要求后即可提交" }}</span>
              <template v-else>
                <span>最近提交 <code>{{ t.overview.latestSubmission.submissionId.slice(0, 8) }}</code></span>
                <span>{{ hasCurrentFeedback(t) ? "本次反馈已发布" : progressLabels[t.overview.latestSubmission.status] ?? "请进入任务查看状态" }}</span>
              </template>
            </template>
          </div>

          <div
            v-if="s.user?.role !== 'teacher' && t.kind !== 'project' && (t.overview?.latestSubmission?.runId || t.overview?.latestPublication)"
            class="task-links"
          >
            <RouterLink v-if="t.overview.latestPublication" :to="'/publications/' + t.overview.latestPublication.publicationId">
              <MessageSquareText aria-hidden="true" :size="14" />阅读已发布反馈 · 版本 {{ t.overview.latestPublication.publicationNo }}
              <span v-if="t.overview.latestPublication.submissionId !== t.overview.latestSubmission?.submissionId" class="muted">（前次提交）</span>
            </RouterLink>
            <RouterLink v-if="t.overview.latestSubmission?.runId" :to="'/runs/' + t.overview.latestSubmission.runId">
              查看本次进度<ArrowUpRight aria-hidden="true" :size="14" />
            </RouterLink>
          </div>

          <div v-if="s.businessVersion === 2 && t.kind !== 'project'" class="task-disclosures">
            <details class="task-scope" aria-label="当前验收范围">
              <summary>
                <span>验收范围</span>
                <span v-if="t.ruleScope" class="scope-count">{{ t.ruleScope.caseCount }} 个自动检查案例</span>
              </summary>
              <div class="scope-content">
                <template v-if="t.ruleScope">
                  <div class="scope-groups">
                    <section v-for="mode in ['auto', 'manual']" :key="mode" class="scope-group">
                      <h3>
                        {{ mode === "auto" ? "自动检查" : "人工判断" }}
                        <span>{{ t.ruleScope.criteria.filter((c) => c.mode === mode).length }}</span>
                      </h3>
                      <ul v-if="t.ruleScope.criteria.some((c) => c.mode === mode)">
                        <li v-for="criterion in t.ruleScope.criteria.filter((c) => c.mode === mode)" :key="criterion.id || criterion.title">
                          {{ criterion.title }}
                        </li>
                      </ul>
                      <p v-else class="muted">未启用</p>
                    </section>
                  </div>
                  <p class="scope-note">当前规则适用于新提交；既有提交保留当时规则。</p>
                </template>
                <p v-else class="muted">{{ t.rule_version ? "验收范围暂不可用，请进入任务查看。" : "尚未发布要求，暂不能提交。" }}</p>
              </div>
            </details>

            <details v-if="s.user?.role === 'teacher' && t.overview?.pendingReviews?.length" class="task-scope review-queue">
              <summary>
                <span>待复核提交</span>
                <span class="scope-count">{{ t.overview.pendingReviewCount }} 份</span>
              </summary>
              <div class="scope-content">
                <ul aria-label="待复核提交">
                  <li v-for="item in t.overview.pendingReviews" :key="item.submissionId">
                    <span>{{ accountDisplayName(item.studentName) }} <code>{{ item.submissionId.slice(0, 8) }}</code></span>
                    <RouterLink :to="'/runs/' + item.runId">复核此提交<ArrowUpRight aria-hidden="true" :size="14" /></RouterLink>
                  </li>
                </ul>
                <p v-if="(t.overview.pendingReviewCount ?? 0) > 5" class="scope-note">显示最近 5 份；进入任务可查看其余提交。</p>
              </div>
            </details>
          </div>
        </div>

        <RouterLink :to="'/tasks/' + t.id" class="task-arrow nb-btn sm" :aria-label="'进入任务：' + t.title">
          <span>{{ t.kind === "project" && s.user?.role === "teacher" ? "评阅作品" : "查看任务" }}</span>
          <ArrowUpRight aria-hidden="true" :size="15" />
        </RouterLink>
      </article>
    </div>

    <div v-if="!loading && tasks.length && !filteredTasks.length" class="empty compact">
      <h3>没有匹配的任务</h3>
      <p>
        {{
          workFilter === "review"
            ? "当前条件下没有待复核的最新提交。可清除筛选查看全部任务。"
            : workFilter === "feedback"
              ? "当前条件下没有已发布反馈。可进入任务查看检查进度。"
              : "换一个关键词，或清除规则与待办筛选。"
        }}
      </p>
      <button
        type="button"
        @click="
          query = '';
          ruleFilter = 'all';
          workFilter = 'all';
        "
      >
        清除筛选
      </button>
    </div>

    <button
      v-if="nextCursor"
      type="button"
      class="load-more-btn"
      :disabled="loading || loadingMore || busy"
      @click="loadMore"
    >
      {{ loadingMore ? "读取中…" : "加载更早任务" }}
    </button>
  </section>

  <details class="task-type-guide">
    <summary>任务类型与学习方式</summary>
    <dl>
      <div v-if="s.businessVersion === 2">
        <dt>开放项目</dt>
        <dd>上传项目或关联已有项目，围绕同一提交版本阅读 AI 导读、交流评价；教师确认最终反馈与优秀作品。提交项目不会自动调用付费模型。</dd>
      </div>
      <div>
        <dt>固定模板验收</dt>
        <dd>使用课程模板，按已发布规则执行检查；既有提交保留提交时的规则和教师反馈。</dd>
      </div>
      <div v-if="s.businessVersion === 2">
        <dt>课程作业</dt>
        <dd>
          函数、文件或一组连续子任务，各自保留提交与评价。
          <RouterLink to="/assignments">前往课程作业<ArrowUpRight :size="15" aria-hidden="true" /></RouterLink>
        </dd>
      </div>
    </dl>
    <p>从任务要求开始，提交作品、核对依据，再把反馈带进下一次修改。</p>
  </details>
</template>

<style scoped>
.admin-panel,
.create-task-panel {
  padding: var(--sp-5);
  margin-bottom: var(--sp-5);
}
.inline-form {
  display: flex;
  align-items: flex-end;
  gap: var(--sp-3);
  margin-bottom: var(--sp-4);
}
.inline-form label {
  flex: 1;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-4);
}
.form-grid .full {
  grid-column: 1 / -1;
}
.member-verify {
  margin-top: var(--sp-4);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--rule);
}
.verify-row {
  display: flex;
  align-items: flex-end;
  gap: var(--sp-3);
  flex-wrap: wrap;
}
.verify-row label {
  flex: 1 1 16rem;
}
.member-list {
  margin: var(--sp-3) 0 0;
  padding-left: 18px;
  font-size: var(--fs-13);
}
.creation-opt-body {
  padding: var(--sp-3) var(--sp-4) var(--sp-4);
  display: grid;
  gap: var(--sp-3);
}
.rubric-editor {
  display: grid;
  grid-template-columns: minmax(8rem, 0.6fr) minmax(0, 1.4fr);
  gap: var(--sp-4);
  align-items: start;
  border-top: 1px solid var(--rule);
  padding-top: var(--sp-3);
}

/* 顶部三格实训态势仪表盘 */
.task-overview {
  margin-bottom: var(--sp-5);
}
.overview-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sp-3);
  margin-bottom: var(--sp-2);
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--ink-2);
}
.overview-counts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-3);
}
.overview-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: var(--sp-3);
  row-gap: 6px;
  padding: 16px 18px;
  background: var(--sheet);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  box-shadow: var(--shadow-card);
  text-align: left;
}
.overview-item:hover:not(:disabled) {
  border-color: var(--pen);
  background: var(--sheet);
}
.overview-priority {
  background: color-mix(in srgb, var(--pen-tint) 65%, var(--sheet));
  border-color: color-mix(in srgb, var(--pen) 34%, var(--rule-strong));
}
.overview-metric {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ink-2);
  font-weight: 600;
  font-size: var(--fs-13);
}
.overview-priority .overview-metric,
.overview-priority strong {
  color: var(--pen);
}
.overview-item strong {
  grid-column: 2;
  grid-row: 1 / 3;
  font-family: var(--font-mono);
  font-size: 26px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
  white-space: nowrap;
}
.overview-item strong small {
  display: inline;
  margin-left: 4px;
  font-family: var(--font-sans);
  font-size: var(--fs-12);
  font-weight: 500;
  color: var(--ink-3);
}
.overview-action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ink-3);
  font-size: var(--fs-12);
  font-weight: 500;
}
.overview-item:hover:not(:disabled) .overview-action {
  color: var(--pen);
}
.overview-notice {
  font-size: var(--fs-12);
  color: var(--ink-3);
  margin: var(--sp-2) 0 0;
}

/* 任务主面板 */
.task-collection {
  padding: var(--sp-5);
}
.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
}
.section-heading h2 {
  font-size: var(--fs-20);
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.count-label {
  font-size: var(--fs-13);
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--sheet-2);
  color: var(--ink-2);
  border: 1px solid var(--rule-strong);
}
.layout-seg button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 0 10px;
  font-size: var(--fs-12);
}

.work-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding-block: 8px;
  border-top: 1px solid var(--rule);
}
.queue-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.queue-label {
  color: var(--ink-3);
  font-size: var(--fs-12);
  font-weight: 600;
  margin-right: 4px;
}
.queue-filters button {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: transparent;
  border-color: transparent;
  box-shadow: none;
  font-size: var(--fs-13);
  font-weight: 500;
  min-height: 36px;
  padding: 0 10px;
  border-radius: var(--r-ctl);
  color: var(--ink-2);
}
.queue-filters button:hover:not(:disabled) {
  background: var(--sheet-2);
  color: var(--ink);
}
.queue-filters button[aria-pressed="true"] {
  color: var(--pen);
  background: var(--pen-tint);
  font-weight: 600;
}
.queue-filters button span {
  font-size: var(--fs-12);
  opacity: 0.85;
}

.collection-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: var(--sp-2) 0;
}
.task-search-box {
  flex: 1 1 240px;
  max-width: 340px;
  min-width: 0;
}
.loaded-note {
  margin: 0 0 var(--sp-3);
  font-size: var(--fs-12);
  line-height: 1.6;
}

.empty-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}

/* 列表流与双栏矩阵看板 */
.task-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  border-top: 1px solid var(--rule);
}
.task-list.is-matrix {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-4);
  border-top: 0;
  padding-top: var(--sp-2);
}

.task-card {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  gap: var(--sp-4);
  align-items: start;
  padding: 18px 8px;
  border-bottom: 1px solid var(--rule);
  min-width: 0;
}
.task-list > .task-card:last-child {
  border-bottom: 0;
}
.task-list.is-matrix .task-card {
  padding: 18px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: color-mix(in srgb, var(--sheet-2) 32%, var(--sheet));
}

.task-card .task-icon {
  width: 40px;
  height: 40px;
  border-radius: var(--r-ctl);
  display: grid;
  place-items: center;
  color: var(--pen);
  background: var(--pen-tint);
  border: 1px solid color-mix(in srgb, var(--pen) 20%, transparent);
}
.task-description {
  min-width: 0;
}
.task-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: var(--fs-12);
}
.task-class {
  color: var(--ink-2);
  font-weight: 600;
}
.task-kind {
  color: var(--ink-3);
  padding-left: 10px;
  border-left: 1px solid var(--rule-strong);
}
.task-description h2 {
  font-size: 17px;
  font-weight: 700;
  margin: 6px 0 4px;
  line-height: 1.45;
}
.task-description h2 a {
  color: var(--ink);
  text-decoration: none;
}
.task-description h2 a:hover {
  color: var(--pen);
}
.task-description .task-excerpt {
  margin: 0;
  font-size: var(--fs-14);
  line-height: 1.7;
  color: var(--ink-2);
  max-width: 74ch;
}
.task-progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin-top: 8px;
  color: var(--ink-3);
  font-size: var(--fs-12);
  line-height: 1.6;
}
.task-progress > span + span {
  padding-left: 10px;
  border-left: 1px solid var(--rule);
}
.task-progress code {
  background: var(--sheet-2);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 11.5px;
}
.task-progress .featured-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 30px;
  color: var(--pen);
  font-weight: 600;
  text-decoration: none;
}
.task-links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin-top: 4px;
}
.task-links a {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-height: 38px;
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--pen);
  text-decoration: none;
}
.task-links a:hover,
.task-progress a:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.task-arrow {
  min-height: 36px;
  white-space: nowrap;
}

/* 任务范围原生折叠抽屉（去掉嵌套阴影，采用内嵌凹槽面） */
.task-disclosures {
  margin-top: 10px;
  display: grid;
  gap: 8px;
  max-width: 54rem;
}
.task-scope {
  margin: 0;
  padding: 0;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  color: var(--ink-2);
  font-size: var(--fs-12);
  overflow: clip;
  background: var(--sheet-2);
  box-shadow: none;
}
.task-scope summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  min-height: 44px;
  font-size: var(--fs-13);
  color: var(--ink);
  font-weight: 600;
  margin: 0;
  cursor: pointer;
}
.task-scope[open] > summary {
  border-bottom: 1px solid var(--rule);
}
.scope-count {
  font-weight: 400;
  color: var(--ink-3);
}
.task-scope > .scope-content {
  padding: 12px 14px;
  background: var(--sheet);
}
.scope-groups {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--sp-4);
}
.scope-group + .scope-group {
  border-left: 1px solid var(--rule);
  padding-left: var(--sp-4);
}
.scope-group h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  color: var(--ink);
  font-size: var(--fs-13);
}
.scope-group h3 span {
  color: var(--ink-3);
  font-size: var(--fs-12);
  font-weight: 400;
}
.scope-group ul {
  padding: 0;
  margin: 0;
  list-style: none;
  display: grid;
  gap: 6px;
}
.scope-group li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  line-height: 1.65;
}
.scope-group li::before {
  content: "";
  flex-shrink: 0;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--pen);
  transform: translateY(-2px);
}
.scope-note {
  border-top: 1px solid var(--rule);
  margin: 10px 0 0;
  padding-top: 8px;
  color: var(--ink-3);
}

.review-queue ul {
  padding: 0;
  margin: 0;
  list-style: none;
}
.review-queue li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-block: 4px;
}
.review-queue li + li {
  border-top: 1px solid var(--rule);
}
.review-queue a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 38px;
  color: var(--pen);
  font-weight: 600;
}

.refresh-tasks {
  width: 38px;
  height: 38px;
  min-width: 38px;
  min-height: 38px;
  padding: 0;
  flex-shrink: 0;
}
.task-collection.is-empty-host {
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}
.task-collection > .empty {
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  border-radius: var(--r-panel);
  padding: var(--sp-6) var(--sp-5);
  margin-top: 0;
  text-align: center;
}
.task-collection > .empty h2,
.task-collection > .empty h3 {
  font-size: var(--fs-16);
  margin: 0 0 6px;
  color: var(--ink);
}
.task-collection > .empty p {
  margin: 0 0 12px;
  color: var(--ink-2);
  font-size: var(--fs-14);
}
.load-more-btn {
  margin-top: var(--sp-4);
  width: 100%;
}

.task-type-guide {
  margin-top: var(--sp-5);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  box-shadow: var(--shadow-card);
  color: var(--ink-2);
  font-size: var(--fs-14);
  overflow: hidden;
}
.task-type-guide summary {
  min-height: 46px;
  padding: 0 var(--sp-4);
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  color: var(--ink);
  cursor: pointer;
}
.task-type-guide summary:hover {
  background: var(--sheet-2);
}
.task-type-guide dl,
.task-type-guide > p {
  padding: 0 var(--sp-4);
}
.task-type-guide dl {
  margin-block: var(--sp-4);
  display: grid;
  gap: var(--sp-3);
}
.task-type-guide dt {
  color: var(--ink);
  font-weight: 700;
}
.task-type-guide dd {
  margin: 4px 0 0;
  line-height: 1.75;
  max-width: 75ch;
}
.task-type-guide a {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  margin-left: 6px;
  font-weight: 600;
}

@media (max-width: 980px) {
  .task-list.is-matrix {
    grid-template-columns: minmax(0, 1fr);
  }
  .layout-seg {
    display: none;
  }
  .overview-counts {
    grid-template-columns: minmax(0, 1fr);
  }
  .task-arrow span {
    display: none;
  }
  .task-arrow {
    min-width: 40px;
    padding: 0 10px;
  }
}

@media (max-width: 760px) {
  .task-collection {
    padding: var(--sp-4);
  }
  .collection-toolbar {
    align-items: stretch;
    flex-direction: column;
  }
  .task-search-box {
    max-width: none;
    width: 100%;
  }
  .form-grid,
  .rubric-editor,
  .scope-groups {
    grid-template-columns: minmax(0, 1fr);
  }
  .scope-group + .scope-group {
    border-left: 0;
    padding-left: 0;
    border-top: 1px solid var(--rule);
    padding-top: var(--sp-3);
  }
}

@media (max-width: 640px) {
  .student-task-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 12px;
  }
  .task-card {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px;
    padding: 14px 0;
  }
  .task-card .task-icon {
    display: none;
  }
  .filter-result {
    display: none;
  }
}
</style>
