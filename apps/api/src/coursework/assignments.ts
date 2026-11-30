import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "../db.js";
import {
  courseworkAssignment,
  courseworkTask,
} from "../../../../packages/contracts/src/coursework.js";
import {
  courseActor as actor,
  courseFail as fail,
} from "../coursework-common.js";
import { courseRecipient } from "../coursework-agent.js";
import {
  audit,
  courseAssignmentAccess,
  courseTaskAccess,
  json,
  param,
  revisionGraph,
  subjects,
  taskProgress,
  uuid,
  type CourseworkRouteDeps,
} from "./access.js";

type TaskConfig = z.infer<typeof courseworkTask>;

async function addTask(
  tx: DB,
  assignmentId: string,
  classId: string,
  config: TaskConfig,
  position: number,
) {
  const taskId = randomUUID();
  const revisionId = randomUUID();
  await tx.query(
    "INSERT INTO tasks(id,class_id,title,description,kind,due_at,rubric) VALUES($1,$2,$3,$4,'project',$5,$6)",
    [
      taskId,
      classId,
      config.title,
      config.description,
      config.dueAt,
      json(config.requirements),
    ],
  );
  await tx.query(
    "INSERT INTO course_tasks(task_id,assignment_id,position) VALUES($1,$2,$3)",
    [taskId, assignmentId, position],
  );
  await revisionGraph(tx, assignmentId, taskId, config);
  await tx.query(
    "INSERT INTO course_task_revisions(id,task_id,sequence,config) VALUES($1,$2,1,$3)",
    [revisionId, taskId, json(config)],
  );
  await tx.query(
    "UPDATE course_tasks SET current_revision_id=$2 WHERE task_id=$1",
    [taskId, revisionId],
  );
  return taskId;
}

export function registerAssignmentRoutes(
  routes: FastifyInstance,
  { db, resolve }: CourseworkRouteDeps,
) {
  routes.get("/assignments", async (req) => {
    const user = actor(req);
    const items = (
      await db.query(
        `SELECT a.*,c.name AS class_name,(SELECT count(*)::int FROM course_tasks t WHERE t.assignment_id=a.id) AS task_count
      FROM course_assignments a JOIN classes c ON c.id=a.class_id WHERE ($2='teacher' AND c.teacher_id=$1) OR ($2='student' AND a.status='published' AND EXISTS(SELECT 1 FROM memberships m WHERE m.class_id=a.class_id AND m.user_id=$1)) ORDER BY a.created_at DESC`,
        [user.id, user.role],
      )
    ).rows;
    const progress = await taskProgress(
      db,
      items.map((a) => a.id),
      user,
    );
    for (const item of items) {
      const tasks = progress.filter((t) => t.assignment_id === item.id);
      item.progress = tasks.reduce(
        (sum, t) => ({
          expected: sum.expected + t.expected,
          submitted: sum.submitted + t.submitted,
          reviewed: sum.reviewed + t.reviewed,
        }),
        { expected: 0, submitted: 0, reviewed: 0 },
      );
      const pending = tasks
        .filter((t) => t.submitted < t.expected && t.due_at)
        .map((t) => t.due_at as string)
        .sort();
      item.pendingDueAt = pending[0] ?? null;
    }
    // Legacy tasks stay on their original routes and IDs; no fabricated historical hashes or consents.
    const legacy = (
      await db.query(
        `SELECT t.id,t.title,t.class_id,c.name AS class_name FROM tasks t JOIN classes c ON c.id=t.class_id WHERE t.kind='project' AND NOT EXISTS(SELECT 1 FROM course_tasks ct WHERE ct.task_id=t.id)
      AND (($2='teacher' AND c.teacher_id=$1) OR ($2='student' AND EXISTS(SELECT 1 FROM memberships m WHERE m.class_id=t.class_id AND m.user_id=$1))) ORDER BY t.created_at DESC`,
        [user.id, user.role],
      )
    ).rows;
    return {
      items,
      legacy: legacy.map((t) => ({
        ...t,
        legacy: true,
        task_count: 1,
        snapshotStatus: "historical-incomplete",
      })),
    };
  });

  routes.post("/assignments", async (req, reply) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可以创建作业", 403);
    const body = courseworkAssignment.parse(req.body);
    const id = randomUUID();
    await db.transaction(async (tx) => {
      if (
        !(
          await tx.query(
            "SELECT 1 FROM classes WHERE id=$1 AND teacher_id=$2",
            [body.classId, user.id],
          )
        ).rows.length
      )
        fail("NOT_FOUND", "班级不存在", 404);
      await tx.query(
        "INSERT INTO course_assignments(id,class_id,title,subject_mode,status) VALUES($1,$2,$3,$4,$5)",
        [id, body.classId, body.title, body.subjectMode, body.status],
      );
      for (const [position, config] of body.tasks.entries()) {
        if (config.predecessorTaskId)
          fail("DEPENDENCY_INVALID", "请在任务创建后选择前置任务");
        await addTask(tx, id, body.classId, config, position);
      }
      await audit(tx, user, "assignment-created", id);
    });
    return reply.code(201).send({ id });
  });

  routes.get("/assignments/:id", async (req) => {
    const user = actor(req);
    const assignment = await courseAssignmentAccess(db, param(req), user);
    const taskRows = (
      await db.query(
        "SELECT t.*,r.config,r.sequence AS revision_sequence FROM course_tasks t JOIN course_task_revisions r ON r.id=t.current_revision_id WHERE assignment_id=$1 ORDER BY position",
        [assignment.id],
      )
    ).rows;
    const visibleSubjects = await subjects(db, assignment, user);
    const progress = await taskProgress(db, [assignment.id], user);
    for (const task of taskRows) {
      const counts = progress.find((p) => p.task_id === task.task_id);
      task.progress = {
        expected: counts?.expected ?? 0,
        submitted: counts?.submitted ?? 0,
        reviewed: counts?.reviewed ?? 0,
      };
    }
    return {
      assignment,
      tasks: taskRows,
      subjects: visibleSubjects,
    };
  });

  routes.post("/assignments/:id/publish", async (req) => {
    const user = actor(req);
    const assignment = await courseAssignmentAccess(db, param(req), user, true);
    await db.query(
      "UPDATE course_assignments SET status='published' WHERE id=$1",
      [assignment.id],
    );
    return { published: true };
  });

  routes.post("/assignments/:id/tasks", async (req, reply) => {
    const user = actor(req);
    const config = courseworkTask.parse(req.body);
    const id = param(req);
    const taskId = await db.transaction(async (tx) => {
      const a = await courseAssignmentAccess(tx, id, user, true);
      await tx.query(
        "SELECT id FROM course_assignments WHERE id=$1 FOR UPDATE",
        [id],
      );
      const pos = Number(
        (
          await tx.query(
            "SELECT COALESCE(max(position),-1)+1 AS n FROM course_tasks WHERE assignment_id=$1",
            [id],
          )
        ).rows[0].n,
      );
      return addTask(tx, id, a.class_id, config, pos);
    });
    return reply.code(201).send({ taskId });
  });

  routes.post("/course-tasks/:id/revisions", async (req, reply) => {
    const user = actor(req);
    const config = courseworkTask.parse(req.body);
    const id = param(req);
    const revisionId = await db.transaction(async (tx) => {
      await tx.query(
        "SELECT task_id FROM course_tasks WHERE task_id=$1 FOR UPDATE",
        [id],
      );
      const t = await courseTaskAccess(tx, id, user, true);
      await revisionGraph(tx, t.assignment_id, id, config);
      const rid = randomUUID();
      await tx.query(
        "INSERT INTO course_task_revisions(id,task_id,sequence,config) VALUES($1,$2,$3,$4)",
        [rid, id, t.revision_sequence + 1, json(config)],
      );
      await tx.query(
        "UPDATE course_tasks SET current_revision_id=$2 WHERE task_id=$1",
        [id, rid],
      );
      await audit(tx, user, "task-revised", id, { revisionId: rid });
      return rid;
    });
    return reply.code(201).send({ revisionId });
  });

  routes.post("/assignments/:id/teams", async (req, reply) => {
    const user = actor(req);
    const a = await courseAssignmentAccess(db, param(req), user, true);
    if (a.subject_mode !== "team")
      fail("SUBJECT_MODE_INVALID", "此作业使用个人提交");
    const body = z
      .object({
        name: z.string().trim().min(1).max(120),
        members: z
          .array(
            z
              .object({ userId: uuid, role: z.enum(["member", "submitter"]) })
              .strict(),
          )
          .min(1)
          .max(30),
      })
      .strict()
      .parse(req.body);
    if (
      new Set(body.members.map((m) => m.userId)).size !== body.members.length ||
      !body.members.some((m) => m.role === "submitter")
    )
      fail("TEAM_INVALID", "成员不能重复且需要指定提交人");
    const id = randomUUID();
    await db.transaction(async (tx) => {
      for (const m of body.members)
        if (
          !(
            await tx.query(
              "SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.class_id=$1 AND m.user_id=$2 AND u.role='student'",
              [a.class_id, m.userId],
            )
          ).rows.length
        )
          fail("TEAM_INVALID", "成员必须是本班学生");
      await tx.query(
        "INSERT INTO course_subjects(id,assignment_id,name) VALUES($1,$2,$3)",
        [id, a.id, body.name],
      );
      for (const m of body.members)
        await tx.query(
          "INSERT INTO course_team_members(subject_id,user_id,role,status) VALUES($1,$2,$3,'invited')",
          [id, m.userId, m.role],
        );
      await audit(tx, user, "team-invited", id);
    });
    return reply.code(201).send({ id });
  });

  routes.post("/course-teams/:id/accept", async (req) => {
    const user = actor(req);
    const id = param(req);
    const team = (
      await db.query("SELECT assignment_id FROM course_subjects WHERE id=$1", [
        id,
      ])
    ).rows[0];
    if (!team) fail("NOT_FOUND", "团队不存在", 404);
    await courseAssignmentAccess(db, team.assignment_id, user);
    if (
      !(
        await db.query(
          "UPDATE course_team_members SET status='active' WHERE subject_id=$1 AND user_id=$2 AND status='invited' RETURNING user_id",
          [id, user.id],
        )
      ).rows.length
    )
      fail("NOT_FOUND", "没有待确认邀请", 404);
    return { accepted: true };
  });

  routes.post("/course-teams/:id/members/:userId", async (req) => {
    const user = actor(req);
    const id = param(req);
    const memberId = uuid.parse((req.params as { userId?: unknown }).userId);
    const body = z
      .object({
        role: z.enum(["member", "submitter"]),
        status: z.enum(["invited", "left"]),
      })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const subject = (
        await tx.query("SELECT * FROM course_subjects WHERE id=$1 FOR UPDATE", [
          id,
        ])
      ).rows[0];
      if (!subject || subject.user_id) fail("NOT_FOUND", "团队不存在", 404);
      const a = await courseAssignmentAccess(
        tx,
        subject.assignment_id,
        user,
        true,
      );
      if (
        !(
          await tx.query(
            "SELECT 1 FROM memberships WHERE class_id=$1 AND user_id=$2",
            [a.class_id, memberId],
          )
        ).rows.length
      )
        fail("TEAM_INVALID", "成员必须属于本班");
      await tx.query(
        "INSERT INTO course_team_members(subject_id,user_id,role,status) VALUES($1,$2,$3,$4) ON CONFLICT(subject_id,user_id) DO UPDATE SET role=EXCLUDED.role,status=EXCLUDED.status",
        [id, memberId, body.role, body.status],
      );
      await audit(tx, user, "team-membership-changed", id, {
        memberId,
        ...body,
      });
    });
    return { saved: true };
  });

  routes.get("/course-tasks/:id", async (req) => {
    const user = actor(req);
    const task = await courseTaskAccess(db, param(req), user);
    const own = await subjects(db, task.assignment, user);
    const rows = (
      await db.query(
        `SELECT s.*,p.name AS subject_name,u.name AS submitted_name FROM course_submissions s JOIN course_subjects p ON p.id=s.subject_id JOIN users u ON u.id=s.submitted_by WHERE s.task_id=$1
      AND ($3='teacher' OR p.user_id=$2 OR EXISTS(SELECT 1 FROM course_team_members m WHERE m.subject_id=p.id AND m.user_id=$2 AND m.status='active')) ORDER BY s.sequence DESC,s.accepted_at DESC`,
        [task.task_id, user.id, user.role],
      )
    ).rows;
    const evaluations = (
      await db.query(
        "SELECT * FROM course_evaluations WHERE submission_id=ANY($1::uuid[]) AND ($2='teacher' OR status='published') ORDER BY revision DESC",
        [rows.map((r) => r.id), user.role],
      )
    ).rows;
    const latest = new Set<string>();
    for (const row of rows) {
      row.latest = !latest.has(row.subject_id);
      latest.add(row.subject_id);
      row.evaluations = evaluations.filter((e) => e.submission_id === row.id);
    }
    const prerequisite = task.config.predecessorTaskId
      ? (
          await db.query(
            `SELECT s.id,s.subject_id,s.sequence,s.accepted_at FROM course_submissions s JOIN course_subjects p ON p.id=s.subject_id WHERE s.task_id=$1 AND ($3='teacher' OR p.user_id=$2 OR EXISTS(SELECT 1 FROM course_team_members m WHERE m.subject_id=p.id AND m.user_id=$2 AND m.status='active')) ORDER BY sequence DESC`,
            [task.config.predecessorTaskId, user.id, user.role],
          )
        ).rows
      : [];
    const teacherRecipient = await courseRecipient(
      resolve,
      task.assignment.teacher_id,
    );
    const grants = (
      await db.query(
        `SELECT g.* FROM course_late_grants g WHERE task_id=$1 AND ($3='teacher' OR subject_id=ANY($2::uuid[])) ORDER BY closes_at DESC`,
        [
          task.task_id,
          own
            .filter(
              (s) =>
                s.user_id === user.id ||
                s.members.some(
                  (m: { userId: string; status: string }) =>
                    m.userId === user.id && m.status === "active",
                ),
            )
            .map((s) => s.id),
          user.role,
        ],
      )
    ).rows;
    return {
      task,
      subjects: own,
      submissions: rows,
      prerequisite,
      baselineOptions: task.config.predecessorTaskId ? prerequisite : rows,
      grants,
      teacherRecipient,
      serverTime: new Date().toISOString(),
    };
  });
}
