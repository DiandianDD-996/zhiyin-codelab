import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { courseworkImport } from "../../../../packages/contracts/src/coursework.js";
import {
  courseActor as actor,
  courseFail as fail,
} from "../coursework-common.js";
import {
  courseGitConnection,
  courseUploadedFiles,
  persistCourseSnapshot,
} from "../coursework-sources.js";
import {
  audit,
  courseTaskAccess,
  json,
  param,
  snapshotOwn,
  type CourseworkRouteDeps,
} from "./access.js";

export function registerImportRoutes(
  routes: FastifyInstance,
  { db, vault }: CourseworkRouteDeps,
) {
  routes.post("/repository-connections", async (req, reply) => {
    const user = actor(req);
    const body = z
      .object({
        provider: z.enum(["github", "gitee"]),
        label: z.string().trim().min(1).max(100),
        token: z.string().trim().min(8).max(2048),
        confirmed: z.literal(true),
      })
      .strict()
      .parse(req.body);
    if (!vault)
      fail("REPOSITORY_VAULT_UNAVAILABLE", "仓库凭据安全存储未配置", 503);
    const id = randomUUID();
    const credential = vault.sealRepository(user.id, body.token);
    await db.query(
      "INSERT INTO course_repository_connections(id,owner_id,provider,label,credential) VALUES($1,$2,$3,$4,$5)",
      [id, user.id, body.provider, body.label, credential],
    );
    await audit(db, user, "repository-connected", id, {
      provider: body.provider,
    });
    return reply
      .code(201)
      .send({ id, provider: body.provider, label: body.label });
  });

  routes.get("/repository-connections", async (req) => ({
    items: (
      await db.query(
        "SELECT id,provider,label,revoked_at,created_at FROM course_repository_connections WHERE owner_id=$1 ORDER BY created_at DESC",
        [actor(req).id],
      )
    ).rows,
  }));

  routes.get("/repository-identities", async (req) => ({
    items: (
      await db.query(
        "SELECT i.provider,i.provider_user_id,i.login,i.verified_at,i.connection_id,c.revoked_at FROM course_git_identities i JOIN course_repository_connections c ON c.id=i.connection_id WHERE i.user_id=$1",
        [actor(req).id],
      )
    ).rows,
  }));

  routes.post("/repository-connections/:id/verify", async (req) => {
    const user = actor(req);
    const id = param(req);
    const row = (
      await db.query(
        "SELECT provider FROM course_repository_connections WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL",
        [id, user.id],
      )
    ).rows[0];
    if (!row) fail("NOT_FOUND", "读取授权不存在", 404);
    const git = await courseGitConnection(
      db,
      user.id,
      { provider: row.provider, connectionId: id },
      vault,
    );
    const identity = await git.identity();
    await db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(41730)");
      if (
        (
          await tx.query(
            "SELECT 1 FROM course_git_identities WHERE provider=$1 AND provider_user_id=$2 AND user_id<>$3",
            [row.provider, identity.id, user.id],
          )
        ).rows.length
      )
        fail("GIT_IDENTITY_IN_USE", "此托管平台账号已关联其他成员", 409);
      if (
        !(
          await tx.query(
            "SELECT 1 FROM course_repository_connections WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL FOR UPDATE",
            [id, user.id],
          )
        ).rows.length
      )
        fail("REPOSITORY_AUTH_REQUIRED", "读取授权已撤销", 409);
      await tx.query(
        "INSERT INTO course_git_identities(user_id,provider,provider_user_id,login,connection_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,provider) DO UPDATE SET provider_user_id=EXCLUDED.provider_user_id,login=EXCLUDED.login,connection_id=EXCLUDED.connection_id,verified_at=clock_timestamp()",
        [user.id, row.provider, identity.id, identity.login, id],
      );
      await audit(tx, user, "git-identity-verified", id, {
        provider: row.provider,
      });
    });
    return { provider: row.provider, ...identity };
  });

  routes.post("/repository-connections/:id/revoke", async (req) => {
    const user = actor(req);
    const id = param(req);
    await db.query(
      "UPDATE course_repository_connections SET revoked_at=clock_timestamp(),credential=$3 WHERE id=$1 AND owner_id=$2",
      [id, user.id, ""],
    );
    await audit(db, user, "repository-revoked", id);
    return { revoked: true };
  });

  routes.post("/imports", async (req, reply) => {
    const user = actor(req);
    const body = courseworkImport.parse(req.body);
    const task = await courseTaskAccess(db, body.taskId, user);
    if (user.role !== "student")
      fail("FORBIDDEN", "请使用学生账号准备成果", 403);
    if (!task.config.allowedSources.includes(body.type))
      fail("SOURCE_TYPE_DISABLED", "教师不允许此来源");
    const git = ["github", "gitee"].includes(body.type);
    if (
      git &&
      (!body.repository ||
        body.repository.provider !== body.type ||
        body.files ||
        body.zipBase64)
    )
      fail("SOURCE_INVALID", "请填写对应平台的仓库");
    if (
      !git &&
      (body.repository ||
        (body.type === "zip"
          ? !body.zipBase64 || !!body.files
          : !body.files || !!body.zipBase64))
    )
      fail("SOURCE_INVALID", "来源与材料不匹配");
    if (body.type === "snippet" && body.files?.length !== 1)
      fail("SOURCE_INVALID", "片段应为一个文件");
    const id = randomUUID();
    const gitSource =
      git && body.repository
        ? {
            ...body.repository,
            scope: task.config.scope.length
              ? [
                  ...new Set([
                    ...task.config.scope,
                    ...task.config.requiredPaths,
                  ]),
                ]
              : [],
          }
        : null;
    const source = gitSource ?? { type: body.type };
    const job = { id, owner_id: user.id };
    if (gitSource) await courseGitConnection(db, user.id, gitSource, vault);
    await db.query(
      "INSERT INTO course_imports(id,task_id,owner_id,source_type,status,source) VALUES($1,$2,$3,$4,$5,$6)",
      [
        id,
        task.task_id,
        user.id,
        body.type,
        git ? "created" : "validating",
        json(source),
      ],
    );
    if (!git)
      try {
        const content = await courseUploadedFiles(body);
        await persistCourseSnapshot(
          db,
          job,
          content.files,
          content.omitted,
          source,
        );
      } catch (error) {
        await db.query(
          "UPDATE course_imports SET status='failed',failure_code='SOURCE_INVALID',finished_at=clock_timestamp() WHERE id=$1",
          [id],
        );
        fail(
          "SOURCE_INVALID",
          error instanceof Error ? error.message : "材料无法读取",
        );
      }
    return reply.code(git ? 202 : 201).send({
      id,
      ...(
        await db.query(
          "SELECT status,snapshot_id,resolved_commit,failure_code FROM course_imports WHERE id=$1",
          [id],
        )
      ).rows[0],
    });
  });

  routes.get("/imports/:id", async (req) => {
    const row = (
      await db.query(
        "SELECT id,task_id,source_type,status,resolved_commit,snapshot_id,failure_code,created_at FROM course_imports WHERE id=$1 AND owner_id=$2",
        [param(req), actor(req).id],
      )
    ).rows[0];
    if (!row) fail("NOT_FOUND", "导入不存在", 404);
    await courseTaskAccess(db, row.task_id, actor(req));
    return row;
  });

  routes.get("/course-tasks/:id/imports", async (req) => {
    const user = actor(req);
    await courseTaskAccess(db, param(req), user);
    return {
      items: (
        await db.query(
          "SELECT id,status,snapshot_id,resolved_commit,failure_code,source_type,created_at FROM course_imports WHERE task_id=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 30",
          [param(req), user.id],
        )
      ).rows,
    };
  });

  routes.post("/imports/:id/retry", async (req) => {
    const user = actor(req);
    const row = (
      await db.query(
        "SELECT * FROM course_imports WHERE id=$1 AND owner_id=$2",
        [param(req), user.id],
      )
    ).rows[0];
    if (!row) fail("NOT_FOUND", "导入不存在", 404);
    await courseTaskAccess(db, row.task_id, user);
    if (!["gitee", "github"].includes(row.source_type))
      fail("SOURCE_REUPLOAD_REQUIRED", "请重新选择并上传材料", 409);
    await db.query(
      "UPDATE course_imports SET status='created',failure_code=NULL,started_at=NULL WHERE id=$1 AND status='failed'",
      [row.id],
    );
    return { id: row.id };
  });

  routes.post("/imports/:id/cancel", async (req) => {
    await db.query(
      "UPDATE course_imports SET status='cancelled',finished_at=clock_timestamp() WHERE id=$1 AND owner_id=$2 AND status IN ('created','fetching','validating')",
      [param(req), actor(req).id],
    );
    return { cancelled: true };
  });

  routes.get("/snapshots/:id", async (req) => {
    const s = await snapshotOwn(db, param(req), actor(req));
    return {
      id: s.id,
      manifest: s.manifest,
      hash: s.content_hash,
      source: s.source,
      omitted: s.omitted,
    };
  });

  routes.get("/snapshots/:id/source", async (req) => {
    const s = await snapshotOwn(db, param(req), actor(req));
    const { path } = z.object({ path: z.string() }).strict().parse(req.query);
    if (!Object.hasOwn(s.files, path)) fail("NOT_FOUND", "文件不存在", 404);
    return { path, content: s.files[path] };
  });
}
