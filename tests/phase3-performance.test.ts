import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate } from "../apps/api/src/db.js";
import {
  courseAnalysisTick,
  courseHelpPolicyDiagnostic,
  parseCourseworkConcurrency,
} from "../apps/api/src/coursework-agent.js";
import { CourseGitAdapter } from "../apps/api/src/coursework-sources.js";
import { createUserModelService } from "../apps/api/src/user-model-settings.js";
import { testDB } from "./db.js";

describe("Phase 3 performance, concurrency, indexes & policy tuning", () => {
  it("applies migration 023 and registers all 11 performance indexes", async () => {
    const db = await testDB();
    try {
      await migrate(db);
      const expectedIndexes = [
        "idx_course_assignments_class_status",
        "idx_course_tasks_assignment",
        "idx_course_imports_task_owner_created",
        "idx_course_submissions_task_subject_accepted",
        "idx_course_analyses_billing_status",
        "idx_course_analyses_submission",
        "idx_course_analyses_self_check",
        "idx_course_model_consents_active_lookup",
        "idx_course_audit_object_created",
        "idx_runs_active_status",
        "idx_analysis_attempts_active_requester",
      ];
      const rows = (
        await db.query(
          "SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()",
        )
      ).rows;
      const present = new Set(rows.map((r) => r.indexname));
      for (const name of expectedIndexes) {
        expect(present.has(name), `missing index ${name}`).toBe(true);
      }
      // Verify EXPLAIN parses cleanly on hot queries with the new indexes present.
      const plan = (
        await db.query(
          "EXPLAIN SELECT id FROM course_analyses WHERE billing_user_id=$1 AND status IN ('queued','running')",
          [randomUUID()],
        )
      ).rows;
      expect(plan.length).toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });

  it("drains 12 distinct accounts in parallel up to maxConcurrency=4 while keeping each account strictly serialized", async () => {
    expect(parseCourseworkConcurrency(undefined, 4)).toBe(4);
    expect(parseCourseworkConcurrency("0", 4)).toBe(4);
    expect(parseCourseworkConcurrency("32", 4)).toBe(16);
    expect(parseCourseworkConcurrency("6", 1)).toBe(6);

    const db = await testDB();
    try {
      await migrate(db);
      const teacherId = randomUUID();
      const classId = randomUUID();
      const assignmentId = randomUUID();
      const taskId = randomUUID();
      const revId = randomUUID();
      await db.query("INSERT INTO users VALUES($1,$2,'T','teacher','unused')", [
        teacherId,
        "t-perf@codelab.local",
      ]);
      await db.query("INSERT INTO classes VALUES($1,'PerfClass',$2)", [
        classId,
        teacherId,
      ]);
      await db.query(
        "INSERT INTO course_assignments(id,class_id,title,subject_mode,status) VALUES($1,$2,'A1','individual','published')",
        [assignmentId, classId],
      );
      await db.query(
        "INSERT INTO tasks(id,class_id,title,description) VALUES($1,$2,'T1','desc')",
        [taskId, classId],
      );
      await db.query(
        "INSERT INTO course_tasks(task_id,assignment_id,position) VALUES($1,$2,1)",
        [taskId, assignmentId],
      );
      const taskConfig = {
        title: "T1",
        description: "desc",
        requirements: [{ id: "R1", title: "check", description: "check logic" }],
        requiredPaths: ["src/index.ts"],
        scope: ["src"],
        allowCode: false,
        allowedSources: ["snippet"],
        dueAt: null,
        predecessorTaskId: null,
      };
      await db.query(
        "INSERT INTO course_task_revisions(id,task_id,sequence,config) VALUES($1,$2,1,$3)",
        [revId, taskId, JSON.stringify(taskConfig)],
      );
      await db.query(
        "UPDATE course_tasks SET current_revision_id=$2 WHERE task_id=$1",
        [taskId, revId],
      );

      let active = 0;
      let maxActive = 0;
      const activeByOwner = new Map<string, number>();
      let sameOwnerOverlap = false;
      const ownerByModel = new Map<string, string>();

      const models = createUserModelService(db, randomBytes(32), (env) => ({
        configuration: {
          provider: "perf-fixture",
          model: env.MODEL_NAME!,
          endpoint: "https://perf.invalid",
        },
        complete: async () => {
          const owner = ownerByModel.get(env.MODEL_NAME!)!;
          active++;
          maxActive = Math.max(maxActive, active);
          const cur = (activeByOwner.get(owner) ?? 0) + 1;
          activeByOwner.set(owner, cur);
          if (cur > 1) sameOwnerOverlap = true;
          try {
            await new Promise((r) => setTimeout(r, 150));
            return {
              raw: "",
              content: JSON.stringify({
                summary: "静态阅读完成",
                findings: [
                  {
                    requirementId: "R1",
                    verdict: "unknown",
                    explanation: "第一项待核对; 第二项需补充上下文",
                    impact: "暂不确认",
                    evidence: [{ path: "src/index.ts", start: 1, end: 1 }],
                    suggestion: "核对边界输入",
                    verification: "尝试边界值观察输出",
                  },
                ],
                limitations: [],
              }),
              usage: { inputTokens: 80, outputTokens: 20 },
              requestId: `req-${env.MODEL_NAME}`,
            };
          } finally {
            activeByOwner.set(owner, (activeByOwner.get(owner) ?? 1) - 1);
            active--;
          }
        },
      }));

      const count = 12;
      for (let i = 0; i < count; i++) {
        const studentId = randomUUID();
        const importId = randomUUID();
        const snapshotId = randomUUID();
        const selfCheckId = randomUUID();
        const analysisId = randomUUID();
        const modelName = `student-model-${i}`;
        ownerByModel.set(modelName, studentId);

        await db.query(
          "INSERT INTO users VALUES($1,$2,$3,'student','unused')",
          [studentId, `s${i}@codelab.local`, `S${i}`],
        );
        await db.query("INSERT INTO memberships VALUES($1,$2)", [
          classId,
          studentId,
        ]);
        await models.save(studentId, {
          vendor: "openai",
          model: modelName,
          apiKey: `synthetic-key-${i}-123456`,
        });
        const provider = (await models.resolve(studentId))!;
        await db.query(
          "INSERT INTO course_imports(id,task_id,owner_id,source_type,status,source) VALUES($1,$2,$3,'snippet','ready','{}')",
          [importId, taskId, studentId],
        );
        await db.query(
          "INSERT INTO course_snapshots(id,import_id,owner_id,files,manifest,content_hash,source) VALUES($1,$2,$3,$4,$5,'hash','{}')",
          [
            snapshotId,
            importId,
            studentId,
            JSON.stringify({ "src/index.ts": `export const v = ${i};\n` }),
            JSON.stringify([{ path: "src/index.ts", bytes: 20, hash: "h", language: "ts" }]),
          ],
        );
        await db.query(
          "INSERT INTO course_self_checks(id,owner_id,task_id,snapshot_id,task_revision_id) VALUES($1,$2,$3,$4,$5)",
          [selfCheckId, studentId, taskId, snapshotId, revId],
        );
        await db.query(
          `INSERT INTO course_analyses(id,snapshot_id,task_revision_id,self_check_id,billing_user_id,level,question,status,model_config,consent)
           VALUES($1,$2,$3,$4,$5,1,'','queued',$6,'{"confirmed":true}')`,
          [
            analysisId,
            snapshotId,
            revId,
            selfCheckId,
            studentId,
            JSON.stringify({
              ...provider.configuration,
              recipientHash: "fixture-hash",
            }),
          ],
        );
      }

      const signal = new AbortController().signal;
      const started = Date.now();
      let processed = 0;
      const workers = Array.from({ length: 4 }, async () => {
        while (true) {
          const ok = await courseAnalysisTick(db, models.resolve, signal, {
            maxConcurrency: 4,
          });
          if (!ok) break;
          processed++;
        }
      });
      await Promise.all(workers);
      const elapsedMs = Date.now() - started;

      expect(processed).toBe(12);
      expect(maxActive).toBe(4);
      expect(sameOwnerOverlap).toBe(false);
      // 4 providers overlap concurrently (maxActive === 4) while each account never overlaps itself.
      const succeeded = (
        await db.query(
          "SELECT count(*)::int AS n FROM course_analyses WHERE status='succeeded'",
        )
      ).rows[0].n;
      expect(succeeded).toBe(12);
      console.info(
        JSON.stringify({
          benchmark: "coursework-concurrency",
          accounts: 12,
          maxConcurrency: 4,
          observedMaxActive: maxActive,
          elapsedMs,
        }),
      );
    } finally {
      await db.close();
    }
  });

  it("fetches Git blobs with bounded concurrency=6 and fails fast on unauthenticated GitHub repos > 45 files", async () => {
    const fileCount = 36;
    const treeEntries = Array.from({ length: fileCount }, (_, i) => ({
      path: `src/file-${i}.ts`,
      type: "blob",
      mode: "100644",
      size: 32,
      sha: i.toString(16).padStart(40, "a"),
    }));
    // Include an unsupported path (colon is forbidden in courseworkPath) to verify graceful omission.
    treeEntries.push({
      path: "docs/draft:v1.md",
      type: "blob",
      mode: "100644",
      size: 20,
      sha: "f".repeat(40),
    });

    let activeBlobs = 0;
    let maxActiveBlobs = 0;
    let blobRequests = 0;
    const fakeTransport: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/git/trees/")) {
        return new Response(
          JSON.stringify({ truncated: false, tree: treeEntries }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/git/blobs/")) {
        blobRequests++;
        activeBlobs++;
        maxActiveBlobs = Math.max(maxActiveBlobs, activeBlobs);
        try {
          await new Promise((r) => setTimeout(r, 35));
          return new Response(
            JSON.stringify({
              encoding: "base64",
              content: Buffer.from(`export const n = ${blobRequests};\n`).toString("base64"),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        } finally {
          activeBlobs--;
        }
      }
      return new Response("not found", { status: 404 });
    };

    const adapter = new CourseGitAdapter("github", "user-readonly-token", fakeTransport);
    const started = Date.now();
    const res = await adapter.files("org", "repo", "b".repeat(40));
    const elapsedMs = Date.now() - started;

    expect(Object.keys(res.files)).toHaveLength(fileCount);
    expect(res.omitted.some((o) => o.path === "docs/draft:v1.md")).toBe(true);
    expect(maxActiveBlobs).toBe(6);
    // 36 * 35ms = 1260ms serial; 6-way pool should finish in ~210-650ms.
    expect(elapsedMs).toBeLessThan(900);

    // Unauthenticated GitHub repo with 50 files should fail fast with 0 blob requests burned.
    let unauthBlobRequests = 0;
    const bigTree = Array.from({ length: 50 }, (_, i) => ({
      path: `src/f${i}.ts`,
      type: "blob",
      mode: "100644",
      size: 10,
      sha: i.toString(16).padStart(40, "c"),
    }));
    const unauthAdapter = new CourseGitAdapter("github", undefined, async (input) => {
      const url = String(input);
      if (url.includes("/git/trees/")) {
        return new Response(JSON.stringify({ truncated: false, tree: bigTree }), {
          status: 200,
        });
      }
      unauthBlobRequests++;
      return new Response("should not be called", { status: 500 });
    });
    await expect(
      unauthAdapter.files("org", "big-public-repo", "d".repeat(40)),
    ).rejects.toMatchObject({ code: "REPOSITORY_AUTH_REQUIRED", statusCode: 409 });
    expect(unauthBlobRequests).toBe(0);

    console.info(
      JSON.stringify({
        benchmark: "git-blob-concurrency",
        fileCount,
        observedMaxActiveBlobs: maxActiveBlobs,
        elapsedMs,
        unauthPrecheckBlobsSaved: 50,
      }),
    );
  });

  it("avoids false positives on benign Chinese prose semicolons while blocking code leakage", () => {
    const benignCases = [
      "请先检查输入判空逻辑; 再确认返回值类型是否一致。",
      "第一处是状态更新时机; 第二处是数组越界风险。",
      "注意核对列表筛选条件和空状态提示是否与要求一致。",
    ];
    for (const summary of benignCases) {
      expect(
        courseHelpPolicyDiagnostic({ summary, findings: [], limitations: [] }),
        `unexpected false positive on: ${summary}`,
      ).toEqual([]);
    }

    const blockedCases = [
      "const PRIVATE_CONTENT = [];",
      "function solve(x) { return x + 1; }",
      "可以使用 arr.filter(x => x > 0)",
      "把对象改成 { status: 'ok' } 即可",
      "直接调用 doWork(input); 结束",
      "```ts\nlet a = 1;\n```",
      "以下是伪代码步骤：先遍历再累加",
    ];
    for (const summary of blockedCases) {
      expect(
        courseHelpPolicyDiagnostic({ summary, findings: [], limitations: [] })
          .length,
        `expected violation on: ${summary}`,
      ).toBeGreaterThan(0);
    }
  });
});
