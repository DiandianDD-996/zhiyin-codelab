<script setup lang="ts">
import AgentTraceTimeline from "../AgentTraceTimeline.vue";
import CourseReport from "../CourseReport.vue";
import type {
  CourseModelRecipient,
  CourseSelfCheckDetailResponse,
  CourseSelfCheckRecord,
} from "../../lib/types/coursework";

defineProps<{
  checks: CourseSelfCheckRecord[];
  check: CourseSelfCheckDetailResponse | null;
  recipient: CourseModelRecipient | null;
  allowCode: boolean;
  question: string;
  helpConsent: boolean;
  statuses: Record<string, string>;
  fmt: (v?: string | null) => string;
  busy: boolean;
  uncertain: boolean;
}>();

defineEmits<{
  selectCheck: [checkId: string];
  reload: [];
  evidence: [path: string, start: number, end: number, snapshotId: string];
  cancelAnalysis: [analysisId: string];
  "update:question": [value: string];
  "update:helpConsent": [value: boolean];
  requestHelp: [level: number];
}>();
</script>

<template>
  <section v-if="checks.length" class="course-panel">
    <h2>仅你可见的自查</h2>
    <button
      v-for="c in checks"
      :key="c.id"
      :disabled="busy"
      @click="$emit('selectCheck', c.id)"
    >
      {{ fmt(c.created_at) }} · {{ c.snapshot_id.slice(0, 8) }}
    </button>
  </section>

  <section v-if="check" class="course-panel">
    <h2>私人自查 · 快照 {{ check.check.snapshot_id.slice(0, 8) }}</h2>
    <article v-for="m in check.messages" :key="m.id">
      <h3>L{{ m.level }} · {{ statuses[m.status] ?? m.status }}</h3>
      <p v-if="m.failure_code" class="error">
        {{ m.failure_code }}。成果和正式提交仍保留，可调整材料后重新发起。
      </p>
      <p class="muted">
        计费人：本人 · {{ m.model_config.model }} ·
        {{
          m.usage
            ? `输入 ${m.usage.inputTokens} / 输出 ${m.usage.outputTokens} Token`
            : "实际用量尚未返回"
        }}
      </p>
      <AgentTraceTimeline
        v-if="['queued', 'running'].includes(m.status) || m.trace_events?.length"
        :analysis-id="m.id"
        :status="m.status"
        :initial-events="m.trace_events ?? []"
        @done="$emit('reload')"
      />
      <CourseReport
        v-if="m.report"
        :report="m.report"
        @evidence="
          (path, start, end) =>
            $emit('evidence', path, start, end, check!.check.snapshot_id)
        "
      />
      <button
        v-if="['queued', 'running'].includes(m.status)"
        :disabled="busy || uncertain"
        @click="$emit('cancelAnalysis', m.id)"
      >
        取消分析
      </button>
    </article>

    <label>
      想继续了解的问题
      <textarea
        :value="question"
        maxlength="2000"
        @input="$emit('update:question', ($event.target as HTMLTextAreaElement).value)"
      />
    </label>
    <p v-if="recipient">
      后续请求只发送此自查绑定的快照 {{ check.check.snapshot_id }}，不使用上方待提交的新快照。
      接收方：{{ recipient.provider }} / {{ recipient.model }} / {{ recipient.endpoint }}。
    </p>
    <label v-if="recipient" class="course-check">
      <input
        :checked="helpConsent"
        type="checkbox"
        @change="$emit('update:helpConsent', ($event.target as HTMLInputElement).checked)"
      />
      同意向上述接收方发送此自查快照，用于本次进一步辅导；使用本人的模型配置，已发送内容无法收回。
    </label>
    <button
      :disabled="busy || uncertain || !helpConsent || !recipient"
      @click="$emit('requestHelp', 2)"
    >
      请求 L2 思路与验证提示
    </button>
    <button
      :disabled="busy || uncertain || !helpConsent || !recipient || !allowCode"
      @click="$emit('requestHelp', 3)"
    >
      主动请求 L3 辅助代码
    </button>
  </section>
</template>
