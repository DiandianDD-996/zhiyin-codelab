#!/usr/bin/env node
/**
 * 跨平台 Playwright 套件调度器：保持每个套件独立 webServer 生命周期，
 * 避免登录限流串扰，同时支持通过统一配置文件按 PW_SUITE 运行。
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightCli = require.resolve("@playwright/test/cli");

const args = process.argv.slice(2);
const separator = args.indexOf("--");
const suites = (separator === -1 ? args : args.slice(0, separator)).filter(Boolean);
const extraArgs = separator === -1 ? [] : args.slice(separator + 1);

if (!suites.length) {
  console.error("Usage: node scripts/ops/run-e2e-suite.mjs <suite...> [-- <playwright args>]");
  process.exit(1);
}

for (const suite of suites) {
  const config =
    suite === "coursework" || suite === "coursework-write"
      ? "playwright.coursework.config.ts"
      : "playwright.v2.config.ts";
  const result = spawnSync(
    process.execPath,
    [playwrightCli, "test", `--config=${config}`, ...extraArgs],
    {
      stdio: "inherit",
      env: { ...process.env, PW_SUITE: suite },
    },
  );
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
