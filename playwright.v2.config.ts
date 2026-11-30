import { defineConfig } from "@playwright/test";

type V2Suite =
  | "v2"
  | "design"
  | "login"
  | "project-course"
  | "review-recovery"
  | "review-write"
  | "session-hardening"
  | "source"
  | "source-flow";

interface SuiteProfile {
  testDir: string;
  outputDir: string;
  apiPort: string;
  webPort: string;
  timeout?: number;
  defaultChannel?: string;
  extraApiEnv?: Record<string, string>;
}

const defaultApiPort = process.env.E2E_V2_API_PORT ?? "3311";
const defaultWebPort = process.env.E2E_V2_WEB_PORT ?? "5318";

const suites: Record<V2Suite, SuiteProfile> = {
  v2: {
    testDir: "./tests/e2e-v2",
    outputDir: "test-results/v2",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
  },
  design: {
    testDir: "./tests/e2e-design",
    outputDir: "test-results/design",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
    timeout: 120000,
  },
  login: {
    testDir: "./tests/e2e-login",
    outputDir: "test-results/login",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
  },
  "project-course": {
    testDir: "./tests/e2e-project-course",
    outputDir: "test-results/project-course",
    apiPort: "3316",
    webPort: "5326",
  },
  "review-recovery": {
    testDir: "./tests/e2e-review-recovery",
    outputDir: "test-results/review-recovery",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
  },
  "review-write": {
    testDir: "./tests/e2e-review-write",
    outputDir: "test-results/review-write",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
    extraApiEnv: { CODELAB_UI_CANDIDATE: "1" },
  },
  "session-hardening": {
    testDir: "./tests/e2e-session-hardening",
    outputDir: "test-results/session-hardening",
    apiPort: "3361",
    webPort: "5361",
    defaultChannel: "chrome",
  },
  source: {
    testDir: "./tests/e2e-source",
    outputDir: "test-results/source",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
  },
  "source-flow": {
    testDir: "./tests/e2e-source-flow",
    outputDir: "test-results/source-flow",
    apiPort: defaultApiPort,
    webPort: defaultWebPort,
    extraApiEnv: { CODELAB_UI_SOURCE: "1" },
  },
};

const rawSuite = (process.env.PW_SUITE ?? "v2") as V2Suite;
const suite = suites[rawSuite];
if (!suite) {
  throw new Error(
    `Unknown PW_SUITE "${rawSuite}". Expected one of: ${Object.keys(suites).join(", ")}`,
  );
}

const origin = `http://localhost:${suite.webPort}`;

export default defineConfig({
  testDir: suite.testDir,
  outputDir: suite.outputDir,
  workers: 1,
  timeout: suite.timeout ?? 90000,
  use: {
    actionTimeout: 15000,
    channel: process.env.PLAYWRIGHT_CHANNEL || suite.defaultChannel || undefined,
    baseURL: origin,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: "pnpm exec tsx scripts/e2e-v2-server.ts",
      url: `http://127.0.0.1:${suite.apiPort}/api/v1/health`,
      env: {
        CODELAB_UI_FIXTURE: "1",
        API_PORT: suite.apiPort,
        APP_ORIGIN: origin,
        ...suite.extraApiEnv,
      },
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command: "pnpm --filter @codelab/web dev --host localhost",
      url: origin,
      env: {
        WEB_PORT: suite.webPort,
        API_PROXY_TARGET: `http://127.0.0.1:${suite.apiPort}`,
      },
      reuseExistingServer: false,
      timeout: 30000,
    },
  ],
});
