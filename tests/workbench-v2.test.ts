import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { migrate } from "../apps/api/src/db.js";
import { hashPassword } from "../apps/api/src/auth.js";
import { createUserModelService } from "../apps/api/src/user-model-settings.js";
import { courseAnalysisTick } from "../apps/api/src/coursework-agent.js";
import {
  escapeCsvCell,
  buildCsvDocument,
} from "../apps/api/src/coursework/workbench.js";
import {
  normalizeCodeTokens,
  scanSubmissionSimilarity,
} from "../apps/api/src/coursework/similarity.js";
import { parseGitRepositoryInput } from "../apps/web/src/lib/git-url-parser.js";
import { isolatedTestDB, type IsolatedTestDatabase } from "./isolated-db.js";

const ORIGIN = "http://127.0.0.1:5173";
let db: IsolatedTestDatabase;
let app: Awaited<ReturnType<typeof createApp>>;
let providerCalls = 0;

function fakeProvider() {
  return {
    configuration: {
      provider: "deepseek",
      model: "deepseek-chat",
      endpoint: "https://api.deepseek.com/chat/completions",
    },
    async complete(req: { user: string }) {
      providerCalls++;
      const parsedUser = JSON.parse(req.user);
      const reqs: Array<{ id: string }> = parsedUser.task?.requirements ?? [];
      const firstPath = Object.keys(parsedUser.files ?? {})[0] ?? "solution.ts";
      return {
        content: JSON.stringify({
          summary: "已完成静态源码核查，发现一处边界校验待完善。",
          findings: reqs.map((r) => ({
            requirementId: r.id,
            verdict: "partial",
            explanation: "当前实现覆盖基础输入，但缺少空列表兜底逻辑。",
            impact: "列表为空时页面缺少提示。",
            evidence: [{ path: firstPath, start: 1, end: 2 }],
            suggestion: "建议在渲染前增加空数组判断并展示引导文案。",
            verification: "传入空数组观察渲染结果。",
          })),
          limitations: [],
        }),
        usage: { inputTokens: 220, outputTokens: 140 },
        requestId: `req-${providerCalls}`,
      };
    },
  };
}

async function login(email: string, password: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/session/login",
    headers: { origin: ORIGIN },
    payload: { email, password },
  });
  expect(res.statusCode).toBe(200);
  const cookie = res.headers["set-cookie"] as string;
  const { csrf } = res.json();
  return {
    headers: {
      origin: ORIGIN,
      cookie: cookie.split(";")[0],
      "x-csrf-token": csrf,
    },
  };
}

describe("CodeLab V2.0 Optimization Suite (Grading Workbench, UX Friction Removal & Intelligence)", () => {
  let teacherId: string;
  let student1Id: string;
  let student2Id: string;
  let classId: string;
  let userModels: ReturnType<typeof createUserModelService>;

  beforeEach(async () => {
    providerCalls = 0;
    db = await isolatedTestDB();
    await migrate(db);
    const vaultKey = randomBytes(32);
    userModels = createUserModelService(db, vaultKey, () => fakeProvider() as any);
    app = await createApp(db, {
      origin: ORIGIN,
      secure: false,
      executionApproved: false,
      model: "deepseek-chat",
      image: "none",
      businessVersion: 2,
      userModels,
      coursework: { enabled: true, background: false },
    });

    teacherId = randomUUID();
    student1Id = randomUUID();
    student2Id = randomUUID();
    classId = randomUUID();
    const pwdHash = hashPassword("Test-Password-2026!");
    await db.query(
      "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,'t@edu.cn','林老师','teacher',$4),($2,'s1@edu.cn','陈同学','student',$4),($3,'s2@edu.cn','王同学','student',$4)",
      [teacherId, student1Id, student2Id, pwdHash],
    );
    await db.query("INSERT INTO classes(id,name,teacher_id) VALUES($1,'软件工程1班',$2)", [
      classId,
      teacherId,
    ]);
    await db.query("INSERT INTO memberships(class_id,user_id) VALUES($1,$2)", [
      classId,
      student1Id,
    ]);
  });

  afterEach(async () => {
    await app?.close();
    await db?.close();
  });

  it("parses GitHub/Gitee URLs, SSH links and owner/repo shorthands accurately", () => {
    expect(parseGitRepositoryInput("https://github.com/alice/todo-app/tree/feat-filter")).toEqual({
      provider: "github",
      owner: "alice",
      name: "todo-app",
      ref: "feat-filter",
    });
    expect(parseGitRepositoryInput("https://gitee.com/bob/demo.git")).toEqual({
      provider: "gitee",
      owner: "bob",
      name: "demo",
      ref: "main",
    });
    expect(parseGitRepositoryInput("git@github.com:carol/lab.git")).toEqual({
      provider: "github",
      owner: "carol",
      name: "lab",
      ref: "main",
    });
    expect(parseGitRepositoryInput("team/proj@v2", "gitee")).toEqual({
      provider: "gitee",
      owner: "team",
      name: "proj",
      ref: "v2",
    });
    expect(parseGitRepositoryInput("not-a-repo")).toBeNull();
  });

  it("protects CSV exports against spreadsheet formula injection and adds UTF-8 BOM", () => {
    expect(escapeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell("+1+2")).toBe("'+1+2");
    expect(escapeCsvCell('带"引号"和,逗号')).toBe('"带""引号""和,逗号"');
    const csv = buildCsvDocument(["姓名", "评语"], [["=SUM(A1)", "良好"]]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=SUM(A1),良好");
  });

  it("detects structurally similar submissions despite variable renaming while excluding starter code", () => {
    const starter = `export function helper(arr: number[]) { return arr.length > 0; }`;
    const codeA = `${starter}
export function filterAndSort(items: number[], minVal: number) {
  const result = [];
  for (let i = 0; i < items.length; i++) {
    const cur = items[i];
    if (cur >= minVal && cur % 2 === 0) {
      result.push(cur * 2 + 1);
    }
  }
  return result.sort((a, b) => a - b);
}`;
    const codeB = `${starter}
// 改了变量名与注释
export function processList(nums: number[], threshold: number) {
  const output = [];
  for (let idx = 0; idx < nums.length; idx++) {
    const val = nums[idx];
    if (val >= threshold && val % 2 === 0) {
      output.push(val * 2 + 1);
    }
  }
  return output.sort((x, y) => x - y);
}`;
    const codeDifferent = `${starter}
export function sumMap(dict: Record<string, number>) {
  return Object.values(dict).reduce((acc, n) => acc + n, 0);
}`;
    expect(normalizeCodeTokens("const a = 1; // note")).toEqual(["const", "$ID", "=", "$NUM", ";"]);
    const pairs = scanSubmissionSimilarity(
      [
        { submissionId: "s1", subjectId: "u1", subjectName: "甲", sequence: 1, files: { "src/a.ts": codeA } },
        { submissionId: "s2", subjectId: "u2", subjectName: "乙", sequence: 1, files: { "src/b.ts": codeB } },
        { submissionId: "s3", subjectId: "u3", subjectName: "丙", sequence: 1, files: { "src/c.ts": codeDifferent } },
      ],
      starter,
      0.55,
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0].leftSubmissionId).toBe("s1");
    expect(pairs[0].rightSubmissionId).toBe("s2");
    expect(pairs[0].score).toBeGreaterThanOrEqual(0.8);
  });

  it("supports class invite codes, CSV batch student import, quick-submit, grading studio, batch AI pre-analysis, CSV export, class shared model pool & analytics", async () => {
    const teacher = await login("t@edu.cn", "Test-Password-2026!");
    const student1 = await login("s1@edu.cn", "Test-Password-2026!");
    const student2 = await login("s2@edu.cn", "Test-Password-2026!");

    // 1. 教师配置个人模型（走真实加密保存）
    const saveModel = await app.inject({
      method: "PUT",
      url: "/api/v2/model-settings",
      headers: teacher.headers,
      payload: {
        vendor: "deepseek",
        model: "deepseek-chat",
        apiKey: "sk-test-teacher-key-123456",
        contextWindowTokens: null,
        maxOutputTokens: 4000,
      },
    });
    expect(saveModel.statusCode).toBe(200);

    // 2. 教师生成 6 位邀请码，student2 自助加入班级
    const invRes = await app.inject({
      method: "POST",
      url: `/api/v2/classes/${classId}/invite`,
      headers: teacher.headers,
      payload: { enabled: true },
    });
    expect(invRes.statusCode).toBe(200);
    const inviteCode = invRes.json().code as string;
    expect(inviteCode).toHaveLength(6);

    const joinRes = await app.inject({
      method: "POST",
      url: "/api/v2/classes/join",
      headers: student2.headers,
      payload: { code: inviteCode },
    });
    expect(joinRes.statusCode).toBe(200);
    expect(joinRes.json().joined).toBe(true);

    // 3. 教师批量导入学生（包含 1 个新学生 + 1 个已存在学生）
    const batchImport = await app.inject({
      method: "POST",
      url: `/api/v2/classes/${classId}/students/batch`,
      headers: teacher.headers,
      payload: {
        students: [
          { name: "新同学", email: "newstu@edu.cn" },
          { name: "陈同学", email: "s1@edu.cn" },
        ],
      },
    });
    expect(batchImport.statusCode).toBe(201);
    expect(batchImport.json().createdCount).toBe(1);
    expect(batchImport.json().enrolledCount).toBe(1);
    expect(batchImport.json().items[0].initialPassword.length).toBeGreaterThanOrEqual(12);

    // 4. 教师创建课程作业（带量规分值）
    const asgRes = await app.inject({
      method: "POST",
      url: "/api/v2/assignments",
      headers: teacher.headers,
      payload: {
        classId,
        title: "列表筛选实训",
        subjectMode: "individual",
        status: "published",
        tasks: [
          {
            title: "任务一：筛选与空状态",
            description: "实现按关键词筛选并在空列表时给出提示。",
            requirements: [
              { id: "R1", title: "关键词筛选正确", maxScore: 60 },
              { id: "R2", title: "空列表给出清晰提示", maxScore: 40 },
            ],
          },
        ],
      },
    });
    expect(asgRes.statusCode).toBe(201);
    const assignmentId = asgRes.json().id;
    const asgDetail = (
      await app.inject({
        method: "GET",
        url: `/api/v2/assignments/${assignmentId}`,
        headers: teacher.headers,
      })
    ).json();
    const taskId = asgDetail.tasks[0].task_id;
    const taskRevisionId = asgDetail.tasks[0].current_revision_id;

    // 获取教师模型接收方哈希
    const recRes = await app.inject({
      method: "GET",
      url: "/api/v2/course-model-recipient",
      headers: teacher.headers,
    });
    const teacherRecipient = recRes.json().recipient;

    // 5. 学生 1 与学生 2 使用「一步极速提交」同时开启课程级一次 AI 授权
    const codeSample = `export function filterList(list: string[], q: string) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i].includes(q)) out.push(list[i]);
  }
  return out;
}`;
    const q1 = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/quick-submit`,
      headers: { ...student1.headers, "idempotency-key": "quick-sub-1-key-001" },
      payload: {
        type: "snippet",
        files: [{ path: "src/filter.ts", content: codeSample }],
        taskRevisionId,
        note: "完成筛选功能",
        grantClassAiConsent: true,
        recipientHash: teacherRecipient.hash,
      },
    });
    expect(q1.statusCode).toBe(201);
    const sub1Id = q1.json().submission.id;

    const q2 = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/quick-submit`,
      headers: { ...student2.headers, "idempotency-key": "quick-sub-2-key-001" },
      payload: {
        type: "snippet",
        files: [{ path: "src/filter.ts", content: codeSample.replaceAll("out", "res") }],
        taskRevisionId,
        note: "提交筛选实现",
        grantClassAiConsent: true,
        recipientHash: teacherRecipient.hash,
      },
    });
    expect(q2.statusCode).toBe(201);

    // 6. 教师读取三栏沉浸批改队列（应含 2 已交 + 1 未交）
    const queueRes = await app.inject({
      method: "GET",
      url: `/api/v2/course-tasks/${taskId}/grading-queue`,
      headers: teacher.headers,
    });
    expect(queueRes.statusCode).toBe(200);
    expect(queueRes.json().summary).toMatchObject({
      expected: 3,
      submitted: 2,
      unsubmitted: 1,
      pendingReview: 2,
    });

    // 7. 教师发起批量 AI 预分析并执行后台 Worker 排空（验证单教师多份排队成功）
    const batchRes = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/analyses/batch`,
      headers: teacher.headers,
      payload: {
        scope: "unreviewed_latest",
        recipientHash: teacherRecipient.hash,
        confirmed: true,
      },
    });
    expect(batchRes.statusCode).toBe(202);
    expect(batchRes.json().enqueuedCount).toBe(2);
    const batchId = batchRes.json().batchId;

    const ac = new AbortController();
    while (
      await courseAnalysisTick(db, userModels.resolve, ac.signal, {
        maxConcurrency: 4,
        perUserBatchConcurrency: 2,
      })
    ) {
      // drain batch
    }
    const batchStatus = (
      await app.inject({
        method: "GET",
        url: `/api/v2/course-analysis-batches/${batchId}`,
        headers: teacher.headers,
      })
    ).json();
    expect(batchStatus.batch.status).toBe("completed");
    expect(batchStatus.counts.succeeded).toBe(2);

    // 8. 教师在批改台使用评语模板 + 分项量规 + 行内批注 + 一步立即发布
    const tplRes = await app.inject({
      method: "POST",
      url: "/api/v2/teacher/comment-templates",
      headers: teacher.headers,
      payload: {
        label: "空状态缺失",
        content: "空数组时缺少引导提示",
        category: "issue",
      },
    });
    expect(tplRes.statusCode).toBe(201);

    const evalRes = await app.inject({
      method: "POST",
      url: `/api/v2/course-submissions/${sub1Id}/evaluations`,
      headers: teacher.headers,
      payload: {
        feedback: "筛选正确，请补充空状态 UI。",
        outcome: "needs_revision",
        criterionReviews: [
          { requirementId: "R1", status: "achieved", score: 60, maxScore: 60, comment: "通过", source: "ai_adopted", evidence: [{ path: "src/filter.ts", start: 1, end: 5 }] },
          { requirementId: "R2", status: "needs_revision", score: 20, maxScore: 40, comment: "缺少空提示", source: "manual", evidence: [] },
        ],
        inlineComments: [
          { id: "c1", path: "src/filter.ts", startLine: 5, endLine: 6, body: "空数组时应有提示", severity: "issue", origin: "teacher" },
        ],
        score: 80,
        maxScore: 100,
        publishImmediately: true,
      },
    });
    expect(evalRes.statusCode).toBe(201);
    expect(evalRes.json().status).toBe("published");

    // 验证不可变触发器依然保护已发布评价
    await expect(
      db.query("UPDATE course_evaluations SET feedback='tampered' WHERE id=$1", [
        evalRes.json().id,
      ]),
    ).rejects.toThrow(/PUBLISHED_EVALUATION_IMMUTABLE/);

    // 9. 导出成绩单 CSV 验证
    const exportRes = await app.inject({
      method: "GET",
      url: `/api/v2/course-tasks/${taskId}/export`,
      headers: teacher.headers,
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.body.startsWith("\uFEFF")).toBe(true);
    expect(exportRes.body).toContain("陈同学");
    expect(exportRes.body).toContain("80");

    // 10. 班级共享模型池：学生无个人 Key 时通过教师共享池自查，超每日 1 次上限触发 429
    const poolSave = await app.inject({
      method: "PUT",
      url: `/api/v2/classes/${classId}/model-pool`,
      headers: teacher.headers,
      payload: { enabled: true, dailyLimitPerStudent: 1, allowL3Code: false },
    });
    expect(poolSave.statusCode).toBe(200);

    const stuRecipientRes = await app.inject({
      method: "GET",
      url: `/api/v2/course-model-recipient?classId=${classId}`,
      headers: student1.headers,
    });
    expect(stuRecipientRes.json().source).toBe("class_pool");
    expect(stuRecipientRes.json().remainingToday).toBe(1);

    const impRes = await app.inject({
      method: "POST",
      url: "/api/v2/imports",
      headers: student1.headers,
      payload: {
        taskId,
        type: "snippet",
        files: [{ path: "src/filter.ts", content: codeSample }],
      },
    });
    const snapId = impRes.json().snapshot_id;

    const sc1 = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/self-checks`,
      headers: student1.headers,
      payload: {
        snapshotId: snapId,
        recipientHash: teacherRecipient.hash,
        confirmed: true,
      },
    });
    expect(sc1.statusCode).toBe(202);

    const sc2 = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/self-checks`,
      headers: student1.headers,
      payload: {
        snapshotId: snapId,
        recipientHash: teacherRecipient.hash,
        confirmed: true,
      },
    });
    expect(sc2.statusCode).toBe(429);
    expect(sc2.json().error.code).toBe("CLASS_POOL_DAILY_LIMIT");

    // 11. 学情诊断 + 同班代码结构相似度扫描 + 讲评方案生成
    const simRes = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/similarity/scan`,
      headers: teacher.headers,
      payload: { threshold: 0.55 },
    });
    expect(simRes.statusCode).toBe(200);
    expect(simRes.json().flaggedPairs).toBe(1);

    const insightRes = await app.inject({
      method: "POST",
      url: `/api/v2/course-tasks/${taskId}/insights/generate`,
      headers: teacher.headers,
      payload: { useModel: false },
    });
    expect(insightRes.statusCode).toBe(201);
    expect(insightRes.json().report.topMisconceptions.length).toBeGreaterThan(0);

    const analyticsRes = await app.inject({
      method: "GET",
      url: `/api/v2/course-tasks/${taskId}/analytics`,
      headers: teacher.headers,
    });
    expect(analyticsRes.statusCode).toBe(200);
    expect(analyticsRes.json().kpis.submissionRate).toBe(67);
    expect(analyticsRes.json().similaritySignals).toHaveLength(1);
  });
});
