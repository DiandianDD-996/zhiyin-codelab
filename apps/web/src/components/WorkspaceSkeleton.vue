<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?: "list" | "detail" | "code" | "shell";
    label?: string;
    rows?: number;
  }>(),
  {
    variant: "list",
    label: "正在读取…",
    rows: 4,
  },
);
</script>

<template>
  <div class="ws-skeleton" :class="`ws-skeleton--${variant}`" role="status" aria-live="polite">
    <span class="ws-sr-only">{{ label }}</span>

    <template v-if="variant === 'shell'">
      <div class="ws-shell-box" aria-hidden="true">
        <span class="ws-bar ws-bar--brand" />
        <span class="ws-bar ws-bar--title" />
        <span class="ws-bar ws-bar--sub" />
        <div class="ws-shell-cards">
          <span class="ws-card-ph" />
          <span class="ws-card-ph" />
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'code'">
      <div class="ws-code-box" aria-hidden="true">
        <div class="ws-code-head">
          <span class="ws-bar ws-bar--meta" />
          <span class="ws-bar ws-bar--btn" />
        </div>
        <div class="ws-code-lines">
          <span
            v-for="n in 8"
            :key="n"
            class="ws-bar ws-bar--code"
            :style="{ width: `${42 + ((n * 19) % 48)}%` }"
          />
        </div>
      </div>
    </template>

    <template v-else-if="variant === 'detail'">
      <div class="ws-detail-box" aria-hidden="true">
        <span class="ws-bar ws-bar--kicker" />
        <span class="ws-bar ws-bar--title" />
        <span class="ws-bar ws-bar--sub" />
        <div class="ws-detail-body">
          <span v-for="n in rows" :key="n" class="ws-bar" :style="{ width: `${62 + ((n * 13) % 34)}%` }" />
        </div>
      </div>
    </template>

    <template v-else>
      <div class="ws-list-box" aria-hidden="true">
        <div v-for="n in rows" :key="n" class="ws-list-card">
          <span class="ws-bar ws-bar--kicker" />
          <span class="ws-bar ws-bar--row-title" :style="{ width: `${46 + ((n * 17) % 32)}%` }" />
          <span class="ws-bar ws-bar--meta" />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ws-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
.ws-skeleton {
  position: relative;
  min-width: 0;
}
.ws-skeleton--shell {
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 24px;
}
.ws-shell-box {
  width: min(560px, 100%);
  display: grid;
  gap: 14px;
  padding: 28px;
  border-radius: var(--gl-r-xl, 20px);
  border: 1px solid var(--gl-line, var(--line));
  background: var(--gl-solid, var(--paper));
}
.ws-shell-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 8px;
}
.ws-card-ph {
  display: block;
  height: 76px;
  border-radius: var(--gl-r-md, 12px);
  background: rgb(var(--gl-text-rgb, 140 140 140) / 0.07);
}
.ws-list-box {
  display: grid;
  gap: 12px;
  padding-block: 8px;
}
.ws-list-card {
  display: grid;
  gap: 10px;
  padding: 18px 20px;
  border-radius: var(--gl-r-lg, 16px);
  border: 1px solid var(--gl-line, var(--line));
  background: var(--paper, var(--gl-solid));
}
.ws-detail-box {
  display: grid;
  gap: 12px;
  padding: 16px 0;
}
.ws-detail-body {
  display: grid;
  gap: 10px;
  margin-top: 8px;
}
.ws-code-box {
  margin-top: 10px;
  border-radius: var(--gl-r-sm, 8px);
  border: 1px solid var(--gl-line, var(--line));
  background: var(--canvas, var(--gl-bg));
  padding: 12px;
  display: grid;
  gap: 12px;
}
.ws-code-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.ws-code-lines {
  display: grid;
  gap: 9px;
}
.ws-bar {
  display: block;
  height: 12px;
  border-radius: 6px;
  background: rgb(var(--gl-text-rgb, 140 140 140) / 0.1);
  animation: ws-pulse 1.6s ease-in-out infinite;
}
.ws-bar--brand { width: 120px; height: 14px; }
.ws-bar--title { width: 58%; height: 22px; }
.ws-bar--row-title { height: 18px; }
.ws-bar--sub { width: 82%; height: 12px; }
.ws-bar--kicker { width: 110px; height: 10px; }
.ws-bar--meta { width: 180px; height: 11px; }
.ws-bar--btn { width: 88px; height: 26px; border-radius: 999px; }
.ws-bar--code { height: 13px; }

@keyframes ws-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
</style>
