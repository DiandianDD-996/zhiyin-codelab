<script setup lang="ts">
import type { SourceContextSummary, SourceUsageSummary } from "@codelab/contracts/source";

defineProps<{
  modelUsage?: SourceUsageSummary;
  hasCostSummary: boolean;
  contextBudget?: SourceContextSummary;
}>();
</script>

<template>
  <div class="usage-summary-group">
    <details v-if="modelUsage" class="call-usage">
      <summary>模型调用与已知用量</summary>
      <template v-if="modelUsage.recording === 'available'">
        <p>
          已登记 {{ modelUsage.registeredCalls }} 次请求； 收到
          {{ modelUsage.returnedCalls }} 次回复，
          {{ modelUsage.failedCalls }} 次请求明确失败。
          <span v-if="modelUsage.pendingCalls">
            {{ modelUsage.pendingCalls }} 次等待回执。
          </span>
          <span v-if="modelUsage.unknownCalls">
            {{ modelUsage.unknownCalls }} 次结果未确认，不自动重发。
          </span>
        </p>
        <p
          v-if="
            modelUsage.knownInputTokens !== null &&
            modelUsage.knownOutputTokens !== null
          "
        >
          已知用量小计：输入
          {{ modelUsage.knownInputTokens.toLocaleString() }} token， 输出
          {{ modelUsage.knownOutputTokens.toLocaleString() }} token。
          <span v-if="modelUsage.callsWithoutUsage">
            另有 {{ modelUsage.callsWithoutUsage }} 次登记请求的用量未知。
          </span>
        </p>
        <p v-else-if="modelUsage.registeredCalls">
          实际 token 消耗尚无法确定，不按零计算。
        </p>
        <p v-else>尚未登记模型请求。</p>
        <p>
          请求登记不等于服务商已经接收。
          {{
            hasCostSummary
              ? "费用按本次保存的单价估算，不等于账单实付。"
              : "这份记录没有保存价格，不推算历史费用。"
          }}
          迟到用量回执不会改变报告或任务状态。
        </p>
      </template>
      <p v-else>
        这份历史分析没有独立调用账本，失败用量无法追溯。成功报告中原有的用量记录仍可查看。
      </p>
    </details>

    <details v-if="contextBudget" class="model-usage">
      <summary>模型容量与实际用量</summary>
      <p>
        {{
          contextBudget.policy.contextWindowTokens === null
            ? "尚未确认模型的上下文窗口，采用应用保守预算。"
            : `已配置模型窗口 ${contextBudget.policy.contextWindowTokens.toLocaleString()} token，已为输出和协议开销预留空间。`
        }}
        {{
          contextBudget.policy.counting === "utf8-conservative-estimate"
            ? "阅读预算使用 UTF-8 保守估算，不是模型实际 token 数。"
            : "输入按所配置分词器计数；服务端消息开销和计费用量可能不同。"
        }}
      </p>
      <p v-if="contextBudget.knownInputTokens !== null">
        服务商已报告：输入
        {{ contextBudget.knownInputTokens.toLocaleString() }} token， 输出
        {{ contextBudget.knownOutputTokens?.toLocaleString() }} token。
        {{
          contextBudget.callsWithoutUsage
            ? `另有 ${contextBudget.callsWithoutUsage} 次回复未返回用量，以上仅为已知小计。`
            : `涵盖本次 ${contextBudget.callsWithUsage} 次已返回的模型回复。`
        }}
        未配置实际价格，不据此推算费用。
      </p>
      <p v-else>服务商未返回可用的用量数据，实际 token 消耗与费用未知。</p>
    </details>
  </div>
</template>

<style scoped>
.usage-summary-group {
  display: grid;
  gap: var(--space-sm);
}
.usage-summary-group details {
  border-top: 1px solid var(--line);
  padding-top: var(--space-xs);
}
.usage-summary-group summary {
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
}
.usage-summary-group p {
  font-size: var(--text-xs);
  color: var(--muted);
  line-height: 1.8;
  max-width: 80ch;
}
</style>
