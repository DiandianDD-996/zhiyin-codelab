<script setup lang="ts">
import { computed, ref } from "vue";
import { diffLines } from "diff";
import { Columns2, Rows2, ChevronDown, ChevronRight } from "lucide-vue-next";

export interface DiffFileEntry {
  path: string;
  before: string | null;
  after: string | null;
}

const props = defineProps<{
  files: DiffFileEntry[];
  added?: string[];
  modified?: string[];
  removed?: string[];
}>();

const viewMode = ref<"unified" | "split">("unified");
const expandedFiles = ref<Record<string, boolean>>({});

interface UnifiedLine {
  kind: "context" | "added" | "removed" | "hunk";
  oldNo?: number;
  newNo?: number;
  text: string;
}

interface SplitRow {
  kind: "context" | "change" | "hunk";
  leftNo?: number;
  leftText?: string;
  leftKind?: "removed" | "context" | "empty";
  rightNo?: number;
  rightText?: string;
  rightKind?: "added" | "context" | "empty";
}

function buildDiff(before: string | null, after: string | null) {
  const parts = diffLines(before ?? "", after ?? "");
  const raw: UnifiedLine[] = [];
  let oldNo = 1;
  let newNo = 1;
  let addedCount = 0;
  let removedCount = 0;

  for (const part of parts) {
    const lines = part.value.replace(/\n$/, "").split("\n");
    if (part.value === "") continue;
    for (const text of lines) {
      if (part.added) {
        addedCount++;
        raw.push({ kind: "added", newNo: newNo++, text });
      } else if (part.removed) {
        removedCount++;
        raw.push({ kind: "removed", oldNo: oldNo++, text });
      } else {
        raw.push({ kind: "context", oldNo: oldNo++, newNo: newNo++, text });
      }
    }
  }

  // 折叠超长未改动上下文，仅保留变更前后 3 行
  const keep = new Set<number>();
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].kind !== "context") {
      for (let j = Math.max(0, i - 3); j <= Math.min(raw.length - 1, i + 3); j++) {
        keep.add(j);
      }
    }
  }
  const unified: UnifiedLine[] = [];
  let skipped = 0;
  for (let i = 0; i < raw.length; i++) {
    if (keep.size === 0 || keep.has(i)) {
      if (skipped > 0) {
        unified.push({ kind: "hunk", text: `… 已折叠 ${skipped} 行未变更代码 …` });
        skipped = 0;
      }
      unified.push(raw[i]);
    } else {
      skipped++;
    }
  }
  if (skipped > 0) {
    unified.push({ kind: "hunk", text: `… 已折叠 ${skipped} 行未变更代码 …` });
  }

  // 构造并排 Split 视图行
  const split: SplitRow[] = [];
  let idx = 0;
  while (idx < unified.length) {
    const line = unified[idx];
    if (line.kind === "hunk") {
      split.push({ kind: "hunk", leftText: line.text });
      idx++;
    } else if (line.kind === "context") {
      split.push({
        kind: "context",
        leftNo: line.oldNo,
        leftText: line.text,
        leftKind: "context",
        rightNo: line.newNo,
        rightText: line.text,
        rightKind: "context",
      });
      idx++;
    } else {
      const removedBatch: UnifiedLine[] = [];
      const addedBatch: UnifiedLine[] = [];
      while (idx < unified.length && unified[idx].kind === "removed") {
        removedBatch.push(unified[idx++]);
      }
      while (idx < unified.length && unified[idx].kind === "added") {
        addedBatch.push(unified[idx++]);
      }
      const maxLen = Math.max(removedBatch.length, addedBatch.length);
      for (let k = 0; k < maxLen; k++) {
        const l = removedBatch[k];
        const r = addedBatch[k];
        split.push({
          kind: "change",
          leftNo: l?.oldNo,
          leftText: l?.text,
          leftKind: l ? "removed" : "empty",
          rightNo: r?.newNo,
          rightText: r?.text,
          rightKind: r ? "added" : "empty",
        });
      }
    }
  }

  return { unified, split, addedCount, removedCount };
}

const computedFiles = computed(() =>
  props.files.map((f) => {
    const status =
      f.before === null
        ? "added"
        : f.after === null
          ? "removed"
          : "modified";
    return {
      ...f,
      status,
      ...buildDiff(f.before, f.after),
    };
  }),
);

function isOpen(path: string, index: number) {
  return expandedFiles.value[path] ?? index < 4;
}
function toggleFile(path: string, index: number) {
  expandedFiles.value[path] = !isOpen(path, index);
}
</script>

<template>
  <div class="diff-viewer">
    <div class="diff-toolbar">
      <div class="diff-summary">
        <span class="badge-add">新增 {{ added?.length ?? computedFiles.filter(f => f.status === 'added').length }}</span>
        <span class="badge-mod">修改 {{ modified?.length ?? computedFiles.filter(f => f.status === 'modified').length }}</span>
        <span class="badge-del">删除 {{ removed?.length ?? computedFiles.filter(f => f.status === 'removed').length }}</span>
      </div>
      <div class="diff-mode-toggle" role="group" aria-label="对比视图模式">
        <button
          type="button"
          :aria-pressed="viewMode === 'unified'"
          @click="viewMode = 'unified'"
        >
          <Rows2 :size="14" aria-hidden="true" />统一视图
        </button>
        <button
          type="button"
          :aria-pressed="viewMode === 'split'"
          @click="viewMode = 'split'"
        >
          <Columns2 :size="14" aria-hidden="true" />左右并排
        </button>
      </div>
    </div>

    <p v-if="!computedFiles.length" class="diff-empty">
      两个版本之间没有文件内容差异。
    </p>

    <article
      v-for="(file, index) in computedFiles"
      :key="file.path"
      class="diff-file"
    >
      <button
        type="button"
        class="diff-file-head"
        :aria-expanded="isOpen(file.path, index)"
        @click="toggleFile(file.path, index)"
      >
        <ChevronDown v-if="isOpen(file.path, index)" :size="16" aria-hidden="true" />
        <ChevronRight v-else :size="16" aria-hidden="true" />
        <span class="diff-file-status" :class="`st-${file.status}`">
          {{ file.status === "added" ? "新增" : file.status === "removed" ? "删除" : "修改" }}
        </span>
        <span class="diff-file-path">{{ file.path }}</span>
        <span class="diff-file-stats">
          <em class="stat-add">+{{ file.addedCount }}</em>
          <em class="stat-del">-{{ file.removedCount }}</em>
        </span>
      </button>

      <div v-if="isOpen(file.path, index)" class="diff-scroll">
        <table v-if="viewMode === 'unified'" class="diff-table">
          <tbody>
            <tr
              v-for="(line, li) in file.unified"
              :key="li"
              :class="`dl-${line.kind}`"
            >
              <template v-if="line.kind === 'hunk'">
                <td colspan="4" class="dl-hunk-cell">{{ line.text }}</td>
              </template>
              <template v-else>
                <td class="dl-no">{{ line.oldNo ?? "" }}</td>
                <td class="dl-no">{{ line.newNo ?? "" }}</td>
                <td class="dl-sign">
                  {{ line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " " }}
                </td>
                <td class="dl-text">{{ line.text || " " }}</td>
              </template>
            </tr>
          </tbody>
        </table>

        <table v-else class="diff-table diff-split-table">
          <tbody>
            <tr v-for="(row, ri) in file.split" :key="ri">
              <template v-if="row.kind === 'hunk'">
                <td colspan="4" class="dl-hunk-cell">{{ row.leftText }}</td>
              </template>
              <template v-else>
                <td class="dl-no" :class="`cell-${row.leftKind}`">{{ row.leftNo ?? "" }}</td>
                <td class="dl-text" :class="`cell-${row.leftKind}`">{{ row.leftText ?? "" }}</td>
                <td class="dl-no split-divider" :class="`cell-${row.rightKind}`">{{ row.rightNo ?? "" }}</td>
                <td class="dl-text" :class="`cell-${row.rightKind}`">{{ row.rightText ?? "" }}</td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
    </article>
  </div>
</template>

<style scoped>
.diff-viewer {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.diff-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
.diff-summary {
  display: flex;
  gap: 8px;
  font-size: 0.8rem;
  font-weight: 600;
}
.badge-add {
  padding: 2px 8px;
  border-radius: var(--r-tag, 4px);
  border: 1px solid color-mix(in srgb, var(--green) 24%, transparent);
  background: var(--green-tint);
  color: var(--green);
}
.badge-mod {
  padding: 2px 8px;
  border-radius: var(--r-tag, 4px);
  border: 1px solid color-mix(in srgb, var(--amber) 24%, transparent);
  background: var(--amber-tint);
  color: var(--amber);
}
.badge-del {
  padding: 2px 8px;
  border-radius: var(--r-tag, 4px);
  border: 1px solid color-mix(in srgb, var(--red) 24%, transparent);
  background: var(--red-tint);
  color: var(--red);
}
.diff-mode-toggle {
  display: inline-flex;
  padding: 2px;
  gap: 2px;
  border-radius: var(--r-ctl, 7px);
  border: 1px solid var(--rule-strong);
  background: var(--sheet-2);
}
.diff-mode-toggle button {
  min-height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  box-shadow: none;
  color: var(--ink-2);
  font-size: var(--fs-12);
}
.diff-mode-toggle button[aria-pressed="true"] {
  background: var(--sheet);
  color: var(--ink);
  font-weight: 600;
  box-shadow: var(--shadow-ctl);
}
.diff-empty {
  margin: 0;
  padding: 16px;
  border: 1px dashed var(--gl-line-strong);
  border-radius: var(--gl-r-md);
  color: var(--gl-muted);
  text-align: center;
}
.diff-file {
  border: 1px solid var(--gl-line);
  border-radius: var(--gl-r-md);
  background: var(--gl-solid);
  overflow: hidden;
  min-width: 0;
}
.diff-file-head {
  width: 100%;
  min-height: 44px;
  padding: 8px 12px;
  border: 0;
  border-radius: 0;
  background: var(--surface);
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  text-align: left;
  font-size: 0.85rem;
}
.diff-file-head:hover {
  background: rgb(var(--gl-text-rgb) / 0.07);
}
.diff-file-status {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: var(--r-tag, 4px);
}
.st-added {
  background: var(--green-tint);
  color: var(--green);
}
.st-modified {
  background: var(--amber-tint);
  color: var(--amber);
}
.st-removed {
  background: var(--red-tint);
  color: var(--red);
}
.diff-file-path {
  flex: 1;
  min-width: 0;
  font-family: var(--gl-font-mono);
  overflow-wrap: anywhere;
}
.diff-file-stats {
  display: inline-flex;
  gap: 6px;
  font-family: var(--gl-font-mono);
  font-size: 0.78rem;
}
.diff-file-stats em {
  font-style: normal;
}
.stat-add {
  color: var(--gl-success);
}
.stat-del {
  color: var(--gl-danger);
}
.diff-scroll {
  overflow-x: auto;
  border-top: 1px solid var(--gl-line);
}
.diff-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.62;
  tab-size: 2;
  font-variant-ligatures: none;
  font-feature-settings: "liga" 0, "calt" 0;
}
.diff-split-table {
  table-layout: fixed;
}
.dl-no {
  width: 40px;
  min-width: 36px;
  padding: 0 6px;
  text-align: right;
  user-select: none;
  color: var(--ink-3);
  border-right: 1px solid var(--rule);
  font-variant-numeric: tabular-nums;
}
.dl-sign {
  width: 18px;
  text-align: center;
  user-select: none;
  font-weight: 700;
}
.dl-text {
  padding: 0 8px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--ink);
}
.dl-added,
.cell-added {
  background: rgb(var(--gl-success-rgb) / 0.14);
}
.dl-added .dl-sign {
  color: var(--gl-success);
}
.dl-removed,
.cell-removed {
  background: rgb(var(--gl-danger-rgb) / 0.14);
}
.dl-removed .dl-sign {
  color: var(--gl-danger);
}
.cell-empty {
  background: var(--surface);
}
.split-divider {
  border-left: 1px solid var(--gl-line-strong);
}
.dl-hunk-cell {
  padding: 4px 12px;
  background: rgb(var(--gl-info-rgb) / 0.08);
  color: var(--gl-muted);
  font-size: 0.75rem;
  text-align: center;
}
.diff-split-table .dl-text {
  width: 50%;
}
</style>
