/**
 * 知因 CodeLab · 「玄青光谱」外观与 OKLCH 程序化色彩运行时
 * - 三项明暗场偏好：paper（日间 · 暖矿纸面 × 玄青暗舱）/ lamp（夜间 · 黑曜光谱）/ system（跟随系统）
 * - 四套策展光谱色轴 + 0°–360° 连续色相实时合成与对比度档位调节
 * - View Transitions 光学棱镜光圈切换动效
 */

import {
  CHROMATIC_AXES,
  synthesizePaletteTokens,
  type ChromaticAxisId,
  type ContrastProfile,
  type ProgrammaticColorConfig,
  type SynthesizedPaletteTokens,
} from "./color-engine";

export {
  CHROMATIC_AXES,
  type ChromaticAxisId,
  type ContrastProfile,
  type ProgrammaticColorConfig,
  type SynthesizedPaletteTokens,
};

export type ThemeId = "paper" | "lamp" | "system";
export type ResolvedTheme = "paper" | "lamp";
export type RGB = [number, number, number];

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  description: string;
  mode: "light" | "dark" | "system";
  /** [纸底, 单页, 暗舱壳层, 主笔色, 校勘红] */
  swatch: [string, string, string, string, string];
}

export interface Palette {
  bg: RGB;
  c1: RGB;
  c2: RGB;
  c3: RGB;
  c4: RGB;
  c5: RGB;
  text: RGB;
  muted: RGB;
  surface: RGB;
}

export const THEMES: ThemeMeta[] = [
  {
    id: "paper",
    name: "日间模式",
    description: "深玄青侧栏配高对比白底纸面，适合教室投屏与日间批改",
    mode: "light",
    swatch: ["#f3f5f7", "#fcfdfe", "#0f222d", "#1d56d8", "#c42d22"],
  },
  {
    id: "lamp",
    name: "夜间模式",
    description: "低眩光深色底面配清晰高亮字阶，适合夜间长时源码复核",
    mode: "dark",
    swatch: ["#0a1218", "#111d27", "#080f15", "#64a6ff", "#ff8075"],
  },
  {
    id: "system",
    name: "跟随系统",
    description: "根据操作系统明暗外观自动切换日间与夜间模式",
    mode: "system",
    swatch: ["#f3f5f7", "#0a1218", "#0f222d", "#1d56d8", "#64a6ff"],
  },
];

export const DEFAULT_THEME: ThemeId = "paper";
export const DEFAULT_COLOR_CONFIG: ProgrammaticColorConfig = {
  axis: "mineral",
  customHue: 263,
  contrast: "balanced",
};

const STORAGE_KEY = "codelab-theme";
const COLOR_CONFIG_KEY = "codelab-chroma-config";
const EVENT = "gl:theme";
const LEGACY_DARK = new Set(["bronze", "celadon", "ochre", "rose"]);
const LEGACY_LIGHT = new Set(["studio"]);

const isBrowser = typeof window !== "undefined";
let currentPreference: ThemeId = DEFAULT_THEME;
let currentColorConfig: ProgrammaticColorConfig = { ...DEFAULT_COLOR_CONFIG };
let latestSynthesis: SynthesizedPaletteTokens = synthesizePaletteTokens(
  DEFAULT_COLOR_CONFIG,
  "paper",
);
let mediaListenerInstalled = false;

/** 是否要求减少动态效果 */
export const prefersReducedMotion = (): boolean =>
  isBrowser && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 是否为精确指针（鼠标/触控板） */
export const hasFinePointer = (): boolean =>
  isBrowser && matchMedia("(hover: hover) and (pointer: fine)").matches;

function normalizePreference(raw: unknown): ThemeId {
  if (raw === "paper" || raw === "lamp" || raw === "system") return raw;
  if (typeof raw === "string") {
    if (LEGACY_DARK.has(raw)) return "lamp";
    if (LEGACY_LIGHT.has(raw)) return "paper";
  }
  return DEFAULT_THEME;
}

function normalizeColorConfig(raw: unknown): ProgrammaticColorConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_COLOR_CONFIG };
  const obj = raw as Partial<ProgrammaticColorConfig>;
  const validAxes = new Set<ChromaticAxisId>(["mineral", "vermilion", "emerald", "ochre", "custom"]);
  const axis: ChromaticAxisId =
    obj.axis && validAxes.has(obj.axis) ? obj.axis : DEFAULT_COLOR_CONFIG.axis;
  const customHue =
    typeof obj.customHue === "number" && Number.isFinite(obj.customHue)
      ? ((Math.round(obj.customHue) % 360) + 360) % 360
      : DEFAULT_COLOR_CONFIG.customHue;
  const contrast: ContrastProfile = obj.contrast === "crisp" ? "crisp" : "balanced";
  return { axis, customHue, contrast };
}

export function resolveTheme(pref: ThemeId): ResolvedTheme {
  if (pref === "paper" || pref === "lamp") return pref;
  if (!isBrowser) return "paper";
  return matchMedia("(prefers-color-scheme: dark)").matches ? "lamp" : "paper";
}

export function getTheme(): ThemeId {
  if (!isBrowser) return DEFAULT_THEME;
  return currentPreference;
}

export function getResolvedTheme(): ResolvedTheme {
  if (!isBrowser) return "paper";
  const dom = document.documentElement.dataset.theme;
  if (dom === "lamp" || dom === "paper") return dom;
  return resolveTheme(currentPreference);
}

export function getColorConfig(): ProgrammaticColorConfig {
  return { ...currentColorConfig };
}

export function getLatestSynthesis(): SynthesizedPaletteTokens {
  return latestSynthesis;
}

export const isLightTheme = (id: ThemeId = currentPreference): boolean =>
  resolveTheme(id) === "paper";

function syncDocumentTokens(resolved: ResolvedTheme, pref: ThemeId): void {
  latestSynthesis = synthesizePaletteTokens(currentColorConfig, resolved);
  if (!isBrowser) return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePref = pref;
  root.dataset.chromaAxis = currentColorConfig.axis;
  root.dataset.contrast = currentColorConfig.contrast;

  for (const [key, val] of Object.entries(latestSynthesis.cssVars)) {
    root.style.setProperty(key, val);
  }
  root.style.background = latestSynthesis.metaBg;
  root.style.colorScheme = resolved === "paper" ? "light" : "dark";
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute("content", latestSynthesis.metaBg);
}

function installSystemThemeListener(): void {
  if (!isBrowser || mediaListenerInstalled) return;
  mediaListenerInstalled = true;
  const mql = matchMedia("(prefers-color-scheme: dark)");
  const handler = () => {
    if (currentPreference !== "system") return;
    const resolved = resolveTheme("system");
    syncDocumentTokens(resolved, "system");
    dispatchThemeEvent(resolved);
  };
  mql.addEventListener?.("change", handler);
}

function dispatchThemeEvent(resolved: ResolvedTheme): void {
  if (!isBrowser) return;
  window.dispatchEvent(
    new CustomEvent(EVENT, {
      detail: {
        palette: readPalette(),
        id: currentPreference,
        resolved,
        colorConfig: getColorConfig(),
        synthesis: latestSynthesis,
      },
    }),
  );
}

/** 应用启动时调用一次：恢复外观与程序化光谱配置 */
export function initTheme(): ThemeId {
  if (!isBrowser) return DEFAULT_THEME;
  let savedTheme: string | null = null;
  let savedConfig: unknown = null;
  try {
    savedTheme = localStorage.getItem(STORAGE_KEY);
    const rawCfg = localStorage.getItem(COLOR_CONFIG_KEY);
    if (rawCfg) savedConfig = JSON.parse(rawCfg);
  } catch {
    /* 隐私模式等情况下 localStorage 不可用 */
  }
  const normalized = normalizePreference(savedTheme);
  currentPreference = normalized;
  currentColorConfig = normalizeColorConfig(savedConfig);

  if (savedTheme && savedTheme !== normalized) {
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      /* 忽略 */
    }
  }
  const resolved = resolveTheme(normalized);
  syncDocumentTokens(resolved, normalized);
  installSystemThemeListener();
  return normalized;
}

function parseTriplet(v: string): RGB {
  const n = v.trim().split(/\s+/).map(Number);
  return n.length === 3 && n.every((x) => !Number.isNaN(x)) ? (n as RGB) : [255, 255, 255];
}
function parseHex(v: string): RGB {
  const h = v.trim().replace("#", "");
  return h.length === 6
    ? ([0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB)
    : [245, 246, 248];
}

export function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const t = (name: string) => parseTriplet(cs.getPropertyValue(name));
  return {
    bg: parseHex(cs.getPropertyValue("--gl-bg")),
    c1: t("--gl-c1-rgb"),
    c2: t("--gl-c2-rgb"),
    c3: t("--gl-c3-rgb"),
    c4: t("--gl-c4-rgb"),
    c5: t("--gl-c5-rgb"),
    text: t("--gl-text-rgb"),
    muted: t("--gl-muted-rgb"),
    surface: t("--gl-surface-rgb"),
  };
}

export function onThemeChange(
  cb: (p: Palette, id: ThemeId, synthesis?: SynthesizedPaletteTokens) => void,
): () => void {
  const h = (
    e: Event,
  ) => {
    const d = (
      e as CustomEvent<{
        palette: Palette;
        id: ThemeId;
        synthesis: SynthesizedPaletteTokens;
      }>
    ).detail;
    cb(d.palette, d.id, d.synthesis);
  };
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

type DocumentWithVT = Document & {
  startViewTransition?: (cb: () => void) => ViewTransitionLike;
};

function runPrismaticTransition(commit: () => void, origin?: { x: number; y: number }): void {
  const doc = document as DocumentWithVT;
  if (origin && !prefersReducedMotion() && typeof doc.startViewTransition === "function") {
    const x = Math.max(0, Math.min(window.innerWidth, origin.x));
    const y = Math.max(0, Math.min(window.innerHeight, origin.y));
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    document.documentElement.dataset.themeTransition = "circle";
    try {
      const vt = doc.startViewTransition(() => {
        commit();
      });
      vt.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${maxRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 400,
              easing: "cubic-bezier(0.16, 1, 0.3, 1)",
              pseudoElement: "::view-transition-new(root)",
            },
          );
        })
        .catch(() => {
          /* 忽略中止 */
        });
      vt.finished.finally(() => {
        delete document.documentElement.dataset.themeTransition;
      });
      return;
    } catch {
      delete document.documentElement.dataset.themeTransition;
    }
  }
  commit();
}

/** 切换明暗场外观偏好 */
export function applyTheme(id: ThemeId, origin?: { x: number; y: number }): void {
  if (!isBrowser) return;
  const prevResolved = getResolvedTheme();
  const next = normalizePreference(id);
  currentPreference = next;
  const resolved = resolveTheme(next);
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* 忽略 */
  }

  const commit = () => {
    syncDocumentTokens(resolved, next);
    dispatchThemeEvent(resolved);
  };

  if (resolved !== prevResolved) {
    runPrismaticTransition(commit, origin);
  } else {
    commit();
  }
}

/** 更新程序化光谱配置（支持实时拖拽无过渡高频合成，或点击色轴播放棱镜扩散） */
export function applyColorConfig(
  patch: Partial<ProgrammaticColorConfig>,
  options: { origin?: { x: number; y: number }; animate?: boolean } = {},
): SynthesizedPaletteTokens {
  const prevAxis = currentColorConfig.axis;
  const prevContrast = currentColorConfig.contrast;
  currentColorConfig = normalizeColorConfig({ ...currentColorConfig, ...patch });
  if (isBrowser) {
    try {
      localStorage.setItem(COLOR_CONFIG_KEY, JSON.stringify(currentColorConfig));
    } catch {
      /* 忽略 */
    }
  }
  const resolved = getResolvedTheme();
  const commit = () => {
    syncDocumentTokens(resolved, currentPreference);
    dispatchThemeEvent(resolved);
  };

  const shouldAnimate =
    options.animate &&
    options.origin &&
    (prevAxis !== currentColorConfig.axis || prevContrast !== currentColorConfig.contrast);

  if (isBrowser && shouldAnimate) {
    runPrismaticTransition(commit, options.origin);
  } else {
    commit();
  }
  return latestSynthesis;
}

export function resetColorConfig(origin?: { x: number; y: number }): SynthesizedPaletteTokens {
  return applyColorConfig(DEFAULT_COLOR_CONFIG, { origin, animate: true });
}

export function toggleLightDark(origin?: { x: number; y: number }): ThemeId {
  const next: ThemeId = getResolvedTheme() === "paper" ? "lamp" : "paper";
  applyTheme(next, origin);
  return next;
}
