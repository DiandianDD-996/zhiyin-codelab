import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  courseActor as actor,
  courseFail as fail,
} from "../coursework-common.js";
import { courseRecipient } from "../coursework-agent.js";
import { scanSubmissionSimilarity } from "./similarity.js";
import {
  audit,
  courseTaskAccess,
  json,
  param,
  uuid,
  type CourseworkRouteDeps,
} from "./access.js";

function shanghaiDateStr(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function registerAnalyticsAndPoolRoutes(
  routes: FastifyInstance,
  { db, resolve }: CourseworkRouteDeps,
) {
  /** 教师班级共享模型配额池配置读取 */
  routes.get("/classes/:id/model-pool", async (req) => {
    const user = actor(req);
    const classId = param(req);
    const cls = (
      await db.query("SELECT id, name, teacher_id FROM classes WHERE id=$1", [
        classId,
      ])
    ).rows[0];
    if (!cls) fail("NOT_FOUND", "班级不存在", 404);

    if (user.role === "teacher") {
      if (cls.teacher_id !== user.id) fail("FORBIDDEN", "无权查看该班级配额池", 403);
      const pool = (
        await db.query("SELECT * FROM class_model_pools WHERE class_id=$1", [
          classId,
        ])
      ).rows[0];
      const today = shanghaiDateStr();
      const todayUsage = (
        await db.query(
          `SELECT COALESCE(sum(used_count),0)::int AS total_calls, count(*)::int AS active_students
           FROM class_model_usage_daily
           WHERE class_id=$1 AND usage_date=$2`,
          [classId, today],
        )
      ).rows[0];
      const teacherRecipient = await courseRecipient(resolve, user.id);
      return {
        classId,
        enabled: Boolean(pool?.enabled),
        dailyLimitPerStudent: pool?.daily_limit_per_student ?? 5,
        allowL3Code: Boolean(pool?.allow_l3_code),
        teacherModelReady: Boolean(teacherRecipient),
        teacherModel: teacherRecipient?.model ?? null,
        todayUsage,
      };
    }

    // 学生查询自己所在班级的共享额度剩余情况
    const enrolled = (
      await db.query(
        "SELECT 1 FROM memberships WHERE class_id=$1 AND user_id=$2",
        [classId, user.id],
      )
    ).rows.length;
    if (!enrolled) fail("FORBIDDEN", "未加入该班级", 403);
    const pool = (
      await db.query("SELECT * FROM class_model_pools WHERE class_id=$1", [
        classId,
      ])
    ).rows[0];
    const today = shanghaiDateStr();
    const used = Number(
      (
        await db.query(
          "SELECT used_count FROM class_model_usage_daily WHERE class_id=$1 AND user_id=$2 AND usage_date=$3",
          [classId, user.id, today],
        )
      ).rows[0]?.used_count ?? 0,
    );
    const teacherRecipient = pool?.enabled
      ? await courseRecipient(resolve, cls.teacher_id)
      : null;
    const limit = pool?.daily_limit_per_student ?? 5;
    return {
      classId,
      enabled: Boolean(pool?.enabled && teacherRecipient),
      dailyLimitPerStudent: limit,
      usedToday: used,
      remainingToday: Math.max(0, limit - used),
      allowL3Code: Boolean(pool?.allow_l3_code),
      recipient: teacherRecipient,
    };
  });

  /** 教师开启 / 调整班级共享模型配额池 */
  routes.put("/classes/:id/model-pool", async (req) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可配置班级共享模型池", 403);
    const classId = param(req);
    const owned = (
      await db.query("SELECT id FROM classes WHERE id=$1 AND teacher_id=$2", [
        classId,
        user.id,
      ])
    ).rows[0];
    if (!owned) fail("NOT_FOUND", "班级不存在", 404);

    const body = z
      .object({
        enabled: z.boolean(),
        dailyLimitPerStudent: z.number().int().min(1).max(50).default(5),
        allowL3Code: z.boolean().default(false),
      })
      .strict()
      .parse(req.body);

    if (body.enabled) {
      const teacherRecipient = await courseRecipient(resolve, user.id);
      if (!teacherRecipient)
        fail("MODEL_NOT_CONFIGURED", "请先在「账号与模型」中配置教师个人模型，再开启班级共享池", 409);
    }

    const row = (
      await db.query(
        `INSERT INTO class_model_pools(class_id, teacher_id, enabled, daily_limit_per_student, allow_l3_code, updated_at)
         VALUES($1,$2,$3,$4,$5,clock_timestamp())
         ON CONFLICT(class_id) DO UPDATE
         SET enabled=EXCLUDED.enabled,
             daily_limit_per_student=EXCLUDED.daily_limit_per_student,
             allow_l3_code=EXCLUDED.allow_l3_code,
             updated_at=clock_timestamp()
         RETURNING *`,
        [classId, user.id, body.enabled, body.dailyLimitPerStudent, body.allowL3Code],
      )
    ).rows[0];
    await audit(db, user, "class-model-pool-updated", classId, body);
    return row;
  });

  /** 教师学情总览导航：列出教师所有课程作业子任务用于切换 */
  routes.get("/analytics/tasks", async (req) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可查看班级学情诊断", 403);
    const items = (
      await db.query(
        `SELECT t.task_id, t.assignment_id, r.config->>'title' AS task_title,
                a.title AS assignment_title, a.class_id, c.name AS class_name,
                a.subject_mode, a.status AS assignment_status,
                (SELECT count(DISTINCT s.subject_id)::int FROM course_submissions s WHERE s.task_id=t.task_id) AS submitted_subjects
         FROM course_tasks t
         JOIN course_task_revisions r ON r.id=t.current_revision_id
         JOIN course_assignments a ON a.id=t.assignment_id
         JOIN classes c ON c.id=a.class_id
         WHERE c.teacher_id=$1
         ORDER BY a.created_at DESC, t.position ASC`,
        [user.id],
      )
    ).rows;
    return { items };
  });

  /** 单子任务深度学情分析（无模型费用，秒出真实数据） */
  routes.get("/course-tasks/:id/analytics", async (req) => {
    const user = actor(req);
    const taskId = param(req);
    const task = await courseTaskAccess(db, taskId, user, true);
    const requirements: Array<{ id: string; title: string; maxScore?: number }> =
      task.config.requirements ?? [];

    const expectedStudents =
      task.assignment.subject_mode === "individual"
        ? (
            await db.query(
              `SELECT u.id AS user_id, u.name, u.email, cs.id AS subject_id
               FROM memberships m JOIN users u ON u.id=m.user_id
               LEFT JOIN course_subjects cs ON cs.assignment_id=$1 AND cs.user_id=u.id
               WHERE m.class_id=$2 AND u.role='student'
               ORDER BY u.name`,
              [task.assignment.id, task.assignment.class_id],
            )
          ).rows
        : (
            await db.query(
              "SELECT NULL AS user_id, name, '' AS email, id AS subject_id FROM course_subjects WHERE assignment_id=$1 ORDER BY name",
              [task.assignment.id],
            )
          ).rows;

    const allSubs = (
      await db.query(
        `SELECT s.id, s.subject_id, s.sequence, s.accepted_at, s.late_grant_id, p.name AS subject_name
         FROM course_submissions s
         JOIN course_subjects p ON p.id=s.subject_id
         WHERE s.task_id=$1
         ORDER BY s.subject_id, s.sequence ASC`,
        [taskId],
      )
    ).rows;

    const subIds = allSubs.map((s) => s.id);
    const [evals, analyses, similarityRows, insightRows] = await Promise.all([
      subIds.length
        ? db.query(
            `SELECT DISTINCT ON (submission_id) *
             FROM course_evaluations
             WHERE submission_id=ANY($1::uuid[])
             ORDER BY submission_id, revision DESC`,
            [subIds],
          )
        : Promise.resolve({ rows: [] }),
      subIds.length
        ? db.query(
            `SELECT DISTINCT ON (submission_id) id, submission_id, status, report
             FROM course_analyses
             WHERE submission_id=ANY($1::uuid[]) AND status='succeeded'
             ORDER BY submission_id, created_at DESC`,
            [subIds],
          )
        : Promise.resolve({ rows: [] }),
      db.query(
        `SELECT sig.*,
                p1.name AS left_subject_name, s1.sequence AS left_sequence,
                p2.name AS right_subject_name, s2.sequence AS right_sequence
         FROM course_similarity_signals sig
         JOIN course_submissions s1 ON s1.id=sig.left_submission_id
         JOIN course_subjects p1 ON p1.id=s1.subject_id
         JOIN course_submissions s2 ON s2.id=sig.right_submission_id
         JOIN course_subjects p2 ON p2.id=s2.subject_id
         WHERE sig.task_id=$1
         ORDER BY sig.score DESC
         LIMIT 50`,
        [taskId],
      ),
      db.query(
        "SELECT * FROM course_task_insights WHERE task_id=$1 ORDER BY created_at DESC LIMIT 5",
        [taskId],
      ),
    ]);

    const evalMap = new Map(evals.rows.map((e) => [e.submission_id, e]));
    const analysisMap = new Map(analyses.rows.map((a) => [a.submission_id, a]));
    const subsBySubject = new Map<string, any[]>();
    for (const s of allSubs) {
      const list = subsBySubject.get(s.subject_id) ?? [];
      list.push(s);
      subsBySubject.set(s.subject_id, list);
    }

    const expectedCount = expectedStudents.length;
    let submittedCount = 0;
    let onTimeCount = 0;
    let publishedCount = 0;
    let achievedCount = 0;
    let revisedCount = 0;
    let improvedCount = 0;

    const missingStudents: Array<{ name: string; email: string }> = [];
    const strugglingStudents: Array<{
      submissionId: string;
      name: string;
      sequence: number;
      outcome: string;
    }> = [];
    const improvedStudents: Array<{
      submissionId: string;
      name: string;
      fromVersion: number;
      toVersion: number;
    }> = [];
    const studentMatrix: Array<{
      name: string;
      submissionId: string | null;
      sequence: number | null;
      evalStatus: "published" | "draft" | "none";
      score: number | null;
      cells: Record<
        string,
        { status: "achieved" | "partial" | "unmet" | "unknown" | "missing"; note?: string }
      >;
    }> = [];

    // 按评价标准统计达标率（优先使用教师发布的分项量规，其次参考 AI 核实线索）
    const rubricStats = new Map(
      requirements.map((r) => [
        r.id,
        {
          requirementId: r.id,
          title: r.title,
          achieved: 0,
          partial: 0,
          unmet: 0,
          unknown: 0,
          sampleIssues: [] as string[],
        },
      ]),
    );

    for (const entry of expectedStudents) {
      const history = entry.subject_id ? subsBySubject.get(entry.subject_id) ?? [] : [];
      if (!history.length) {
        missingStudents.push({ name: entry.name, email: entry.email ?? "" });
        const missingCells: Record<string, { status: "missing" }> = {};
        for (const reqItem of requirements) missingCells[reqItem.id] = { status: "missing" };
        studentMatrix.push({
          name: entry.name,
          submissionId: null,
          sequence: null,
          evalStatus: "none",
          score: null,
          cells: missingCells,
        });
        continue;
      }
      submittedCount++;
      const latest = history[history.length - 1];
      if (!latest.late_grant_id) onTimeCount++;
      if (history.length >= 2) revisedCount++;

      const latestEval = evalMap.get(latest.id);
      const firstEval = evalMap.get(history[0].id);
      if (latestEval?.status === "published") {
        publishedCount++;
        if (latestEval.outcome === "achieved") achievedCount++;
        else if (latestEval.outcome === "needs_revision") {
          strugglingStudents.push({
            submissionId: latest.id,
            name: entry.name,
            sequence: latest.sequence,
            outcome: latestEval.outcome,
          });
        }
      }
      if (
        history.length >= 2 &&
        firstEval?.outcome === "needs_revision" &&
        latestEval?.outcome === "achieved"
      ) {
        improvedCount++;
        improvedStudents.push({
          submissionId: latest.id,
          name: entry.name,
          fromVersion: history[0].sequence,
          toVersion: latest.sequence,
        });
      }

      const reviews: any[] = Array.isArray(latestEval?.criterion_reviews)
        ? latestEval.criterion_reviews
        : [];
      const aiFindings: any[] = Array.isArray(
        analysisMap.get(latest.id)?.report?.findings,
      )
        ? analysisMap.get(latest.id).report.findings
        : [];

      const matrixCells: Record<
        string,
        { status: "achieved" | "partial" | "unmet" | "unknown" | "missing"; note?: string }
      > = {};

      for (const reqItem of requirements) {
        const bucket = rubricStats.get(reqItem.id)!;
        const tRev = reviews.find((r) => r.requirementId === reqItem.id);
        const aFind = aiFindings.find((f) => f.requirementId === reqItem.id);
        if (tRev && tRev.status !== "pending") {
          const st =
            tRev.status === "achieved"
              ? "achieved"
              : tRev.status === "partial"
                ? "partial"
                : "unmet";
          if (st === "achieved") bucket.achieved++;
          else if (st === "partial") bucket.partial++;
          else bucket.unmet++;
          matrixCells[reqItem.id] = {
            status: st,
            note: typeof tRev.comment === "string" && tRev.comment.trim() ? tRev.comment.trim() : undefined,
          };
          if (tRev.status !== "achieved" && tRev.comment && bucket.sampleIssues.length < 4) {
            bucket.sampleIssues.push(tRev.comment);
          }
        } else if (aFind) {
          const st =
            aFind.verdict === "met"
              ? "achieved"
              : aFind.verdict === "partial"
                ? "partial"
                : aFind.verdict === "unmet"
                  ? "unmet"
                  : "unknown";
          if (st === "achieved") bucket.achieved++;
          else if (st === "partial") bucket.partial++;
          else if (st === "unmet") bucket.unmet++;
          else bucket.unknown++;
          matrixCells[reqItem.id] = {
            status: st,
            note:
              typeof aFind.explanation === "string" && aFind.explanation.trim()
                ? aFind.explanation.trim()
                : undefined,
          };
          if (aFind.verdict !== "met" && aFind.explanation && bucket.sampleIssues.length < 4) {
            bucket.sampleIssues.push(aFind.explanation);
          }
        } else {
          bucket.unknown++;
          matrixCells[reqItem.id] = { status: "unknown" };
        }
      }

      studentMatrix.push({
        name: entry.name,
        submissionId: latest.id,
        sequence: latest.sequence,
        evalStatus:
          latestEval?.status === "published"
            ? "published"
            : latestEval?.status === "draft"
              ? "draft"
              : "none",
        score:
          latestEval?.score !== null &&
          latestEval?.score !== undefined &&
          Number.isFinite(Number(latestEval.score))
            ? Number(latestEval.score)
            : null,
        cells: matrixCells,
      });
    }

    const rubricBreakdown = [...rubricStats.values()].map((item) => {
      const evaluated = item.achieved + item.partial + item.unmet;
      return {
        ...item,
        evaluated,
        passRate: evaluated > 0 ? Math.round((item.achieved / evaluated) * 100) : null,
      };
    });

    return {
      task,
      kpis: {
        expectedCount,
        submittedCount,
        submissionRate: expectedCount ? Math.round((submittedCount / expectedCount) * 100) : 0,
        onTimeRate: submittedCount ? Math.round((onTimeCount / submittedCount) * 100) : 0,
        publishedCount,
        achievedCount,
        passRate: publishedCount ? Math.round((achievedCount / publishedCount) * 100) : 0,
        revisedCount,
        improvedCount,
      },
      rubricBreakdown,
      studentMatrix,
      missingStudents,
      strugglingStudents,
      improvedStudents,
      similaritySignals: similarityRows.rows.map((r) => ({
        id: r.id,
        leftSubmissionId: r.left_submission_id,
        rightSubmissionId: r.right_submission_id,
        leftSubjectName: r.left_subject_name,
        rightSubjectName: r.right_subject_name,
        leftSequence: r.left_sequence,
        rightSequence: r.right_sequence,
        score: Number(r.score),
        matchedFiles: r.matched_files,
        createdAt: r.created_at,
      })),
      latestInsight: insightRows.rows[0] ?? null,
    };
  });

  /** 一键扫描同班提交结构相似度线索（零外部模型费用，自动排除 starter 模板） */
  routes.post("/course-tasks/:id/similarity/scan", async (req) => {
    const user = actor(req);
    const taskId = param(req);
    const task = await courseTaskAccess(db, taskId, user, true);
    const body = z
      .object({
        threshold: z.number().min(0.35).max(0.95).default(0.55),
      })
      .strict()
      .parse(req.body ?? {});

    const latestSubs = (
      await db.query(
        `SELECT DISTINCT ON (s.subject_id)
           s.id AS submission_id, s.subject_id, s.sequence,
           p.name AS subject_name, sn.files
         FROM course_submissions s
         JOIN course_subjects p ON p.id=s.subject_id
         JOIN course_snapshots sn ON sn.id=s.snapshot_id
         WHERE s.task_id=$1
         ORDER BY s.subject_id, s.sequence DESC`,
        [taskId],
      )
    ).rows;

    const pairs = scanSubmissionSimilarity(
      latestSubs.map((r) => ({
        submissionId: r.submission_id,
        subjectId: r.subject_id,
        subjectName: r.subject_name,
        sequence: r.sequence,
        files: r.files ?? {},
      })),
      task.config.starter ?? "",
      body.threshold,
    );

    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM course_similarity_signals WHERE task_id=$1", [
        taskId,
      ]);
      for (const p of pairs) {
        await tx.query(
          `INSERT INTO course_similarity_signals(id,task_id,left_submission_id,right_submission_id,score,matched_files)
           VALUES($1,$2,$3,$4,$5,$6)`,
          [
            randomUUID(),
            taskId,
            p.leftSubmissionId,
            p.rightSubmissionId,
            p.score,
            json(p.matchedFiles),
          ],
        );
      }
    });

    await audit(db, user, "similarity-scan-completed", taskId, {
      scannedSubmissions: latestSubs.length,
      flaggedPairs: pairs.length,
    });

    return {
      scannedSubmissions: latestSubs.length,
      flaggedPairs: pairs.length,
      items: pairs,
    };
  });

  /** 教师并排核验两份高结构重合提交的指定源码文件 */
  routes.get("/course-tasks/:id/similarity-compare", async (req) => {
    const user = actor(req);
    const taskId = param(req);
    await courseTaskAccess(db, taskId, user, true);
    const q = z
      .object({
        left: uuid,
        right: uuid,
        leftPath: z.string().min(1).max(300),
        rightPath: z.string().min(1).max(300),
      })
      .strict()
      .parse(req.query);

    const rows = (
      await db.query(
        `SELECT s.id, s.sequence, p.name AS subject_name, sn.files
         FROM course_submissions s
         JOIN course_subjects p ON p.id=s.subject_id
         JOIN course_snapshots sn ON sn.id=s.snapshot_id
         WHERE s.task_id=$1 AND s.id=ANY($2::uuid[])`,
        [taskId, [q.left, q.right]],
      )
    ).rows;
    const leftSub = rows.find((r) => r.id === q.left);
    const rightSub = rows.find((r) => r.id === q.right);
    if (!leftSub || !rightSub) fail("NOT_FOUND", "待比对提交不存在", 404);
    return {
      left: {
        submissionId: leftSub.id,
        subjectName: leftSub.subject_name,
        sequence: leftSub.sequence,
        path: q.leftPath,
        content: leftSub.files?.[q.leftPath] ?? "",
      },
      right: {
        submissionId: rightSub.id,
        subjectName: rightSub.subject_name,
        sequence: rightSub.sequence,
        path: q.rightPath,
        content: rightSub.files?.[q.rightPath] ?? "",
      },
    };
  });

  /** 生成《班级学情共性诊断与 10 分钟课堂讲评方案》（支持纯统计秒出 + 教师模型深度聚类） */
  routes.post("/course-tasks/:id/insights/generate", async (req, reply) => {
    const user = actor(req);
    const taskId = param(req);
    const task = await courseTaskAccess(db, taskId, user, true);
    const body = z
      .object({
        useModel: z.boolean().default(false),
      })
      .strict()
      .parse(req.body ?? {});

    // 拉取本任务所有最新提交的评价与已核实 AI 证据（完全脱敏，不含学生真实姓名）
    const latest = (
      await db.query(
        `SELECT DISTINCT ON (s.subject_id)
           s.id, s.sequence,
           e.outcome, e.feedback, e.criterion_reviews,
           a.report AS ai_report
         FROM course_submissions s
         LEFT JOIN LATERAL (
           SELECT outcome, feedback, criterion_reviews
           FROM course_evaluations WHERE submission_id=s.id ORDER BY revision DESC LIMIT 1
         ) e ON true
         LEFT JOIN LATERAL (
           SELECT report FROM course_analyses
           WHERE submission_id=s.id AND status='succeeded' ORDER BY created_at DESC LIMIT 1
         ) a ON true
         WHERE s.task_id=$1
         ORDER BY s.subject_id, s.sequence DESC`,
        [taskId],
      )
    ).rows;

    const requirements: Array<{ id: string; title: string }> =
      task.config.requirements ?? [];

    const aggregated = requirements.map((r) => {
      let met = 0;
      let partial = 0;
      let unmet = 0;
      const notes: string[] = [];
      for (const row of latest) {
        const tr = Array.isArray(row.criterion_reviews)
          ? row.criterion_reviews.find((x: any) => x.requirementId === r.id)
          : null;
        const af = Array.isArray(row.ai_report?.findings)
          ? row.ai_report.findings.find((x: any) => x.requirementId === r.id)
          : null;
        const st = tr?.status ?? (af?.verdict === "met" ? "achieved" : af?.verdict === "unmet" ? "needs_revision" : af?.verdict);
        if (st === "achieved") met++;
        else if (st === "partial") partial++;
        else if (st === "needs_revision") unmet++;
        const note = tr?.comment || (af && af.verdict !== "met" ? af.explanation : "");
        if (note && notes.length < 5) notes.push(note);
      }
      return {
        requirementId: r.id,
        title: r.title,
        met,
        partial,
        unmet,
        issueCount: partial + unmet,
        sampleNotes: notes,
      };
    });

    const sortedHotspots = [...aggregated].sort(
      (a, b) => b.issueCount - a.issueCount,
    );

    // 基础结构化统计报告（无需调用外部模型也立即可用）
    let mode: "statistical" | "ai_assisted" = "statistical";
    let report: any = {
      headline: `「${task.config.title}」班级学情与讲评提纲`,
      sampleSize: latest.length,
      summary: latest.length
        ? `共汇聚 ${latest.length} 份最新提交数据，其中最集中的失分点为 ${sortedHotspots
            .filter((h) => h.issueCount > 0)
            .slice(0, 2)
            .map((h) => `${h.requirementId}（${h.title}）`)
            .join("、") || "暂未发现集中失分项"}。`
        : "当前尚无学生提交记录，收到提交后即可生成详细学情诊断。",
      topMisconceptions: sortedHotspots.slice(0, 3).map((h, idx) => ({
        rank: idx + 1,
        requirementId: h.requirementId,
        title: h.title,
        affectedCount: h.issueCount,
        diagnosis:
          h.sampleNotes[0] ||
          (h.issueCount > 0
            ? `共有 ${h.issueCount} 份提交在「${h.title}」上未完全达标，建议课堂重点回放实现边界。`
            : "整体达成情况良好，可挑选优秀实现作课堂示范。"),
        teachingAction: `结合 1 份脱敏典型提交，现场演示如何逐行验证「${h.title}」的边界条件与异常分支。`,
      })),
      lecturePlan: [
        {
          minutes: "0-2 min",
          topic: "全班提交与达标总览",
          notes: `展示本任务 ${latest.length} 份提交在各项量规上的达标分布，表扬复提改进明显的同学。`,
        },
        {
          minutes: "2-7 min",
          topic: `核心共性痛点剖析：${sortedHotspots[0]?.title ?? "核心功能实现"}`,
          notes: sortedHotspots[0]?.sampleNotes.slice(0, 2).join("；") || "对照标准逐行复核关键逻辑。",
        },
        {
          minutes: "7-10 min",
          topic: "现场提问与下阶段修改建议",
          notes: "抛出 1 个边界测试用例由学生口述排查思路，明确复提版本的验证清单。",
        },
      ],
    };

    if (body.useModel) {
      const provider = await resolve?.(user.id, db);
      if (!provider)
        fail("MODEL_NOT_CONFIGURED", "尚未配置教师模型，可取消勾选模型深度分析直接生成统计讲评提纲", 409);
      try {
        const aiRes = await provider.complete({
          system: `你是高校编程实训教研助教。请根据提供的全班脱敏学情聚合数据，生成一份精炼、高价值的《10 分钟课堂讲评方案》。严禁捏造未在数据中出现的问题，严禁点名或臆测具体学生身份。
只返回纯 JSON，格式：
{"headline":"标题","summary":"2句话总结全班现状","topMisconceptions":[{"rank":1,"requirementId":"R1","title":"标题","affectedCount":3,"diagnosis":"深入剖析学生共性思维误区","teachingAction":"具体可落地的课堂演示或提问设计"}],"lecturePlan":[{"minutes":"0-3 min","topic":"主题","notes":"讲评要点"}]}`,
          user: JSON.stringify({
            taskTitle: task.config.title,
            description: task.config.description,
            sampleSize: latest.length,
            rubricMetrics: aggregated,
          }),
          maxOutputTokens: 2000,
          signal: AbortSignal.timeout(60000),
        });
        const parsed = JSON.parse(
          aiRes.content.replace(/^```(?:json)?\s*|\s*```$/g, ""),
        );
        if (parsed?.headline && Array.isArray(parsed?.topMisconceptions)) {
          mode = "ai_assisted";
          report = { ...parsed, sampleSize: latest.length };
        }
      } catch {
        // 模型输出异常时自动优雅降级为统计简报，不让教师空手而归
        report.fallbackNote = "模型深度聚类暂未返回有效结构，已自动生成基于真实统计数据的讲评方案。";
      }
    }

    const id = randomUUID();
    const row = (
      await db.query(
        "INSERT INTO course_task_insights(id,task_id,teacher_id,mode,report) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [id, taskId, user.id, mode, json(report)],
      )
    ).rows[0];
    await audit(db, user, "task-insight-generated", id, { taskId, mode });
    return reply.code(201).send(row);
  });
}
