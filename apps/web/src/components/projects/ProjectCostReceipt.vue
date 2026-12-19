<script setup lang="ts">
import type { SourceProjectAnalysis } from "../../lib/source-project-types";

defineProps<{
  costSummary: NonNullable<SourceProjectAnalysis["costSummary"]>;
}>();
</script>

<template>
  <section class="cost-receipt" aria-label="本次费用估算">
    <div class="receipt-top">
      <div>
        <span>本次费用 · 保守估算</span>
        <h3>¥ {{ costSummary.knownCny.toFixed(4) }}</h3>
      </div>
      <div class="receipt-cap">
        <span>单次预算</span>
        <strong>
          {{ costSummary.price.limitCny ? `¥ ${costSummary.price.limitCny.toFixed(2)}` : "未设置" }}
        </strong>
      </div>
    </div>
    <div
      v-if="costSummary.price.limitCny"
      class="receipt-scale"
      role="img"
      :aria-label="`已知费用 ${costSummary.knownCny.toFixed(4)} 元，预留 ${costSummary.reservedCny.toFixed(4)} 元，预算 ${costSummary.price.limitCny} 元`"
    >
      <span
        :style="{
          width: `${Math.min(100, (costSummary.knownCny / costSummary.price.limitCny) * 100)}%`,
        }"
      ></span>
      <i
        :style="{
          width: `${Math.min(
            Math.max(0, 100 - (costSummary.knownCny / costSummary.price.limitCny) * 100),
            (costSummary.reservedCny / costSummary.price.limitCny) * 100,
          )}%`,
        }"
      ></i>
    </div>
    <div class="receipt-legend">
      <span>● 已知用量估算</span>
      <span>▧ 待确认预留 ¥ {{ costSummary.reservedCny.toFixed(4) }}</span>
    </div>
    <p>
      {{ costSummary.price.label }}。
      {{
        costSummary.unknownCalls
          ? `${costSummary.unknownCalls} 次请求用量未确认，预留不代表已扣费。`
          : "按已返回用量计算，未扣除缓存和时段优惠。"
      }}
      以服务商账单为准。
    </p>
  </section>
</template>

<style scoped>
.cost-receipt {
  padding: var(--space-md) 0;
  border: 0;
  border-top: 1px solid var(--ink);
  border-bottom: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.receipt-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-md);
  flex-wrap: wrap;
}
.receipt-top span,
.receipt-cap span,
.receipt-legend,
.cost-receipt p {
  font-size: var(--text-xs);
  color: var(--muted);
}
.receipt-top span,
.receipt-cap span,
.receipt-legend {
  font-family: var(--font-outlier);
  letter-spacing: 0.1em;
}
.receipt-top h3 {
  font-family: var(--font-display);
  font-size: clamp(2rem, 1.5rem + 1.4vw, 2.75rem);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
  margin: var(--space-2xs) 0 var(--space-sm);
}
.receipt-cap {
  display: grid;
  gap: var(--space-2xs);
  text-align: right;
}
.receipt-scale {
  display: flex;
  align-items: flex-end;
  height: 30px;
  overflow: visible;
  border-radius: 0;
  border-bottom: 1px solid var(--ink);
  background: repeating-linear-gradient(
      90deg,
      var(--ink-line) 0 1px,
      transparent 1px 10%
    )
    bottom / 100% 8px no-repeat;
}
.receipt-scale span {
  height: 14px;
  background: var(--accent);
  transform-origin: left;
  animation: receipt-draw var(--duration-data) var(--ease-out-expo) 0.2s both;
}
.receipt-scale i {
  height: 14px;
  background: repeating-linear-gradient(
    135deg,
    var(--apricot) 0 1.5px,
    transparent 1.5px 5px
  );
  transform-origin: left;
  animation: receipt-draw var(--duration-data) var(--ease-out-expo) 0.5s both;
}
.gl-reveal:not(.is-in) .receipt-scale > * {
  animation-play-state: paused;
}
@keyframes receipt-draw {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
.receipt-legend {
  display: flex;
  gap: var(--space-md);
  flex-wrap: wrap;
  margin-top: var(--space-xs);
}
.cost-receipt p {
  margin: var(--space-xs) 0 0;
}
@media (max-width: 760px) {
  .cost-receipt {
    padding-inline: 0;
  }
}
</style>
