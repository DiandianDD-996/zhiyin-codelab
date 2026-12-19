<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useSession } from "../api";
import { createCourseworkApi } from '../lib/coursework-api';
import CourseworkWriteRecovery from '../components/CourseworkWriteRecovery.vue';
import CourseReport from "../components/CourseReport.vue";
import SourceEvidenceReader from "../components/SourceEvidenceReader.vue";
import CodeDiffViewer from "../components/code/CodeDiffViewer.vue";
import AgentTraceTimeline from "../components/AgentTraceTimeline.vue";
import WorkspaceSkeleton from "../components/WorkspaceSkeleton.vue";
import { useVisibilityPolling } from "../composables/useVisibilityPolling";
import type { SourceCitation } from "../lib/source-evidence";
import type {
  CourseContributionResponse,
  CourseDiffResponse,
  CourseModelRecipient,
  CourseSubmissionDetailResponse,
  CourseSubmissionListItem,
  CourseTaskDetailResponse,
} from "../lib/types/coursework";
const id = String(useRoute().params.id),
  session = useSession(),
  teacher = computed(() => session.user?.role === "teacher");
const writes = createCourseworkApi(`${session.user?.id}/course-submissions/${id}`);
const { request: apiV2, uncertain, checking, checked } = writes;
async function reconcileWrite() {
  error.value = '';
  try { await writes.reconcile(load); } catch (e) { if (alive) error.value = (e as Error).message; }
}
function resumeWrites() { writes.resume(); error.value = ''; }
const data = ref<CourseSubmissionDetailResponse | null>(null),
  error = ref(""),
  busy = ref(false),
  diff = ref<CourseDiffResponse | null>(null),
  base = ref(""),
  versions = ref<CourseSubmissionListItem[]>([]),
  recipient = ref<CourseModelRecipient | null>(null),
  confirmed = ref(false),
  contribution = ref<CourseContributionResponse | null>(null),
  statement = ref(""),
  message = ref("");
const sourceReader = ref<InstanceType<typeof SourceEvidenceReader>>();
watch(
  () => recipient.value?.hash,
  () => {
    confirmed.value = false;
  },
  { flush: "sync" },
);
const loadEvidence = (
  citation: SourceCitation,
  _full: boolean,
  signal: AbortSignal,
) =>
  apiV2(
    `/course-submissions/${id}/source?path=${encodeURIComponent(citation.path)}`,
    { signal },
  );
const evaluation = ref({
  feedback: "",
  outcome: "pending",
  analysisId: null as string | null,
});
let alive = true;
const fmt = (v: string) =>
  new Date(v).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
  });
const statuses: Record<string, string> = {
  queued: "等待分析",
  running: "分析中",
  succeeded: "分析完成",
  failed: "分析失败",
  cancelled: "已取消",
};
const outcomeLabels: Record<string, string> = {
  achieved: "已达成",
  needs_revision: "需要修改",
  pending: "待确认",
};
const criterionStatusLabels: Record<string, string> = {
  achieved: "已达成",
  partial: "部分达成",
  needs_revision: "需修改",
  pending: "待确认",
};
function formatLineRange(start: number, end?: number): string {
  return !end || end === start ? `${start}` : `${start}–${end}`;
}
const showAiSection = computed(
  () =>
    !session.teacherTrial &&
    (teacher.value ||
      !!recipient.value ||
      (data.value?.analyses?.length ?? 0) > 0 ||
      (data.value?.consents?.length ?? 0) > 0),
);
async function load() {
  const result = await apiV2(`/course-submissions/${id}`) as CourseSubmissionDetailResponse;
  if (!alive) return;
  data.value = result;
  const [task, model] = await Promise.all([
    apiV2(`/course-tasks/${result.submission.task_id}`) as Promise<CourseTaskDetailResponse>,
    teacher.value && !session.teacherTrial
      ? (apiV2("/course-model-recipient") as Promise<{ recipient: CourseModelRecipient | null }>)
      : Promise.resolve({ recipient: null }),
  ]);
  if (!alive) return;
  versions.value = task.submissions.filter(
    (s) => s.subject_id === result.submission.subject_id && s.id !== id,
  );
  recipient.value = teacher.value ? model.recipient : (task.teacherRecipient ?? null);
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
      if (uncertain.value) confirmed.value = false;
    }
  } finally {
    if (alive) busy.value = false;
  }
}
const polling = useVisibilityPolling(async () => {
  try {
    if (!busy.value) await load();
  } catch {
    /* Keep the last confirmed version on transient poll failure. */
  }
}, { intervalMs: 4000, mode: "after-settle" });
async function readSource(path: string, start?: number, end?: number) {
  if (start)
    await sourceReader.value?.openCitation({ path, start, end: end ?? start });
  else await sourceReader.value?.openFile(path);
}
async function consent() {
  if (!recipient.value) return;
  await act(async () => {
    await apiV2(`/course-submissions/${id}/model-consent`, {
      method: "POST",
      body: JSON.stringify({
        recipientHash: recipient.value!.hash,
        confirmed: confirmed.value,
      }),
    });
    message.value = "已保存本次快照、当前接收方的正式评阅授权。";
  });
}
async function analyze() {
  if (!recipient.value) return;
  await act(() =>
    apiV2(`/course-submissions/${id}/analyses`, {
      method: "POST",
      body: JSON.stringify({
        recipientHash: recipient.value!.hash,
        confirmed: confirmed.value,
      }),
    }),
  );
}
async function save() {
  await act(async () => {
    await apiV2(`/course-submissions/${id}/evaluations`, {
      method: "POST",
      body: JSON.stringify(evaluation.value),
    });
    message.value = "评价草稿已保存。确认发布后学生才可见。";
  });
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
      :identity="id"
      :version-label="`正式提交 V${data?.submission.sequence ?? ''} · 固定快照 ${data?.submission.snapshot_id ?? ''}`"
      :load-source="loadEvidence"
    >
      <p v-if="error" class="error" role="alert">
        {{ error }} <button @click="act(load)">重新读取</button>
      </p>
      <p v-if="message" class="course-notice" role="status">{{ message }}</p>
      <CourseworkWriteRecovery v-if="uncertain" :busy="busy" :checking="checking" :checked="checked" @check="reconcileWrite" @resume="resumeWrites" />
      <template v-if="data"
        ><RouterLink :to="`/course-tasks/${data.submission.task_id}`"
          >← {{ data.task.config.title }}</RouterLink
        >
        <header class="course-heading">
          <div>
            <h1>
              {{ data.submission.subject_name }} · V{{
                data.submission.sequence
              }}
            </h1>
            <div class="sub-meta-row">
              <span>{{ data.task.assignment.class_name }} · {{ data.task.assignment.title }}</span>
              <span class="nb-tag" :class="data.submission.late_grant_id ? 'wait' : 'pass'">
                {{ data.submission.late_grant_id ? "限时补交" : "按时提交" }}
              </span>
              <span class="muted">
                {{ data.submission.submitted_name }} 提交于 {{ fmt(data.submission.accepted_at) }}
              </span>
            </div>
          </div>
          <div v-if="teacher" class="course-head-actions">
            <RouterLink
              :to="{ path: `/course-tasks/${data.submission.task_id}/grade`, query: { submission: id } }"
              class="nb-btn primary"
            >
              在批改台打开
            </RouterLink>
          </div>
        </header>

        <!-- 第一视觉主角：教师评价与发布历史（含得分、分项标准与行内代码批注） -->
        <section class="course-panel">
          <h2>教师评价与发布历史</h2>
          <p v-if="!data.evaluations.length" class="muted">
            {{
              teacher
                ? "尚未保存评价，可直接人工填写或进入批改台复核。"
                : "教师尚未发布评价，请耐心等待批改结果。"
            }}
          </p>
          <article v-for="e in data.evaluations" :key="e.id" class="eval-record">
            <div class="eval-record-head">
              <h3>
                评价修订 {{ e.revision }}
                <span class="nb-tag" :class="e.status === 'published' ? 'pass' : 'wait'">
                  {{ e.status === "published" ? "已发布" : "草稿" }}
                </span>
                <span
                  class="nb-tag"
                  :class="e.outcome === 'achieved' ? 'pass' : e.outcome === 'needs_revision' ? 'fix' : 'mute'"
                >
                  {{ outcomeLabels[e.outcome] ?? e.outcome }}
                </span>
              </h3>
              <span v-if="e.score !== null && e.score !== undefined" class="eval-score-tag mono">
                {{ Number(e.score) }}<template v-if="e.max_score"> / {{ Number(e.max_score) }}</template> 分
              </span>
            </div>
            <p class="eval-feedback-text">{{ e.feedback }}</p>
            <div v-if="e.criterion_reviews?.length" class="eval-rubric-box">
              <h4>分项标准与复核意见</h4>
              <ul class="eval-rubric-list">
                <li
                  v-for="cr in e.criterion_reviews"
                  :key="cr.requirementId"
                  :class="`cr-${cr.status}`"
                >
                  <div class="cr-head-row">
                    <strong class="mono">{{ cr.requirementId }}</strong>
                    <span
                      class="nb-tag"
                      :class="cr.status === 'achieved' ? 'pass' : cr.status === 'needs_revision' ? 'fix' : 'wait'"
                    >
                      {{ criterionStatusLabels[cr.status] ?? cr.status }}
                    </span>
                    <span v-if="cr.score !== null && cr.score !== undefined" class="mono muted">
                      {{ Number(cr.score) }}<template v-if="cr.maxScore">/{{ Number(cr.maxScore) }}</template>
                    </span>
                  </div>
                  <template v-if="cr.decision === 'revised' && cr.originalAiText">
                    <p class="cr-line">
                      <span class="muted cr-src-label">AI 候选</span>
                      <span class="struck">{{ cr.originalAiText }}</span>
                    </p>
                    <p class="cr-line">
                      <span class="revised">{{ cr.comment }}</span>
                      <span class="initials">{{ cr.revisedBy || "师" }} 修订 {{ cr.revisedAt || "" }}</span>
                    </p>
                  </template>
                  <p v-else-if="cr.comment" class="cr-line">{{ cr.comment }}</p>
                </li>
              </ul>
            </div>
            <div v-if="e.inline_comments?.length" class="eval-inline-box">
              <h4>代码行内批注</h4>
              <div v-for="ic in e.inline_comments" :key="ic.id" class="eval-inline-item">
                <button
                  type="button"
                  class="nb-cite"
                  @click="act(() => readSource(ic.path, ic.startLine, ic.endLine))"
                >
                  {{ ic.path }}:{{ formatLineRange(ic.startLine, ic.endLine) }}
                </button>
                <span>{{ ic.body }}</span>
              </div>
            </div>
            <button
              v-if="teacher && e.status === 'draft'"
              type="button"
              class="nb-btn primary sm"
              :disabled="busy || uncertain"
              @click="
                act(() =>
                  apiV2(`/course-evaluations/${e.id}/publish`, {
                    method: 'POST',
                  }),
                )
              "
            >
              确认发布此评价
            </button>
          </article>
          <form v-if="teacher" class="course-form" @submit.prevent="save">
            <label
              >本次教师反馈<textarea
                v-model="evaluation.feedback"
                required
                maxlength="5000"
                rows="4"
              /></label
            >
            <div class="eval-form-row">
              <label
                >目标达成<select v-model="evaluation.outcome">
                  <option value="pending">待确认</option>
                  <option value="achieved">已达成</option>
                  <option value="needs_revision">需要修改</option>
                </select></label
              >
              <label v-if="!session.teacherTrial"
                >采用的本次正式 AI 报告<select v-model="evaluation.analysisId">
                  <option :value="null">仅人工评价</option>
                  <option
                    v-for="a in data.analyses.filter((a) => a.status === 'succeeded')"
                    :key="a.id"
                    :value="a.id"
                  >
                    {{ a.model_config.model }} · {{ a.id.slice(0, 8) }}
                  </option>
                </select></label
              >
            </div>
            <p class="muted">
              保存会创建新的评价修订；已发布评价和旧版本的评价保留原样。
            </p>
            <button :disabled="busy || uncertain" class="nb-btn primary">保存新评价草稿</button>
          </form>
        </section>

        <!-- 第二区块：固定源码与存证回执（长串哈希收进折叠明细） -->
        <section class="course-panel">
          <div class="sub-panel-head">
            <h2>固定成果与文件清单</h2>
            <a :href="`/api/v2/course-submissions/${id}/download`" class="nb-btn sm">
              下载本次固定源码 ZIP
            </a>
          </div>
          <p class="sub-note-line">{{ data.submission.note || "未填写提交说明" }}</p>
          <p v-if="data.snapshot.source?.commit" class="muted">
            {{ data.snapshot.source.provider }} /
            {{ data.snapshot.source.owner }} / {{ data.snapshot.source.name }} /
            <code>{{ data.snapshot.source.commit }}</code>
          </p>
          <p v-if="data.submission.base_submission_id" class="muted">
            前置基线：<RouterLink
              :to="`/course-submissions/${data.submission.base_submission_id}`"
              >{{ data.submission.base_submission_id.slice(0, 8) }}</RouterLink
            >（后续任务不随前置新版本改变）
          </p>
          <table class="sub-file-table">
            <thead>
              <tr>
                <th>文件路径</th>
                <th class="num">大小</th>
                <th class="num">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in data.snapshot.manifest" :key="f.path">
                <td class="mono">{{ f.path }}</td>
                <td class="mono muted num">{{ f.bytes }} B</td>
                <td class="num">
                  <button
                    type="button"
                    class="nb-btn sm"
                    :disabled="busy"
                    @click="act(() => readSource(f.path))"
                  >
                    查看源码
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <details class="receipt-details">
            <summary>查看存证回执（提交编号与 SHA-256 校验值）</summary>
            <dl class="receipt-kv mono">
              <div><dt>提交编号</dt><dd>{{ data.submission.id }}</dd></div>
              <div><dt>固定快照</dt><dd>{{ data.snapshot.id }}</dd></div>
              <div><dt>SHA-256</dt><dd>{{ data.snapshot.content_hash }}</dd></div>
            </dl>
          </details>
          <details v-if="data.snapshot.omitted.length" class="receipt-details">
            <summary>未纳入快照的文件（{{ data.snapshot.omitted.length }}）</summary>
            <p v-for="o in data.snapshot.omitted" :key="o.path">
              {{ o.path }} · {{ o.reason }}
            </p>
          </details>
        </section>

        <details class="course-panel">
          <summary>比较固定版本</summary>
          <div class="diff-pick-row">
            <label
              >基线<select v-model="base">
                <option value="">选择同一主体的版本</option>
                <option v-for="v in versions" :key="v.id" :value="v.id">
                  V{{ v.sequence }} · {{ fmt(v.accepted_at) }}
                </option>
              </select></label
            >
            <button
              type="button"
              class="nb-btn"
              :disabled="busy || !base"
              @click="
                act(async () => {
                  diff = await apiV2(
                    `/course-submissions/${id}/diff?base=${base}`,
                  );
                })
              "
            >
              比较版本
            </button>
          </div>
          <CodeDiffViewer
            v-if="diff"
            :files="diff.files"
            :added="diff.added"
            :modified="diff.modified"
            :removed="diff.removed"
          />
        </details>

        <section v-if="showAiSection" class="course-panel">
          <h2>正式 AI 辅助评阅</h2>
          <p v-if="!teacher" class="muted">
            教师仅读取已提交的正式源码，AI 候选报告需经教师采纳发布后可见。
          </p>
          <div v-if="recipient">
            <p>
              模型接收方：{{ recipient.provider }} / <code class="mono">{{ recipient.model }}</code>
            </p>
            <label class="course-check"
              ><input v-model="confirmed" type="checkbox" />{{
                teacher
                  ? "确认由本人模型配置承担本次调用，并向上述服务发送已授权源码。"
                  : "授权向上述模型服务发送本次提交源码，仅用于教师评阅（不对外公开）。"
              }}</label
            ><button
              v-if="teacher"
              type="button"
              class="nb-btn primary"
              :disabled="busy || uncertain || !confirmed"
              @click="analyze"
            >
              使用本人模型发起正式分析</button
            ><button
              v-else-if="data.submission.submitted_by === session.user?.id"
              type="button"
              class="nb-btn"
              :disabled="busy || uncertain || !confirmed"
              @click="consent"
            >
              授权本次成果评阅
            </button>
          </div>
          <p v-else-if="teacher" class="muted">
            尚未配置个人模型，仍可直接人工评价。<RouterLink to="/settings">前往配置模型</RouterLink>
          </p>
          <p v-for="c in data.consents" :key="c.id">
            {{ c.recipient.model }} · {{ c.revoked_at ? "已撤销" : "已授权" }}
            <button
              v-if="!c.revoked_at && c.actor_id === session.user?.id"
              type="button"
              class="nb-btn sm"
              :disabled="busy || uncertain"
              @click="
                act(() =>
                  apiV2(`/course-model-consents/${c.id}/revoke`, {
                    method: 'POST',
                  }),
                )
              "
            >
              撤销未来外发
            </button>
          </p>
          <p v-if="!data.analyses.length" class="muted">
            {{
              teacher
                ? "尚未发起正式 AI 候选生成。"
                : "暂无已发布的 AI 辅助报告。"
            }}
          </p>
          <article v-for="a in data.analyses" :key="a.id">
            <h3>{{ statuses[a.status] }} · {{ a.model_config.model }}</h3>
            <p v-if="a.failure_code" class="error">
              {{ a.failure_code }}。本次成果仍然有效；可人工评价或重新发起。
            </p>
            <p class="muted">
              {{
                a.usage
                  ? `已知输入 ${a.usage.inputTokens} / 输出 ${a.usage.outputTokens} Token`
                  : "尚无已知实际用量"
              }}
              · 计费人
              {{
                a.billing_user_id === session.user?.id
                  ? "本人"
                  : "发起评阅的教师"
              }}
            </p>
            <AgentTraceTimeline
              v-if="['queued', 'running'].includes(a.status) || a.trace_events?.length"
              :analysis-id="a.id"
              :status="a.status"
              :initial-events="a.trace_events ?? []"
              @done="load"
            />
            <CourseReport
              v-if="a.report"
              :report="a.report"
              @evidence="
                (path, start, end) => act(() => readSource(path, start, end))
              "
            /><button
              v-if="teacher && ['queued', 'running'].includes(a.status)"
              type="button"
              class="nb-btn sm"
              :disabled="busy || uncertain"
              @click="
                act(() =>
                  apiV2(`/course-analyses/${a.id}/cancel`, { method: 'POST' }),
                )
              "
            >
              取消分析
            </button>
          </article>
        </section>
        <details class="course-panel">
          <summary>团队成员与贡献材料</summary>
          <p>
            提交操作人：{{
              data.submission.submitted_name
            }}。上传人不等于代码作者，不按行数或提交数评分。
          </p>
          <p v-for="m in data.submission.member_snapshot" :key="m.userId">
            {{ m.name }} ·
            {{
              m.role === "submitter" ? "指定提交人" : "成员"
            }}（提交时成员快照）
          </p>
          <button
            :disabled="busy"
            @click="
              act(async () => {
                contribution = await apiV2(
                  `/course-submissions/${id}/contributions`,
                );
              })
            "
          >
            读取固定区间贡献证据
          </button>
          <div v-if="contribution">
            <p>
              {{ contribution.limitation || contribution.evidence?.limitation }}
            </p>
            <p v-for="c in contribution.evidence?.commits" :key="c.sha">
              <code>{{ c.sha.slice(0, 12) }}</code> · {{ c.author }}（{{
                c.verifiedIdentity
                  ? `平台账号已核验：${c.memberName}`
                  : "身份未验证"
              }}）<span v-if="c.merge"> · 合并提交，需结合原始分支核对</span> ·
              {{ c.message }}
            </p>
          </div>
          <h3>本人说明</h3>
          <p v-for="s in data.statements" :key="s.user_id">
            {{
              data.submission.member_snapshot.find(
                (m) => m.userId === s.user_id,
              )?.name
            }}：{{ s.statement }}（本人说明，待教师核对）
          </p>
          <form
            v-if="!teacher"
            class="course-form"
            @submit.prevent="
              act(() =>
                apiV2(`/course-submissions/${id}/contribution-statements`, {
                  method: 'POST',
                  body: JSON.stringify({ statement }),
                }),
              )
            "
          >
            <label
              >本人的设计、开发、测试或协作说明<textarea
                v-model="statement"
                required
                maxlength="3000"
              /></label
            ><button :disabled="busy || uncertain">保存本人说明</button>
          </form>
        </details>
      </template>
      <WorkspaceSkeleton v-else-if="!error" variant="detail" label="正在读取固定提交…" />
    </SourceEvidenceReader>
  </section>
</template>

<style scoped>
.sub-meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-top: 6px;
  font-size: var(--fs-13);
  color: var(--ink-2);
}
.sub-panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}
.sub-panel-head h2 {
  margin: 0;
}
.sub-note-line {
  margin: 0 0 10px;
  color: var(--ink);
}
.sub-file-table {
  width: 100%;
  border-collapse: collapse;
  margin: 10px 0;
}
.sub-file-table th,
.sub-file-table td {
  padding: 8px 10px;
  text-align: left;
  border-bottom: 1px solid var(--rule);
}
.sub-file-table th {
  font-size: var(--fs-12);
  color: var(--ink-3);
  font-weight: 600;
}
.sub-file-table th.num,
.sub-file-table td.num {
  text-align: right;
  white-space: nowrap;
}
.eval-record-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-bottom: 8px;
}
.eval-record-head h3 {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
}
.eval-score-tag {
  font-size: var(--fs-16);
  font-weight: 700;
  color: var(--pen);
}
.eval-feedback-text {
  margin: 0 0 10px;
  font-size: var(--fs-14);
  line-height: 1.65;
  color: var(--ink);
}
.cr-head-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.cr-line {
  margin: 6px 0 0;
}
.cr-src-label {
  font-size: 12px;
  margin-right: 6px;
}
.eval-form-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.receipt-details {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--rule);
}
.receipt-details summary {
  font-size: var(--fs-13);
  color: var(--ink-2);
  cursor: pointer;
}
.receipt-kv {
  display: grid;
  gap: 6px;
  margin: 10px 0 0;
  font-size: var(--fs-12);
}
.receipt-kv > div {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  gap: 8px;
}
.receipt-kv dt {
  color: var(--ink-3);
}
.receipt-kv dd {
  margin: 0;
  color: var(--ink-2);
  overflow-wrap: anywhere;
}
.diff-pick-row {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 10px;
}
.diff-pick-row label {
  flex: 1 1 240px;
  max-width: 360px;
}
@media (max-width: 640px) {
  .eval-form-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
