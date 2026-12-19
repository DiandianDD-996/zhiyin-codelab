<!--
  GlThemeSwitcher · 「玄青光谱」OKLCH 程序化色彩合成控制台
  - 完整保留 radiogroup 配色方案（日间 / 夜间 / 跟随系统）与方向键导航无障碍契约；
  - 新增四大策展光谱色轴（玄青光谱 / 朱墨校勘 / 孔雀天体 / 钛金星盘）；
  - 新增 0°–360° 实时连续色相光谱合成器、对比度锐度切换与 WCAG 实时对比度验算遥测面板。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { Sun, Moon, Monitor, RotateCcw, Sliders, Check } from "lucide-vue-next";
import {
  THEMES,
  CHROMATIC_AXES,
  applyTheme,
  applyColorConfig,
  resetColorConfig,
  getTheme,
  getColorConfig,
  getLatestSynthesis,
  onThemeChange,
  type ThemeId,
  type ChromaticAxisId,
  type ContrastProfile,
} from "../../glass/theme";

withDefaults(
  defineProps<{
    variant?: "swatches" | "list" | "popover";
  }>(),
  { variant: "list" },
);

const current = ref<ThemeId>(getTheme());
const colorConfig = ref(getColorConfig());
const synthesis = ref(getLatestSynthesis());

let stopListen: (() => void) | undefined;
onMounted(() => {
  stopListen = onThemeChange((_palette, id, nextSyn) => {
    current.value = id;
    colorConfig.value = getColorConfig();
    if (nextSyn) synthesis.value = nextSyn;
  });
});
onBeforeUnmount(() => {
  stopListen?.();
});

const icons = {
  paper: Sun,
  lamp: Moon,
  system: Monitor,
} as const;

const activeHue = computed(() => synthesis.value.audit.hue);

function pick(id: ThemeId, e: MouseEvent) {
  choose(id, e.currentTarget as HTMLElement);
}
function choose(id: ThemeId, element: HTMLElement) {
  const r = element.getBoundingClientRect();
  applyTheme(id, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
  current.value = id;
}

function selectAxis(axis: ChromaticAxisId, e: MouseEvent) {
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  const preset = CHROMATIC_AXES.find((a) => a.id === axis);
  synthesis.value = applyColorConfig(
    {
      axis,
      ...(preset ? { customHue: preset.primaryHue } : {}),
    },
    { origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, animate: true },
  );
  colorConfig.value = getColorConfig();
}

function onCustomHueInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value);
  synthesis.value = applyColorConfig({ axis: "custom", customHue: val }, { animate: false });
  colorConfig.value = getColorConfig();
}

function setContrast(contrast: ContrastProfile, e: MouseEvent) {
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  synthesis.value = applyColorConfig(
    { contrast },
    { origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, animate: true },
  );
  colorConfig.value = getColorConfig();
}

function handleReset(e: MouseEvent) {
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  synthesis.value = resetColorConfig({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  colorConfig.value = getColorConfig();
}

function navigate(event: KeyboardEvent) {
  const nextKey = ["ArrowRight", "ArrowDown"].includes(event.key);
  const previousKey = ["ArrowLeft", "ArrowUp"].includes(event.key);
  if (!nextKey && !previousKey && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const index = THEMES.findIndex((t) => t.id === current.value);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? THEMES.length - 1
        : (index + (nextKey ? 1 : -1) + THEMES.length) % THEMES.length;
  const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>(
    'button[role="radio"]',
  );
  const button = buttons[next];
  if (button) {
    button.focus({ preventScroll: true });
    choose(THEMES[next].id, button);
  }
}
</script>

<template>
  <!-- 紧凑胶囊模式 -->
  <div
    v-if="variant === 'swatches'"
    class="nb-seg"
    role="radiogroup"
    aria-label="配色方案"
    @keydown="navigate"
  >
    <button
      v-for="t in THEMES"
      :key="t.id"
      type="button"
      role="radio"
      :aria-checked="current === t.id"
      :class="{ 'is-active': current === t.id }"
      :tabindex="current === t.id ? 0 : -1"
      @click="pick(t.id, $event)"
    >
      {{ t.name }}
    </button>
  </div>

  <!-- 顶栏快捷光谱浮层（Popover Studio）或完整实验室面板（List） -->
  <div v-else class="chroma-studio" :class="{ 'is-popover': variant === 'popover' }">
    <!-- 1. 明暗场切换（保留完整无障碍 radiogroup） -->
    <div
      class="gl-theme-list"
      :class="{ 'is-compact': variant === 'popover' }"
      role="radiogroup"
      aria-label="配色方案"
      @keydown="navigate"
    >
      <button
        v-for="t in THEMES"
        :key="t.id"
        v-spotlight
        type="button"
        role="radio"
        class="gl-theme-option"
        :aria-checked="current === t.id"
        :tabindex="current === t.id ? 0 : -1"
        @click="pick(t.id, $event)"
      >
        <span class="theme-chip" :data-mode="t.id" aria-hidden="true">
          <component :is="icons[t.id]" :size="16" />
        </span>
        <span class="theme-copy">
          <span class="theme-title-row">
            <strong>{{ variant === "popover" ? t.name.split(" · ")[0] : t.name }}</strong>
            <span v-if="variant !== 'popover'" class="swatch-dots" aria-hidden="true">
              <i :style="{ background: t.swatch[0] }" />
              <i :style="{ background: t.swatch[2] }" />
              <i :style="{ background: t.swatch[3] }" />
            </span>
          </span>
          <small v-if="variant !== 'popover'">{{ t.description }}</small>
        </span>
      </button>
    </div>

    <!-- 2. 策展主题色轴矩阵 -->
    <div class="chroma-section">
      <div class="chroma-head">
        <span class="chroma-title">
          <Sliders :size="14" aria-hidden="true" />
          主题色轴
        </span>
        <button
          v-if="colorConfig.axis !== 'mineral' || colorConfig.contrast !== 'balanced'"
          type="button"
          class="nb-btn sm quiet reset-link"
          @click="handleReset"
        >
          <RotateCcw :size="12" aria-hidden="true" />恢复默认
        </button>
      </div>

      <div class="axis-grid">
        <button
          v-for="preset in CHROMATIC_AXES"
          :key="preset.id"
          v-spotlight
          type="button"
          class="axis-card"
          :class="{ 'is-selected': colorConfig.axis === preset.id }"
          :aria-pressed="colorConfig.axis === preset.id"
          @click="selectAxis(preset.id, $event)"
        >
          <span class="axis-bar" aria-hidden="true">
            <i :style="{ background: preset.previewSwatches[0] }" />
            <i :style="{ background: preset.previewSwatches[1] }" />
            <i :style="{ background: preset.previewSwatches[2] }" />
            <i :style="{ background: preset.previewSwatches[3] }" />
          </span>
          <span class="axis-meta">
            <strong>
              {{ preset.name }}
              <Check v-if="colorConfig.axis === preset.id" :size="13" aria-hidden="true" />
            </strong>
            <small v-if="variant !== 'popover'">{{ preset.subtitle }}</small>
          </span>
        </button>
      </div>
    </div>

    <!-- 3. 连续色相光谱合成器 + 对比度光学遥测 -->
    <div class="spectrum-lab">
      <div class="spectrum-controls">
        <div class="hue-header">
          <label for="chroma-hue-slider" class="hue-label">
            自定义主色相
            <span class="nb-tag info mono">{{ activeHue }}°</span>
          </label>
          <div class="nb-seg contrast-seg" role="group" aria-label="表面对比度档位">
            <button
              type="button"
              :aria-pressed="colorConfig.contrast === 'balanced'"
              @click="setContrast('balanced', $event)"
            >
              标准柔和
            </button>
            <button
              type="button"
              :aria-pressed="colorConfig.contrast === 'crisp'"
              @click="setContrast('crisp', $event)"
            >
              高对比
            </button>
          </div>
        </div>

        <div class="hue-track-wrap">
          <input
            id="chroma-hue-slider"
            type="range"
            min="0"
            max="359"
            step="1"
            class="hue-slider"
            :value="activeHue"
            aria-label="自定义主色相角（0 至 359 度）"
            @input="onCustomHueInput"
          />
        </div>
      </div>

      <!-- 实时 WCAG 2.1 对比度计算读数证明 -->
      <dl class="contrast-telemetry" aria-label="实时感知对比度验算指标">
        <div>
          <dt>正文对比度</dt>
          <dd>
            <strong class="mono">{{ synthesis.audit.bodyContrast.toFixed(1) }}:1</strong>
            <span class="nb-tag pass">{{ synthesis.audit.bodyContrast >= 7 ? "AAA" : "AA" }}</span>
          </dd>
        </div>
        <div>
          <dt>辅助元信息</dt>
          <dd>
            <strong class="mono">{{ synthesis.audit.mutedContrast.toFixed(1) }}:1</strong>
            <span class="nb-tag pass">{{ synthesis.audit.mutedContrast >= 7 ? "AAA" : synthesis.audit.mutedContrast >= 4.5 ? "AA+" : "AA" }}</span>
          </dd>
        </div>
        <div>
          <dt>主笔色锚点</dt>
          <dd>
            <span class="live-dot" :style="{ background: synthesis.audit.primaryHex }" aria-hidden="true" />
            <strong class="mono">{{ synthesis.audit.primaryHex.toUpperCase() }}</strong>
            <span class="muted xs mono">{{ synthesis.audit.primaryOnSheetContrast.toFixed(1) }}:1</span>
          </dd>
        </div>
      </dl>
    </div>
  </div>
</template>

<style scoped>
.chroma-studio {
  display: grid;
  gap: var(--sp-4);
}
.chroma-studio.is-popover {
  gap: var(--sp-3);
}

.gl-theme-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.gl-theme-list.is-compact {
  gap: 6px;
}
.gl-theme-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-height: 68px;
  padding: 12px 14px;
  border-radius: var(--r-panel);
  border: 1.5px solid transparent;
  background: var(--sheet-2);
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  white-space: normal;
  box-shadow: none;
}
.gl-theme-list.is-compact .gl-theme-option {
  min-height: 44px;
  align-items: center;
  padding: 8px 10px;
  gap: 8px;
  border-radius: var(--r-ctl);
}
.gl-theme-option:hover {
  background: var(--sheet-hover);
  border-color: var(--rule-strong);
}
.gl-theme-option[aria-checked="true"] {
  border-color: var(--pen);
  background: var(--pen-tint);
  box-shadow: none;
}
.theme-chip {
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: var(--r-ctl);
  display: grid;
  place-items: center;
  border: 1px solid var(--rule-strong);
  background: var(--page);
  color: var(--ink-2);
}
.gl-theme-list.is-compact .theme-chip {
  width: 26px;
  height: 26px;
}
.gl-theme-option[aria-checked="true"] .theme-chip {
  border-color: var(--pen);
  color: var(--pen);
  background: var(--sheet);
}
.theme-copy {
  display: grid;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.theme-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.swatch-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.swatch-dots i {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1px solid color-mix(in srgb, var(--ink) 20%, transparent);
  display: inline-block;
}
.theme-copy strong {
  font-size: var(--fs-14);
  font-weight: 600;
  color: var(--ink);
}
.gl-theme-list.is-compact .theme-copy strong {
  font-size: var(--fs-13);
}
.theme-copy small {
  font-size: var(--fs-12);
  font-weight: 400;
  color: var(--ink-2);
  line-height: 1.45;
}

/* 策展色轴网格 */
.chroma-section {
  display: grid;
  gap: 10px;
  padding-top: var(--sp-3);
  border-top: 1px solid var(--rule);
}
.chroma-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.chroma-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-13);
  font-weight: 700;
  color: var(--ink);
}
.reset-link {
  min-height: 28px;
  padding: 0 8px;
  font-size: var(--fs-12);
}

.axis-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.chroma-studio.is-popover .axis-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.axis-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 10px 12px;
  min-height: 52px;
  border-radius: var(--r-ctl);
  border: 1.5px solid transparent;
  background: var(--sheet-2);
  text-align: left;
  white-space: normal;
  box-shadow: none;
}
.axis-card:hover {
  background: var(--sheet-hover);
  border-color: var(--rule-strong);
}
.axis-card.is-selected {
  border-color: var(--pen);
  background: var(--pen-tint);
}
.axis-bar {
  display: grid;
  grid-template-columns: 1.4fr 1.2fr 1fr 0.7fr;
  height: 8px;
  width: 100%;
  border-radius: 4px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--ink) 12%, transparent);
}
.axis-bar i {
  display: block;
  height: 100%;
}
.axis-meta {
  display: grid;
  gap: 3px;
}
.axis-meta strong {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--fs-13);
  font-weight: 700;
  color: var(--ink);
}
.axis-meta small {
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-2);
  font-weight: 400;
}

/* 连续光谱合成器与遥测条 */
.spectrum-lab {
  display: grid;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--r-ctl);
  background: var(--sheet-2);
  border: 0;
}
.spectrum-controls {
  display: grid;
  gap: 10px;
}
.hue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.hue-label {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  font-size: var(--fs-13);
  font-weight: 600;
  color: var(--ink);
  margin: 0;
}
.contrast-seg {
  border: 0;
  box-shadow: none;
  background: color-mix(in srgb, var(--sheet) 70%, var(--sheet-2));
}
.contrast-seg button {
  min-height: 28px;
  padding: 0 10px;
  font-size: var(--fs-12);
}
.hue-track-wrap {
  display: flex;
  align-items: center;
}
.hue-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 12px;
  min-height: 12px;
  padding: 0;
  border-radius: 999px;
  border: 0;
  background: linear-gradient(
    90deg,
    oklch(0.62 0.19 0),
    oklch(0.66 0.18 45),
    oklch(0.74 0.16 95),
    oklch(0.64 0.17 150),
    oklch(0.62 0.16 210),
    oklch(0.56 0.19 255),
    oklch(0.58 0.2 310),
    oklch(0.62 0.19 360)
  );
  cursor: pointer;
  box-shadow: inset 0 1px 2px rgb(0 0 0 / 0.18);
}
.hue-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #ffffff;
  border: 2.5px solid var(--pen);
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.28);
  transition: transform 140ms var(--ease-spring);
}
.hue-slider::-webkit-slider-thumb:hover {
  transform: scale(1.14);
}
.hue-slider::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #ffffff;
  border: 2.5px solid var(--pen);
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.28);
}

.contrast-telemetry {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px dashed var(--rule-strong);
}
.contrast-telemetry > div {
  min-width: 0;
}
.contrast-telemetry dt {
  font-size: 12px;
  color: var(--ink-3);
  margin-bottom: 3px;
}
.contrast-telemetry dd {
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: var(--fs-13);
  color: var(--ink);
}
.live-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: none;
  border: 1px solid color-mix(in srgb, var(--ink) 20%, transparent);
}

@media (max-width: 860px) {
  .gl-theme-list:not(.is-compact) {
    grid-template-columns: minmax(0, 1fr);
  }
  .axis-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 560px) {
  .axis-grid,
  .contrast-telemetry {
    grid-template-columns: minmax(0, 1fr);
  }
  .gl-theme-list.is-compact {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
