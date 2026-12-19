import { describe, expect, it } from "vitest";
import {
  detectLanguage,
  highlightCodeLines,
  plainTokens,
} from "../apps/web/src/lib/code-highlight";

describe("web code-highlight fine-grained Shiki loader", () => {
  it("detects supported teaching languages and falls back to plaintext", () => {
    expect(detectLanguage("src/views/ReportV2.vue")).toBe("vue");
    expect(detectLanguage("src/app.tsx")).toBe("typescript");
    expect(detectLanguage("utils/helper.mjs")).toBe("javascript");
    expect(detectLanguage("algo/main.py")).toBe("python");
    expect(detectLanguage("src/sort.cpp")).toBe("cpp");
    expect(detectLanguage("include/list.h")).toBe("c");
    expect(detectLanguage("schema/init.sql")).toBe("sql");
    expect(detectLanguage("scripts/run.sh")).toBe("bash");
    expect(detectLanguage("README.md")).toBe("markdown");
    expect(detectLanguage("Makefile")).toBe("plaintext");
    expect(detectLanguage("data/notes.xyz")).toBe("plaintext");
    expect(detectLanguage(undefined)).toBe("plaintext");
  });

  it("splits plainTokens line by line while preserving empty lines", () => {
    const tokens = plainTokens("alpha\n\nbeta");
    expect(tokens).toEqual([
      [{ content: "alpha" }],
      [{ content: "" }],
      [{ content: "beta" }],
    ]);
  });

  it("falls back to plainTokens for plaintext, oversized chars, or >2500 lines", async () => {
    const plain = await highlightCodeLines("hello\nworld", "notes.txt", true);
    expect(plain).toEqual([[{ content: "hello" }], [{ content: "world" }]]);

    const hugeChars = "const x = 1;\n".repeat(14_000); // > 160 KB
    const charFallback = await highlightCodeLines(hugeChars, "big.ts", false);
    expect(charFallback.length).toBe(14_001);
    expect(charFallback[0]).toEqual([{ content: "const x = 1;" }]);

    const hugeLines = Array.from({ length: 2505 }, (_, i) => `x = ${i}`).join("\n");
    const lineFallback = await highlightCodeLines(hugeLines, "many.py", true);
    expect(lineFallback.length).toBe(2505);
    expect(lineFallback[0]).toEqual([{ content: "x = 0" }]);
  });

  it("highlights TypeScript and Python snippets in both light and dark themes without altering text", async () => {
    const tsCode = "export const sum = (a: number, b: number): number => a + b;";
    const lightLines = await highlightCodeLines(tsCode, "src/math.ts", true);
    const darkLines = await highlightCodeLines(tsCode, "src/math.ts", false);

    expect(lightLines).toHaveLength(1);
    expect(lightLines[0].map((t) => t.content).join("")).toBe(tsCode);
    expect(lightLines[0].some((t) => Boolean(t.color))).toBe(true);

    expect(darkLines).toHaveLength(1);
    expect(darkLines[0].map((t) => t.content).join("")).toBe(tsCode);
    expect(darkLines[0].some((t) => Boolean(t.color))).toBe(true);

    const pyCode = "def greet(name: str) -> str:\n    return f'hi {name}'";
    const pyLines = await highlightCodeLines(pyCode, "main.py", true);
    expect(pyLines).toHaveLength(2);
    expect(pyLines.map((line) => line.map((t) => t.content).join("")).join("\n")).toBe(pyCode);
    expect(pyLines[0].some((t) => Boolean(t.color))).toBe(true);
  });
});
