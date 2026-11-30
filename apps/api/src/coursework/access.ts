import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { DB } from "../db.js";
import {
  courseFail as fail,
  type CourseActor,
  type CourseRow,
} from "../coursework-common.js";

export const uuid = z.string().uuid();
export const json = JSON.stringify;

export const param = (req: FastifyRequest) =>
  uuid.parse((req.params as { id?: unknown }).id);

export const requestIdempotencyKey = (req: FastifyRequest) =>
  z
    .string()
    .regex(/^[a-zA-Z0-9_-]{8,100}$/)
    .parse(req.headers["idempotency-key"]);

export interface CourseworkRouteDeps {
  db: DB;
  resolve?: import("../user-model-settings.js").SourceProviderResolver;
  vault?: import("../coursework-sources.js").CourseVault;
}

export async function courseAssignmentAccess(
  db: DB,
  id: string,
  user: CourseActor,
  teacher = false,
): Promise<CourseRow> {
  const row = (
    await db.query(
      `SELECT a.*,c.teacher_id,c.name AS class_name FROM course_assignments a JOIN classes c ON c.id=a.class_id WHERE a.id=$1
    AND (($3='teacher' AND c.teacher_id=$2) OR ($3='student' AND a.status='published' AND EXISTS(SELECT 1 FROM memberships m WHERE m.class_id=a.class_id AND m.user_id=$2)))`,
      [id, user.id, user.role],
    )
  ).rows[0];
  if (!row || (teacher && user.role !== "teacher"))
    fail("NOT_FOUND", "作业不存在或无权访问", 404);
  return row;
}

export async function courseTaskAccess(
  db: DB,
  id: string,
  user: CourseActor,
  teacher = false,
): Promise<CourseRow> {
  const task = (
    await db.query(
      `SELECT t.*,r.config,r.sequence AS revision_sequence FROM course_tasks t JOIN course_task_revisions r ON r.id=t.current_revision_id WHERE t.task_id=$1`,
      [id],
    )
  ).rows[0];
  if (!task) fail("NOT_FOUND", "子任务不存在", 404);
  const assignment = await courseAssignmentAccess(
    db,
    task.assignment_id,
    user,
    teacher,
  );
  return { ...task, assignment };
}

export async function audit(
  db: DB,
  user: CourseActor,
  kind: string,
  id: string,
  metadata: Record<string, unknown> = {},
) {
  await db.query(
    "INSERT INTO course_audit(actor_id,kind,object_id,metadata) VALUES($1,$2,$3,$4)",
    [user.id, kind, id, json(metadata)],
  );
}

export async function subjects(
  db: DB,
  assignment: CourseRow,
  user: CourseActor,
): Promise<CourseRow[]> {
  if (assignment.subject_mode === "individual" && user.role === "student") {
    await db.query(
      "INSERT INTO course_subjects(id,assignment_id,user_id,name) SELECT $1,$2,id,name FROM users WHERE id=$3 ON CONFLICT(assignment_id,user_id) DO NOTHING",
      [randomUUID(), assignment.id, user.id],
    );
  }
  return (
    await db.query(
      `SELECT s.*,COALESCE((SELECT jsonb_agg(jsonb_build_object('userId',u.id,'name',u.name,'role',m.role,'status',m.status)) FROM course_team_members m JOIN users u ON u.id=m.user_id WHERE m.subject_id=s.id),'[]') AS members
    FROM course_subjects s WHERE s.assignment_id=$1 AND ($3='teacher' OR s.user_id=$2 OR EXISTS(SELECT 1 FROM course_team_members m WHERE m.subject_id=s.id AND m.user_id=$2 AND m.status IN ('active','invited'))) ORDER BY s.name,s.id`,
      [assignment.id, user.id, user.role],
    )
  ).rows;
}

export async function courseSubjectAccess(
  db: DB,
  assignment: CourseRow,
  id: string,
  user: CourseActor,
  write = false,
): Promise<CourseRow> {
  const subject = (
    await db.query(
      "SELECT * FROM course_subjects WHERE id=$1 AND assignment_id=$2",
      [id, assignment.id],
    )
  ).rows[0];
  if (!subject) fail("SUBJECT_NOT_FOUND", "提交主体不存在", 404);
  if (user.role === "teacher") {
    if (write) fail("FORBIDDEN", "教师不能代替学生提交", 403);
    return subject;
  }
  if (subject.user_id === user.id) return subject;
  const member = (
    await db.query(
      "SELECT * FROM course_team_members WHERE subject_id=$1 AND user_id=$2 AND status='active'",
      [id, user.id],
    )
  ).rows[0];
  if (!member || (write && member.role !== "submitter"))
    fail(
      "SUBJECT_FORBIDDEN",
      write ? "只有已确认加入的指定提交人可以提交" : "请先确认团队邀请",
      403,
    );
  return subject;
}

export async function courseSubmissionAccess(
  db: DB,
  id: string,
  user: CourseActor,
): Promise<{ submission: CourseRow; task: CourseRow }> {
  const submission = (
    await db.query(
      "SELECT s.*,p.name AS subject_name,u.name AS submitted_name FROM course_submissions s JOIN course_subjects p ON p.id=s.subject_id JOIN users u ON u.id=s.submitted_by WHERE s.id=$1",
      [id],
    )
  ).rows[0];
  if (!submission) fail("NOT_FOUND", "提交不存在", 404);
  const task = await courseTaskAccess(db, submission.task_id, user);
  await courseSubjectAccess(db, task.assignment, submission.subject_id, user);
  return { submission, task };
}

export async function snapshotOwn(
  db: DB,
  id: string,
  user: CourseActor,
  taskId?: string,
): Promise<CourseRow> {
  const snapshot = (
    await db.query(
      `SELECT s.*,i.task_id FROM course_snapshots s JOIN course_imports i ON i.snapshot_id=s.id WHERE s.id=$1 AND s.owner_id=$2 AND i.status='ready'`,
      [id, user.id],
    )
  ).rows[0];
  if (!snapshot || (taskId && snapshot.task_id !== taskId))
    fail("SOURCE_NOT_READY", "请先为当前子任务准备可读取的快照", 409);
  await courseTaskAccess(db, snapshot.task_id, user);
  return snapshot;
}

export async function revisionGraph(
  db: DB,
  assignmentId: string,
  taskId: string,
  config: { predecessorTaskId?: string | null },
) {
  const all = (
    await db.query(
      "SELECT t.task_id,r.config FROM course_tasks t JOIN course_task_revisions r ON r.id=t.current_revision_id WHERE t.assignment_id=$1",
      [assignmentId],
    )
  ).rows;
  const next = new Map(all.map((r) => [r.task_id, r.config.predecessorTaskId]));
  next.set(taskId, config.predecessorTaskId);
  let current = config.predecessorTaskId;
  const seen = new Set([taskId]);
  while (current) {
    if (seen.has(current) || !next.has(current))
      fail("DEPENDENCY_INVALID", "前置任务必须属于同一作业且不能成环");
    seen.add(current);
    current = next.get(current);
  }
}

export function courseWindow(
  accepted: Date,
  dueAt: string | null,
  grant?: {
    opens_at: string | Date;
    closes_at: string | Date;
    revoked_at?: string | Date | null;
  },
) {
  if (!dueAt || accepted.getTime() < new Date(dueAt).getTime()) return "normal";
  if (
    grant &&
    !grant.revoked_at &&
    accepted.getTime() >= new Date(grant.opens_at).getTime() &&
    accepted.getTime() < new Date(grant.closes_at).getTime()
  )
    return "late";
  return "closed";
}

export async function taskProgress(
  db: DB,
  assignmentIds: string[],
  user: CourseActor,
): Promise<CourseRow[]> {
  if (!assignmentIds.length) return [];
  // Count current learners, and only each subject's latest accepted submission.
  // Students get their own active subjects; inviting someone does not expose team work.
  return (
    await db.query(
      `WITH expected AS (
        SELECT a.id, CASE
          WHEN a.subject_mode='individual' AND $3='teacher' THEN
            (SELECT count(*) FROM memberships m WHERE m.class_id=a.class_id)
          WHEN a.subject_mode='individual' THEN 1
          ELSE (SELECT count(*) FROM course_subjects p WHERE p.assignment_id=a.id AND
            ($3='teacher' OR EXISTS(SELECT 1 FROM course_team_members m WHERE m.subject_id=p.id AND m.user_id=$2 AND m.status='active')))
        END::int AS n FROM course_assignments a WHERE a.id=ANY($1::uuid[])
      ), latest AS (
        SELECT DISTINCT ON (s.task_id,s.subject_id) s.id,s.task_id
        FROM course_submissions s JOIN course_subjects p ON p.id=s.subject_id
          JOIN course_assignments a ON a.id=p.assignment_id
        WHERE a.id=ANY($1::uuid[]) AND (
          ($3='teacher' AND (a.subject_mode='team' OR EXISTS(SELECT 1 FROM memberships m WHERE m.class_id=a.class_id AND m.user_id=p.user_id)))
          OR ($3='student' AND (p.user_id=$2 OR EXISTS(SELECT 1 FROM course_team_members m WHERE m.subject_id=p.id AND m.user_id=$2 AND m.status='active')))
        ) ORDER BY s.task_id,s.subject_id,s.sequence DESC
      ) SELECT t.task_id,t.assignment_id,r.config->>'dueAt' AS due_at,e.n AS expected,
        count(l.id)::int AS submitted,
        count(l.id) FILTER (WHERE EXISTS(SELECT 1 FROM course_evaluations v WHERE v.submission_id=l.id AND v.status='published'))::int AS reviewed
      FROM course_tasks t JOIN course_task_revisions r ON r.id=t.current_revision_id
        JOIN expected e ON e.id=t.assignment_id LEFT JOIN latest l ON l.task_id=t.task_id
      GROUP BY t.task_id,t.assignment_id,r.config,e.n`,
      [assignmentIds, user.id, user.role],
    )
  ).rows;
}
