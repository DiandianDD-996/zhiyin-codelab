import type { HighlighterCore, LanguageRegistration, ThemedToken } from "shiki/core";
import { contrastRatio, rgbToHex } from "../glass/color-engine";

export type HighlightLang =
  | "typescript"
  | "javascript"
  | "vue"
  | "html"
  | "css"
  | "json"
  | "python"
  | "java"
  | "c"
  | "cpp"
  | "go"
  | "sql"
  | "markdown"
  | "bash"
  | "plaintext";

const EXT_TO_LANG: Record<string, HighlightLang> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  vue: "vue",
  html: "html",
  htm: "html",
  xml: "html",
  svg: "html",
  css: "css",
  scss: "css",
  less: "css",
  json: "json",
  jsonc: "json",
  py: "python",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  go: "go",
  sql: "sql",
  md: "markdown",
  markdown: "markdown",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
};

// Fine-grained language loaders: only the 14 teaching languages are bundled as lazy chunks.
const LANG_LOADERS: Record<
  Exclude<HighlightLang, "plaintext">,
  () => Promise<{ default: LanguageRegistration[] }>
> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
};

let highlighterPromise: Promise<HighlighterCore> | undefined;
const loadedLangs = new Set<string>();

async function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
      import("shiki/themes/github-light-high-contrast.mjs"),
      import("shiki/themes/github-dark-high-contrast.mjs"),
    ]).then(([core, engineMod, lightTheme, darkTheme]) =>
      core.createHighlighterCore({
        themes: [lightTheme.default, darkTheme.default],
        langs: [],
        engine: engineMod.createJavaScriptRegexEngine({ forgiving: true }),
      }),
    );
  }
  return highlighterPromise;
}

export function detectLanguage(filePath?: string): HighlightLang {
  if (!filePath) return "plaintext";
  const base = filePath.split("/").pop() ?? filePath;
  const ext = base.includes(".") ? base.split(".").pop()?.toLowerCase() ?? "" : "";
  return EXT_TO_LANG[ext] ?? "plaintext";
}

export interface SimpleToken {
  content: string;
  color?: string;
}

export function plainTokens(code: string): SimpleToken[][] {
  return code.split("\n").map((line) => [{ content: line }]);
}

// 对比度钳制缓存：确保每个语法高亮 token 在纸面、黑曜底与荧光引用底上均稳超 WCAG AA 4.5:1
const tokenColorCache = new Map<string, string>();
const LIGHT_WORST_BGS: Array<[number, number, number]> = [
  [252, 253, 254], // --sheet
  [254, 242, 192], // --marker 荧光高亮底
];
const DARK_WORST_BGS: Array<[number, number, number]> = [
  [17, 29, 39],    // --sheet (lamp)
  [60, 62, 52],    // --sheet 叠加 18% 荧光黄高亮底
];

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return null;
}

function ensureTokenContrast(rawColor: string | undefined, light: boolean): string | undefined {
  if (!rawColor) return undefined;
  const key = `${light ? "L" : "D"}:${rawColor}`;
  const cached = tokenColorCache.get(key);
  if (cached) return cached;

  const parsed = parseHexRgb(rawColor);
  if (!parsed) return rawColor;
  const refs = light ? LIGHT_WORST_BGS : DARK_WORST_BGS;
  const minRatio = light ? 4.85 : 5.0;
  const passes = (rgb: [number, number, number]) =>
    refs.every((bg) => contrastRatio(rgb, bg) >= minRatio);

  if (passes(parsed)) {
    tokenColorCache.set(key, rawColor);
    return rawColor;
  }

  let [r, g, b] = parsed;
  for (let step = 0; step < 18; step++) {
    if (light) {
      r = Math.max(0, Math.round(r * 0.86));
      g = Math.max(0, Math.round(g * 0.86));
      b = Math.max(0, Math.round(b * 0.86));
    } else {
      r = Math.min(255, Math.round(r + (255 - r) * 0.16));
      g = Math.min(255, Math.round(g + (255 - g) * 0.16));
      b = Math.min(255, Math.round(b + (255 - b) * 0.16));
    }
    if (passes([r, g, b])) break;
  }
  const fixed = rgbToHex([r, g, b]);
  tokenColorCache.set(key, fixed);
  return fixed;
}

/**
 * 按行将代码分词为带颜色的 token 列表。
 * 超大文件（> 2500 行或 > 160 KB）或未识别后缀自动降级为纯文本，确保界面流畅。
 */
export async function highlightCodeLines(
  code: string,
  filePath: string | undefined,
  light: boolean,
): Promise<SimpleToken[][]> {
  const lang = detectLanguage(filePath);
  if (lang === "plaintext" || code.length > 160_000 || code.split("\n").length > 2500) {
    return plainTokens(code);
  }
  try {
    const hl = await getHighlighter();
    if (!loadedLangs.has(lang)) {
      const loader = LANG_LOADERS[lang];
      if (!loader) return plainTokens(code);
      const grammar = await loader();
      await hl.loadLanguage(grammar.default);
      loadedLangs.add(lang);
    }
    const theme = light ? "github-light-high-contrast" : "github-dark-high-contrast";
    const { tokens } = hl.codeToTokens(code, { lang, theme });
    return tokens.map((line: ThemedToken[]) =>
      line.map((t) => ({
        content: t.content,
        color: ensureTokenContrast(t.color, light),
      })),
    );
  } catch {
    return plainTokens(code);
  }
}
