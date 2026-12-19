import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { courseworkCommentTemplateInput } from "../../../../packages/contracts/src/coursework.js";
import {
  courseActor as actor,
  courseFail as fail,
} from "../coursework-common.js";
import {
  courseRecipient,
  enqueueBatchCourseAnalyses,
} from "../coursework-agent.js";
import {
  audit,
  courseAssignmentAccess,
  courseTaskAccess,
  param,
  uuid,
  type CourseworkRouteDeps,
} from "./access.js";

/** RFC 4180 CSV 转义 + 防表格公式注入 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
): string {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function summarizeReport(report: any) {
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  let met = 0;
  let partial = 0;
  let unmet = 0;
  let unknown = 0;
  for (const f of findings) {
    if (f?.verdict === "met") met++;
    else if (f?.verdict === "partial") partial++;
    else if (f?.verdict === "unmet") unmet++;
    else unknown++;
  }
  return { met, partial, unmet, unknown, total: findings.length };
}

export function registerWorkbenchRoutes(
  routes: FastifyInstance,
  { db, resolve }: CourseworkRouteDeps,
) {
  /** 教师三栏沉浸批改工作台：全班学生提交队列与汇总状态 */
  routes.get("/course-tasks/:id/grading-queue", async (req) => {
    const user = actor(req);
    const taskId = param(req);
    const task = await courseTaskAccess(db, taskId, user, true);
    const teacherRecipient = await courseRecipient(resolve, user.id);

    // 1. 列出全班应交主体（个人作业含未提交的在册学生；团队作业含已建立团队）
    let expectedSubjects: Array<{
      subjectId: string | null;
      userId: string | null;
      name: string;
      email: string | null;
    }> = [];

    if (task.assignment.subject_mode === "individual") {
      const rows = (
        await db.query(
          `SELECT u.id AS user_id, u.name, u.email, cs.id AS subject_id
           FROM memberships m
           JOIN users u ON u.id=m.user_id
           LEFT JOIN course_subjects cs ON cs.assignment_id=$1 AND cs.user_id=u.id
           WHERE m.class_id=$2 AND u.role='student'
           ORDER BY u.name, u.email`,
          [task.assignment.id, task.assignment.class_id],
        )
      ).rows;
      expectedSubjects = rows.map((r) => ({
        subjectId: r.subject_id,
        userId: r.user_id,
        name: r.name,
        email: r.email,
      }));
    } else {
      const rows = (
        await db.query(
          `SELECT id AS subject_id, user_id, name
           FROM course_subjects
           WHERE assignment_id=$1
           ORDER BY name, id`,
          [task.assignment.id],
        )
      ).rows;
      expectedSubjects = rows.map((r) => ({
        subjectId: r.subject_id,
        userId: r.user_id,
        name: r.name,
        email: null,
      }));
    }

    // 2. 拉取本子任务全部正式提交
    const submissions = (
      await db.query(
        `SELECT s.id, s.subject_id, s.sequence, s.snapshot_id, s.task_revision_id,
                s.base_submission_id, s.accepted_at, s.late_grant_id, s.note,
                p.name AS subject_name, u.name AS submitted_name,
                jsonb_array_length(sn.manifest) AS file_count
         FROM course_submissions s
         JOIN course_subjects p ON p.id=s.subject_id
         JOIN users u ON u.id=s.submitted_by
         JOIN course_snapshots sn ON sn.id=s.snapshot_id
         WHERE s.task_id=$1
         ORDER BY s.subject_id, s.sequence DESC`,
        [taskId],
      )
    ).rows;

    const submissionIds = submissions.map((s) => s.id);
    const snapshotIds = submissions.map((s) => s.snapshot_id);

    const [evalRows, analysisRows, consentRows, batchRows] = await Promise.all([
      submissionIds.length
        ? db.query(
            `SELECT DISTINCT ON (submission_id)
               id, submission_id, revision, status, outcome, score, max_score,
               published_at, jsonb_array_length(COALESCE(inline_comments,'[]'::jsonb)) AS inline_comment_count
             FROM course_evaluations
             WHERE submission_id=ANY($1::uuid[])
             ORDER BY submission_id, revision DESC`,
            [submissionIds],
          )
        : Promise.resolve({ rows: [] }),
      submissionIds.length
        ? db.query(
            `SELECT DISTINCT ON (submission_id)
               id, submission_id, status, report, failure_code, model_config, created_at
             FROM course_analyses
             WHERE submission_id=ANY($1::uuid[])
             ORDER BY submission_id, created_at DESC`,
            [submissionIds],
          )
        : Promise.resolve({ rows: [] }),
      snapshotIds.length && teacherRecipient
        ? db.query(
            `SELECT DISTINCT snapshot_id
             FROM course_model_consents
             WHERE snapshot_id=ANY($1::uuid[]) AND recipient_hash=$2
               AND purpose='formal' AND revoked_at IS NULL`,
            [snapshotIds, teacherRecipient.hash],
          )
        : Promise.resolve({ rows: [] }),
      db.query(
        `SELECT id, status, total_count, skipped_items, created_at, finished_at
         FROM course_analysis_batches
         WHERE task_id=$1
         ORDER BY created_at DESC
         LIMIT 5`,
        [taskId],
      ),
    ]);

    const evalBySub = new Map<string, any>(
      evalRows.rows.map((e) => [e.submission_id, e]),
    );
    const analysisBySub = new Map<string, any>(
      analysisRows.rows.map((a) => [a.submission_id, a]),
    );
    const consentedSnapshots = new Set<string>(
      consentRows.rows.map((c) => c.snapshot_id),
    );

    const subsBySubject = new Map<string, any[]>();
    for (const sub of submissions) {
      const list = subsBySubject.get(sub.subject_id) ?? [];
      list.push(sub);
      subsBySubject.set(sub.subject_id, list);
    }

    // 合并未在 memberships 但有历史提交的主体
    const seenSubjectIds = new Set(
      expectedSubjects.map((s) => s.subjectId).filter(Boolean),
    );
    for (const [subId, list] of subsBySubject.entries()) {
      if (!seenSubjectIds.has(subId)) {
        expectedSubjects.push({
          subjectId: subId,
          userId: null,
          name: list[0].subject_name,
          email: null,
        });
      }
    }

    const items = expectedSubjects.map((entry) => {
      const versions = entry.subjectId
        ? subsBySubject.get(entry.subjectId) ?? []
        : [];
      const latest = versions[0] ?? null;
      const latestEval = latest ? evalBySub.get(latest.id) ?? null : null;
      const latestAnalysis = latest ? analysisBySub.get(latest.id) ?? null : null;

      let queueState: "unsubmitted" | "pending_review" | "draft" | "published" =
        "unsubmitted";
      if (latest) {
        if (latestEval?.status === "published") queueState = "published";
        else if (latestEval?.status === "draft") queueState = "draft";
        else queueState = "pending_review";
      }

      return {
        subjectId: entry.subjectId,
        userId: entry.userId,
        subjectName: entry.name,
        email: entry.email,
        queueState,
        versionCount: versions.length,
        latestSubmission: latest
          ? {
              id: latest.id,
              sequence: latest.sequence,
              snapshotId: latest.snapshot_id,
              acceptedAt: latest.accepted_at,
              lateGrantId: latest.late_grant_id,
              submittedName: latest.submitted_name,
              note: latest.note,
              fileCount: Number(latest.file_count ?? 0),
              baseSubmissionId: latest.base_submission_id,
              previousSubmissionId: versions[1]?.id ?? null,
              hasAiConsent: consentedSnapshots.has(latest.snapshot_id),
            }
          : null,
        versions: versions.map((v) => ({
          id: v.id,
          sequence: v.sequence,
          acceptedAt: v.accepted_at,
        })),
        latestAnalysis: latestAnalysis
          ? {
              id: latestAnalysis.id,
              status: latestAnalysis.status,
              failureCode: latestAnalysis.failure_code,
              model: latestAnalysis.model_config?.model ?? null,
              summary: latestAnalysis.report
                ? summarizeReport(latestAnalysis.report)
                : null,
            }
          : null,
        latestEvaluation: latestEval
          ? {
              id: latestEval.id,
              revision: latestEval.revision,
              status: latestEval.status,
              outcome: latestEval.outcome,
              score:
                latestEval.score !== null && latestEval.score !== undefined
                  ? Number(latestEval.score)
                  : null,
              maxScore:
                latestEval.max_score !== null && latestEval.max_score !== undefined
                  ? Number(latestEval.max_score)
                  : null,
              publishedAt: latestEval.published_at,
              inlineCommentCount: Number(latestEval.inline_comment_count ?? 0),
            }
          : null,
      };
    });

    const summary = {
      expected: items.length,
      submitted: items.filter((i) => i.queueState !== "unsubmitted").length,
      pendingReview: items.filter((i) => i.queueState === "pending_review").length,
      draft: items.filter((i) => i.queueState === "draft").length,
      published: items.filter((i) => i.queueState === "published").length,
      unsubmitted: items.filter((i) => i.queueState === "unsubmitted").length,
      aiReady: items.filter((i) => i.latestAnalysis?.status === "succeeded").length,
    };

    return {
      task,
      teacherRecipient,
      summary,
      items,
      recentBatches: batchRows.rows,
    };
  });

  /** 发起批量 AI 预分析 */
  routes.post("/course-tasks/:id/analyses/batch", async (req, reply) => {
    const user = actor(req);
    const taskId = param(req);
    const task = await courseTaskAccess(db, taskId, user, true);
    const body = z
      .object({
        scope: z
          .enum(["unreviewed_latest", "all_latest", "selected"])
          .default("unreviewed_latest"),
        submissionIds: z.array(uuid).max(120).optional(),
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
        includeAlreadyAnalyzed: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);

    const latestRows = (
      await db.query(
        `SELECT DISTINCT ON (s.subject_id)
           s.id, s.snapshot_id, s.task_revision_id, s.sequence, p.name AS subject_name,
           EXISTS(SELECT 1 FROM course_evaluations e WHERE e.submission_id=s.id AND e.status='published') AS is_published
         FROM course_submissions s
         JOIN course_subjects p ON p.id=s.subject_id
         WHERE s.task_id=$1
         ORDER BY s.subject_id, s.sequence DESC`,
        [taskId],
      )
    ).rows;

    let targets = latestRows;
    if (body.scope === "selected") {
      const wanted = new Set(body.submissionIds ?? []);
      targets = latestRows.filter((r) => wanted.has(r.id));
    } else if (body.scope === "unreviewed_latest") {
      targets = latestRows.filter((r) => !r.is_published);
    }

    const result = await enqueueBatchCourseAnalyses(db, resolve, {
      teacher: user,
      task,
      submissions: targets,
      recipientHash: body.recipientHash,
      confirmed: body.confirmed,
      includeAlreadyAnalyzed: body.includeAlreadyAnalyzed,
    });
    await audit(db, user, "analysis-batch-created", result.batchId, {
      taskId,
      enqueued: result.enqueuedCount,
      skipped: result.skippedItems.length,
    });
    return reply.code(202).send(result);
  });

  /** 查询批量 AI 预分析批次详情与实时进度 */
  routes.get("/course-analysis-batches/:id", async (req) => {
    const user = actor(req);
    const batchId = param(req);
    const batch = (
      await db.query(
        "SELECT * FROM course_analysis_batches WHERE id=$1 AND teacher_id=$2",
        [batchId, user.id],
      )
    ).rows[0];
    if (!batch) fail("NOT_FOUND", "批次不存在", 404);
    const items = (
      await db.query(
        `SELECT a.id, a.submission_id, a.status, a.failure_code, a.usage, a.created_at, a.finished_at,
                p.name AS subject_name, s.sequence
         FROM course_analyses a
         JOIN course_submissions s ON s.id=a.submission_id
         JOIN course_subjects p ON p.id=s.subject_id
         WHERE a.batch_id=$1
         ORDER BY a.created_at`,
        [batchId],
      )
    ).rows;
    const counts = {
      total: items.length,
      queued: items.filter((i) => i.status === "queued").length,
      running: items.filter((i) => i.status === "running").length,
      succeeded: items.filter((i) => i.status === "succeeded").length,
      failed: items.filter((i) => i.status === "failed").length,
      cancelled: items.filter((i) => i.status === "cancelled").length,
    };
    const tokens = items.reduce(
      (acc, i) => ({
        inputTokens: acc.inputTokens + Number(i.usage?.inputTokens ?? 0),
        outputTokens: acc.outputTokens + Number(i.usage?.outputTokens ?? 0),
      }),
      { inputTokens: 0, outputTokens: 0 },
    );
    return { batch, counts, tokens, items };
  });

  routes.post("/course-analysis-batches/:id/cancel", async (req) => {
    const user = actor(req);
    const batchId = param(req);
    const res = await db.transaction(async (tx) => {
      const batch = (
        await tx.query(
          "SELECT id FROM course_analysis_batches WHERE id=$1 AND teacher_id=$2 FOR UPDATE",
          [batchId, user.id],
        )
      ).rows[0];
      if (!batch) fail("NOT_FOUND", "批次不存在", 404);
      const updated = await tx.query(
        "UPDATE course_analyses SET status='cancelled', finished_at=clock_timestamp() WHERE batch_id=$1 AND status IN ('queued','running') RETURNING id",
        [batchId],
      );
      await tx.query(
        "UPDATE course_analysis_batches SET status='cancelled', finished_at=clock_timestamp() WHERE id=$1",
        [batchId],
      );
      return updated.rows.length;
    });
    return { cancelled: true, cancelledCount: res };
  });

  routes.post("/course-analysis-batches/:id/retry-failed", async (req, reply) => {
    const user = actor(req);
    const batchId = param(req);
    const body = z
      .object({
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const batch = (
      await db.query(
        "SELECT * FROM course_analysis_batches WHERE id=$1 AND teacher_id=$2",
        [batchId, user.id],
      )
    ).rows[0];
    if (!batch) fail("NOT_FOUND", "批次不存在", 404);
    const task = await courseTaskAccess(db, batch.task_id, user, true);
    const failedSubs = (
      await db.query(
        `SELECT DISTINCT s.id, s.snapshot_id, s.task_revision_id, s.sequence, p.name AS subject_name
         FROM course_analyses a
         JOIN course_submissions s ON s.id=a.submission_id
         JOIN course_subjects p ON p.id=s.subject_id
         WHERE a.batch_id=$1 AND a.status IN ('failed','cancelled')`,
        [batchId],
      )
    ).rows;
    const result = await enqueueBatchCourseAnalyses(db, resolve, {
      teacher: user,
      task,
      submissions: failedSubs,
      recipientHash: body.recipientHash,
      confirmed: body.confirmed,
      includeAlreadyAnalyzed: false,
    });
    return reply.code(202).send(result);
  });

  /** 教师高频评语模板库 CRUD */
  routes.get("/teacher/comment-templates", async (req) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可使用评语模板库", 403);
    const q = z.object({ classId: uuid.optional() }).parse(req.query);
    const items = (
      await db.query(
        `SELECT * FROM teacher_comment_templates
         WHERE teacher_id=$1 AND ($2::uuid IS NULL OR class_id IS NULL OR class_id=$2::uuid)
         ORDER BY use_count DESC, created_at DESC
         LIMIT 100`,
        [user.id, q.classId ?? null],
      )
    ).rows;
    return { items };
  });

  routes.post("/teacher/comment-templates", async (req, reply) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可创建评语模板", 403);
    const body = courseworkCommentTemplateInput.parse(req.body);
    if (body.classId) {
      const ok = (
        await db.query("SELECT 1 FROM classes WHERE id=$1 AND teacher_id=$2", [
          body.classId,
          user.id,
        ])
      ).rows.length;
      if (!ok) fail("NOT_FOUND", "班级不存在", 404);
    }
    const id = randomUUID();
    const row = (
      await db.query(
        `INSERT INTO teacher_comment_templates(id,teacher_id,class_id,label,content,category)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
        [id, user.id, body.classId ?? null, body.label, body.content, body.category],
      )
    ).rows[0];
    return reply.code(201).send(row);
  });

  routes.delete("/teacher/comment-templates/:id", async (req) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可删除评语模板", 403);
    await db.query(
      "DELETE FROM teacher_comment_templates WHERE id=$1 AND teacher_id=$2",
      [param(req), user.id],
    );
    return { deleted: true };
  });

  routes.post("/teacher/comment-templates/:id/use", async (req) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可操作", 403);
    await db.query(
      "UPDATE teacher_comment_templates SET use_count=use_count+1 WHERE id=$1 AND teacher_id=$2",
      [param(req), user.id],
    );
    return { ok: true };
  });

  /** 教务级成绩与评阅明细一键 CSV 导出（单子任务） */
  routes.get("/course-tasks/:id/export", async (req, reply) => {
    const user = actor(req);
    const taskId = param(req);
    const task = await courseTaskAccess(db, taskId, user, true);
    const reqs: Array<{ id: string; title: string }> =
      task.config.requirements ?? [];

    const subjectsRows =
      task.assignment.subject_mode === "individual"
        ? (
            await db.query(
              `SELECT u.name, u.email, cs.id AS subject_id
               FROM memberships m JOIN users u ON u.id=m.user_id
               LEFT JOIN course_subjects cs ON cs.assignment_id=$1 AND cs.user_id=u.id
               WHERE m.class_id=$2 AND u.role='student'
               ORDER BY u.name, u.email`,
              [task.assignment.id, task.assignment.class_id],
            )
          ).rows
        : (
            await db.query(
              "SELECT name, '' AS email, id AS subject_id FROM course_subjects WHERE assignment_id=$1 ORDER BY name",
              [task.assignment.id],
            )
          ).rows;

    const latestSubs = (
      await db.query(
        `SELECT DISTINCT ON (s.subject_id)
           s.id, s.subject_id, s.sequence, s.accepted_at, s.late_grant_id, sn.content_hash
         FROM course_submissions s
         JOIN course_snapshots sn ON sn.id=s.snapshot_id
         WHERE s.task_id=$1
         ORDER BY s.subject_id, s.sequence DESC`,
        [taskId],
      )
    ).rows;
    const subMap = new Map(latestSubs.map((s) => [s.subject_id, s]));

    const subIds = latestSubs.map((s) => s.id);
    const evals = subIds.length
      ? (
          await db.query(
            `SELECT DISTINCT ON (submission_id) *
             FROM course_evaluations
             WHERE submission_id=ANY($1::uuid[])
             ORDER BY submission_id, revision DESC`,
            [subIds],
          )
        ).rows
      : [];
    const evalMap = new Map(evals.map((e) => [e.submission_id, e]));

    const outcomeLabel: Record<string, string> = {
      achieved: "已达成",
      needs_revision: "需要修改",
      pending: "待确认",
    };
    const critLabel: Record<string, string> = {
      achieved: "已达成",
      partial: "部分达成",
      needs_revision: "需修改",
      pending: "待确认",
    };

    const headers = [
      "姓名/团队",
      "邮箱",
      "提交状态",
      "最新版本",
      "提交时间(北京时间)",
      "评阅状态",
      "达成结论",
      "总分",
      "满分",
      ...reqs.map((r) => `${r.id} ${r.title}`),
      "教师总评",
      "行内批注数",
      "快照哈希",
    ];

    const rows = subjectsRows.map((entry) => {
      const sub = entry.subject_id ? subMap.get(entry.subject_id) : null;
      const ev = sub ? evalMap.get(sub.id) : null;
      const reviews: any[] = Array.isArray(ev?.criterion_reviews)
        ? ev.criterion_reviews
        : [];
      const reqCells = reqs.map((r) => {
        const hit = reviews.find((item) => item.requirementId === r.id);
        if (!hit) return "";
        const label = critLabel[hit.status] ?? hit.status;
        return hit.score !== null && hit.score !== undefined
          ? `${label} (${hit.score})`
          : label;
      });
      return [
        entry.name,
        entry.email ?? "",
        sub ? (sub.late_grant_id ? "限时补交" : "正常提交") : "未提交",
        sub ? `V${sub.sequence}` : "",
        sub
          ? new Date(sub.accepted_at).toLocaleString("zh-CN", {
              timeZone: "Asia/Shanghai",
              hour12: false,
            })
          : "",
        ev ? (ev.status === "published" ? "已发布" : "草稿") : sub ? "待评价" : "未交",
        ev ? (outcomeLabel[ev.outcome] ?? ev.outcome) : "",
        ev?.score ?? "",
        ev?.max_score ?? "",
        ...reqCells,
        ev?.feedback ?? "",
        Array.isArray(ev?.inline_comments) ? ev.inline_comments.length : 0,
        sub?.content_hash ?? "",
      ];
    });

    const csv = buildCsvDocument(headers, rows);
    const filename = encodeURIComponent(
      `${task.assignment.title}-${task.config.title}-成绩明细.csv`,
    );
    return reply
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        `attachment; filename="grades.csv"; filename*=UTF-8''${filename}`,
      )
      .type("text/csv; charset=utf-8")
      .send(csv);
  });

  /** 整门作业跨子任务汇总导出 CSV */
  routes.get("/assignments/:id/export", async (req, reply) => {
    const user = actor(req);
    const assignment = await courseAssignmentAccess(db, param(req), user, true);
    const tasks = (
      await db.query(
        `SELECT t.task_id, r.config
         FROM course_tasks t JOIN course_task_revisions r ON r.id=t.current_revision_id
         WHERE t.assignment_id=$1 ORDER BY t.position`,
        [assignment.id],
      )
    ).rows;
    const subjectsRows =
      assignment.subject_mode === "individual"
        ? (
            await db.query(
              `SELECT u.name, u.email, cs.id AS subject_id
               FROM memberships m JOIN users u ON u.id=m.user_id
               LEFT JOIN course_subjects cs ON cs.assignment_id=$1 AND cs.user_id=u.id
               WHERE m.class_id=$2 AND u.role='student'
               ORDER BY u.name, u.email`,
              [assignment.id, assignment.class_id],
            )
          ).rows
        : (
            await db.query(
              "SELECT name, '' AS email, id AS subject_id FROM course_subjects WHERE assignment_id=$1 ORDER BY name",
              [assignment.id],
            )
          ).rows;

    const taskIds = tasks.map((t) => t.task_id);
    const subs = taskIds.length
      ? (
          await db.query(
            `SELECT DISTINCT ON (s.task_id, s.subject_id)
               s.id, s.task_id, s.subject_id, s.sequence,
               e.status AS eval_status, e.outcome, e.score, e.max_score
             FROM course_submissions s
             LEFT JOIN LATERAL (
               SELECT status, outcome, score, max_score
               FROM course_evaluations
               WHERE submission_id=s.id
               ORDER BY revision DESC LIMIT 1
             ) e ON true
             WHERE s.task_id=ANY($1::uuid[])
             ORDER BY s.task_id, s.subject_id, s.sequence DESC`,
            [taskIds],
          )
        ).rows
      : [];

    const cellMap = new Map(subs.map((s) => [`${s.task_id}:${s.subject_id}`, s]));
    const outcomeMap: Record<string, string> = {
      achieved: "已达成",
      needs_revision: "需修改",
      pending: "待确认",
    };

    const headers = [
      "姓名/团队",
      "邮箱",
      ...tasks.map((t, i) => `T${i + 1} ${t.config.title}`),
      "已提交子任务数",
      "已达成子任务数",
      "累计得分",
    ];
    const rows = subjectsRows.map((entry) => {
      let submittedCount = 0;
      let achievedCount = 0;
      let totalScore = 0;
      let hasScore = false;
      const cells = tasks.map((t) => {
        const hit = entry.subject_id
          ? cellMap.get(`${t.task_id}:${entry.subject_id}`)
          : null;
        if (!hit) return "未提交";
        submittedCount++;
        if (hit.outcome === "achieved" && hit.eval_status === "published")
          achievedCount++;
        if (hit.score !== null && hit.score !== undefined) {
          totalScore += Number(hit.score);
          hasScore = true;
        }
        if (!hit.eval_status) return `已交 V${hit.sequence}（待评）`;
        const label = outcomeMap[hit.outcome] ?? hit.outcome;
        return hit.score !== null && hit.score !== undefined
          ? `${label} (${hit.score})`
          : label;
      });
      return [
        entry.name,
        entry.email ?? "",
        ...cells,
        `${submittedCount}/${tasks.length}`,
        `${achievedCount}/${tasks.length}`,
        hasScore ? totalScore : "",
      ];
    });

    const csv = buildCsvDocument(headers, rows);
    const filename = encodeURIComponent(`${assignment.title}-汇总成绩单.csv`);
    return reply
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        `attachment; filename="assignment-grades.csv"; filename*=UTF-8''${filename}`,
      )
      .type("text/csv; charset=utf-8")
      .send(csv);
  });

  /** SSE 实时流式推送单次课程分析的执行与反证轨迹 */
  routes.get("/course-analyses/:id/stream", async (req, reply) => {
    const user = actor(req);
    const analysisId = param(req);
    const row = (
      await db.query(
        `SELECT a.id, a.billing_user_id, a.submission_id, a.self_check_id, a.status,
                sc.owner_id AS self_check_owner, c.teacher_id
         FROM course_analyses a
         JOIN course_task_revisions r ON r.id=a.task_revision_id
         JOIN course_tasks t ON t.task_id=r.task_id
         JOIN course_assignments asg ON asg.id=t.assignment_id
         JOIN classes c ON c.id=asg.class_id
         LEFT JOIN course_self_checks sc ON sc.id=a.self_check_id
         WHERE a.id=$1`,
        [analysisId],
      )
    ).rows[0];
    if (!row) fail("NOT_FOUND", "分析任务不存在", 404);
    const canRead =
      row.billing_user_id === user.id ||
      (row.submission_id && row.teacher_id === user.id) ||
      (row.self_check_id && row.self_check_owner === user.id);
    if (!canRead) fail("FORBIDDEN", "无权订阅此分析进度", 403);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    let closed = false;
    let sentEvents = 0;
    let lastStatus = "";
    const send = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const tick = async () => {
      if (closed) return;
      try {
        const current = (
          await db.query(
            "SELECT status, failure_code, trace_events, usage, finished_at FROM course_analyses WHERE id=$1",
            [analysisId],
          )
        ).rows[0];
        if (!current) {
          send("done", { status: "not_found" });
          cleanup();
          return;
        }
        const events: any[] = Array.isArray(current.trace_events)
          ? current.trace_events
          : [];
        while (sentEvents < events.length) {
          send("trace", events[sentEvents++]);
        }
        if (current.status !== lastStatus) {
          lastStatus = current.status;
          send("status", {
            status: current.status,
            failureCode: current.failure_code,
            usage: current.usage,
          });
        }
        if (["succeeded", "failed", "cancelled"].includes(current.status)) {
          send("done", {
            status: current.status,
            failureCode: current.failure_code,
            finishedAt: current.finished_at,
          });
          cleanup();
        }
      } catch {
        // Transient read errors keep the SSE stream alive until next tick.
      }
    };

    const pollTimer = setInterval(() => {
      void tick();
    }, 900);
    const pingTimer = setInterval(() => {
      if (!closed && !res.writableEnded) res.write(": keep-alive\n\n");
    }, 15000);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      if (!res.writableEnded) res.end();
    };

    req.raw.on("close", cleanup);
    void tick();
  });
}
