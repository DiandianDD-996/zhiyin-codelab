import { randomUUID } from "node:crypto";
import { zipSync, strToU8 } from "fflate";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  courseworkFiles,
  courseworkSubmit,
} from "../../../../packages/contracts/src/coursework.js";
import {
  courseActor as actor,
  courseFail as fail,
  courseHash,
} from "../coursework-common.js";
import { courseRecipient } from "../coursework-agent.js";
import {
  courseUploadedFiles,
  persistCourseSnapshot,
} from "../coursework-sources.js";
import { sourceDelta } from "../source-delta.js";
import {
  audit,
  courseSubjectAccess,
  courseSubmissionAccess,
  courseTaskAccess,
  courseWindow,
  json,
  param,
  requestIdempotencyKey,
  snapshotOwn,
  subjects,
  uuid,
  type CourseworkRouteDeps,
} from "./access.js";

interface MemberSnapshotItem {
  userId: string;
  name: string;
  role: string;
  gitIdentities?: unknown[];
}

export function registerSubmissionRoutes(
  routes: FastifyInstance,
  { db, resolve }: CourseworkRouteDeps,
) {
  routes.post("/course-tasks/:id/submissions", async (req, reply) => {
    const user = actor(req);
    const taskId = param(req);
    const body = courseworkSubmit.parse(req.body);
    const requestKey = requestIdempotencyKey(req);
    const requestHash = await courseHash(body);
    if (user.role !== "student")
      fail("FORBIDDEN", "请使用学生本人账号提交", 403);
    const result = await db.transaction(async (tx) => {
      await tx.query(
        "SELECT task_id FROM course_tasks WHERE task_id=$1 FOR UPDATE",
        [taskId],
      );
      const task = await courseTaskAccess(tx, taskId, user);
      const prior = (
        await tx.query(
          "SELECT * FROM course_submissions WHERE task_id=$1 AND submitted_by=$2 AND request_key=$3",
          [taskId, user.id, requestKey],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== requestHash)
          fail("IDEMPOTENCY_CONFLICT", "此请求号已用于不同材料", 409);
        await courseSubjectAccess(
          tx,
          task.assignment,
          prior.subject_id,
          user,
        );
        return { submission: prior, replayed: true };
      }
      const available = await subjects(tx, task.assignment, user);
      const subjectId =
        body.subjectId ??
        (task.assignment.subject_mode === "individual"
          ? available.find((s) => s.user_id === user.id)?.id
          : null);
      if (!subjectId) fail("SUBJECT_REQUIRED", "请选择已确认加入的团队");
      await tx.query(
        "SELECT id FROM course_subjects WHERE id=$1 FOR UPDATE",
        [subjectId],
      );
      const subject = await courseSubjectAccess(
        tx,
        task.assignment,
        subjectId,
        user,
        true,
      );
      if (body.taskRevisionId !== task.current_revision_id)
        fail(
          "TASK_REVISION_CHANGED",
          "任务要求已更新，请阅读后重新确认",
          409,
        );
      const snapshot = await snapshotOwn(tx, body.snapshotId, user, taskId);
      for (const p of task.config.requiredPaths)
        if (!Object.hasOwn(snapshot.files, p))
          fail("REQUIRED_SOURCE_MISSING", `缺少教师要求的文件：${p}`);
      if (task.config.predecessorTaskId) {
        const base =
          body.baseSubmissionId &&
          (
            await tx.query(
              "SELECT id FROM course_submissions WHERE id=$1 AND task_id=$2 AND subject_id=$3",
              [
                body.baseSubmissionId,
                task.config.predecessorTaskId,
                subjectId,
              ],
            )
          ).rows[0];
        if (!base)
          fail(
            "PREREQUISITE_MISSING",
            "请先成功提交前置任务并选择固定基线",
            409,
          );
      } else if (
        body.baseSubmissionId &&
        !(
          await tx.query(
            "SELECT id FROM course_submissions WHERE id=$1 AND task_id=$2 AND subject_id=$3",
            [body.baseSubmissionId, taskId, subjectId],
          )
        ).rows.length
      )
        fail(
          "BASE_SUBMISSION_INVALID",
          "独立任务只能选择本任务同主体的历史版本作为比较起点",
        );
      const accepted = (
        await tx.query("SELECT clock_timestamp() AS accepted")
      ).rows[0].accepted;
      const grant = (
        await tx.query(
          "SELECT * FROM course_late_grants WHERE task_id=$1 AND subject_id=$2 AND revoked_at IS NULL AND opens_at<=$3 AND closes_at>$3 ORDER BY closes_at DESC LIMIT 1 FOR UPDATE",
          [taskId, subjectId, accepted],
        )
      ).rows[0];
      const window = courseWindow(
        new Date(accepted),
        task.config.dueAt,
        grant,
      );
      if (window === "closed")
        fail(
          "SUBMISSION_CLOSED",
          "已过截止时间，请联系教师为当前主体开放补交",
          409,
        );
      const seq = Number(
        (
          await tx.query(
            "SELECT COALESCE(max(sequence),0)+1 AS n FROM course_submissions WHERE task_id=$1 AND subject_id=$2",
            [taskId, subjectId],
          )
        ).rows[0].n,
      );
      const members: MemberSnapshotItem[] = subject.user_id
        ? [{ userId: user.id, name: subject.name, role: "submitter" }]
        : (
            await tx.query(
              'SELECT m.user_id AS "userId",u.name,m.role FROM course_team_members m JOIN users u ON u.id=m.user_id WHERE m.subject_id=$1 AND m.status=\'active\' ORDER BY m.user_id',
              [subjectId],
            )
          ).rows;
      for (const member of members)
        member.gitIdentities = (
          await tx.query(
            "SELECT i.provider,i.provider_user_id,i.login,i.verified_at FROM course_git_identities i JOIN course_repository_connections c ON c.id=i.connection_id WHERE i.user_id=$1 AND c.revoked_at IS NULL",
            [member.userId],
          )
        ).rows;
      const id = randomUUID();
      await tx.query(
        "INSERT INTO course_submissions(id,task_id,subject_id,sequence,snapshot_id,task_revision_id,base_submission_id,accepted_at,late_grant_id,submitted_by,member_snapshot,note,request_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
        [
          id,
          taskId,
          subjectId,
          seq,
          snapshot.id,
          task.current_revision_id,
          body.baseSubmissionId,
          accepted,
          window === "late" ? grant.id : null,
          user.id,
          json(members),
          body.note,
          requestKey,
          requestHash,
        ],
      );
      // 若学生已在本班开启课程级一次性 AI 评阅授权，自动为当次新快照签入正式评阅授权
      const classConsent = (
        await tx.query(
          `SELECT recipient_hash, recipient FROM course_class_ai_consents
           WHERE class_id=$1 AND user_id=$2 AND revoked_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
          [task.assignment.class_id, user.id],
        )
      ).rows[0];
      if (classConsent) {
        const existsConsent = (
          await tx.query(
            "SELECT 1 FROM course_model_consents WHERE snapshot_id=$1 AND recipient_hash=$2 AND purpose='formal' AND revoked_at IS NULL LIMIT 1",
            [snapshot.id, classConsent.recipient_hash],
          )
        ).rows.length;
        if (!existsConsent) {
          await tx.query(
            "INSERT INTO course_model_consents(id,snapshot_id,actor_id,recipient_hash,purpose,recipient) VALUES($1,$2,$3,$4,'formal',$5)",
            [
              randomUUID(),
              snapshot.id,
              user.id,
              classConsent.recipient_hash,
              json(classConsent.recipient),
            ],
          );
        }
      }
      await audit(tx, user, "submission-accepted", id, {
        taskId,
        subjectId,
        snapshotId: snapshot.id,
        sequence: seq,
      });
      return {
        submission: (
          await tx.query("SELECT * FROM course_submissions WHERE id=$1", [id])
        ).rows[0],
        replayed: false,
      };
    });
    return reply.code(result.replayed ? 200 : 201).send(result);
  });

  /** 一步极速提交：针对代码片段 / 文件 / ZIP，将校验、固定快照与正式提交合并为一次原子操作 */
  routes.post("/course-tasks/:id/quick-submit", async (req, reply) => {
    const user = actor(req);
    const taskId = param(req);
    if (user.role !== "student")
      fail("FORBIDDEN", "请使用学生本人账号提交", 403);
    const requestKey = requestIdempotencyKey(req);
    const body = z
      .object({
        type: z.enum(["snippet", "files", "zip"]),
        files: courseworkFiles.optional(),
        zipBase64: z.string().max(13000000).optional(),
        subjectId: uuid.optional(),
        taskRevisionId: uuid,
        baseSubmissionId: uuid.nullable().default(null),
        note: z.string().trim().max(2000).default(""),
        grantClassAiConsent: z.boolean().default(false),
        recipientHash: z.string().length(64).optional(),
      })
      .strict()
      .parse(req.body);

    const requestHash = await courseHash(body);
    const task = await courseTaskAccess(db, taskId, user);
    if (!task.config.allowedSources.includes(body.type))
      fail("SOURCE_TYPE_DISABLED", "教师不允许此来源");
    if (
      body.type === "zip"
        ? !body.zipBase64 || !!body.files
        : !body.files || !!body.zipBase64
    )
      fail("SOURCE_INVALID", "来源与材料不匹配");
    if (body.type === "snippet" && body.files?.length !== 1)
      fail("SOURCE_INVALID", "片段应为一个文件");

    // 先校验并解析上传内容，再进入提交事务
    let content: Awaited<ReturnType<typeof courseUploadedFiles>>;
    try {
      content = await courseUploadedFiles(body);
    } catch (error) {
      fail(
        "SOURCE_INVALID",
        error instanceof Error ? error.message : "材料无法读取",
      );
    }

    const teacherRecipient = body.grantClassAiConsent
      ? await courseRecipient(resolve, task.assignment.teacher_id)
      : null;

    const result = await db.transaction(async (tx) => {
      await tx.query(
        "SELECT task_id FROM course_tasks WHERE task_id=$1 FOR UPDATE",
        [taskId],
      );
      const freshTask = await courseTaskAccess(tx, taskId, user);
      const prior = (
        await tx.query(
          "SELECT * FROM course_submissions WHERE task_id=$1 AND submitted_by=$2 AND request_key=$3",
          [taskId, user.id, requestKey],
        )
      ).rows[0];
      if (prior) {
        if (prior.request_hash !== requestHash)
          fail("IDEMPOTENCY_CONFLICT", "此请求号已用于不同材料", 409);
        return { submission: prior, replayed: true };
      }

      const available = await subjects(tx, freshTask.assignment, user);
      const subjectId =
        body.subjectId ??
        (freshTask.assignment.subject_mode === "individual"
          ? available.find((s) => s.user_id === user.id)?.id
          : null);
      if (!subjectId) fail("SUBJECT_REQUIRED", "请选择已确认加入的团队");
      await tx.query(
        "SELECT id FROM course_subjects WHERE id=$1 FOR UPDATE",
        [subjectId],
      );
      const subject = await courseSubjectAccess(
        tx,
        freshTask.assignment,
        subjectId,
        user,
        true,
      );
      if (body.taskRevisionId !== freshTask.current_revision_id)
        fail("TASK_REVISION_CHANGED", "任务要求已更新，请阅读后重新确认", 409);

      for (const p of freshTask.config.requiredPaths)
        if (!Object.hasOwn(content.files, p))
          fail("REQUIRED_SOURCE_MISSING", `缺少教师要求的文件：${p}`);

      if (freshTask.config.predecessorTaskId) {
        const base =
          body.baseSubmissionId &&
          (
            await tx.query(
              "SELECT id FROM course_submissions WHERE id=$1 AND task_id=$2 AND subject_id=$3",
              [body.baseSubmissionId, freshTask.config.predecessorTaskId, subjectId],
            )
          ).rows[0];
        if (!base)
          fail("PREREQUISITE_MISSING", "请先成功提交前置任务并选择固定基线", 409);
      } else if (
        body.baseSubmissionId &&
        !(
          await tx.query(
            "SELECT id FROM course_submissions WHERE id=$1 AND task_id=$2 AND subject_id=$3",
            [body.baseSubmissionId, taskId, subjectId],
          )
        ).rows.length
      )
        fail(
          "BASE_SUBMISSION_INVALID",
          "独立任务只能选择本任务同主体的历史版本作为比较起点",
        );

      const accepted = (
        await tx.query("SELECT clock_timestamp() AS accepted")
      ).rows[0].accepted;
      const grant = (
        await tx.query(
          "SELECT * FROM course_late_grants WHERE task_id=$1 AND subject_id=$2 AND revoked_at IS NULL AND opens_at<=$3 AND closes_at>$3 ORDER BY closes_at DESC LIMIT 1 FOR UPDATE",
          [taskId, subjectId, accepted],
        )
      ).rows[0];
      const window = courseWindow(
        new Date(accepted),
        freshTask.config.dueAt,
        grant,
      );
      if (window === "closed")
        fail("SUBMISSION_CLOSED", "已过截止时间，请联系教师为当前主体开放补交", 409);

      // 创建导入记录与不可变快照
      const importId = randomUUID();
      const source = { type: body.type };
      await tx.query(
        "INSERT INTO course_imports(id,task_id,owner_id,source_type,status,source) VALUES($1,$2,$3,$4,'validating',$5)",
        [importId, taskId, user.id, body.type, json(source)],
      );
      const snapshotId = await persistCourseSnapshot(
        tx,
        { id: importId, owner_id: user.id },
        content.files,
        content.omitted,
        source,
      );
      if (!snapshotId) fail("SOURCE_INVALID", "固定快照生成失败，请重试");

      const seq = Number(
        (
          await tx.query(
            "SELECT COALESCE(max(sequence),0)+1 AS n FROM course_submissions WHERE task_id=$1 AND subject_id=$2",
            [taskId, subjectId],
          )
        ).rows[0].n,
      );
      const members: MemberSnapshotItem[] = subject.user_id
        ? [{ userId: user.id, name: subject.name, role: "submitter" }]
        : (
            await tx.query(
              'SELECT m.user_id AS "userId",u.name,m.role FROM course_team_members m JOIN users u ON u.id=m.user_id WHERE m.subject_id=$1 AND m.status=\'active\' ORDER BY m.user_id',
              [subjectId],
            )
          ).rows;
      for (const member of members)
        member.gitIdentities = (
          await tx.query(
            "SELECT i.provider,i.provider_user_id,i.login,i.verified_at FROM course_git_identities i JOIN course_repository_connections c ON c.id=i.connection_id WHERE i.user_id=$1 AND c.revoked_at IS NULL",
            [member.userId],
          )
        ).rows;

      const submissionId = randomUUID();
      await tx.query(
        "INSERT INTO course_submissions(id,task_id,subject_id,sequence,snapshot_id,task_revision_id,base_submission_id,accepted_at,late_grant_id,submitted_by,member_snapshot,note,request_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)",
        [
          submissionId,
          taskId,
          subjectId,
          seq,
          snapshotId,
          freshTask.current_revision_id,
          body.baseSubmissionId,
          accepted,
          window === "late" ? grant.id : null,
          user.id,
          json(members),
          body.note,
          requestKey,
          requestHash,
        ],
      );

      // 若本次选择同时开启课程级 AI 授权，则持久化课程偏好 + 签入本次快照授权
      if (
        body.grantClassAiConsent &&
        teacherRecipient &&
        (!body.recipientHash || body.recipientHash === teacherRecipient.hash)
      ) {
        await tx.query(
          `INSERT INTO course_class_ai_consents(class_id, user_id, recipient_hash, recipient, revoked_at)
           VALUES($1,$2,$3,$4,NULL)
           ON CONFLICT(class_id, user_id, recipient_hash) DO UPDATE
           SET revoked_at=NULL, recipient=EXCLUDED.recipient, created_at=clock_timestamp()`,
          [freshTask.assignment.class_id, user.id, teacherRecipient.hash, json(teacherRecipient)],
        );
      }

      const activeClassConsent = (
        await tx.query(
          `SELECT recipient_hash, recipient FROM course_class_ai_consents
           WHERE class_id=$1 AND user_id=$2 AND revoked_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
          [freshTask.assignment.class_id, user.id],
        )
      ).rows[0];
      if (activeClassConsent) {
        await tx.query(
          "INSERT INTO course_model_consents(id,snapshot_id,actor_id,recipient_hash,purpose,recipient) VALUES($1,$2,$3,$4,'formal',$5)",
          [
            randomUUID(),
            snapshotId,
            user.id,
            activeClassConsent.recipient_hash,
            json(activeClassConsent.recipient),
          ],
        );
      }

      await audit(tx, user, "submission-accepted", submissionId, {
        taskId,
        subjectId,
        snapshotId,
        sequence: seq,
        quickSubmit: true,
      });

      return {
        submission: (
          await tx.query("SELECT * FROM course_submissions WHERE id=$1", [submissionId])
        ).rows[0],
        replayed: false,
      };
    });

    return reply.code(result.replayed ? 200 : 201).send(result);
  });

  routes.get("/course-submissions/:id", async (req) => {
    const user = actor(req);
    const { submission, task } = await courseSubmissionAccess(
      db,
      param(req),
      user,
    );
    const snapshot = (
      await db.query(
        "SELECT id,manifest,content_hash,source,omitted FROM course_snapshots WHERE id=$1",
        [submission.snapshot_id],
      )
    ).rows[0];
    const evaluations = (
      await db.query(
        "SELECT * FROM course_evaluations WHERE submission_id=$1 AND ($2='teacher' OR status='published') ORDER BY revision DESC",
        [submission.id, user.role],
      )
    ).rows;
    const analyses = (
      await db.query(
        `SELECT id,status,report,usage,failure_code,model_config,billing_user_id,batch_id,trace_events,created_at FROM course_analyses a WHERE submission_id=$1 AND ($2='teacher' OR EXISTS(SELECT 1 FROM course_evaluations e WHERE e.submission_id=$1 AND e.status='published' AND e.analysis_id=a.id)) ORDER BY created_at DESC`,
        [submission.id, user.role],
      )
    ).rows;
    const statements = (
      await db.query(
        "SELECT user_id,statement,updated_at FROM course_contribution_statements WHERE submission_id=$1",
        [submission.id],
      )
    ).rows;
    const consents = (
      await db.query(
        "SELECT id,recipient_hash,recipient,actor_id,revoked_at FROM course_model_consents WHERE snapshot_id=$1 AND purpose='formal'",
        [submission.snapshot_id],
      )
    ).rows;
    return {
      submission,
      task: {
        ...task,
        config: (
          await db.query(
            "SELECT config FROM course_task_revisions WHERE id=$1",
            [submission.task_revision_id],
          )
        ).rows[0].config,
      },
      snapshot,
      evaluations,
      analyses,
      statements,
      consents,
    };
  });

  routes.get("/course-submissions/:id/download", async (req, reply) => {
    const { submission } = await courseSubmissionAccess(
      db,
      param(req),
      actor(req),
    );
    const snapshot = (
      await db.query("SELECT files FROM course_snapshots WHERE id=$1", [
        submission.snapshot_id,
      ])
    ).rows[0];
    const files: Record<string, Uint8Array> = Object.create(null);
    for (const [path, content] of Object.entries(snapshot.files))
      files[path] = strToU8(content as string);
    return reply
      .header("Cache-Control", "private, no-store")
      .header(
        "Content-Disposition",
        `attachment; filename="codelab-${submission.id}-v${submission.sequence}.zip"`,
      )
      .type("application/zip")
      .send(Buffer.from(zipSync(files, { level: 0 })));
  });

  routes.get("/course-submissions/:id/source", async (req) => {
    const { submission } = await courseSubmissionAccess(
      db,
      param(req),
      actor(req),
    );
    const s = (
      await db.query("SELECT files FROM course_snapshots WHERE id=$1", [
        submission.snapshot_id,
      ])
    ).rows[0];
    const { path } = z.object({ path: z.string() }).strict().parse(req.query);
    if (!Object.hasOwn(s.files, path)) fail("NOT_FOUND", "文件不存在", 404);
    return { path, content: s.files[path] };
  });

  routes.get("/course-submissions/:id/diff", async (req) => {
    const user = actor(req);
    const { submission } = await courseSubmissionAccess(db, param(req), user);
    const { base } = z.object({ base: uuid }).strict().parse(req.query);
    const other = await courseSubmissionAccess(db, base, user);
    if (other.submission.subject_id !== submission.subject_id)
      fail("DIFF_SUBJECT_MISMATCH", "请选择相同主体的版本");
    const snapshots = (
      await db.query(
        "SELECT id,files FROM course_snapshots WHERE id=ANY($1::uuid[])",
        [[submission.snapshot_id, other.submission.snapshot_id]],
      )
    ).rows;
    const before = snapshots.find(
      (s) => s.id === other.submission.snapshot_id,
    ).files;
    const after = snapshots.find((s) => s.id === submission.snapshot_id).files;
    return {
      base,
      head: submission.id,
      ...sourceDelta(before, after),
      files: Object.keys({ ...before, ...after })
        .sort()
        .filter((p) => before[p] !== after[p])
        .map((path) => ({
          path,
          before: before[path] ?? null,
          after: after[path] ?? null,
        })),
    };
  });

  routes.post("/course-tasks/:id/late-grants", async (req, reply) => {
    const user = actor(req);
    const body = z
      .object({
        subjectId: uuid,
        opensAt: z.string().datetime(),
        closesAt: z.string().datetime(),
        reason: z.string().trim().min(1).max(2000),
      })
      .strict()
      .parse(req.body);
    if (new Date(body.closesAt) <= new Date(body.opensAt))
      fail("GRANT_WINDOW_INVALID", "补交截止应晚于开始");
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.query(
        "SELECT task_id FROM course_tasks WHERE task_id=$1 FOR UPDATE",
        [param(req)],
      );
      const t = await courseTaskAccess(tx, param(req), user, true);
      await courseSubjectAccess(tx, t.assignment, body.subjectId, user);
      await tx.query(
        "INSERT INTO course_late_grants(id,task_id,subject_id,opens_at,closes_at,granted_by,reason) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [
          id,
          t.task_id,
          body.subjectId,
          body.opensAt,
          body.closesAt,
          user.id,
          body.reason,
        ],
      );
      await audit(tx, user, "late-grant-created", id);
    });
    return reply.code(201).send({ id });
  });

  routes.post("/late-grants/:id/revoke", async (req) => {
    const user = actor(req);
    const id = param(req);
    await db.transaction(async (tx) => {
      const grant = (
        await tx.query("SELECT * FROM course_late_grants WHERE id=$1", [id])
      ).rows[0];
      if (!grant) fail("NOT_FOUND", "补交授权不存在", 404);
      await tx.query(
        "SELECT task_id FROM course_tasks WHERE task_id=$1 FOR UPDATE",
        [grant.task_id],
      );
      await courseTaskAccess(tx, grant.task_id, user, true);
      await tx.query(
        "UPDATE course_late_grants SET revoked_at=clock_timestamp() WHERE id=$1",
        [id],
      );
      await audit(tx, user, "late-grant-revoked", id);
    });
    return { revoked: true };
  });
}
