<script setup lang="ts">
import type { SourceCoverage } from "@codelab/contracts/source";
import type { SourceProjectAnalysis } from "../../lib/source-project-types";

defineProps<{
  changes?: NonNullable<SourceProjectAnalysis["report"]>["changes"];
  importedFileCount: number;
  omittedFileCount: number;
  readFileCount: number;
  coverage?: SourceCoverage;
  readLinesShare?: number;
  analysisStatus?: string;
}>();
</script>

<template>
  <div class="scope-coverage-wrap">
    <section v-if="changes" class="reuse-notice" aria-label="变更分析范围">
      <strong>变更专项分析</strong>
      <p>
        新增 {{ changes.added.length }} · 修改 {{ changes.modified.length }} · 删除
        {{ changes.removed.length }} · 未变化 {{ changes.unchanged }}
      </p>
      <p>优先检查变更与关联代码；这份报告不代表全项目重新验收。</p>
      <details>
        <summary>查看变更文件</summary>
        <p
          v-for="(paths, kind) in {
            新增: changes.added,
            修改: changes.modified,
            删除: changes.removed,
          }"
          :key="kind"
        >
          {{ kind }}：{{ paths.join("、") || "无" }}
        </p>
      </details>
    </section>

    <section class="source-coverage" aria-label="实际分析范围">
      <div class="coverage-heading">
        <h3>实际分析范围</h3>
        <span>文件导入 ≠ 全量审查</span>
      </div>
      <dl>
        <div>
          <dt>已导入源码</dt>
          <dd>{{ importedFileCount }}<small>个文件</small></dd>
        </div>
        <div>
          <dt>已跳过文件</dt>
          <dd>{{ omittedFileCount }}<small>个文件</small></dd>
        </div>
        <div>
          <dt>本次已阅读</dt>
          <dd>
            {{ coverage?.readFiles ?? readFileCount }}<small>个文件的片段</small>
          </dd>
        </div>
        <div v-if="coverage">
          <dt>已读行 / 导入行</dt>
          <dd>
            {{ coverage.readLines.toLocaleString() }}
            <small>/ {{ coverage.totalLines.toLocaleString() }}</small>
          </dd>
        </div>
      </dl>
      <div v-if="readLinesShare !== undefined" class="coverage-gauge">
        <span>已读行占导入行 <b>{{ readLinesShare.toFixed(1) }}%</b></span>
        <div
          class="gauge"
          role="img"
          :aria-label="`已读行占导入行 ${readLinesShare.toFixed(1)}%`"
          :style="{ '--r': `${readLinesShare}%` }"
        >
          <i />
          <b />
        </div>
      </div>
      <p v-if="coverage">
        入口规划参考了 {{ coverage.planningFiles }} / {{ coverage.indexedFiles }}
        个文件路径；搜索范围包含全部已导入源码。阅读了
        {{ coverage.charactersRead.toLocaleString() }}
        个字符（含行号及重复阅读）。覆盖量不代表正确率，未读部分尚未审查。
      </p>
      <p v-else>
        此处的已读数来自本次真实阅读事件，只代表部分行段。
        {{
          analysisStatus === "succeeded"
            ? "历史记录未保存完整覆盖统计，不补算规划范围。"
            : "完整覆盖统计在报告生成后显示。"
        }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.reuse-notice {
  margin-block: var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-ctl);
  background: var(--sheet-2);
  font-size: var(--text-xs);
  line-height: 1.8;
}
.source-coverage {
  margin-block: var(--space-md);
  padding-block: var(--space-sm);
}
.coverage-heading {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  flex-wrap: wrap;
  justify-content: space-between;
  padding-bottom: var(--space-2xs);
}
.coverage-heading h3 {
  margin: 0;
}
.coverage-heading > span {
  color: var(--muted);
  font-size: var(--text-xs);
  font-family: var(--font-outlier);
  letter-spacing: 0.1em;
}
.source-coverage dl {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  padding: 0;
  margin: var(--space-xs) 0 var(--space-md);
  border-top: 1px solid var(--ink);
  border-bottom: 0;
}
.source-coverage dl > div {
  padding: var(--space-sm) var(--space-md) var(--space-xs);
  border-left: 1px solid var(--line);
  min-width: 0;
}
.source-coverage dl > div:first-child {
  padding-left: 0;
  border-left: 0;
}
.source-coverage dt {
  font-size: var(--text-xs);
  color: var(--muted);
  font-family: var(--font-outlier);
  letter-spacing: 0.14em;
}
.source-coverage dd {
  margin: var(--space-2xs) 0 0;
  font: 600 clamp(1.75rem, 1.3rem + 1.2vw, 2.5rem) / 1.15 var(--font-display);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.source-coverage dd small {
  display: inline;
  font-size: var(--text-xs);
  margin-left: var(--space-2xs);
  font-family: var(--font-body);
  font-weight: 400;
  color: var(--muted);
}
.source-coverage p,
.source-coverage li {
  font-size: var(--text-xs);
  color: var(--muted);
  max-width: 85ch;
  line-height: 1.8;
}
.source-coverage details {
  border-top: 1px solid var(--line);
}
.source-coverage summary {
  font-size: var(--text-xs);
}
.coverage-gauge {
  display: grid;
  gap: 0.6rem;
  margin: 0 0 var(--space-md);
}
.coverage-gauge > span {
  font: 0.6875rem/1.6 var(--font-outlier);
  letter-spacing: 0.16em;
  color: var(--muted);
}
.coverage-gauge > span b {
  color: var(--accent);
  font-weight: 600;
}
.gauge {
  position: relative;
  height: 30px;
  border-bottom: 1px solid var(--ink);
  background: repeating-linear-gradient(
      90deg,
      var(--ink-line) 0 1px,
      transparent 1px 10%
    )
    bottom / 100% 8px no-repeat;
}
.gauge i {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 14px;
  width: var(--r);
  background: color-mix(in srgb, var(--sea) 35%, transparent);
  transform-origin: left;
  animation: gauge-draw var(--duration-data) var(--ease-out-expo) 0.2s both;
}
.gauge b {
  position: absolute;
  top: 0;
  left: var(--r);
  width: 0;
  height: 0;
  border-inline: 6px solid transparent;
  border-top: 9px solid var(--accent);
  translate: -50% 0;
  animation: gauge-mark var(--duration-data) var(--ease-out-expo) 0.2s both;
}
.gl-reveal:not(.is-in) .gauge > * {
  animation-play-state: paused;
}
@keyframes gauge-draw {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
@keyframes gauge-mark {
  from {
    left: 0;
  }
}
@media (max-width: 760px) {
  .source-coverage dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .source-coverage dl > div:nth-child(odd) {
    padding-left: 0;
    border-left: 0;
  }
  .source-coverage dl > div:nth-child(n + 3) {
    border-top: 1px solid var(--line);
  }
}
</style>
