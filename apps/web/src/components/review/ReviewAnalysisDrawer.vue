<script setup lang="ts">
import StudioSelect from "../StudioSelect.vue";
import { operationLabels, operationStates } from "../../lib/report-v2-labels";
import type { ReviewAnalysisRecord } from "../../lib/types/review";

defineProps<{
  analyses: ReviewAnalysisRecord[];
  analysisAvailable: boolean;
  analysisStrategy: "summary" | "agent";
  pairedWithAnalysisId: string;
  pairOptions: ReviewAnalysisRecord[];
  activeAnalysis: ReviewAnalysisRecord | undefined;
  exportingAnalysisId: string;
  busy: boolean;
  dirty: boolean;
  strategyLabel: (strategy: string) => string;
  analysisStatusLabel: (status: string) => string;
}>();

defineEmits<{
  "update:analysisStrategy": [value: "summary" | "agent"];
  "update:pairedWithAnalysisId": [value: string];
  reanalyze: [];
  exportPair: [analysisId: string];
}>();
</script>

<template>
  <details class="analysis-drawer">
    <summary>分析设置与历史 <span>分析方式与导出记录</span></summary>
    <p class="muted" aria-live="polite">
      <template v-if="analyses[0]?.status === 'queued'">
        重新分析已排队，当前报告仍可复核。
      </template>
      <template v-else-if="analyses[0]?.status === 'running'">
        正在整理 AI 候选建议，你可以先复核基础报告。
      </template>
      <template v-else-if="analyses[0]?.status === 'succeeded'">
        AI 候选建议已就绪，可在各项要求中预览并选择采用；尚未改动教师报告。
      </template>
      <template v-else-if="analyses.length">
        AI 建议暂不可用，基础检查证据与报告仍可正常确认、发布。
      </template>
      <template v-else>
        当前使用基础检查报告；配置模型后，新检查可生成 AI 候选建议。
      </template>
    </p>
    <div class="analysis-actions">
      <label>
        分析方式
        <StudioSelect
          :model-value="analysisStrategy"
          aria-label="分析方式"
          :disabled="busy || !!activeAnalysis || !analysisAvailable"
          @update:model-value="
            $emit('update:analysisStrategy', $event as 'summary' | 'agent');
            $emit('update:pairedWithAnalysisId', '');
          "
        >
          <option value="agent">Agent 调查 · 可查阅材料和补查</option>
          <option value="summary">一次性总结 · 仅整理基础文字</option>
        </StudioSelect>
      </label>
      <label v-if="pairOptions.length">
        对照已有分析（可选）
        <StudioSelect
          :model-value="pairedWithAnalysisId"
          aria-label="对照已有分析（可选）"
          :disabled="busy || !!activeAnalysis || !analysisAvailable"
          @update:model-value="$emit('update:pairedWithAnalysisId', String($event))"
        >
          <option value="">独立分析</option>
          <option v-for="analysis in pairOptions" :key="analysis.id" :value="analysis.id">
            {{ strategyLabel(analysis.strategy) }} ·
            {{ analysisStatusLabel(analysis.status) }} ·
            {{ analysis.id.slice(0, 8) }}
          </option>
        </StudioSelect>
      </label>
      <button
        type="button"
        :disabled="busy || dirty || !!activeAnalysis || !analysisAvailable"
        @click="$emit('reanalyze')"
      >
        重新分析存档
      </button>
      <span class="muted">
        {{
          !analysisAvailable
            ? "模型未配置，基础报告可正常使用。"
            : dirty
              ? "请先保存报告修改。"
              : "读取已有检查材料生成新建议；不会重新执行基础检查。"
        }}
      </span>
    </div>
    <details v-if="analyses.length" class="analysis-history">
      <summary>查看分析记录 · {{ analyses[0].operations?.length ?? 0 }} 次操作</summary>
      <p class="muted">
        这里记录材料读取和调用状态。AI 建议须由教师采用；补查不会改写基础检查结果。
      </p>
      <ul class="analysis-records">
        <li v-for="analysis in analyses" :key="analysis.id">
          {{ strategyLabel(analysis.strategy) }} ·
          {{ analysisStatusLabel(analysis.status) }} ·
          {{ analysis.id.slice(0, 8) }}
          <span v-if="analysis.paired_with_analysis_id">
            · 对照 {{ analysis.paired_with_analysis_id.slice(0, 8) }}
          </span>
          <button
            v-if="
              analysis.paired_with_analysis_id &&
              ['succeeded', 'degraded', 'interrupted', 'cancelled'].includes(analysis.status)
            "
            class="secondary"
            :disabled="!!exportingAnalysisId"
            @click="$emit('exportPair', analysis.id)"
          >
            {{ exportingAnalysisId === analysis.id ? "正在核验材料…" : "下载配对材料" }}
          </button>
        </li>
      </ul>
      <ol v-if="analyses[0].operations?.length">
        <li v-for="operation in analyses[0].operations" :key="operation.operationId">
          <span>{{ operationLabels[operation.kind] ?? "分析操作" }}</span>
          <span>
            {{ operationStates[operation.state] ?? "状态待确认" }}
            {{ operation.hasSupplementalEvidence ? " · 已归档补充材料" : "" }}
          </span>
        </li>
      </ol>
      <p v-else class="muted">尚无调用记录。</p>
      <p class="muted">调用费用暂未核定，不能按零费用计算。</p>
    </details>
  </details>
</template>

<style scoped>
.analysis-drawer {
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 1rem;
  padding: 1rem 1.25rem;
  margin-bottom: 1rem;
  box-shadow: none;
}
summary {
  cursor: pointer;
  font-weight: 600;
  font-size: 0.85rem;
}
summary > span {
  color: var(--muted);
  font-size: 0.75rem;
  margin-left: 0.75rem;
  font-weight: 400;
}
.analysis-actions {
  display: flex;
  align-items: end;
  gap: 1rem;
  flex-wrap: wrap;
  margin: 1rem 0;
}
.analysis-actions label {
  min-width: 0;
  max-width: 100%;
}
.analysis-actions > span {
  flex-basis: 100%;
  font-size: 0.8rem;
}
.analysis-history {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid var(--line);
}
.analysis-history li {
  padding: 0.5rem 0;
  overflow-wrap: anywhere;
}
.analysis-history li span + span {
  margin-left: 1rem;
  color: var(--muted);
}
.analysis-records {
  padding-left: 1.25rem;
}
@media (max-width: 600px) {
  summary > span {
    display: block;
    margin: 0.3rem 0 0 1rem;
  }
}
</style>
