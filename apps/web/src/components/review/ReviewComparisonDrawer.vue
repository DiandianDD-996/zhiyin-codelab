<script setup lang="ts">
import type { RunComparisonPayload } from "../../lib/types/review";

defineProps<{
  comparison: RunComparisonPayload | null;
  comparisonError: string;
  labels: Record<string, string>;
  changeLabels: Record<string, string>;
}>();
</script>

<template>
  <details class="panel comparison">
    <summary>与上次提交对比 <span>查看案例变化</span></summary>

    <p v-if="comparisonError" role="status">{{ comparisonError }}</p>
    <template v-else-if="comparison?.status === 'compatible'">
      <p class="muted">
        仅比较相同规则与实测环境下的原始案例结果；教师判断不改变此处的检查事实。
      </p>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>案例</th>
              <th>上次</th>
              <th>本次</th>
              <th>变化</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in comparison.caseDiffs" :key="item.caseId">
              <td>{{ item.caseId }}</td>
              <td>{{ labels[item.before] }}</td>
              <td>{{ labels[item.after] }}</td>
              <td>{{ changeLabels[item.change] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <p v-else-if="comparison?.status === 'unavailable'" class="muted">
      尚无上一次已完成检查的提交。
    </p>
    <p v-else-if="comparison" class="notice">
      两次检查的规则、案例或实测环境不能确认一致，暂不判定修复或回归。原因：{{
        comparison.reasonCode
      }}
    </p>
    <RouterLink v-if="comparison?.beforeRunId" :to="'/runs/' + comparison.beforeRunId">
      查看上次完整报告 →
    </RouterLink>
  </details>
</template>

<style scoped>
.comparison {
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
.table-scroll {
  overflow-x: auto;
}
@media (max-width: 600px) {
  summary > span {
    display: block;
    margin: 0.3rem 0 0 1rem;
  }
}
</style>
