<script setup lang="ts">
import { computed, ref } from "vue";
import { Download, Search } from "lucide-vue-next";

export interface QueueStudentItem {
  subjectId: string | null;
  subjectName: string;
  email: string | null;
  queueState: "unsubmitted" | "pending_review" | "draft" | "published";
  versionCount: number;
  latestSubmission: {
    id: string;
    sequence: number;
    acceptedAt: string;
    lateGrantId: string | null;
    fileCount: number;
    hasAiConsent: boolean;
  } | null;
  latestAnalysis: {
    id: string;
    status: string;
    summary: { met: number; partial: number; unmet: number; unknown: number; total: number } | null;
  } | null;
  latestEvaluation: {
    id: string;
    status: string;
    outcome: string;
    score: number | null;
    maxScore: number | null;
    publishedAt: string | null;
    inlineCommentCount: number;
  } | null;
}

const props = defineProps<{
  taskId: string;
  items: QueueStudentItem[];
}>();

const emit = defineEmits<{
  pick: [submissionId: string];
}>();

const search = ref("");
const filter = ref<"all" | "pending" | "published" | "unsubmitted" | "needs_revision">("all");

const counts = computed(() => ({
  all: props.items.length,
  pending: props.items.filter((i) => i.queueState === "pending_review" || i.queueState === "draft").length,
  published: props.items.filter((i) => i.queueState === "published").length,
  needs_revision: props.items.filter((i) => i.latestEvaluation?.outcome === "needs_revision").length,
  unsubmitted: props.items.filter((i) => i.queueState === "unsubmitted").length,
}));

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return props.items.filter((item) => {
    if (q && !`${item.subjectName} ${item.email ?? ""}`.toLowerCase().includes(q)) return false;
    if (filter.value === "pending") return item.queueState === "pending_review" || item.queueState === "draft";
    if (filter.value === "published") return item.queueState === "published";
    if (filter.value === "unsubmitted") return item.queueState === "unsubmitted";
    if (filter.value === "needs_revision") return item.latestEvaluation?.outcome === "needs_revision";
    return true;
  });
});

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
    : "—";

const filterOptions = [
  ["all", "全部"],
  ["pending", "待复核"],
  ["published", "已发布"],
  ["needs_revision", "需修改"],
  ["unsubmitted", "未交"],
] as const;

const outcomeMap: Record<string, string> = {
  achieved: "符合",
  needs_revision: "需修改",
  pending: "待定",
};
</script>

<template>
  <section class="gradebook-wrap" aria-label="全班成绩表">
    <header class="gb-toolbar">
      <label class="nb-field gb-search">
        <Search :size="15" aria-hidden="true" />
        <input v-model="search" type="search" class="nb-bare-input" placeholder="搜索姓名或邮箱" aria-label="搜索学生" />
      </label>
      <div class="nb-seg" role="group" aria-label="状态筛选">
        <button
          v-for="[val, lbl] in filterOptions"
          :key="val"
          type="button"
          :aria-pressed="filter === val"
          @click="filter = val"
        >
          {{ lbl }}<span class="n">{{ counts[val] }}</span>
        </button>
      </div>
      <a :href="`/api/v2/course-tasks/${taskId}/export`" class="nb-btn primary gb-export">
        <Download :size="15" aria-hidden="true" />导出 CSV
      </a>
    </header>

    <div class="nb-panel gb-table-scroll">
      <table class="gb-table">
        <thead>
          <tr>
            <th>学生 / 团队</th>
            <th>版本</th>
            <th>固定时间</th>
            <th>AI 候选</th>
            <th>状态</th>
            <th class="num">结论</th>
            <th class="num">分数</th>
            <th class="num">批注</th>
            <th class="num">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in filtered" :key="item.subjectId ?? item.subjectName">
            <td>
              <strong>{{ item.subjectName }}</strong>
              <small v-if="item.email" class="gb-email mono">{{ item.email }}</small>
            </td>
            <td class="mono">
              <template v-if="item.latestSubmission">
                V{{ item.latestSubmission.sequence }}
                <span v-if="item.latestSubmission.lateGrantId" class="nb-tag wait">补交</span>
              </template>
              <span v-else class="muted">—</span>
            </td>
            <td class="mono muted">{{ fmtTime(item.latestSubmission?.acceptedAt) }}</td>
            <td>
              <span v-if="item.latestAnalysis?.summary" class="mono">
                {{ item.latestAnalysis.summary.met }}/{{ item.latestAnalysis.summary.total }} 符合
              </span>
              <span v-else-if="item.latestAnalysis?.status === 'running'" class="muted">生成中</span>
              <span v-else-if="item.latestAnalysis?.status === 'queued'" class="muted">排队中</span>
              <span v-else class="muted">—</span>
            </td>
            <td>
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
                    draft: "草稿",
                    pending_review: "待复核",
                    unsubmitted: "未提交",
                  })[item.queueState]
                }}
              </span>
            </td>
            <td class="num">
              <span
                v-if="item.latestEvaluation"
                class="nb-tag"
                :class="item.latestEvaluation.outcome === 'achieved' ? 'pass' : item.latestEvaluation.outcome === 'needs_revision' ? 'fix' : 'wait'"
              >
                {{ outcomeMap[item.latestEvaluation.outcome] ?? item.latestEvaluation.outcome }}
              </span>
              <span v-else class="muted">—</span>
            </td>
            <td class="num mono">
              <template v-if="item.latestEvaluation?.score !== null && item.latestEvaluation?.score !== undefined">
                <strong>{{ item.latestEvaluation.score }}</strong>
                <span v-if="item.latestEvaluation.maxScore" class="muted"> / {{ item.latestEvaluation.maxScore }}</span>
              </template>
              <span v-else class="muted">—</span>
            </td>
            <td class="num mono">{{ item.latestEvaluation?.inlineCommentCount ?? 0 }}</td>
            <td class="num">
              <button
                v-if="item.latestSubmission"
                type="button"
                class="nb-btn sm"
                @click="emit('pick', item.latestSubmission.id)"
              >
                打开记录
              </button>
              <span v-else class="muted">—</span>
            </td>
          </tr>
          <tr v-if="!filtered.length">
            <td colspan="9" class="gb-empty">当前筛选条件下暂无学生记录。</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.gradebook-wrap {
  display: grid;
  gap: var(--sp-4);
  min-width: 0;
}
.gb-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
}
.gb-search {
  flex: 1 1 220px;
  max-width: 300px;
}
.gb-export {
  margin-left: auto;
}
.gb-table-scroll {
  overflow-x: auto;
}
.gb-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-14);
  min-width: 720px;
}
.gb-table th {
  text-align: left;
  padding: 9px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  background: var(--sheet-2);
  color: var(--ink-3);
  font-weight: 600;
  font-size: var(--fs-12);
  white-space: nowrap;
}
.gb-table td {
  padding: 10px var(--sp-4);
  border-bottom: 1px solid var(--rule);
  vertical-align: middle;
}
.gb-table tr:last-child td {
  border-bottom: 0;
}
.gb-table th.num,
.gb-table td.num {
  text-align: right;
}
.gb-email {
  display: block;
  color: var(--ink-3);
  font-size: var(--fs-12);
}
.gb-empty {
  text-align: center;
  padding: 28px;
  color: var(--ink-3);
}
</style>
