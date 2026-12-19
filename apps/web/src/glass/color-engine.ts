/**
 * 知因 CodeLab · OKLCH 程序化感知色彩合成引擎（Zero-Dependency Color Science Engine · v3.1）
 * -----------------------------------------------------------------------------------------
 * 核心职责：
 * 1. 在 CIE Oklab / OKLCH 感知均匀色彩空间中实时推导全站 35+ 语义色彩令牌；
 * 2. 通过二分色域映射（Binary Gamut Mapping）确保任意色相角在标准 sRGB 屏幕无溢出失真；
 * 3. 通过 WCAG 2.1 相对亮度闭环校准（Contrast Solver）同时校验纯纸面、次表面（--sheet-2）与
 *    各自浅色底（*-tint）上的对比度，确保正文 ≥ 14:1、辅助字 ≥ 4.8:1、语义徽章与主按钮 ≥ 4.8:1；
 * 4. 严格执行「主交互色与红/绿/琥珀功能语义色分离规则」，避免策展色轴与校勘红/达标绿/待办黄撞车。
 */

export type ChromaticAxisId = "mineral" | "vermilion" | "emerald" | "ochre" | "custom";
export type ContrastProfile = "balanced" | "crisp";

export interface ChromaticAxisPreset {
  id: Exclude<ChromaticAxisId, "custom">;
  name: string;
  subtitle: string;
  primaryHue: number;
  shellHue: number;
  chromaScale: number;
  paperWarmth: number;
  /** [暗舱壳层, 纸面画布, 主交互笔色, 校勘语义红] */
  previewSwatches: [string, string, string, string];
}

export interface ProgrammaticColorConfig {
  axis: ChromaticAxisId;
  customHue: number;
  contrast: ContrastProfile;
}

export interface SynthesizedPaletteTokens {
  cssVars: Record<string, string>;
  metaBg: string;
  audit: {
    primaryHex: string;
    shellHex: string;
    pageHex: string;
    sheetHex: string;
    hue: number;
    bodyContrast: number;
    mutedContrast: number;
    primaryOnSheetContrast: number;
    onPrimaryContrast: number;
  };
}

export const CHROMATIC_AXES: ChromaticAxisPreset[] = [
  {
    id: "mineral",
    name: "玄青光谱",
    subtitle: "深海玄青暗舱配电光靛青主笔，清晰利落的日常批改与投屏配色",
    primaryHue: 263,
    shellHue: 222,
    chromaScale: 1.06,
    paperWarmth: 0.35,
    previewSwatches: ["#0f222d", "#f3f5f7", "#1d56d8", "#c42d22"],
  },
  {
    id: "vermilion",
    name: "松烟墨韵",
    subtitle: "松烟暖炭暗舱配暖宣纸底与深印青墨主笔，突出朱砂红修订笔迹",
    primaryHue: 248,
    shellHue: 42,
    chromaScale: 0.78,
    paperWarmth: 0.85,
    previewSwatches: ["#211b17", "#f7f4ee", "#224e91", "#c42d22"],
  },
  {
    id: "emerald",
    name: "孔雀苍青",
    subtitle: "墨玉深林暗舱配冷矿纸面与远山青蓝主笔，适合长时间源码审阅",
    primaryHue: 218,
    shellHue: 176,
    chromaScale: 0.92,
    paperWarmth: 0.25,
    previewSwatches: ["#0c231f", "#f2f6f5", "#0c6282", "#086b4e"],
  },
  {
    id: "ochre",
    name: "钛金石墨",
    subtitle: "钨钢石墨暗舱配微暖灰纸与星盘钴蓝主笔，沉稳收敛高辨识度",
    primaryHue: 256,
    shellHue: 252,
    chromaScale: 0.86,
    paperWarmth: 0.72,
    previewSwatches: ["#161a24", "#f6f4ef", "#2c509e", "#8f4d06"],
  },
];

/* ==========================================================================
   OKLCH → Linear sRGB → sRGB 色彩科学底层转换
   ========================================================================== */

function oklchToLinearSrgb(L: number, C: number, hDeg: number): [number, number, number] {
  const rad = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [r, g, bl];
}

function inSrgbGamut(rgb: [number, number, number]): boolean {
  const eps = 0.0005;
  return (
    rgb[0] >= -eps &&
    rgb[0] <= 1 + eps &&
    rgb[1] >= -eps &&
    rgb[1] <= 1 + eps &&
    rgb[2] >= -eps &&
    rgb[2] <= 1 + eps
  );
}

function linearToGamma(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

export function oklchToRgb(L: number, C: number, H: number): [number, number, number] {
  const safeL = Math.max(0, Math.min(1, L));
  const normH = ((H % 360) + 360) % 360;
  if (safeL <= 0.001) return [0, 0, 0];
  if (safeL >= 0.999) return [255, 255, 255];

  let low = 0;
  let high = Math.max(0, C);
  let lin = oklchToLinearSrgb(safeL, high, normH);

  if (!inSrgbGamut(lin)) {
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) * 0.5;
      const candidate = oklchToLinearSrgb(safeL, mid, normH);
      if (inSrgbGamut(candidate)) {
        low = mid;
        lin = candidate;
      } else {
        high = mid;
      }
    }
    lin = oklchToLinearSrgb(safeL, low, normH);
  }

  return [
    Math.round(linearToGamma(lin[0]) * 255),
    Math.round(linearToGamma(lin[1]) * 255),
    Math.round(linearToGamma(lin[2]) * 255),
  ];
}

export function rgbToHex(rgb: [number, number, number]): string {
  return (
    "#" +
    rgb
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function rgbTriplet(rgb: [number, number, number]): string {
  return `${rgb[0]} ${rgb[1]} ${rgb[2]}`;
}

export function oklchHex(L: number, C: number, H: number): string {
  return rgbToHex(oklchToRgb(L, C, H));
}

function mixRgb(
  fg: [number, number, number],
  bg: [number, number, number],
  alpha: number,
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

/* ==========================================================================
   WCAG 2.1 相对亮度与多表面对比度数学闭环校准
   ========================================================================== */

export function relativeLuminance(rgb: [number, number, number]): number {
  const chan = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
}

export function contrastRatio(rgbA: [number, number, number], rgbB: [number, number, number]): number {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return Math.round(((bright + 0.05) / (dark + 0.05)) * 100) / 100;
}

/**
 * 自动求解同时满足多个背景参考面最小对比度的感知明度 L，并返回 { rgb, L }
 */
function solveAccessibleLightnessMulti(
  targetL: number,
  C: number,
  H: number,
  againstList: Array<[number, number, number]>,
  minRatio: number,
  direction: "darker" | "lighter",
): { rgb: [number, number, number]; L: number } {
  let L = targetL;
  let rgb = oklchToRgb(L, C, H);
  const passes = (candidate: [number, number, number]) =>
    againstList.every((bg) => contrastRatio(candidate, bg) >= minRatio);
  if (passes(rgb)) return { rgb, L };

  for (let step = 0; step < 34; step++) {
    L = direction === "darker" ? Math.max(0.14, L - 0.016) : Math.min(0.95, L + 0.016);
    rgb = oklchToRgb(L, C, H);
    if (passes(rgb)) break;
  }
  return { rgb, L };
}

/* ==========================================================================
   主合成器：从 (色轴 / 自定义色相, 日夜模式, 对比度档位) 派生完整令牌集
   ========================================================================== */

export function synthesizePaletteTokens(
  config: ProgrammaticColorConfig,
  mode: "paper" | "lamp",
): SynthesizedPaletteTokens {
  const preset =
    config.axis === "custom"
      ? null
      : CHROMATIC_AXES.find((a) => a.id === config.axis) ?? CHROMATIC_AXES[0];

  const primaryHue =
    config.axis === "custom" ? ((config.customHue % 360) + 360) % 360 : preset!.primaryHue;
  const shellHue =
    config.axis === "custom" ? (primaryHue + 332) % 360 : preset!.shellHue;
  const cScale = (preset?.chromaScale ?? 1.02) * (config.contrast === "crisp" ? 1.06 : 1);
  const warmth = preset?.paperWarmth ?? 0.38;
  const isCrisp = config.contrast === "crisp";

  if (mode === "paper") {
    const neutralHue = warmth > 0.6 ? 78 : shellHue;
    const neutralChroma = warmth > 0.6 ? 0.0085 : 0.006;

    const pageRgb = oklchToRgb(isCrisp ? 0.956 : 0.966, neutralChroma, neutralHue);
    const sheetRgb = oklchToRgb(0.997, neutralChroma * 0.25, neutralHue);
    const sheet2Rgb = oklchToRgb(isCrisp ? 0.938 : 0.95, neutralChroma * 1.2, neutralHue);
    const tintRgb = oklchToRgb(0.932, neutralChroma * 1.4, neutralHue);

    const inkRgb = oklchToRgb(0.18, 0.022, shellHue);
    const ink2Rgb = solveAccessibleLightnessMulti(0.35, 0.024, shellHue, [sheetRgb, sheet2Rgb], 7.2, "darker").rgb;
    const ink3Rgb = solveAccessibleLightnessMulti(
      isCrisp ? 0.43 : 0.465,
      0.022,
      shellHue,
      [sheetRgb, sheet2Rgb],
      isCrisp ? 5.6 : 4.9,
      "darker",
    ).rgb;

    const ruleRgb = oklchToRgb(isCrisp ? 0.865 : 0.898, neutralChroma * 1.5, shellHue);
    const ruleStrongRgb = oklchToRgb(isCrisp ? 0.795 : 0.845, neutralChroma * 1.85, shellHue);
    const controlRgb = oklchToRgb(isCrisp ? 0.65 : 0.72, 0.018, shellHue);

    // 承诺式深色玄青/松烟导航壳层（Committed Dark Mineral Shell）
    const coverRgb = oklchToRgb(0.222, 0.032 * Math.min(1.05, cScale), shellHue);
    const coverTopRgb = oklchToRgb(0.244, 0.034 * Math.min(1.05, cScale), shellHue);
    const coverBotRgb = oklchToRgb(0.192, 0.03 * Math.min(1.05, cScale), shellHue);
    const cover2Rgb = oklchToRgb(0.282, 0.036 * Math.min(1.05, cScale), shellHue);
    const coverLineRgb = oklchToRgb(0.312, 0.03 * Math.min(1.05, cScale), shellHue);
    const onCoverRgb = oklchToRgb(0.97, 0.006, neutralHue);
    const onCover2Rgb = solveAccessibleLightnessMulti(0.79, 0.016, shellHue, [coverRgb, cover2Rgb], 5.0, "lighter").rgb;

    // 主笔色：同时确保对纯白纸面、次表面（--sheet-2）、浅主色底（--pen-tint）及按钮纯白字均 ≥ 4.9:1
    const penTintRgb = oklchToRgb(0.958, 0.026 * cScale, primaryHue);
    const onPenRgb: [number, number, number] = [255, 255, 255];
    const penSolved = solveAccessibleLightnessMulti(
      0.505,
      0.195 * cScale,
      primaryHue,
      [sheetRgb, sheet2Rgb, penTintRgb, onPenRgb],
      4.9,
      "darker",
    );
    const penRgb = penSolved.rgb;
    // 顶部渐变色与悬停色严格以求解出的 penSolved.L 为基准，绝不突破白字对比度底线
    const penTopSolved = solveAccessibleLightnessMulti(
      Math.min(0.58, penSolved.L + 0.034),
      0.195 * cScale,
      primaryHue,
      [onPenRgb],
      4.6,
      "darker",
    );
    const penTopRgb = penTopSolved.rgb;
    const penHoverRgb = oklchToRgb(Math.max(0.18, penSolved.L - 0.055), 0.188 * cScale, primaryHue);

    // 语义功能墨水：以各自的 *-tint 浅底 + --sheet-2 + --sheet 为共同基准，确保 .nb-tag 100% 稳过 4.8:1
    const redTintRgb = oklchToRgb(0.964, 0.022, 25);
    const redRgb = solveAccessibleLightnessMulti(0.505, 0.195, 25, [sheetRgb, sheet2Rgb, redTintRgb, onPenRgb], 4.8, "darker").rgb;

    const amberTintRgb = oklchToRgb(0.97, 0.032, 78);
    const amberRgb = solveAccessibleLightnessMulti(0.505, 0.145, 64, [sheetRgb, sheet2Rgb, amberTintRgb], 4.9, "darker").rgb;

    const greenTintRgb = oklchToRgb(0.964, 0.026, 162);
    const greenRgb = solveAccessibleLightnessMulti(0.475, 0.138, 162, [sheetRgb, sheet2Rgb, greenTintRgb], 4.9, "darker").rgb;

    const markerRgb = oklchToRgb(0.958, 0.064, 86);
    const markerEdgeRgb = oklchToRgb(0.66, 0.15, 72);

    const pageHex = rgbToHex(pageRgb);
    const sheetHex = rgbToHex(sheetRgb);
    const primaryHex = rgbToHex(penRgb);
    const shellHex = rgbToHex(coverRgb);

    return {
      metaBg: pageHex,
      audit: {
        primaryHex,
        shellHex,
        pageHex,
        sheetHex,
        hue: Math.round(primaryHue),
        bodyContrast: contrastRatio(inkRgb, sheetRgb),
        mutedContrast: contrastRatio(ink3Rgb, sheetRgb),
        primaryOnSheetContrast: contrastRatio(penRgb, sheetRgb),
        onPrimaryContrast: contrastRatio(onPenRgb, penRgb),
      },
      cssVars: {
        "--chroma-hue": `${Math.round(primaryHue)}`,
        "--shell-hue": `${Math.round(shellHue)}`,
        "--page": pageHex,
        "--sheet": sheetHex,
        "--sheet-2": rgbToHex(sheet2Rgb),
        "--tint": rgbToHex(tintRgb),
        "--ink": rgbToHex(inkRgb),
        "--ink-2": rgbToHex(ink2Rgb),
        "--ink-3": rgbToHex(ink3Rgb),
        "--rule": rgbToHex(ruleRgb),
        "--rule-strong": rgbToHex(ruleStrongRgb),
        "--control": rgbToHex(controlRgb),

        "--cover": shellHex,
        "--cover-bg": `linear-gradient(180deg, ${rgbToHex(coverTopRgb)} 0%, ${rgbToHex(coverBotRgb)} 100%)`,
        "--cover-2": rgbToHex(cover2Rgb),
        "--cover-line": rgbToHex(coverLineRgb),
        "--on-cover": rgbToHex(onCoverRgb),
        "--on-cover-2": rgbToHex(onCover2Rgb),
        "--sidebar-active-bg": `rgb(255 255 255 / 0.12)`,
        "--sidebar-active-border": `rgb(255 255 255 / 0.2)`,
        "--sidebar-active-ink": "#ffffff",
        "--sidebar-accent-bar": rgbToHex(oklchToRgb(0.76, 0.145 * Math.min(1.05, cScale), primaryHue)),

        "--pen": primaryHex,
        "--pen-hover": rgbToHex(penHoverRgb),
        "--pen-bg": `linear-gradient(180deg, ${rgbToHex(penTopRgb)} 0%, ${primaryHex} 100%)`,
        "--pen-bg-hover": `linear-gradient(180deg, ${primaryHex} 0%, ${rgbToHex(penHoverRgb)} 100%)`,
        "--pen-tint": rgbToHex(penTintRgb),
        "--on-pen": "#ffffff",

        "--red": rgbToHex(redRgb),
        "--red-tint": rgbToHex(redTintRgb),
        "--red-btn": rgbToHex(redRgb),
        "--on-red-btn": "#ffffff",
        "--amber": rgbToHex(amberRgb),
        "--amber-tint": rgbToHex(amberTintRgb),
        "--green": rgbToHex(greenRgb),
        "--green-tint": rgbToHex(greenTintRgb),
        "--marker": rgbToHex(markerRgb),
        "--marker-edge": rgbToHex(markerEdgeRgb),

        "--spot-glow": `rgb(${rgbTriplet(penRgb)} / 0.08)`,
        "--spot-border": `rgb(${rgbTriplet(penRgb)} / 0.34)`,
        "--topbar-glass": `rgb(${rgbTriplet(sheetRgb)} / 0.88)`,
        "--shadow-btn-primary": `inset 0 1px 0 rgb(255 255 255 / 0.26), 0 2px 8px -1px rgb(${rgbTriplet(penRgb)} / 0.32)`,
        "--shadow-btn-primary-hover": `inset 0 1px 0 rgb(255 255 255 / 0.34), 0 6px 18px -4px rgb(${rgbTriplet(penRgb)} / 0.42)`,

        "--gl-bg": pageHex,
        "--gl-bg-2": rgbToHex(tintRgb),
        "--gl-surface-rgb": rgbTriplet(sheetRgb),
        "--gl-text-rgb": rgbTriplet(inkRgb),
        "--gl-muted-rgb": rgbTriplet(ink3Rgb),
        "--gl-c1-rgb": rgbTriplet(penRgb),
        "--gl-c2-rgb": rgbTriplet(greenRgb),
        "--gl-c3-rgb": rgbTriplet(penHoverRgb),
        "--gl-c4-rgb": rgbTriplet(amberRgb),
        "--gl-c5-rgb": rgbTriplet(penRgb),
        "--gl-danger-rgb": rgbTriplet(redRgb),
        "--gl-on-c1": "#ffffff",
      },
    };
  }

  // 夜间模式（Lamp · 黑曜光谱台）
  const pageRgb = oklchToRgb(isCrisp ? 0.142 : 0.158, 0.02, shellHue);
  const sheetRgb = oklchToRgb(isCrisp ? 0.19 : 0.206, 0.023, shellHue);
  const sheet2Rgb = oklchToRgb(0.246, 0.026, shellHue);
  const tintRgb = oklchToRgb(0.258, 0.028, shellHue);

  const inkRgb = oklchToRgb(0.966, 0.008, shellHue);
  const ink2Rgb = oklchToRgb(0.862, 0.014, shellHue);
  const ink3Rgb = solveAccessibleLightnessMulti(
    isCrisp ? 0.77 : 0.74,
    0.018,
    shellHue,
    [sheetRgb, sheet2Rgb],
    isCrisp ? 6.0 : 5.2,
    "lighter",
  ).rgb;

  const ruleRgb = oklchToRgb(isCrisp ? 0.325 : 0.292, 0.025, shellHue);
  const ruleStrongRgb = oklchToRgb(isCrisp ? 0.39 : 0.352, 0.028, shellHue);
  const controlRgb = oklchToRgb(0.475, 0.032, shellHue);

  const coverRgb = oklchToRgb(0.132, 0.022, shellHue);
  const coverTopRgb = oklchToRgb(0.148, 0.024, shellHue);
  const coverBotRgb = oklchToRgb(0.118, 0.018, shellHue);
  const cover2Rgb = oklchToRgb(0.212, 0.026, shellHue);
  const coverLineRgb = oklchToRgb(0.265, 0.028, shellHue);
  const onCoverRgb = oklchToRgb(0.964, 0.008, shellHue);
  const onCover2Rgb = solveAccessibleLightnessMulti(0.76, 0.018, shellHue, [coverRgb, cover2Rgb], 5.2, "lighter").rgb;

  const penSolved = solveAccessibleLightnessMulti(
    0.745,
    0.15 * Math.min(1.06, cScale),
    primaryHue,
    [sheetRgb, sheet2Rgb],
    5.4,
    "lighter",
  );
  const penRgb = penSolved.rgb;
  const penHoverRgb = oklchToRgb(Math.min(0.86, penSolved.L + 0.055), 0.132 * cScale, primaryHue);
  const penBotRgb = oklchToRgb(Math.max(0.58, penSolved.L - 0.055), 0.155 * cScale, primaryHue);
  // 动态计算夜间主按钮上的高对比文字色（深墨与按钮亮底确保 ≥ 6.0:1）
  const onPenRgb = solveAccessibleLightnessMulti(0.14, 0.024, primaryHue, [penRgb, penBotRgb], 6.0, "darker").rgb;

  // 夜间语义功能色均经多表面（含各自半透明混合底）闭环求解 ≥ 5.2:1
  const redBase = oklchToRgb(0.75, 0.165, 24);
  const redMixBg = mixRgb(redBase, sheetRgb, 0.18);
  const redRgb = solveAccessibleLightnessMulti(0.76, 0.165, 24, [sheetRgb, sheet2Rgb, redMixBg], 5.2, "lighter").rgb;
  const redBtnRgb = solveAccessibleLightnessMulti(0.49, 0.19, 25, [[255, 255, 255]], 4.9, "darker").rgb;

  const amberBase = oklchToRgb(0.81, 0.148, 76);
  const amberMixBg = mixRgb(amberBase, sheetRgb, 0.18);
  const amberRgb = solveAccessibleLightnessMulti(0.81, 0.148, 76, [sheetRgb, sheet2Rgb, amberMixBg], 5.2, "lighter").rgb;

  const greenBase = oklchToRgb(0.78, 0.142, 162);
  const greenMixBg = mixRgb(greenBase, sheetRgb, 0.18);
  const greenRgb = solveAccessibleLightnessMulti(0.78, 0.142, 162, [sheetRgb, sheet2Rgb, greenMixBg], 5.2, "lighter").rgb;

  const pageHex = rgbToHex(pageRgb);
  const sheetHex = rgbToHex(sheetRgb);
  const primaryHex = rgbToHex(penRgb);
  const shellHex = rgbToHex(coverRgb);
  const onPenHex = rgbToHex(onPenRgb);

  return {
    metaBg: pageHex,
    audit: {
      primaryHex,
      shellHex,
      pageHex,
      sheetHex,
      hue: Math.round(primaryHue),
      bodyContrast: contrastRatio(inkRgb, sheetRgb),
      mutedContrast: contrastRatio(ink3Rgb, sheetRgb),
      primaryOnSheetContrast: contrastRatio(penRgb, sheetRgb),
      onPrimaryContrast: contrastRatio(onPenRgb, penRgb),
    },
    cssVars: {
      "--chroma-hue": `${Math.round(primaryHue)}`,
      "--shell-hue": `${Math.round(shellHue)}`,
      "--page": pageHex,
      "--sheet": sheetHex,
      "--sheet-2": rgbToHex(sheet2Rgb),
      "--tint": rgbToHex(tintRgb),
      "--ink": rgbToHex(inkRgb),
      "--ink-2": rgbToHex(ink2Rgb),
      "--ink-3": rgbToHex(ink3Rgb),
      "--rule": rgbToHex(ruleRgb),
      "--rule-strong": rgbToHex(ruleStrongRgb),
      "--control": rgbToHex(controlRgb),

      "--cover": shellHex,
      "--cover-bg": `linear-gradient(180deg, ${rgbToHex(coverTopRgb)} 0%, ${rgbToHex(coverBotRgb)} 100%)`,
      "--cover-2": rgbToHex(cover2Rgb),
      "--cover-line": rgbToHex(coverLineRgb),
      "--on-cover": rgbToHex(onCoverRgb),
      "--on-cover-2": rgbToHex(onCover2Rgb),
      "--sidebar-active-bg": `rgb(${rgbTriplet(penRgb)} / 0.16)`,
      "--sidebar-active-border": `rgb(${rgbTriplet(penRgb)} / 0.36)`,
      "--sidebar-active-ink": rgbToHex(penHoverRgb),
      "--sidebar-accent-bar": primaryHex,

      "--pen": primaryHex,
      "--pen-hover": rgbToHex(penHoverRgb),
      "--pen-bg": `linear-gradient(180deg, ${primaryHex} 0%, ${rgbToHex(penBotRgb)} 100%)`,
      "--pen-bg-hover": `linear-gradient(180deg, ${rgbToHex(penHoverRgb)} 0%, ${primaryHex} 100%)`,
      "--pen-tint": `rgb(${rgbTriplet(penRgb)} / 0.16)`,
      "--on-pen": onPenHex,

      "--red": rgbToHex(redRgb),
      "--red-tint": `rgb(${rgbTriplet(redRgb)} / 0.16)`,
      "--red-btn": rgbToHex(redBtnRgb),
      "--on-red-btn": "#ffffff",
      "--amber": rgbToHex(amberRgb),
      "--amber-tint": `rgb(${rgbTriplet(amberRgb)} / 0.16)`,
      "--green": rgbToHex(greenRgb),
      "--green-tint": `rgb(${rgbTriplet(greenRgb)} / 0.16)`,
      "--marker": `rgb(${rgbTriplet(amberRgb)} / 0.18)`,
      "--marker-edge": `rgb(${rgbTriplet(amberRgb)} / 0.64)`,

      "--spot-glow": `rgb(${rgbTriplet(penRgb)} / 0.13)`,
      "--spot-border": `rgb(${rgbTriplet(penRgb)} / 0.42)`,
      "--topbar-glass": `rgb(${rgbTriplet(sheetRgb)} / 0.86)`,
      "--shadow-btn-primary": `inset 0 1px 0 rgb(255 255 255 / 0.22), 0 2px 10px rgb(0 0 0 / 0.42)`,
      "--shadow-btn-primary-hover": `inset 0 1px 0 rgb(255 255 255 / 0.3), 0 6px 20px -4px rgb(${rgbTriplet(penRgb)} / 0.4)`,

      "--gl-bg": pageHex,
      "--gl-bg-2": rgbToHex(tintRgb),
      "--gl-surface-rgb": rgbTriplet(sheetRgb),
      "--gl-text-rgb": rgbTriplet(inkRgb),
      "--gl-muted-rgb": rgbTriplet(ink3Rgb),
      "--gl-c1-rgb": rgbTriplet(penRgb),
      "--gl-c2-rgb": rgbTriplet(greenRgb),
      "--gl-c3-rgb": rgbTriplet(penHoverRgb),
      "--gl-c4-rgb": rgbTriplet(amberRgb),
      "--gl-c5-rgb": rgbTriplet(penRgb),
      "--gl-danger-rgb": rgbTriplet(redRgb),
      "--gl-on-c1": onPenHex,
    },
  };
}
