#!/usr/bin/env node
/**
 * 只读健康度基线采集脚本：统计仓库文件数、目录分布、超大文件、CSS 体量、
 * API any 数量、Playwright 配置与脚本数量、数据库迁移表与索引数量。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();

function gitLsFiles(prefix = "") {
  const args = prefix
    ? ["-c", "core.quotepath=false", "ls-files", prefix]
    : ["-c", "core.quotepath=false", "ls-files"];
  const raw = execFileSync("git", args, { cwd: root, encoding: "utf8" });
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function countLines(relPath) {
  const full = path.join(root, relPath);
  if (!existsSync(full)) return 0;
  const content = readFileSync(full, "utf8");
  if (!content.length) return 0;
  return content.split(/\r?\n/).length;
}

const allFiles = gitLsFiles();
const topDirCounts = {};
const rootFiles = [];
for (const file of allFiles) {
  const slash = file.indexOf("/");
  if (slash === -1) {
    rootFiles.push(file);
  } else {
    const dir = file.slice(0, slash);
    topDirCounts[dir] = (topDirCounts[dir] ?? 0) + 1;
  }
}

const playwrightConfigs = rootFiles.filter((f) =>
  /^playwright(\..+)?\.config\.ts$/.test(f),
);
const scriptFiles = allFiles.filter((f) => f.startsWith("scripts/"));

const codeFiles = allFiles.filter(
  (f) =>
    (f.startsWith("apps/") || f.startsWith("packages/")) &&
    /\.(ts|vue|sql|css)$/.test(f),
);
const sizedCodeFiles = codeFiles
  .map((file) => ({ file, lines: countLines(file) }))
  .sort((a, b) => b.lines - a.lines);

const webCssFiles = allFiles
  .filter((f) => f.startsWith("apps/web/") && f.endsWith(".css"))
  .map((file) => ({ file, lines: countLines(file) }))
  .sort((a, b) => b.lines - a.lines);
const webCssTotalLines = webCssFiles.reduce((acc, item) => acc + item.lines, 0);

const mainCodeLabPath = path.join(root, "apps/web/src/main-codelab.ts");
let globalCssImports = 0;
if (existsSync(mainCodeLabPath)) {
  const mainContent = readFileSync(mainCodeLabPath, "utf8");
  globalCssImports = (mainContent.match(/import\s+['"][^'"]+\.css['"]/g) ?? [])
    .length;
}

const apiSrcFiles = allFiles.filter(
  (f) => f.startsWith("apps/api/src/") && f.endsWith(".ts"),
);
let apiAnyCount = 0;
for (const file of apiSrcFiles) {
  const content = readFileSync(path.join(root, file), "utf8");
  const matches = content.match(/:\s*any\b|\bas\s+any\b/g);
  if (matches) apiAnyCount += matches.length;
}

const migrationFiles = allFiles
  .filter((f) => f.startsWith("apps/api/migrations/") && f.endsWith(".sql"))
  .sort();
let tableCount = 0;
let explicitIndexCount = 0;
for (const file of migrationFiles) {
  const sql = readFileSync(path.join(root, file), "utf8");
  tableCount += (sql.match(/\bCREATE\s+TABLE\b/gi) ?? []).length;
  explicitIndexCount += (sql.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) ?? [])
    .length;
}

const webDistCssDir = path.join(root, "apps/web/dist/assets");
let distCssBytes = null;
if (existsSync(webDistCssDir)) {
  const cssAssets = execFileSync(
    process.platform === "win32" ? "cmd" : "sh",
    process.platform === "win32"
      ? ["/c", "dir", "/b", path.join(webDistCssDir, "*.css")]
      : ["-c", `ls -1 "${webDistCssDir}"/*.css 2>/dev/null || true`],
    { encoding: "utf8" },
  )
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  distCssBytes = cssAssets.reduce(
    (sum, name) => sum + statSync(path.join(webDistCssDir, name)).size,
    0,
  );
}

const metrics = {
  collectedAt: new Date().toISOString(),
  branch: execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim(),
  commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim(),
  trackedFilesTotal: allFiles.length,
  rootFilesCount: rootFiles.length,
  playwrightConfigsCount: playwrightConfigs.length,
  scriptsCount: scriptFiles.length,
  topDirectories: Object.entries(topDirCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count })),
  webCssFileCount: webCssFiles.length,
  webCssTotalLines,
  globalCssImports,
  distCssBytes,
  apiAnyCount,
  migrationCount: migrationFiles.length,
  tableCount,
  explicitIndexCount,
  topLargestCodeFiles: sizedCodeFiles.slice(0, 10),
};

console.log(JSON.stringify(metrics, null, 2));
