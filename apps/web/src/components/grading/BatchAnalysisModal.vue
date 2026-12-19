<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { X, Play, Square, RotateCcw, AlertTriangle, CheckCircle2 } from "lucide-vue-next";
import { apiV2 } from "../../api";
import { useToast } from "../../composables/useToast";

const props = defineProps<{
  open: boolean;
  taskId: string;
  recipient: { provider: string; model: string; endpoint: string; hash: string } | null;
  unreviewedCount: number;
  allSubmittedCount: number;
  consentedCount: number;
}>();

const emit = defineEmits<{
  close: [];
  updated: [];
}>();

const toast = useToast();
const scope = ref<"unreviewed_latest" | "all_latest">("unreviewed_latest");
const includeAlreadyAnalyzed = ref(false);
const confirmed = ref(false);
const busy = ref(false);
const error = ref("");

interface BatchSkippedItem {
  submissionId: string;
  subjectName: string;
  sequence: number;
  reason: string;
}

interface BatchItemRow {
  id: string;
  subject_name: string;
  sequence: number;
  status: string;
  failure_code?: string | null;
}

interface BatchDetailResponse {
  batch?: {
    id?: string;
    status: string;
    skipped_items?: BatchSkippedItem[];
  };
  counts: {
    total: number;
    succeeded: number;
    running: number;
    queued: number;
    failed: number;
    cancelled: number;
  };
  tokens: {
    inputTokens: number;
    outputTokens: number;
  };
  items: BatchItemRow[];
}

const activeBatchId = ref("");
const batchDetail = ref<BatchDetailResponse | null>(null);
const skippedItems = ref<BatchSkippedItem[]>([]);
let pollTimer: ReturnType<typeof setTimeout> | undefined;

const progressPct = computed(() => {
  const c = batchDetail.value?.counts;
  if (!c || !c.total) return 0;
  const done = c.succeeded + c.failed + c.cancelled;
  return Math.round((done / c.total) * 100);
});

const isRunning = computed(() => batchDetail.value?.batch?.status === "running");

function stopPoll() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
}

async function pollBatch() {
  if (!activeBatchId.value || !props.open) return;
  try {
    const res = await apiV2(`/course-analysis-batches/${activeBatchId.value}`);
    batchDetail.value = res;
    skippedItems.value = res.batch?.skipped_items ?? [];
    emit("updated");
    if (res.batch?.status === "running") {
      pollTimer = setTimeout(pollBatch, 2000);
    } else {
      toast.success(
        `批量候选生成结束：成功 ${res.counts.succeeded} 份${res.counts.failed ? `，失败 ${res.counts.failed} 份` : ""}`,
      );
    }
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function startBatch() {
  if (!props.recipient || !confirmed.value || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const res = await apiV2(`/course-tasks/${props.taskId}/analyses/batch`, {
      method: "POST",
      body: JSON.stringify({
        scope: scope.value,
        recipientHash: props.recipient.hash,
        confirmed: true,
        includeAlreadyAnalyzed: includeAlreadyAnalyzed.value,
      }),
    });
    activeBatchId.value = res.batchId;
    skippedItems.value = res.skippedItems ?? [];
    if (res.enqueuedCount === 0) {
      toast.info("没有需要新排队的提交（详见跳过原因）");
      await pollBatch();
    } else {
      toast.success(`已排队 ${res.enqueuedCount} 份提交，正在后台生成 AI 候选`);
      await pollBatch();
    }
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function cancelBatch() {
  if (!activeBatchId.value || busy.value) return;
  busy.value = true;
  try {
    await apiV2(`/course-analysis-batches/${activeBatchId.value}/cancel`, {
      method: "POST",
    });
    stopPoll();
    await pollBatch();
    toast.warning("已停止本批次剩余排队任务");
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function retryFailed() {
  if (!activeBatchId.value || !props.recipient || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const res = await apiV2(`/course-analysis-batches/${activeBatchId.value}/retry-failed`, {
      method: "POST",
      body: JSON.stringify({
        recipientHash: props.recipient.hash,
        confirmed: true,
      }),
    });
    activeBatchId.value = res.batchId;
    toast.success(`已重新排队 ${res.enqueuedCount} 份失败提交`);
    await pollBatch();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) stopPoll();
    else {
      error.value = "";
      if (activeBatchId.value) void pollBatch();
    }
  },
);

function onModalKeydown(e: KeyboardEvent) {
  if (props.open && e.key === "Escape") {
    e.preventDefault();
    emit("close");
  }
}

onMounted(() => {
  document.addEventListener("keydown", onModalKeydown);
});

onBeforeUnmount(() => {
  stopPoll();
  document.removeEventListener("keydown", onModalKeydown);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="batch-backdrop" @click.self="emit('close')">
      <section class="batch-modal" role="dialog" aria-modal="true" aria-labelledby="batch-title">
        <header class="bm-head">
          <h2 id="batch-title">批量生成 AI 候选</h2>
          <button type="button" class="nb-btn quiet icon-button" aria-label="关闭" @click="emit('close')">
            <X :size="16" aria-hidden="true" />
          </button>
        </header>

        <p v-if="error" class="bm-error" role="alert">{{ error }}</p>

        <div v-if="!recipient" class="bm-empty">
          <div class="bm-empty-body">
            <AlertTriangle :size="18" class="bm-empty-icon" aria-hidden="true" />
            <div>
              <strong>尚未配置教师个人模型</strong>
              <p>请先在「账号与模型」中填写个人模型密钥后，再发起全班 AI 候选生成。</p>
            </div>
          </div>
          <div class="bm-empty-foot">
            <button type="button" class="nb-btn" @click="emit('close')">稍后再说</button>
            <RouterLink to="/settings" class="nb-btn primary" @click="emit('close')">前往模型设置</RouterLink>
          </div>
        </div>

        <template v-else-if="!batchDetail">
          <dl class="bm-stats">
            <div><dt>待评提交</dt><dd>{{ unreviewedCount }}</dd></div>
            <div><dt>全部最新提交</dt><dd>{{ allSubmittedCount }}</dd></div>
            <div><dt>已获外发授权</dt><dd>{{ consentedCount }}</dd></div>
          </dl>

          <fieldset class="bm-radio-group">
            <legend>候选生成范围</legend>
            <label class="bm-option">
              <input v-model="scope" type="radio" value="unreviewed_latest" />
              <div>
                <strong>仅未发布评价的最新提交（推荐）</strong>
                <small>跳过已发布评价的学生，仅为待复核队列整理候选意见</small>
              </div>
            </label>
            <label class="bm-option">
              <input v-model="scope" type="radio" value="all_latest" />
              <div>
                <strong>全班所有最新提交</strong>
                <small>包含已评价提交，便于整体统计各项标准的分布</small>
              </div>
            </label>
          </fieldset>

          <label class="bm-check">
            <input v-model="includeAlreadyAnalyzed" type="checkbox" />
            <span>对已有候选记录的提交重新生成</span>
          </label>

          <div class="bm-recipient">
            <strong>计费与模型归属</strong>
            <p>{{ recipient.provider }} / <code>{{ recipient.model }}</code></p>
            <small>未授权外发的学生提交会自动跳过，不会导致整批中断；可随时停止剩余队列。</small>
          </div>

          <label class="bm-check">
            <input v-model="confirmed" type="checkbox" />
            <span>确认由本人模型账户承担费用，仅生成候选意见，不会自动向学生发布。</span>
          </label>

          <footer class="bm-actions">
            <button type="button" class="nb-btn" @click="emit('close')">取消</button>
            <button type="button" class="nb-btn primary" :disabled="busy || !confirmed" @click="startBatch">
              <Play :size="14" aria-hidden="true" />{{ busy ? "正在入队…" : "开始生成候选" }}
            </button>
          </footer>
        </template>

        <template v-else>
          <div class="bm-progress-card">
            <div class="bm-progress-head">
              <strong>
                <CheckCircle2 v-if="!isRunning" :size="15" aria-hidden="true" />
                {{ isRunning ? "正在生成候选意见…" : "本批次已完成" }}
              </strong>
              <span class="mono">{{ progressPct }}%</span>
            </div>
            <div class="bm-bar">
              <div
                class="bm-bar-fill"
                :style="{ transform: `scaleX(${Math.max(0, Math.min(100, progressPct)) / 100})` }"
              ></div>
            </div>
            <div class="bm-counts">
              <span>总计 {{ batchDetail.counts.total }}</span>
              <span class="c-ok">成功 {{ batchDetail.counts.succeeded }}</span>
              <span>运行中 {{ batchDetail.counts.running }}</span>
              <span>排队 {{ batchDetail.counts.queued }}</span>
              <span v-if="batchDetail.counts.failed" class="c-fail">失败 {{ batchDetail.counts.failed }}</span>
            </div>
            <p class="bm-tokens mono">
              输入 {{ batchDetail.tokens.inputTokens.toLocaleString() }} / 输出 {{ batchDetail.tokens.outputTokens.toLocaleString() }} Tokens
            </p>
          </div>

          <details v-if="skippedItems.length" class="bm-skipped">
            <summary>已跳过 {{ skippedItems.length }} 份提交（查看原因）</summary>
            <ul>
              <li v-for="s in skippedItems" :key="s.submissionId">
                <strong>{{ s.subjectName }} · V{{ s.sequence }}</strong>：{{ s.reason }}
              </li>
            </ul>
          </details>

          <div v-if="batchDetail.items.length" class="bm-items">
            <div v-for="item in batchDetail.items" :key="item.id" class="bm-item">
              <span>{{ item.subject_name }} · <span class="mono">V{{ item.sequence }}</span></span>
              <span
                class="nb-tag"
                :class="
                  item.status === 'succeeded'
                    ? 'pass'
                    : item.status === 'failed'
                      ? 'fix'
                      : item.status === 'running'
                        ? 'info'
                        : 'mute'
                "
              >
                {{
                  ({
                    queued: "排队中",
                    running: "生成中",
                    succeeded: "已完成",
                    failed: item.failure_code || "失败",
                    cancelled: "已取消",
                  } as Record<string, string>)[item.status] ?? item.status
                }}
              </span>
            </div>
          </div>

          <footer class="bm-actions">
            <button v-if="isRunning" type="button" class="nb-btn" :disabled="busy" @click="cancelBatch">
              <Square :size="14" aria-hidden="true" />停止剩余队列
            </button>
            <button
              v-if="!isRunning && batchDetail.counts.failed > 0"
              type="button"
              class="nb-btn"
              :disabled="busy"
              @click="retryFailed"
            >
              <RotateCcw :size="14" aria-hidden="true" />重试失败项
            </button>
            <button
              v-if="!isRunning"
              type="button"
              class="nb-btn"
              @click="batchDetail = null; activeBatchId = ''; confirmed = false"
            >
              发起新批次
            </button>
            <button type="button" class="nb-btn primary" @click="emit('close')">
              {{ isRunning ? "后台继续运行" : "返回批改台" }}
            </button>
          </footer>
        </template>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.batch-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--gl-z-dialog, 80);
  background: rgb(18 21 25 / 0.48);
  display: grid;
  place-items: center;
  padding: 16px;
}
.batch-modal {
  width: min(540px, 100%);
  max-height: 90dvh;
  overflow-y: auto;
  padding: 20px 22px;
  border-radius: var(--r-panel);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  color: var(--ink);
  box-shadow: var(--shadow-pop);
  display: grid;
  gap: 14px;
}
.bm-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--rule);
}
.bm-head h2 {
  margin: 0;
  font-size: var(--fs-16);
}
.bm-head .icon-button {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
  padding: 0;
  display: grid;
  place-items: center;
}
.bm-error {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--red);
  background: var(--red-tint);
  color: var(--red);
  font-size: var(--fs-13);
}
.bm-empty {
  display: grid;
  gap: 16px;
}
.bm-empty-body {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--r-ctl);
  background: var(--sheet-2);
  color: var(--ink-2);
}
.bm-empty-icon {
  color: var(--amber);
  flex: none;
  margin-top: 2px;
}
.bm-empty-body strong {
  display: block;
  font-size: var(--fs-14);
  color: var(--ink);
  margin-bottom: 4px;
}
.bm-empty-body p {
  margin: 0;
  font-size: var(--fs-13);
  line-height: 1.55;
}
.bm-empty-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.bm-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  margin: 0;
}
.bm-stats > div {
  padding: 10px 14px;
  border-right: 1px solid var(--rule);
}
.bm-stats > div:last-child {
  border-right: 0;
}
.bm-stats dt {
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.bm-stats dd {
  margin: 2px 0 0;
  font-size: var(--fs-20);
  font-weight: 700;
  font-family: var(--font-mono);
}
.bm-radio-group {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 12px;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
}
.bm-radio-group legend {
  font-size: var(--fs-12);
  font-weight: 600;
  color: var(--ink-3);
  padding: 0 4px;
}
.bm-option {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  gap: 10px;
  margin: 0;
  cursor: pointer;
}
.bm-option small {
  display: block;
  color: var(--ink-3);
  font-weight: 400;
}
.bm-check {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  gap: 10px;
  margin: 0;
  font-weight: 400;
  font-size: var(--fs-13);
  cursor: pointer;
}
.bm-recipient {
  padding: 12px;
  border-radius: var(--r-ctl);
  background: var(--sheet-2);
  border: 1px solid var(--rule);
  font-size: var(--fs-13);
}
.bm-recipient p {
  margin: 4px 0;
}
.bm-recipient small {
  color: var(--ink-3);
}
.bm-progress-card {
  padding: 14px;
  border-radius: var(--r-panel);
  border: 1px solid var(--rule-strong);
  background: var(--sheet-2);
  display: grid;
  gap: 8px;
}
.bm-progress-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.bm-progress-head strong {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bm-bar {
  height: 6px;
  border-radius: 2px;
  background: var(--rule);
  overflow: hidden;
}
.bm-bar-fill {
  width: 100%;
  height: 100%;
  background: var(--pen);
  transform-origin: left center;
  transition: transform var(--t) var(--ease);
}
.bm-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: var(--fs-12);
}
.c-ok {
  color: var(--green);
  font-weight: 600;
}
.c-fail {
  color: var(--red);
  font-weight: 600;
}
.bm-tokens {
  margin: 0;
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.bm-skipped {
  font-size: var(--fs-12);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  padding: 8px 12px;
}
.bm-skipped ul {
  margin: 8px 0 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
}
.bm-items {
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
}
.bm-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  border-bottom: 1px solid var(--rule);
  font-size: var(--fs-13);
}
.bm-item:last-child {
  border-bottom: 0;
}
.bm-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--rule);
}
</style>
