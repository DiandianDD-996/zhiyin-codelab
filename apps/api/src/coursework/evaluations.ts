import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { courseworkEvaluationInput } from "../../../../packages/contracts/src/coursework.js";
import {
  courseActor as actor,
  courseFail as fail,
  type CourseActor,
} from "../coursework-common.js";
import {
  courseContributionEvidence,
  courseGitConnection,
} from "../coursework-sources.js";
import {
  courseRecipient,
  enqueueCourseAnalysis,
} from "../coursework-agent.js";
import {
  audit,
  courseSubmissionAccess,
  courseTaskAccess,
  json,
  param,
  snapshotOwn,
  uuid,
  type CourseworkRouteDeps,
} from "./access.js";

export function registerEvaluationRoutes(
  routes: FastifyInstance,
  { db, resolve, vault }: CourseworkRouteDeps,
) {
  async function ownCheck(id: string, user: CourseActor) {
    const row = (
      await db.query(
        "SELECT * FROM course_self_checks WHERE id=$1 AND owner_id=$2",
        [id, user.id],
      )
    ).rows[0];
    if (!row || user.role !== "student") fail("NOT_FOUND", "自查不存在", 404);
    await courseTaskAccess(db, row.task_id, user);
    return row;
  }

  routes.post("/course-submissions/:id/evaluations", async (req, reply) => {
    const user = actor(req);
    const body = courseworkEvaluationInput.parse(req.body);
    const result = await db.transaction(async (tx) => {
      const { submission, task } = await courseSubmissionAccess(
        tx,
        param(req),
        user,
      );
      if (user.id !== task.assignment.teacher_id)
        fail("FORBIDDEN", "仅授课教师可评价", 403);
      await tx.query(
        "SELECT id FROM course_submissions WHERE id=$1 FOR UPDATE",
        [submission.id],
      );
      if (
        body.analysisId &&
        !(
          await tx.query(
            "SELECT id FROM course_analyses WHERE id=$1 AND submission_id=$2 AND status='succeeded'",
            [body.analysisId, submission.id],
          )
        ).rows.length
      )
        fail("ANALYSIS_MISMATCH", "只能采用本次提交的成功正式分析");
      const n = Number(
        (
          await tx.query(
            "SELECT COALESCE(max(revision),0)+1 AS n FROM course_evaluations WHERE submission_id=$1",
            [submission.id],
          )
        ).rows[0].n,
      );
      const evaluationId = randomUUID();
      const status = body.publishImmediately ? "published" : "draft";
      await tx.query(
        `INSERT INTO course_evaluations(
           id,submission_id,teacher_id,revision,status,feedback,outcome,analysis_id,
           criterion_reviews,inline_comments,score,max_score,published_at
         ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CASE WHEN $5='published' THEN clock_timestamp() ELSE NULL END)`,
        [
          evaluationId,
          submission.id,
          user.id,
          n,
          status,
          body.feedback,
          body.outcome,
          body.analysisId,
          json(body.criterionReviews),
          json(body.inlineComments),
          body.score ?? null,
          body.maxScore ?? null,
        ],
      );
      if (status === "published") {
        await audit(tx, user, "evaluation-published", evaluationId);
      }
      return { id: evaluationId, status, revision: n };
    });
    return reply.code(201).send(result);
  });

  routes.post("/course-evaluations/:id/publish", async (req) => {
    const user = actor(req);
    const id = param(req);
    await db.transaction(async (tx) => {
      const e = (
        await tx.query(
          "SELECT * FROM course_evaluations WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!e) fail("NOT_FOUND", "评价不存在", 404);
      const { task } = await courseSubmissionAccess(tx, e.submission_id, user);
      if (user.id !== task.assignment.teacher_id)
        fail("FORBIDDEN", "仅授课教师可以发布", 403);
      if (e.status === "draft")
        await tx.query(
          "UPDATE course_evaluations SET status='published',published_at=clock_timestamp() WHERE id=$1",
          [id],
        );
      await audit(tx, user, "evaluation-published", id);
    });
    return { published: true };
  });

  routes.get("/course-model-recipient", async (req) => {
    const user = actor(req);
    const personal = await courseRecipient(resolve, user.id);
    if (personal) return { recipient: personal, source: "personal" };
    const q = z.object({ classId: uuid.optional() }).parse(req.query ?? {});
    if (user.role === "student" && q.classId) {
      const pool = (
        await db.query(
          `SELECT p.* FROM class_model_pools p
           JOIN memberships m ON m.class_id=p.class_id
           WHERE p.class_id=$1 AND m.user_id=$2 AND p.enabled=true`,
          [q.classId, user.id],
        )
      ).rows[0];
      if (pool) {
        const shared = await courseRecipient(resolve, pool.teacher_id);
        if (shared) {
          const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Shanghai",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).formatToParts(new Date());
          const today = `${parts.find((p) => p.type === "year")?.value}-${parts.find((p) => p.type === "month")?.value}-${parts.find((p) => p.type === "day")?.value}`;
          const used = Number(
            (
              await db.query(
                "SELECT used_count FROM class_model_usage_daily WHERE class_id=$1 AND user_id=$2 AND usage_date=$3",
                [q.classId, user.id, today],
              )
            ).rows[0]?.used_count ?? 0,
          );
          const limit = Number(pool.daily_limit_per_student ?? 5);
          return {
            recipient: shared,
            source: "class_pool",
            dailyLimit: limit,
            remainingToday: Math.max(0, limit - used),
            allowL3Code: Boolean(pool.allow_l3_code),
          };
        }
      }
    }
    return { recipient: null, source: "none" };
  });

  routes.post("/course-submissions/:id/model-consent", async (req, reply) => {
    const user = actor(req);
    const { submission, task } = await courseSubmissionAccess(
      db,
      param(req),
      user,
    );
    if (submission.submitted_by !== user.id || user.role !== "student")
      fail("FORBIDDEN", "仅原提交人可授权代码外发", 403);
    const body = z
      .object({
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const recipient = await courseRecipient(resolve, task.assignment.teacher_id);
    if (!recipient || body.recipientHash !== recipient.hash)
      fail(
        "MODEL_RECIPIENT_CHANGED",
        "教师模型接收方已变化，请重新确认",
        409,
      );
    const id = randomUUID();
    await db.query(
      "INSERT INTO course_model_consents(id,snapshot_id,actor_id,recipient_hash,purpose,recipient) VALUES($1,$2,$3,$4,'formal',$5)",
      [id, submission.snapshot_id, user.id, recipient.hash, json(recipient)],
    );
    return reply.code(201).send({ id });
  });

  routes.post("/course-model-consents/:id/revoke", async (req) => {
    await db.query(
      "UPDATE course_model_consents SET revoked_at=clock_timestamp() WHERE id=$1 AND actor_id=$2",
      [param(req), actor(req).id],
    );
    return { revoked: true };
  });

  routes.post("/course-submissions/:id/analyses", async (req, reply) => {
    const user = actor(req);
    const { submission, task } = await courseSubmissionAccess(
      db,
      param(req),
      user,
    );
    if (user.id !== task.assignment.teacher_id)
      fail("FORBIDDEN", "仅授课教师发起正式评阅", 403);
    const body = z
      .object({
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const id = await enqueueCourseAnalysis(db, resolve, {
      user,
      submission,
      task,
      body,
    });
    return reply.code(202).send({ id });
  });

  routes.post("/course-tasks/:id/self-checks", async (req, reply) => {
    const user = actor(req);
    if (user.role !== "student") fail("FORBIDDEN", "自查仅属于学生本人", 403);
    const task = await courseTaskAccess(db, param(req), user);
    const body = z
      .object({
        snapshotId: uuid,
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const snapshot = await snapshotOwn(db, body.snapshotId, user, task.task_id);
    const id = randomUUID();
    const analysisId = await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO course_self_checks(id,owner_id,task_id,snapshot_id,task_revision_id) VALUES($1,$2,$3,$4,$5)",
        [id, user.id, task.task_id, snapshot.id, task.current_revision_id],
      );
      return enqueueCourseAnalysis(tx, resolve, {
        user,
        selfCheck: {
          id,
          snapshot_id: snapshot.id,
          task_revision_id: task.current_revision_id,
        },
        task,
        body,
      });
    });
    return reply.code(202).send({ id, analysisId });
  });

  routes.get("/self-checks/:id", async (req) => {
    const user = actor(req);
    const check = await ownCheck(param(req), user);
    return {
      check,
      messages: (
        await db.query(
          "SELECT id,level,question,status,report,usage,failure_code,model_config,billing_user_id,trace_events,created_at FROM course_analyses WHERE self_check_id=$1 ORDER BY created_at",
          [check.id],
        )
      ).rows,
    };
  });

  routes.get("/course-tasks/:id/self-checks", async (req) => {
    const user = actor(req);
    await courseTaskAccess(db, param(req), user);
    return {
      items: (
        await db.query(
          "SELECT id,snapshot_id,created_at FROM course_self_checks WHERE task_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 30",
          [param(req), user.id],
        )
      ).rows,
    };
  });

  routes.post("/self-checks/:id/messages", async (req, reply) => {
    const user = actor(req);
    const check = await ownCheck(param(req), user);
    const task = await courseTaskAccess(db, check.task_id, user);
    const body = z
      .object({
        level: z.number().int().min(2).max(3),
        question: z.string().max(2000).default(""),
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);
    const completed = Number(
      (
        await db.query(
          "SELECT COALESCE(max(level),0) AS n FROM course_analyses WHERE self_check_id=$1 AND status='succeeded'",
          [check.id],
        )
      ).rows[0].n,
    );
    if (body.level > completed + 1)
      fail(
        "HELP_ORDER_REQUIRED",
        "请先阅读当前层级提示，再请求更多帮助",
        409,
      );
    if (body.level === 3 && !task.config.allowCode)
      fail(
        "HELP_CODE_DISABLED",
        "教师已关闭辅助代码，可继续请求思路和验证提示",
        409,
      );
    const id = await enqueueCourseAnalysis(db, resolve, {
      user,
      selfCheck: check,
      task,
      body,
    });
    return reply.code(202).send({ id });
  });

  routes.post("/course-analyses/:id/cancel", async (req) => {
    await db.query(
      "UPDATE course_analyses SET status='cancelled',finished_at=clock_timestamp() WHERE id=$1 AND billing_user_id=$2 AND status IN ('queued','running')",
      [param(req), actor(req).id],
    );
    return { cancelled: true };
  });

  routes.post("/course-submissions/:id/contribution-statements", async (req) => {
    const user = actor(req);
    const { submission } = await courseSubmissionAccess(db, param(req), user);
    const body = z
      .object({ statement: z.string().trim().min(1).max(3000) })
      .strict()
      .parse(req.body);
    if (
      user.role !== "student" ||
      !submission.member_snapshot.some(
        (m: { userId: string }) => m.userId === user.id,
      )
    )
      fail("FORBIDDEN", "只能说明本人参与的提交", 403);
    await db.query(
      "INSERT INTO course_contribution_statements(submission_id,user_id,statement) VALUES($1,$2,$3) ON CONFLICT(submission_id,user_id) DO UPDATE SET statement=EXCLUDED.statement,updated_at=clock_timestamp()",
      [submission.id, user.id, body.statement],
    );
    return { saved: true };
  });

  routes.get("/course-submissions/:id/contributions", async (req) => {
    const user = actor(req);
    const { submission } = await courseSubmissionAccess(db, param(req), user);
    const current = (
      await db.query(
        "SELECT source,owner_id FROM course_snapshots WHERE id=$1",
        [submission.snapshot_id],
      )
    ).rows[0];
    if (!submission.base_submission_id || !current.source.commit)
      return {
        members: submission.member_snapshot,
        status: "insufficient",
        limitation:
          "缺少固定 Git 基线区间；上传人不等于作者，不计算贡献比例。",
      };
    const base = (
      await db.query(
        "SELECT p.source FROM course_submissions s JOIN course_snapshots p ON p.id=s.snapshot_id WHERE s.id=$1",
        [submission.base_submission_id],
      )
    ).rows[0]?.source;
    if (
      !base?.commit ||
      ["provider", "owner", "name"].some((k) => base[k] !== current.source[k])
    )
      return {
        status: "insufficient",
        limitation: "前置基线不是同仓库固定提交，无法确认历史区间。",
      };
    try {
      const git = await courseGitConnection(
        db,
        current.owner_id,
        current.source,
        vault,
      );
      return {
        members: submission.member_snapshot,
        base: base.commit,
        head: current.source.commit,
        evidence: await courseContributionEvidence(
          git,
          current.source,
          base.commit,
          submission.member_snapshot,
        ),
      };
    } catch {
      return {
        status: "insufficient",
        limitation: "授权、网络或历史不足；不能据此判定零贡献。",
      };
    }
  });
}
