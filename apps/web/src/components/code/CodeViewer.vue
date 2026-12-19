<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { MessageSquarePlus, Trash2, UserCheck, Copy, Check, LocateFixed } from "lucide-vue-next";
import { highlightCodeLines, plainTokens, type SimpleToken } from "../../lib/code-highlight";
import { getResolvedTheme, onThemeChange, prefersReducedMotion } from "../../glass/theme";

export interface InlineCodeComment {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  body: string;
  severity?: "info" | "warning" | "issue";
  origin?: "teacher" | "ai_adopted";
}

const props = withDefaults(
  defineProps<{
    code: string;
    path?: string;
    startLine?: number;
    highlightRange?: { start: number; end: number } | null;
    referencedLines?: number[];
    lineMarkers?: Record<number, string>;
    comments?: InlineCodeComment[];
    commentable?: boolean;
    readonlyComments?: boolean;
    maxHeight?: string;
    showHeader?: boolean;
    borderless?: boolean;
  }>(),
  {
    startLine: 1,
    highlightRange: null,
    referencedLines: () => [],
    lineMarkers: () => ({}),
    comments: () => [],
    commentable: false,
    readonlyComments: false,
    maxHeight: "65vh",
    showHeader: false,
    borderless: false,
  },
);

const emit = defineEmits<{
  addComment: [comment: Omit<InlineCodeComment, "id">];
  removeComment: [id: string];
}>();

const light = ref(getResolvedTheme() === "paper");
const tokenLines = shallowRef<SimpleToken[][]>(plainTokens(props.code));
const scroller = ref<HTMLElement>();
const copied = ref(false);
const pulsing = ref(false);
const draftLine = ref<number | null>(null);
const draftEndLine = ref<number>(1);
const draftBody = ref("");
const draftSeverity = ref<"info" | "warning" | "issue">("warning");
let renderSeq = 0;
let copyTimer: ReturnType<typeof setTimeout> | undefined;
let pulseTimer: ReturnType<typeof setTimeout> | undefined;

const referencedSet = computed(() => new Set(props.referencedLines));

function triggerHighlightPulse() {
  if (prefersReducedMotion()) return;
  if (pulseTimer !== undefined) clearTimeout(pulseTimer);
  pulsing.value = false;
  window.requestAnimationFrame(() => {
    pulsing.value = true;
    pulseTimer = setTimeout(() => {
      pulsing.value = false;
      pulseTimer = undefined;
    }, 900);
  });
}

function scrollToHighlight() {
  if (!props.highlightRange || !scroller.value) return;
  const target = scroller.value.querySelector<HTMLElement>(
    `[data-line="${props.highlightRange.start}"]`,
  );
  if (target) {
    const nextTop = Math.max(0, target.offsetTop - scroller.value.clientHeight * 0.28);
    scroller.value.scrollTo({
      top: nextTop,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
    triggerHighlightPulse();
  }
}

async function renderHighlight() {
  const seq = ++renderSeq;
  tokenLines.value = plainTokens(props.code);
  const result = await highlightCodeLines(props.code, props.path, light.value);
  if (seq === renderSeq) tokenLines.value = result;
}

watch(
  () => [props.code, props.path, light.value] as const,
  () => {
    void renderHighlight();
  },
  { immediate: true },
);

watch(
  () => [props.highlightRange?.start, props.highlightRange?.end, props.path] as const,
  async () => {
    if (!props.highlightRange) return;
    await nextTick();
    scrollToHighlight();
  },
);

let stopTheme: (() => void) | undefined;
onMounted(() => {
  stopTheme = onThemeChange(() => {
    light.value = getResolvedTheme() === "paper";
  });
});
onBeforeUnmount(() => {
  stopTheme?.();
  if (copyTimer !== undefined) clearTimeout(copyTimer);
  if (pulseTimer !== undefined) clearTimeout(pulseTimer);
});

const commentsByEndLine = computed(() => {
  const map = new Map<number, InlineCodeComment[]>();
  for (const c of props.comments) {
    if (props.path && c.path !== props.path) continue;
    const anchor = c.endLine || c.startLine;
    const list = map.get(anchor) ?? [];
    list.push(c);
    map.set(anchor, list);
  }
  return map;
});

function isHighlighted(lineNo: number): boolean {
  if (props.highlightRange) {
    return lineNo >= props.highlightRange.start && lineNo <= props.highlightRange.end;
  }
  return referencedSet.value.has(lineNo);
}

function openDraft(lineNo: number) {
  if (!props.commentable) return;
  draftLine.value = lineNo;
  draftEndLine.value = lineNo;
  draftBody.value = "";
  draftSeverity.value = "warning";
}

function submitDraft() {
  if (!draftLine.value || !draftBody.value.trim() || !props.path) return;
  const start = Math.min(draftLine.value, draftEndLine.value || draftLine.value);
  const end = Math.max(draftLine.value, draftEndLine.value || draftLine.value);
  emit("addComment", {
    path: props.path,
    startLine: start,
    endLine: end,
    body: draftBody.value.trim(),
    severity: draftSeverity.value,
    origin: "teacher",
  });
  draftLine.value = null;
  draftBody.value = "";
}

async function copyAll() {
  if (copyTimer !== undefined) clearTimeout(copyTimer);
  try {
    await navigator.clipboard.writeText(props.code);
    copied.value = true;
    copyTimer = setTimeout(() => {
      copied.value = false;
      copyTimer = undefined;
    }, 1800);
  } catch {
    copied.value = false;
  }
}

defineExpose({ copyAll, scrollToHighlight });
</script>

<template>
  <div class="code-viewer" :class="{ 'is-light': light, 'is-borderless': borderless }">
    <header v-if="showHeader && path" class="cv-header">
      <span class="cv-path">{{ path }}</span>
      <div class="cv-header-actions">
        <button
          v-if="highlightRange && tokenLines.length > 30"
          type="button"
          class="nb-btn sm"
          :title="`定位到 L${highlightRange.start}–${highlightRange.end}`"
          @click="scrollToHighlight"
        >
          <LocateFixed :size="13" aria-hidden="true" />
          <span>定位 L{{ highlightRange.start }}–{{ highlightRange.end }}</span>
        </button>
        <button type="button" class="nb-btn sm quiet" @click="copyAll">
          <Check v-if="copied" :size="13" aria-hidden="true" />
          <Copy v-else :size="13" aria-hidden="true" />
          <span>{{ copied ? "已复制" : "复制源码" }}</span>
        </button>
      </div>
    </header>
    <div
      ref="scroller"
      class="cv-scroll"
      :style="{ maxHeight }"
      tabindex="0"
      role="region"
      :aria-label="path ? `源码文件 ${path}` : '源码内容'"
    >
      <table class="cv-table">
        <tbody>
          <template v-for="(tokens, idx) in tokenLines" :key="idx">
            <tr
              v-memo="[
                tokens,
                isHighlighted(startLine + idx),
                pulsing && !!highlightRange && startLine + idx >= highlightRange.start && startLine + idx <= highlightRange.end,
                commentsByEndLine.has(startLine + idx),
                lineMarkers[startLine + idx] ?? '',
                commentable,
              ]"
              :data-line="startLine + idx"
              class="cv-row"
              :class="{
                highlight: isHighlighted(startLine + idx),
                'is-focus-pulse':
                  pulsing &&
                  highlightRange &&
                  startLine + idx >= highlightRange.start &&
                  startLine + idx <= highlightRange.end,
                'has-comment': commentsByEndLine.has(startLine + idx),
              }"
            >
              <td class="cv-gutter">
                <button
                  v-if="commentable"
                  type="button"
                  class="cv-add-btn"
                  :aria-label="`在第 ${startLine + idx} 行添加批注`"
                  :title="`在第 ${startLine + idx} 行添加批注`"
                  @click="openDraft(startLine + idx)"
                >
                  <MessageSquarePlus :size="12" aria-hidden="true" />
                </button>
                <span class="cv-ln">{{ startLine + idx }}</span>
              </td>
              <td class="cv-mark" aria-hidden="true">
                {{ lineMarkers[startLine + idx] ?? "" }}
              </td>
              <td class="cv-code">
                <template v-if="tokens.length">
                  <span
                    v-for="(tk, ti) in tokens"
                    :key="ti"
                    :style="tk.color ? { color: tk.color } : undefined"
                    >{{ tk.content }}</span
                  >
                </template>
                <span v-else>&nbsp;</span>
              </td>
            </tr>

            <!-- 已挂载的行内批注 -->
            <tr
              v-for="comment in commentsByEndLine.get(startLine + idx) ?? []"
              :key="comment.id"
              class="cv-comment-row"
            >
              <td colspan="3">
                <div class="cv-comment-card">
                  <div class="cv-comment-head">
                    <span class="cv-comment-badge">
                      <span
                        class="nb-tag"
                        :class="
                          comment.severity === 'issue'
                            ? 'fix'
                            : comment.severity === 'info'
                              ? 'pass'
                              : 'wait'
                        "
                      >
                        {{ comment.origin === "ai_adopted" ? "AI 候选批注" : "教师批注" }}
                      </span>
                      <UserCheck v-if="comment.origin !== 'ai_adopted'" :size="12" aria-hidden="true" />
                      <span class="mono">
                        L{{ comment.startLine
                        }}{{ comment.endLine > comment.startLine ? `–${comment.endLine}` : "" }}
                      </span>
                    </span>
                    <button
                      v-if="!readonlyComments"
                      type="button"
                      class="cv-comment-del"
                      aria-label="删除此行内批注"
                      @click="emit('removeComment', comment.id)"
                    >
                      <Trash2 :size="13" aria-hidden="true" />
                    </button>
                  </div>
                  <p class="cv-comment-body">{{ comment.body }}</p>
                </div>
              </td>
            </tr>

            <!-- 行内批注编辑器 -->
            <tr v-if="draftLine === startLine + idx" class="cv-comment-row">
              <td colspan="3">
                <form class="cv-draft-box" @submit.prevent="submitDraft">
                  <div class="cv-draft-meta">
                    <strong>第 L{{ draftLine }}–L{{ draftEndLine }} 行批注</strong>
                    <label class="cv-draft-end">
                      <span>结束行</span>
                      <input
                        v-model.number="draftEndLine"
                        type="number"
                        :min="draftLine"
                        :max="startLine + tokenLines.length - 1"
                      />
                    </label>
                    <select v-model="draftSeverity" aria-label="批注类型">
                      <option value="issue">需修改</option>
                      <option value="warning">改进建议</option>
                      <option value="info">实现亮点</option>
                    </select>
                  </div>
                  <textarea
                    v-model="draftBody"
                    rows="2"
                    placeholder="填写针对此代码段的批注（学生可直接查看行号定位）…"
                    required
                  />
                  <div class="cv-draft-actions">
                    <button type="button" class="nb-btn sm" @click="draftLine = null">取消</button>
                    <button type="submit" class="nb-btn sm primary">添加批注</button>
                  </div>
                </form>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.code-viewer {
  border: 1px solid var(--rule-strong);
  border-radius: var(--r-panel);
  background: var(--sheet);
  overflow: hidden;
  min-width: 0;
}
.code-viewer.is-borderless {
  border: 0;
  border-radius: 0;
}
.cv-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--rule);
  background: var(--sheet-2);
  font-size: var(--fs-12);
}
.cv-path {
  font-family: var(--font-mono);
  color: var(--ink);
  overflow-wrap: anywhere;
}
.cv-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.cv-scroll {
  overflow: auto;
  position: relative;
  padding: 6px 0 20px;
}
.cv-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 21px;
  tab-size: 2;
  font-variant-ligatures: none;
  font-feature-settings: "liga" 0, "calt" 0;
}
.cv-row:hover {
  background: var(--sheet-2);
}
/* 荧光笔高亮：代码行淡荧光底，行号实荧光底；引用定位时触发柔和脉冲聚焦 */
.cv-row {
  transition: background-color 140ms var(--ease);
}
.cv-row.highlight {
  background: color-mix(in srgb, var(--marker) 52%, var(--sheet));
}
.cv-row.is-focus-pulse {
  animation: nb-code-pulse 860ms var(--ease-expo);
}
.cv-comment-card,
.cv-draft-box {
  animation: nb-revision-settle 260ms var(--ease-expo) both;
}
.cv-gutter {
  position: sticky;
  left: 0;
  width: 48px;
  min-width: 48px;
  padding: 0 8px 0 4px;
  text-align: right;
  user-select: none;
  color: var(--ink-3);
  background: var(--sheet);
  border-right: 1px solid var(--rule);
  white-space: nowrap;
  vertical-align: top;
}
.cv-row:hover .cv-gutter {
  background: var(--sheet-2);
}
.cv-row.highlight .cv-gutter {
  background: var(--marker);
  color: var(--ink);
  font-weight: 700;
  border-right-color: var(--marker-edge);
}
.cv-mark {
  width: 28px;
  min-width: 28px;
  padding: 0 3px 0 6px;
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 700;
  color: var(--amber);
  user-select: none;
  white-space: nowrap;
  vertical-align: top;
}
.cv-add-btn {
  opacity: 0;
  min-height: 20px;
  min-width: 20px;
  padding: 2px;
  margin-right: 3px;
  border: 0;
  border-radius: 3px;
  background: var(--pen-tint);
  color: var(--pen);
  vertical-align: middle;
}
.cv-row:hover .cv-add-btn,
.cv-add-btn:focus-visible {
  opacity: 1;
}
.cv-ln {
  font-variant-numeric: tabular-nums;
}
.cv-code {
  padding: 0 14px 0 4px;
  white-space: pre;
  color: var(--ink);
}
.cv-comment-row td {
  padding: 6px 14px;
  background: var(--sheet-2);
  border-block: 1px solid var(--rule);
}
.cv-comment-card {
  font-family: var(--font-sans);
  padding: 10px 12px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--rule-strong);
  background: var(--sheet);
  max-width: 72ch;
}
.cv-comment-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}
.cv-comment-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-12);
  color: var(--ink-2);
}
.cv-comment-del {
  min-height: 26px;
  min-width: 26px;
  padding: 3px;
  border: 0;
  background: transparent;
  color: var(--ink-3);
}
.cv-comment-del:hover {
  color: var(--red);
}
.cv-comment-body {
  margin: 0;
  font-size: var(--fs-14);
  line-height: 1.6;
  white-space: pre-wrap;
  color: var(--ink);
}
.cv-draft-box {
  font-family: var(--font-sans);
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--pen);
  background: var(--sheet);
  max-width: 68ch;
}
.cv-draft-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: var(--fs-13);
}
.cv-draft-end {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  margin: 0;
}
.cv-draft-end input {
  width: 68px;
  min-height: 30px;
  padding: 2px 6px;
}
.cv-draft-meta select {
  width: auto;
  min-height: 30px;
  padding: 2px 8px;
}
.cv-draft-box textarea {
  min-height: 60px;
  padding: 8px 10px;
  font-size: var(--fs-14);
}
.cv-draft-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
