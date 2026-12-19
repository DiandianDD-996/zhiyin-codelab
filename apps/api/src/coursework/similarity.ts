/**
 * 轻量级纯 TypeScript 代码结构相似度线索检测器（Token 归一化 + Winnowing 指纹）。
 * 严格遵循“先看证据，再作判断”：
 * - 自动剥离注释、空白，归一化标识符与字面量，抵抗简单改变量名/重排版；
 * - 强制排除教师下发的 starter 模板代码指纹，防止模板代码导致误报；
 * - 仅输出高结构重合线索与文件证据，绝不自动定性“抄袭”或自动扣分。
 */

const KEYWORDS = new Set([
  "if", "else", "for", "while", "do", "switch", "case", "break", "continue",
  "return", "function", "const", "let", "var", "class", "extends", "new",
  "try", "catch", "finally", "throw", "async", "await", "import", "export",
  "from", "default", "interface", "type", "enum", "public", "private",
  "protected", "static", "void", "int", "float", "double", "char", "bool",
  "boolean", "string", "def", "elif", "pass", "lambda", "with", "as", "in",
  "not", "and", "or", "true", "false", "null", "undefined", "None", "True",
  "False", "struct", "impl", "fn", "match", "pub", "ref", "computed", "watch",
]);

function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/#[^\n]*/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

export function normalizeCodeTokens(code: string): string[] {
  const cleaned = stripComments(code);
  const tokens: string[] = [];
  const regex =
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$][A-Za-z0-9_$]*|\d+(?:\.\d+)?|[{}()[\];,.:?+\-*/%=!<>&|^~]+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const raw = match[0];
    if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith("`")) {
      tokens.push("$STR");
    } else if (/^\d/.test(raw)) {
      tokens.push("$NUM");
    } else if (/^[A-Za-z_$]/.test(raw)) {
      tokens.push(KEYWORDS.has(raw) ? raw : "$ID");
    } else {
      tokens.push(raw);
    }
  }
  return tokens;
}

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function extractFingerprints(
  tokens: string[],
  k = 7,
  windowSize = 4,
): Set<number> {
  const fingerprints = new Set<number>();
  if (tokens.length < k) return fingerprints;
  const hashes: number[] = [];
  for (let i = 0; i <= tokens.length - k; i++) {
    hashes.push(fnv1a(tokens.slice(i, i + k).join(" ")));
  }
  if (hashes.length <= windowSize) {
    let min = hashes[0];
    for (const h of hashes) if (h < min) min = h;
    fingerprints.add(min);
    return fingerprints;
  }
  let lastMinIdx = -1;
  for (let start = 0; start <= hashes.length - windowSize; start++) {
    let minVal = hashes[start];
    let minIdx = start;
    for (let j = start + 1; j < start + windowSize; j++) {
      if (hashes[j] <= minVal) {
        minVal = hashes[j];
        minIdx = j;
      }
    }
    if (minIdx !== lastMinIdx) {
      fingerprints.add(minVal);
      lastMinIdx = minIdx;
    }
  }
  return fingerprints;
}

export interface SubmissionCodeBundle {
  submissionId: string;
  subjectId: string;
  subjectName: string;
  sequence: number;
  files: Record<string, string>;
}

export interface SimilarityPairResult {
  leftSubmissionId: string;
  rightSubmissionId: string;
  leftSubjectName: string;
  rightSubjectName: string;
  leftSequence: number;
  rightSequence: number;
  score: number;
  matchedFiles: Array<{
    leftPath: string;
    rightPath: string;
    score: number;
    sharedFingerprints: number;
  }>;
}

function jaccard(a: Set<number>, b: Set<number>): { score: number; shared: number } {
  if (!a.size || !b.size) return { score: 0, shared: 0 };
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const h of small) if (large.has(h)) shared++;
  const union = a.size + b.size - shared;
  return { score: union > 0 ? shared / union : 0, shared };
}

/**
 * 扫描同一任务下所有学生最新提交的结构相似度线索。
 * 自动排除 starter 起始模板指纹与过短文件（< 16 个有效 token）。
 */
export function scanSubmissionSimilarity(
  bundles: SubmissionCodeBundle[],
  starterCode = "",
  threshold = 0.55,
): SimilarityPairResult[] {
  const starterPrints = starterCode.trim()
    ? extractFingerprints(normalizeCodeTokens(starterCode))
    : new Set<number>();

  const indexed = bundles.map((bundle) => {
    const filePrints: Array<{ path: string; prints: Set<number> }> = [];
    const allPrints = new Set<number>();
    for (const [filePath, content] of Object.entries(bundle.files)) {
      if (typeof content !== "string" || !content.trim()) continue;
      const tokens = normalizeCodeTokens(content);
      if (tokens.length < 16) continue;
      const prints = extractFingerprints(tokens);
      for (const sp of starterPrints) prints.delete(sp);
      if (prints.size < 4) continue;
      filePrints.push({ path: filePath, prints });
      for (const p of prints) allPrints.add(p);
    }
    return { bundle, filePrints, allPrints };
  });

  const pairs: SimilarityPairResult[] = [];
  for (let i = 0; i < indexed.length; i++) {
    const left = indexed[i];
    if (left.allPrints.size < 6) continue;
    for (let j = i + 1; j < indexed.length; j++) {
      const right = indexed[j];
      if (right.allPrints.size < 6) continue;
      if (left.bundle.subjectId === right.bundle.subjectId) continue;

      const overall = jaccard(left.allPrints, right.allPrints);
      const matchedFiles: SimilarityPairResult["matchedFiles"] = [];
      for (const lf of left.filePrints) {
        let best: { path: string; score: number; shared: number } | null = null;
        for (const rf of right.filePrints) {
          const cmp = jaccard(lf.prints, rf.prints);
          if (cmp.shared >= 4 && (!best || cmp.score > best.score)) {
            best = { path: rf.path, score: cmp.score, shared: cmp.shared };
          }
        }
        if (best && best.score >= threshold) {
          matchedFiles.push({
            leftPath: lf.path,
            rightPath: best.path,
            score: Math.round(best.score * 10000) / 10000,
            sharedFingerprints: best.shared,
          });
        }
      }

      const bestFileScore = matchedFiles.reduce((m, f) => Math.max(m, f.score), 0);
      const finalScore = Math.max(overall.score, bestFileScore * 0.92);
      if (finalScore >= threshold && matchedFiles.length > 0) {
        matchedFiles.sort((a, b) => b.score - a.score);
        pairs.push({
          leftSubmissionId: left.bundle.submissionId,
          rightSubmissionId: right.bundle.submissionId,
          leftSubjectName: left.bundle.subjectName,
          rightSubjectName: right.bundle.subjectName,
          leftSequence: left.bundle.sequence,
          rightSequence: right.bundle.sequence,
          score: Math.round(finalScore * 10000) / 10000,
          matchedFiles: matchedFiles.slice(0, 6),
        });
      }
    }
  }

  pairs.sort((a, b) => b.score - a.score);
  return pairs.slice(0, 50);
}
