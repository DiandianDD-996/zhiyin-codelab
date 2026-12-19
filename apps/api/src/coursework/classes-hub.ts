import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hashPasswordAsync } from "../auth.js";
import {
  courseActor as actor,
  courseFail as fail,
} from "../coursework-common.js";
import { courseRecipient } from "../coursework-agent.js";
import {
  audit,
  json,
  param,
  type CourseworkRouteDeps,
} from "./access.js";

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateInviteCode(length = 6): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

function generateInitialPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
  const bytes = randomBytes(14);
  let out = "Cl9!";
  for (let i = 0; i < 10; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function registerClassesHubRoutes(
  routes: FastifyInstance,
  { db, resolve }: CourseworkRouteDeps,
) {
  /** 独立班级管理中心：教师与学生统一概览 */
  routes.get("/classes-hub", async (req) => {
    const user = actor(req);
    if (user.role === "teacher") {
      const rows = (
        await db.query(
          `SELECT c.id, c.name, c.teacher_id,
                  (SELECT count(*)::int FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.class_id=c.id AND u.role='student') AS student_count,
                  (SELECT count(*)::int FROM course_assignments a WHERE a.class_id=c.id) AS assignment_count,
                  i.code AS invite_code, i.enabled AS invite_enabled, i.expires_at AS invite_expires_at
           FROM classes c
           LEFT JOIN class_invites i ON i.class_id=c.id
           WHERE c.teacher_id=$1
           ORDER BY c.name, c.id`,
          [user.id],
        )
      ).rows;
      return { items: rows };
    }

    const rows = (
      await db.query(
        `SELECT c.id, c.name, c.teacher_id, t.name AS teacher_name,
                (SELECT count(*)::int FROM course_assignments a WHERE a.class_id=c.id AND a.status='published') AS assignment_count
         FROM classes c
         JOIN memberships m ON m.class_id=c.id
         JOIN users t ON t.id=c.teacher_id
         WHERE m.user_id=$1
         ORDER BY c.name, c.id`,
        [user.id],
      )
    ).rows;

    const enriched = await Promise.all(
      rows.map(async (row) => {
        const teacherRecipient = await courseRecipient(resolve, row.teacher_id);
        const consent = teacherRecipient
          ? (
              await db.query(
                `SELECT recipient_hash, created_at FROM course_class_ai_consents
                 WHERE class_id=$1 AND user_id=$2 AND recipient_hash=$3 AND revoked_at IS NULL`,
                [row.id, user.id, teacherRecipient.hash],
              )
            ).rows[0] ?? null
          : null;
        return {
          ...row,
          teacherRecipient,
          classAiConsentActive: Boolean(consent),
          classAiConsentAt: consent?.created_at ?? null,
        };
      }),
    );

    return { items: enriched };
  });

  /** 教师生成 / 刷新 / 开关班级 6 位邀请码 */
  routes.post("/classes/:id/invite", async (req) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可管理班级邀请码", 403);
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
        enabled: z.boolean().default(true),
        regenerate: z.boolean().default(false),
        expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
      })
      .strict()
      .parse(req.body ?? {});

    const expiresAt = body.expiresInDays
      ? new Date(Date.now() + body.expiresInDays * 86400_000).toISOString()
      : null;

    const existing = (
      await db.query("SELECT * FROM class_invites WHERE class_id=$1", [classId])
    ).rows[0];

    let code = existing?.code as string | undefined;
    if (!code || body.regenerate) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const candidate = generateInviteCode(6);
        const dup = (
          await db.query("SELECT 1 FROM class_invites WHERE code=$1", [candidate])
        ).rows.length;
        if (!dup) {
          code = candidate;
          break;
        }
      }
      if (!code) fail("INVITE_CODE_EXHAUSTED", "生成邀请码失败，请重试", 500);
    }

    const row = (
      await db.query(
        `INSERT INTO class_invites(class_id, code, enabled, expires_at, updated_at)
         VALUES($1,$2,$3,$4,clock_timestamp())
         ON CONFLICT(class_id) DO UPDATE
         SET code=EXCLUDED.code, enabled=EXCLUDED.enabled, expires_at=EXCLUDED.expires_at, updated_at=clock_timestamp()
         RETURNING *`,
        [classId, code, body.enabled, expiresAt],
      )
    ).rows[0];
    await audit(db, user, "class-invite-updated", classId, { enabled: body.enabled });
    return row;
  });

  /** 学生凭 6 位邀请码自助加入班级 */
  routes.post("/classes/join", async (req) => {
    const user = actor(req);
    if (user.role !== "student") fail("FORBIDDEN", "仅学生账号可通过邀请码加入班级", 403);
    const body = z
      .object({
        code: z
          .string()
          .trim()
          .min(4)
          .max(16)
          .transform((s) => s.toUpperCase()),
      })
      .strict()
      .parse(req.body);

    const invite = (
      await db.query(
        `SELECT i.*, c.name AS class_name
         FROM class_invites i JOIN classes c ON c.id=i.class_id
         WHERE i.code=$1 AND i.enabled=true AND (i.expires_at IS NULL OR i.expires_at > clock_timestamp())`,
        [body.code],
      )
    ).rows[0];
    if (!invite) fail("INVITE_INVALID", "邀请码无效、已停用或已过期", 404);

    await db.query(
      "INSERT INTO memberships(class_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [invite.class_id, user.id],
    );
    await audit(db, user, "class-joined-by-invite", invite.class_id, { code: body.code });
    return { joined: true, classId: invite.class_id, className: invite.class_name };
  });

  /** 教师批量导入学生（已存在账号自动绑定班级，新账号自动生成强随机密码并回传一次性凭条） */
  routes.post("/classes/:id/students/batch", async (req, reply) => {
    const user = actor(req);
    if (user.role !== "teacher") fail("FORBIDDEN", "仅教师可批量导入学生", 403);
    const classId = param(req);
    const owned = (
      await db.query("SELECT id, name FROM classes WHERE id=$1 AND teacher_id=$2", [
        classId,
        user.id,
      ])
    ).rows[0];
    if (!owned) fail("NOT_FOUND", "班级不存在", 404);

    const body = z
      .object({
        students: z
          .array(
            z
              .object({
                name: z.string().trim().min(1).max(80),
                email: z.string().trim().email().max(200),
                password: z.string().min(12).max(200).optional(),
              })
              .strict(),
          )
          .min(1)
          .max(200),
      })
      .strict()
      .parse(req.body);

    const results: Array<{
      email: string;
      name: string;
      status: "created" | "enrolled_existing" | "skipped_teacher";
      initialPassword?: string;
    }> = [];

    // 预先并行完成潜在新账号哈希或按序处理，避免事务内长时间阻塞
    const seen = new Set<string>();
    const normalized = body.students.filter((s) => {
      const key = s.email.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    for (const item of normalized) {
      const email = item.email.toLowerCase();
      const existing = (
        await db.query("SELECT id, name, role FROM users WHERE email=$1", [email])
      ).rows[0];

      if (existing) {
        if (existing.role !== "student") {
          results.push({ email, name: item.name, status: "skipped_teacher" });
          continue;
        }
        await db.query(
          "INSERT INTO memberships(class_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [classId, existing.id],
        );
        results.push({ email, name: existing.name, status: "enrolled_existing" });
      } else {
        const plainPassword = item.password ?? generateInitialPassword();
        const hash = await hashPasswordAsync(plainPassword);
        const studentId = randomUUID();
        await db.transaction(async (tx) => {
          const race = (
            await tx.query("SELECT id, name, role FROM users WHERE email=$1", [email])
          ).rows[0];
          if (race) {
            if (race.role === "student") {
              await tx.query(
                "INSERT INTO memberships(class_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
                [classId, race.id],
              );
              results.push({ email, name: race.name, status: "enrolled_existing" });
            } else {
              results.push({ email, name: item.name, status: "skipped_teacher" });
            }
            return;
          }
          await tx.query(
            "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,$3,'student',$4)",
            [studentId, email, item.name, hash],
          );
          await tx.query(
            "INSERT INTO memberships(class_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [classId, studentId],
          );
          results.push({
            email,
            name: item.name,
            status: "created",
            initialPassword: plainPassword,
          });
        });
      }
    }

    await audit(db, user, "class-students-batch-imported", classId, {
      total: results.length,
      created: results.filter((r) => r.status === "created").length,
      enrolledExisting: results.filter((r) => r.status === "enrolled_existing").length,
    });

    return reply.code(201).send({
      classId,
      className: owned.name,
      createdCount: results.filter((r) => r.status === "created").length,
      enrolledCount: results.filter((r) => r.status === "enrolled_existing").length,
      skippedCount: results.filter((r) => r.status === "skipped_teacher").length,
      items: results,
    });
  });

  /** 学生课程级一次性 AI 辅助评阅授权开关 */
  routes.put("/classes/:id/ai-consent", async (req) => {
    const user = actor(req);
    if (user.role !== "student") fail("FORBIDDEN", "仅学生可设置课程 AI 外发偏好", 403);
    const classId = param(req);
    const cls = (
      await db.query(
        `SELECT c.id, c.teacher_id FROM classes c JOIN memberships m ON m.class_id=c.id
         WHERE c.id=$1 AND m.user_id=$2`,
        [classId, user.id],
      )
    ).rows[0];
    if (!cls) fail("NOT_FOUND", "未加入该班级", 404);

    const body = z
      .object({
        recipientHash: z.string().length(64),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);

    const recipient = await courseRecipient(resolve, cls.teacher_id);
    if (!recipient || recipient.hash !== body.recipientHash)
      fail("MODEL_RECIPIENT_CHANGED", "教师当前模型配置已变化，请刷新后再确认", 409);

    await db.query(
      `INSERT INTO course_class_ai_consents(class_id, user_id, recipient_hash, recipient, revoked_at)
       VALUES($1,$2,$3,$4,NULL)
       ON CONFLICT(class_id, user_id, recipient_hash) DO UPDATE
       SET revoked_at=NULL, recipient=EXCLUDED.recipient, created_at=clock_timestamp()`,
      [classId, user.id, recipient.hash, json(recipient)],
    );
    await audit(db, user, "class-ai-consent-granted", classId, { recipientHash: recipient.hash });
    return { active: true, recipient };
  });

  routes.delete("/classes/:id/ai-consent", async (req) => {
    const user = actor(req);
    const classId = param(req);
    await db.query(
      "UPDATE course_class_ai_consents SET revoked_at=clock_timestamp() WHERE class_id=$1 AND user_id=$2 AND revoked_at IS NULL",
      [classId, user.id],
    );
    await audit(db, user, "class-ai-consent-revoked", classId);
    return { active: false };
  });
}
