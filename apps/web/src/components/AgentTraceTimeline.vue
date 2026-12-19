<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Check, AlertTriangle, Loader2 } from "lucide-vue-next";

export interface TraceEventItem {
  stage: string;
  label: string;
  at?: string;
  detail?: Record<string, unknown>;
}

const props = withDefaults(
  defineProps<{
    analysisId?: string;
    status?: string;
    initialEvents?: TraceEventItem[];
    stream?: boolean;
  }>(),
  {
    initialEvents: () => [],
    stream: true,
  },
);

const emit = defineEmits<{
  done: [payload: { status: string; failureCode?: string | null }];
}>();

const events = ref<TraceEventItem[]>([...props.initialEvents]);
const liveStatus = ref(props.status ?? "");
const expanded = ref(false);
let source: EventSource | undefined;

function stopStream() {
  if (source) {
    source.close();
    source = undefined;
  }
}

function startStream() {
  stopStream();
  if (!props.stream || !props.analysisId) return;
  if (!["queued", "running"].includes(props.status ?? "")) return;
  if (typeof EventSource === "undefined") return;

  const es = new EventSource(`/api/v2/course-analyses/${props.analysisId}/stream`);
  source = es;

  const seen = new Set(events.value.map((e) => `${e.stage}:${e.at ?? e.label}`));

  es.addEventListener("trace", (ev) => {
    try {
      const item = JSON.parse((ev as MessageEvent).data) as TraceEventItem;
      const key = `${item.stage}:${item.at ?? item.label}`;
      if (!seen.has(key)) {
        seen.add(key);
        events.value = [...events.value, item];
      }
    } catch {
      /* ignore malformed SSE frame */
    }
  });

  es.addEventListener("status", (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data);
      if (payload.status) liveStatus.value = payload.status;
    } catch {
      /* ignore */
    }
  });

  es.addEventListener("done", (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data);
      liveStatus.value = payload.status ?? liveStatus.value;
      emit("done", payload);
    } catch {
      emit("done", { status: liveStatus.value });
    }
    stopStream();
  });

  es.onerror = () => {
    /* SSE transient error */
  };
}

watch(
  () => props.initialEvents,
  (next) => {
    if (next?.length && next.length >= events.value.length) {
      events.value = [...next];
    }
  },
  { deep: true },
);

watch(
  () => [props.analysisId, props.status] as const,
  ([id, st], prev) => {
    const oldId = prev?.[0];
    if (id !== oldId) {
      events.value = [...props.initialEvents];
      expanded.value = false;
    }
    liveStatus.value = st ?? "";
    if (st && ["queued", "running"].includes(st)) startStream();
    else stopStream();
  },
  { immediate: true },
);

onBeforeUnmount(stopStream);

const isRunning = computed(() => ["queued", "running"].includes(liveStatus.value));
const hasGuardFail = computed(() => events.value.some((e) => e.stage === "guard_failed"));

const fmtTime = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleTimeString("zh-CN", {
        hour12: false,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";

const compactSummary = computed(() => {
  if (isRunning.value) {
    const last = events.value[events.value.length - 1];
    return last?.label ?? (liveStatus.value === "queued" ? "排队等待执行…" : "正在读取快照并生成候选…");
  }
  if (!events.value.length) return "权限与快照核验 → 按评价标准比对 → 行号校验通过";
  const stepText = events.value
    .slice(0, 4)
    .map((e) => e.label.replace(/[。.]$/, ""))
    .join(" → ");
  const firstAt = fmtTime(events.value[0]?.at);
  const lastAt = fmtTime(events.value[events.value.length - 1]?.at);
  const span = firstAt && lastAt && firstAt !== lastAt ? ` · ${firstAt}–${lastAt}` : firstAt ? ` · ${firstAt}` : "";
  return `${stepText}${span}`;
});
</script>

<template>
  <div v-if="events.length || isRunning" class="trail-wrap" role="region" aria-label="候选生成记录">
    <div class="trail">
      <Loader2 v-if="isRunning" :size="14" class="t-ic spin" aria-hidden="true" />
      <AlertTriangle v-else-if="hasGuardFail" :size="14" class="t-ic fail" aria-hidden="true" />
      <Check v-else :size="14" class="t-ic ok" aria-hidden="true" />
      <span class="trail-copy">
        <b>候选生成记录</b>
        <span>{{ compactSummary }}</span>
      </span>
      <button
        v-if="events.length > 1"
        type="button"
        class="trail-toggle"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? "收起" : "展开" }}
      </button>
    </div>

    <ol v-if="expanded || isRunning" class="trail-list">
      <li
        v-for="(item, idx) in events"
        :key="`${item.stage}-${idx}`"
        :class="{ 'is-fail': item.stage === 'guard_failed' }"
      >
        <span>{{ item.label }}</span>
        <time v-if="item.at" class="mono">{{ fmtTime(item.at) }}</time>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.trail-wrap {
  border: 1px dashed var(--rule-strong);
  border-radius: var(--r-ctl);
  background: var(--sheet);
  padding: 8px 10px;
  font-size: var(--fs-12);
  color: var(--ink-3);
}
.trail {
  display: flex;
  align-items: center;
  gap: 6px;
  line-height: 1.5;
}
.t-ic {
  flex: none;
}
.t-ic.ok {
  color: var(--green);
}
.t-ic.fail {
  color: var(--red);
}
.trail-copy {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.trail-copy b {
  color: var(--ink-2);
  font-weight: 600;
  margin-right: 6px;
}
.trail-toggle {
  flex: none;
  min-height: 22px;
  min-width: 0;
  padding: 0 4px;
  border: 0;
  background: transparent;
  color: var(--pen);
  font-size: var(--fs-12);
  font-weight: 500;
  text-decoration: underline;
  cursor: pointer;
}
.trail-toggle:hover {
  background: transparent;
  color: var(--pen-hover);
}
.trail-list {
  list-style: none;
  margin: 8px 0 0;
  padding: 8px 0 0;
  border-top: 1px dashed var(--rule);
  display: grid;
  gap: 4px;
}
.trail-list li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--ink-2);
}
.trail-list li.is-fail {
  color: var(--red);
}
.trail-list time {
  flex: none;
  color: var(--ink-3);
}
.spin {
  animation: trail-spin 1s linear infinite;
}
@keyframes trail-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
