<script setup lang="ts">
import type { SourceCitation } from "@codelab/contracts/source";
import type { SourceProjectAnalysis } from "../../lib/source-project-types";

defineProps<{
  events: SourceProjectAnalysis["events"];
}>();

defineEmits<{
  openCitation: [citation: SourceCitation];
}>();
</script>

<template>
  <div class="analysis-detail-files">
    <aside class="source-ledger">
      <h3>
        分析轨迹 <span>{{ events.length }}</span>
      </h3>
      <p v-if="!events.length" class="quiet">等待开始读取源码…</p>
      <ol>
        <li v-for="(e, i) in events" :key="i">
          <span class="event-marker" />
          <div>
            <time>{{ new Date(e.at).toLocaleTimeString() }}</time>
            <p>{{ e.label }}</p>
            <details v-if="e.issues?.length">
              <summary>查看格式诊断（{{ e.issues.length }} 项）</summary>
              <ul>
                <li v-for="(issue, j) in e.issues" :key="j">
                  <code>{{ issue.path || "报告根节点" }}</code>：{{ issue.code }}
                  <span v-if="issue.expected">，要求 {{ issue.expected }}</span>
                  <span v-if="issue.maximum !== undefined">，最多 {{ issue.maximum }}</span>
                  <span v-if="issue.minimum !== undefined">，至少 {{ issue.minimum }}</span>
                  <span v-if="issue.sourcePath">
                    ，{{ issue.sourcePath }}:{{ issue.start }}–{{ issue.end }}；可引用范围：{{
                      issue.allowedRanges?.map((r) => `${r.start}–${r.end}`).join("、") || "无已读行段"
                    }}
                  </span>
                </li>
              </ul>
            </details>
            <small v-if="e.count !== undefined">
              返回 {{ e.count }} 处匹配（单次最多 30 处）
            </small>
            <button
              v-if="e.path"
              type="button"
              @click="$emit('openCitation', { path: e.path, start: 1, end: 1 })"
            >
              {{ e.path }}
            </button>
          </div>
        </li>
      </ol>
    </aside>
  </div>
</template>

<style scoped>
.analysis-detail-files {
  min-width: 0;
  margin-top: var(--space-md);
}
.source-ledger {
  min-width: 0;
  padding: 0;
}
.source-ledger h3 {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: var(--text-sm);
}
.source-ledger h3 span {
  font-size: var(--text-xs);
  color: var(--muted);
}
.source-ledger ol {
  list-style: none;
  padding: 0 var(--space-2xs) 0 5px;
  margin: var(--space-md) 0;
  max-height: 22rem;
  overflow-y: auto;
}
.source-ledger li {
  position: relative;
  display: flex;
  gap: var(--space-xs);
  padding-bottom: var(--space-md);
  border-left: 1px solid var(--line);
  padding-left: var(--space-sm);
  min-width: 0;
}
.source-ledger li > div {
  min-width: 0;
}
.event-marker {
  position: absolute;
  left: -5px;
  top: 0.3rem;
  margin: 0;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 1.2px solid var(--accent);
  background: var(--canvas);
  flex-shrink: 0;
}
.source-ledger li:last-child .event-marker {
  background: var(--accent);
}
.source-ledger time {
  color: var(--muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.source-ledger li p {
  font-size: var(--text-sm);
  margin: var(--space-3xs) 0;
}
.source-ledger button {
  color: var(--accent-ink);
  font-size: var(--text-xs);
  text-align: left;
  justify-content: flex-start;
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
  padding: var(--space-2xs);
}
.source-ledger details {
  border-top: 1px solid var(--line);
}
.quiet {
  color: var(--muted);
  font-size: var(--text-xs);
}
@media (max-width: 760px) {
  .source-ledger {
    order: 2;
  }
  .source-ledger ol {
    max-height: 18rem;
  }
}
</style>
