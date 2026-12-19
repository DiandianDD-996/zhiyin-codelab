<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { api, useSession } from "../api";
import { createCourseworkApi } from "../lib/coursework-api";
import CourseworkWriteRecovery from "../components/CourseworkWriteRecovery.vue";
import { useRouter } from "vue-router";
import CourseTaskOptions from "../components/CourseTaskOptions.vue";
import CourseTaskBrief from "../components/CourseTaskBrief.vue";
import { courseDeadline, courseTime } from "../coursework-time";
import { Calendar, ChevronRight, Columns3, List, Plus, Save, X } from "lucide-vue-next";
import StudioSearch from "../components/StudioSearch.vue";
import WorkspaceSkeleton from "../components/WorkspaceSkeleton.vue";
import { useFlipMorph } from "../glass/motion";
import type {
  CourseAssignmentSummary,
  CourseClassItem,
  CourseLegacyTaskSummary,
} from "../lib/types/coursework";

const session = useSession();
const router = useRouter();
const teacher = computed(() => session.user?.role === "teacher");
const writes = createCourseworkApi(`${session.user?.id}/assignments`);
const { request: apiV2, uncertain, checking, checked } = writes;
let alive = true;
onUnmounted(() => {
  alive = false;
  writes.dispose();
});

async function reconcileWrite() {
  try {
    await writes.reconcile(load);
  } catch (e) {
    if (alive) error.value = (e as Error).message;
  }
}
function resumeWrites() {
  writes.resume();
  error.value = "";
}

const assignments = ref<CourseAssignmentSummary[]>([]);
const legacy = ref<CourseLegacyTaskSummary[]>([]);
const classes = ref<CourseClassItem[]>([]);
const error = ref("");
const loading = ref(true);
const busy = ref(false);
const show = ref(false);
const enabled = ref(true);
const preview = ref(false);
const createStatus = ref("published");

const search = ref("");
const statusFilter = ref("all");
const classFilter = ref("");
const boardView = ref<"ledger" | "kanban">("ledger");
const morphContainer = ref<HTMLElement | null>(null);
const { runMorph } = useFlipMorph(morphContainer);

function setBoardView(mode: "ledger" | "kanban") {
  if (boardView.value === mode) return;
  void runMorph(() => {
    boardView.value = mode;
  });
}

function setStatusFilter(val: string) {
  if (statusFilter.value === val) return;
  void runMorph(() => {
    statusFilter.value = val;
  });
}

const statusCounts = computed(() => ({
  all: assignments.value.length,
  published: assignments.value.filter((a) => a.status === "published").length,
  draft: assignments.value.filter((a) => a.status === "draft").length,
}));

const visibleAssignments = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  return assignments.value.filter(
    (a) =>
      (statusFilter.value === "all" || a.status === statusFilter.value) &&
      (!classFilter.value || a.class_id === classFilter.value) &&
      (!query || `${a.title} ${a.class_name}`.toLocaleLowerCase().includes(query)),
  );
});

const kanbanLanes = computed(() => {
  const items = visibleAssignments.value;
  if (teacher.value) {
    return [
      {
        id: "prep",
        title: "草稿与待提交",
        tone: "mute",
        items: items.filter((a) => a.status === "draft" || a.progress.submitted === 0),
      },
      {
        id: "grading",
        title: "收集中 · 待评阅",
        tone: "info",
        items: items.filter(
          (a) =>
            a.status !== "draft" &&
            a.progress.submitted > 0 &&
            (a.progress.reviewed < a.progress.submitted ||
              a.progress.submitted < a.progress.expected),
        ),
      },
      {
        id: "done",
        title: "评阅闭环完成",
        tone: "pass",
        items: items.filter(
          (a) =>
            a.status !== "draft" &&
            a.progress.expected > 0 &&
            a.progress.submitted >= a.progress.expected &&
            a.progress.reviewed >= a.progress.submitted,
        ),
      },
    ];
  }
  return [
    {
      id: "todo",
      title: "待我提交",
      tone: "wait",
      items: items.filter((a) => a.progress.submitted < a.progress.expected),
    },
    {
      id: "submitted",
      title: "已提交 · 待反馈",
      tone: "info",
      items: items.filter(
        (a) =>
          a.progress.expected > 0 &&
          a.progress.submitted >= a.progress.expected &&
          a.progress.reviewed < a.progress.submitted,
      ),
    },
    {
      id: "reviewed",
      title: "已收到教师评价",
      tone: "pass",
      items: items.filter(
        (a) => a.progress.submitted > 0 && a.progress.reviewed >= a.progress.submitted,
      ),
    },
  ];
});

function clearFilters() {
  void runMorph(() => {
    search.value = "";
    statusFilter.value = "all";
    classFilter.value = "";
  });
}

function completionPct(a: CourseAssignmentSummary) {
  if (!a.progress.expected) return 0;
  return Math.min(100, Math.round((a.progress.submitted / a.progress.expected) * 100));
}

const form = ref({
  classId: "",
  title: "",
  subjectMode: "individual",
  taskTitle: "",
  description: "",
  requirements: "",
  dueAt: "",
  allowCode: !session.teacherTrial,
  allowedSources: session.teacherTrial
    ? ["snippet", "files", "zip"]
    : ["snippet", "files", "zip", "gitee", "github"],
  requiredPaths: [] as string[],
  scope: [] as string[],
  starter: "",
});

const taskInput = computed(() => ({
  title: form.value.taskTitle || form.value.title,
  description: form.value.description,
  requirements: form.value.requirements
    .split("\n")
    .filter((x) => x.trim())
    .map((title, i) => ({ id: `R${i + 1}`, title })),
  dueAt: courseDeadline(form.value.dueAt),
  allowCode: form.value.allowCode,
  allowedSources: form.value.allowedSources,
  requiredPaths: form.value.requiredPaths,
  scope: form.value.scope,
  starter: form.value.starter,
}));

async function load() {
  loading.value = true;
  error.value = "";
  try {
    enabled.value = (await apiV2("/coursework/status")).enabled;
    if (!enabled.value) return false;
    const [list, cls] = await Promise.all([apiV2("/assignments"), api("/classes")]);
    if (!alive) return false;
    assignments.value = list.items;
    legacy.value = list.legacy;
    classes.value = cls.items ?? cls;
    form.value.classId ||= classes.value[0]?.id ?? "";
    return true;
  } catch (e) {
    if (alive) error.value = (e as Error).message;
    return false;
  } finally {
    loading.value = false;
  }
}

async function create() {
  if (busy.value || uncertain.value) return;
  busy.value = true;
  error.value = "";
  try {
    const f = form.value;
    const result = await apiV2("/assignments", {
      method: "POST",
      body: JSON.stringify({
        classId: f.classId,
        title: f.title,
        subjectMode: f.subjectMode,
        status: createStatus.value,
        tasks: [taskInput.value],
      }),
    });
    if (alive) await router.push(`/assignments/${result.id}`);
  } catch (e) {
    if (alive) error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="course-page assignments-page" aria-label="课程作业">
    <header class="course-heading evidence-heading">
      <div>
        <h1>课程作业</h1>
        <p>{{ teacher ? "布置多阶段子任务，在台账或看板中核对提交快照，签发本次评价。" : "固定代码快照提交本次作业，在对应版本中阅读行级反馈。" }}</p>
      </div>
      <button
        v-if="teacher && enabled"
        type="button"
        class="nb-btn"
        :class="show ? '' : 'primary'"
        :aria-expanded="show"
        aria-controls="assignment-create"
        @click="show = !show"
      >
        <X v-if="show" :size="15" aria-hidden="true" />
        <Plus v-else :size="15" aria-hidden="true" />
        {{ show ? "收起创建" : "创建作业" }}
      </button>
    </header>

    <p v-if="error" role="alert" class="error">
      {{ error }} <button type="button" @click="load">重新读取</button>
    </p>
    <CourseworkWriteRecovery
      v-if="uncertain"
      :busy="busy"
      :checking="checking"
      :checked="checked"
      @check="reconcileWrite"
      @resume="resumeWrites"
    />
    <WorkspaceSkeleton v-if="loading" variant="list" :rows="3" label="正在读取作业…" />
    <p v-else-if="!enabled" class="assignment-unavailable">
      课程作业模块暂未启用，<RouterLink to="/tasks">前往实训任务</RouterLink>。
    </p>

    <form
      v-if="show"
      id="assignment-create"
      class="course-panel course-form assignment-create"
      :aria-busy="busy"
      @submit.prevent="create"
    >
      <div class="create-form-head">
        <h2>创建练习或大作业</h2>
        <button type="button" class="nb-btn quiet sm" @click="show = false">
          <X :size="14" aria-hidden="true" />收起
        </button>
      </div>
      <fieldset class="assignment-fields">
        <legend>作业信息</legend>
        <label>
          班级
          <select v-model="form.classId" required>
            <option v-for="c in classes" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <label>
          作业名称
          <input v-model="form.title" required maxlength="160" />
        </label>
        <label>
          提交方式
          <select v-model="form.subjectMode" aria-label="提交方式">
            <option value="individual">个人</option>
            <option value="team">团队（成员确认加入，指定提交人）</option>
          </select>
        </label>
        <label>
          截止时间（北京时间）
          <input v-model="form.dueAt" type="datetime-local" />
        </label>
      </fieldset>

      <fieldset class="assignment-fields">
        <legend>首个子任务</legend>
        <label class="assignment-wide">
          首个子任务名称
          <input v-model="form.taskTitle" placeholder="留空则与作业同名" />
        </label>
        <label>
          目标与说明
          <textarea v-model="form.description" required rows="3" />
        </label>
        <label>
          评价标准（每行一条）
          <textarea v-model="form.requirements" required rows="3" />
        </label>
      </fieldset>

      <CourseTaskOptions v-model="form" :local-only="session.teacherTrial" />
      <label v-if="!session.teacherTrial" class="course-check">
        <input v-model="form.allowCode" type="checkbox" />允许学生主动请求辅助代码
      </label>
      <p class="muted">默认正式代码仅提交主体和任课教师可读。提交不会自动调用模型。</p>

      <div class="assignment-create-actions">
        <button type="button" :aria-expanded="preview" @click="preview = !preview">
          预览学生视图
        </button>
        <button type="submit" :disabled="busy || uncertain" @click="createStatus = 'draft'">
          <Save :size="15" aria-hidden="true" />保存草稿
        </button>
        <button
          type="submit"
          class="primary"
          :disabled="busy || uncertain"
          @click="createStatus = 'published'"
        >
          <Plus :size="15" aria-hidden="true" />{{ busy ? "正在创建…" : "创建并发布" }}
        </button>
      </div>

      <aside v-if="preview" class="assignment-preview" aria-label="学生视图预览">
        <p class="course-notice">学生视图预览 · 尚未发布，学生不能访问。</p>
        <CourseTaskBrief :task="taskInput" :local-only="session.teacherTrial" heading />
      </aside>
    </form>

    <section ref="morphContainer" v-if="!loading && enabled" class="assignment-collection" aria-label="作业列表">
      <div v-if="assignments.length" class="filters">
        <div class="search-grow">
          <StudioSearch v-model="search" label="搜索作业或班级" />
        </div>
        <label class="class-select-wrap">
          <span class="sr-only">筛选班级</span>
          <select v-model="classFilter" aria-label="筛选班级">
            <option value="">全部班级</option>
            <option v-for="c in classes" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <div v-if="teacher" v-sliding-pill class="nb-seg" role="group" aria-label="作业状态">
          <button
            v-for="[value, label] in [
              ['all', '全部'],
              ['published', '已发布'],
              ['draft', '草稿'],
            ]"
            :key="value"
            type="button"
            class="nb-seg-btn"
            :aria-pressed="statusFilter === value"
            @click="setStatusFilter(value)"
          >
            {{ label }}<span class="n">{{ statusCounts[value as "all" | "published" | "draft"] }}</span>
          </button>
        </div>

        <!-- 视图模式切换器（支持 FLIP 物理飞行重排） -->
        <div v-sliding-pill class="nb-seg view-switch" role="group" aria-label="看板视图模式">
          <button
            type="button"
            class="nb-seg-btn"
            :aria-pressed="boardView === 'ledger'"
            title="紧凑台账列表"
            @click="setBoardView('ledger')"
          >
            <List :size="14" aria-hidden="true" />台账
          </button>
          <button
            type="button"
            class="nb-seg-btn"
            :aria-pressed="boardView === 'kanban'"
            title="三阶段流转看板"
            @click="setBoardView('kanban')"
          >
            <Columns3 :size="14" aria-hidden="true" />看板
          </button>
        </div>

        <span class="loaded-count">共 {{ visibleAssignments.length }} / {{ assignments.length }} 项</span>
      </div>

      <div v-if="!assignments.length && !error" class="empty-box">
        <p>
          {{
            teacher
              ? "当前还没有课程作业，点击右上角「创建作业」开始布置。"
              : "暂时没有已发布的课程作业。"
          }}
        </p>
      </div>

      <div
        v-else-if="assignments.length && !visibleAssignments.length"
        class="empty-box"
        role="status"
      >
        <p>没有匹配的作业。</p>
        <button type="button" @click="clearFilters">清除筛选</button>
      </div>

      <!-- 模式 A：精密紧凑台账列表 -->
      <ul v-else-if="boardView === 'ledger'" class="assign-rows">
        <li v-for="a in visibleAssignments" :key="a.id" :data-flip-id="a.id">
          <RouterLink :to="`/assignments/${a.id}`" class="assign-link">
            <div class="assign-main">
              <div class="ctx">
                <span class="ctx-class">{{ a.class_name }}</span>
                <span class="ctx-mode">{{ a.subject_mode === "team" ? "团队作业" : "个人作业" }}</span>
              </div>
              <h2>{{ a.title }}</h2>
              <span v-if="a.pendingDueAt" class="due">
                <Calendar :size="14" aria-hidden="true" />
                <span>最早截止 {{ courseTime(a.pendingDueAt) }}<span class="due-tz">（北京时间）</span></span>
              </span>
              <span v-else class="muted-sub">
                {{
                  a.progress.submitted < a.progress.expected
                    ? "未设置截止时间"
                    : a.progress.expected
                      ? "全部任务成果已提交"
                      : "等待成员确认"
                }}
              </span>
            </div>

            <div class="progress">
              <div class="prog-top">
                <span v-if="teacher">
                  已交 <b>{{ a.progress.submitted }} / {{ a.progress.expected }}</b> · 已评
                  <b>{{ a.progress.reviewed }}</b>
                </span>
                <span v-else>
                  我的进度：<b>{{ a.progress.submitted }} / {{ a.progress.expected }}</b> 份任务成果已交
                  <template v-if="a.progress.reviewed"> · 已评 <b>{{ a.progress.reviewed }}</b></template>
                </span>
                <span v-if="a.progress.expected > 0" class="pct mono">{{ completionPct(a) }}%</span>
              </div>
              <div v-if="a.progress.expected > 0" class="bar" :title="`绿色：已发布评价 ${a.progress.reviewed} 份 · 蓝色：已提交待评 ${Math.max(0, a.progress.submitted - a.progress.reviewed)} 份`" aria-hidden="true">
                <i
                  v-if="a.progress.reviewed > 0"
                  class="done fx-bar-grow"
                  :style="{ flex: a.progress.reviewed }"
                />
                <i
                  v-if="Math.max(0, a.progress.submitted - a.progress.reviewed) > 0"
                  class="sub fx-bar-grow"
                  :style="{ flex: Math.max(0, a.progress.submitted - a.progress.reviewed) }"
                />
                <i
                  v-if="Math.max(0, a.progress.expected - a.progress.submitted) > 0"
                  :style="{ flex: Math.max(0, a.progress.expected - a.progress.submitted) }"
                />
              </div>
              <div v-if="a.progress.expected > 0" class="bar-legend" aria-hidden="true">
                <span><i class="dot done" />已评 {{ a.progress.reviewed }}</span>
                <span><i class="dot sub" />待评 {{ Math.max(0, a.progress.submitted - a.progress.reviewed) }}</span>
              </div>
            </div>

            <div class="meta">
              <span class="nb-tag" :class="a.status === 'draft' ? 'wait' : 'pass'">
                {{ a.status === "draft" ? "草稿" : "已发布" }}
              </span>
              <span>{{ a.task_count }} 个子任务</span>
            </div>

            <span class="go" aria-hidden="true">
              <ChevronRight :size="16" />
            </span>
          </RouterLink>
        </li>
      </ul>

      <!-- 模式 B：三阶段流转看板（Stage Kanban Board） -->
      <div v-else class="kanban-board">
        <section v-for="lane in kanbanLanes" :key="lane.id" class="kanban-lane">
          <header class="lane-head">
            <span class="nb-tag" :class="lane.tone">{{ lane.title }}</span>
            <span class="lane-count mono">{{ lane.items.length }}</span>
          </header>

          <div v-if="!lane.items.length" class="lane-empty">当前阶段暂无作业</div>

          <ul v-else class="lane-cards">
            <li v-for="a in lane.items" :key="a.id" :data-flip-id="a.id" class="kanban-card">
              <RouterLink :to="`/assignments/${a.id}`" class="kanban-card-link">
                <div class="k-top">
                  <span class="k-class">{{ a.class_name }}</span>
                  <span class="nb-tag" :class="a.status === 'draft' ? 'wait' : 'mute'">
                    {{ a.status === "draft" ? "草稿" : `${a.task_count} 任务` }}
                  </span>
                </div>
                <h2>{{ a.title }}</h2>
                <p class="k-due">
                  <template v-if="a.pendingDueAt">
                    <Calendar :size="13" aria-hidden="true" />{{ courseTime(a.pendingDueAt) }}
                  </template>
                  <template v-else>
                    {{ a.subject_mode === "team" ? "团队协作模式" : "个人独立提交" }}
                  </template>
                </p>
                <div class="k-prog">
                  <div class="k-prog-meta">
                    <span>提交 <b class="mono">{{ a.progress.submitted }}/{{ a.progress.expected }}</b></span>
                    <span>已评 <b class="mono">{{ a.progress.reviewed }}</b></span>
                  </div>
                  <div v-if="a.progress.expected > 0" class="bar" aria-hidden="true">
                    <i
                      v-if="a.progress.reviewed > 0"
                      class="done fx-bar-grow"
                      :style="{ flex: a.progress.reviewed }"
                    />
                    <i
                      v-if="Math.max(0, a.progress.submitted - a.progress.reviewed) > 0"
                      class="sub fx-bar-grow"
                      :style="{ flex: Math.max(0, a.progress.submitted - a.progress.reviewed) }"
                    />
                    <i
                      v-if="Math.max(0, a.progress.expected - a.progress.submitted) > 0"
                      :style="{ flex: Math.max(0, a.progress.expected - a.progress.submitted) }"
                    />
                  </div>
                </div>
              </RouterLink>
            </li>
          </ul>
        </section>
      </div>
    </section>

    <details v-if="legacy.length" class="assignment-legacy">
      <summary>历史项目任务（{{ legacy.length }}）</summary>
      <div class="legacy-body">
        <p class="muted">来自实训任务的项目记录，保留原提交、评价与共享范围。</p>
        <div class="course-list">
          <RouterLink
            v-for="a in legacy"
            :key="a.id"
            class="course-row"
            :to="`/tasks/${a.id}`"
          >
            <span>{{ a.class_name }} / {{ a.title }}</span>
            <ChevronRight :size="15" aria-hidden="true" />
          </RouterLink>
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
.create-form-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.create-form-head h2 {
  margin: 0;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: var(--sp-4);
}
.search-grow {
  flex: 0 1 260px;
  width: 260px;
  min-width: 190px;
}
.search-grow :deep(.studio-search) {
  width: 100%;
  box-shadow: var(--shadow-ctl);
}
.class-select-wrap {
  flex: none;
  width: 168px;
}
.class-select-wrap select {
  width: 100%;
  height: 38px;
  min-height: 38px;
  padding: 0 28px 0 11px;
  font-weight: 500;
}
.view-switch .nb-seg-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.loaded-count {
  margin-left: auto;
  font-size: var(--fs-13);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}

.empty-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--sp-3);
  padding: var(--sp-5);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  box-shadow: var(--shadow-card);
  color: var(--ink-2);
}

/* 模式 A：台账列表 */
.assign-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}
.assign-rows li + li {
  border-top: 1px solid var(--rule);
}
.assign-link {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 240px 116px 20px;
  gap: var(--sp-4);
  align-items: center;
  padding: 16px var(--sp-5);
  color: var(--ink);
  text-decoration: none;
  transition: background-color var(--t-fast) var(--ease);
}
.assign-link:hover {
  background: var(--sheet-2);
  color: var(--ink);
}
.assign-link:hover .go {
  color: var(--pen);
  transform: translateX(3px);
}
.assign-main {
  min-width: 0;
}
.assign-main .ctx {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.ctx-class {
  font-weight: 600;
  color: var(--ink-2);
}
.ctx-mode {
  white-space: nowrap;
  flex: none;
}
.assign-main h2 {
  font-size: var(--fs-16);
  font-weight: 700;
  margin: 4px 0 5px;
  line-height: 1.35;
}
.assign-main .due {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-size: var(--fs-13);
  color: var(--amber);
}
.due-tz {
  white-space: nowrap;
}
.assign-main .muted-sub {
  font-size: var(--fs-13);
  color: var(--ink-3);
}

.progress {
  font-size: var(--fs-13);
  color: var(--ink-2);
}
.prog-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.pct {
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.progress b {
  font-family: var(--font-mono);
  color: var(--ink);
  font-weight: 600;
}
.bar {
  height: 7px;
  border-radius: 999px;
  background: var(--sheet-2);
  margin-top: 7px;
  display: flex;
  overflow: hidden;
  gap: 1.5px;
}
.bar i {
  display: block;
}
.bar .done {
  background: var(--green);
}
.bar .sub {
  background: var(--pen);
  opacity: 0.72;
}
.bar-legend {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 5px;
  font-size: 12px;
  color: var(--ink-3);
}
.bar-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.bar-legend .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}
.bar-legend .dot.done {
  background: var(--green);
}
.bar-legend .dot.sub {
  background: var(--pen);
  opacity: 0.72;
}

.assign-link .meta {
  display: grid;
  gap: 5px;
  justify-items: start;
  font-size: var(--fs-13);
  color: var(--ink-3);
}
.assign-link .go {
  color: var(--ink-3);
  display: grid;
  place-items: center;
  transition: transform 200ms var(--ease-spring), color var(--t-fast) var(--ease);
}

/* 模式 B：三阶段流转看板（无外框等高浅凹槽泳道） */
.kanban-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-4);
  align-items: stretch;
}
.kanban-lane {
  border: 0;
  border-radius: var(--r-panel);
  background: var(--sheet-2);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 6px;
  border-bottom: 1px solid var(--rule);
}
.lane-count {
  font-size: var(--fs-13);
  font-weight: 700;
  color: var(--ink-3);
}
.lane-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: var(--fs-13);
  color: var(--ink-3);
}
.lane-cards {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}
.kanban-card {
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  box-shadow: var(--shadow-card);
  transition: border-color 200ms var(--ease), box-shadow 220ms var(--ease);
}
.kanban-card:hover {
  border-color: color-mix(in srgb, var(--pen) 42%, var(--rule-strong));
  box-shadow: var(--shadow-card-hover);
}
.kanban-card-link {
  display: grid;
  gap: 8px;
  padding: 14px 16px;
  color: var(--ink);
  text-decoration: none;
}
.k-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.k-class {
  font-size: var(--fs-12);
  font-weight: 600;
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kanban-card-link h2 {
  font-size: 15px;
  font-weight: 700;
  margin: 0;
  line-height: 1.4;
  color: var(--ink);
}
.k-due {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-12);
  color: var(--ink-2);
}
.k-prog {
  padding-top: 8px;
  border-top: 1px dashed var(--rule);
}
.k-prog-meta {
  display: flex;
  justify-content: space-between;
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.k-prog-meta b {
  color: var(--ink);
}

.assignment-legacy {
  margin-top: var(--sp-6);
  padding: 0 var(--sp-4);
}
.legacy-body {
  padding-bottom: var(--sp-4);
}

@media (max-width: 980px) {
  .kanban-board {
    grid-template-columns: minmax(0, 1fr);
  }
  .assign-link {
    grid-template-columns: minmax(0, 1fr) auto 20px;
    gap: var(--sp-3);
  }
  .progress {
    grid-column: 1 / -1;
  }
}
@media (max-width: 640px) {
  .search-grow,
  .class-select-wrap {
    max-width: none;
    width: 100%;
    flex-basis: 100%;
  }
  .class-select-wrap select {
    height: 44px;
    min-height: 44px;
    font-size: 16px;
  }
  .loaded-count {
    margin-left: 0;
  }
  .assign-link {
    grid-template-columns: minmax(0, 1fr) 20px;
    padding: 14px var(--sp-4);
  }
  .assign-link .meta {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .assign-link .go {
    grid-column: 2;
    grid-row: 1;
  }
}
</style>
