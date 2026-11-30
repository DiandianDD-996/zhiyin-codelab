import { Writable } from "node:stream";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  hashPassword,
  hashPasswordAsync,
  verifyPassword,
  verifyPasswordAsync,
  verifyPasswordConstantTimeAsync,
  digest,
  token,
} from "../apps/api/src/auth.js";
import { wrapPool, migrate } from "../apps/api/src/db.js";
import { createApp, createRedactedLoggerOptions } from "../apps/api/src/app.js";
import { testDB } from "./db.js";

describe("Phase 2 backend production hardening", () => {
  it("verifies passwords asynchronously and safely rejects malformed stored hashes", async () => {
    const hash = await hashPasswordAsync("Strong-Passphrase-2026!");
    expect(await verifyPasswordAsync("Strong-Passphrase-2026!", hash)).toBe(true);
    expect(await verifyPasswordAsync("Wrong-Passphrase-2026!", hash)).toBe(false);
    expect(verifyPassword("Strong-Passphrase-2026!", hash)).toBe(true);

    const syncHash = hashPassword("Sync-Compat-Passphrase!");
    expect(await verifyPasswordConstantTimeAsync("Sync-Compat-Passphrase!", syncHash)).toBe(true);

    for (const malformed of [
      "",
      "no-colon-separator",
      ":deadbeef",
      "salt:",
      "salt:zzzzzz",
      "salt:abcd",
      "a:b:c",
    ]) {
      expect(verifyPassword("anything", malformed)).toBe(false);
      expect(await verifyPasswordAsync("anything", malformed)).toBe(false);
      expect(await verifyPasswordConstantTimeAsync("anything", malformed)).toBe(false);
    }
    expect(await verifyPasswordConstantTimeAsync("anything", null)).toBe(false);
    expect(await verifyPasswordConstantTimeAsync("anything", undefined)).toBe(false);
  });

  it("preserves original business error and destroys broken pool client when ROLLBACK fails", async () => {
    const released: Array<Error | boolean | undefined> = [];
    const rollbackFailure = new Error("SOCKET_CLOSED_DURING_ROLLBACK");
    const businessFailure = new Error("ORIGINAL_DOMAIN_ERROR");

    const db = wrapPool({
      query: vi.fn(),
      end: vi.fn(async () => {}),
      connect: async () => ({
        query: async (sql: string) => {
          if (sql === "ROLLBACK") throw rollbackFailure;
          return { rows: [] };
        },
        release: (err?: Error | boolean) => {
          released.push(err);
        },
      }),
    });

    await expect(
      db.transaction(async () => {
        throw businessFailure;
      }),
    ).rejects.toThrow("ORIGINAL_DOMAIN_ERROR");

    expect(released).toHaveLength(1);
    expect(released[0]).toBe(rollbackFailure);
  });

  it("releases pool client cleanly when ROLLBACK succeeds", async () => {
    const released: Array<Error | boolean | undefined> = [];
    const db = wrapPool({
      query: vi.fn(),
      end: vi.fn(async () => {}),
      connect: async () => ({
        query: async () => ({ rows: [] }),
        release: (err?: Error | boolean) => {
          released.push(err);
        },
      }),
    });

    await expect(
      db.transaction(async () => {
        throw new Error("EXPECTED_ABORT");
      }),
    ).rejects.toThrow("EXPECTED_ABORT");

    expect(released).toEqual([undefined]);
  });

  it("logs structured 500 errors with requestId while redacting sensitive headers and secrets", async () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString("utf8"));
        cb();
      },
    });
    const db = await testDB();
    await migrate(db);
    const baseLogger = createRedactedLoggerOptions("info") as Record<string, unknown>;
    const app = await createApp(db, {
      origin: "http://localhost:5173",
      secure: false,
      executionApproved: false,
      model: "",
      image: "",
      logger: { ...baseLogger, stream } as any,
    });
    try {
      app.get("/api/v1/health-boom", async (req) => {
        req.log.info({
          payload: { password: "plain-password-secret", apiKey: "sk-live-secret-123" },
          req: { headers: req.headers },
        }, "diagnostic-context");
        throw new Error("SIMULATED_INTERNAL_EXPLOSION");
      });
      const userId = randomUUID();
      const sid = token();
      const csrf = token();
      await db.query("INSERT INTO users VALUES($1,$2,$3,'teacher',$4)", [
        userId,
        "logger-test@codelab.local",
        "Logger Teacher",
        await hashPasswordAsync("Strong-Logger-Pass-123!"),
      ]);
      await db.query(
        "INSERT INTO sessions VALUES($1,$2,$3,now()+interval '1 hour')",
        [digest(sid), userId, csrf],
      );

      const res = await app.inject({
        method: "GET",
        url: "/api/v1/health-boom",
        headers: {
          cookie: `sid=${sid}`,
          authorization: "Bearer super-secret-bearer-token",
          "x-csrf-token": csrf,
        },
      });
      expect(res.statusCode).toBe(500);
      const output = chunks.join("\n");
      expect(output).toContain("SIMULATED_INTERNAL_EXPLOSION");
      expect(output).toContain('"reqId"');
      expect(output).not.toContain(sid);
      expect(output).not.toContain("super-secret-bearer-token");
      expect(output).not.toContain(csrf);
      expect(output).not.toContain("plain-password-secret");
      expect(output).not.toContain("sk-live-secret-123");
      expect(output).toContain("[Redacted]");
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("maps concurrent student email unique violation (23505) to 409 instead of 500", async () => {
    const db = await testDB();
    await migrate(db);
    const teacherId = randomUUID();
    const classId = randomUUID();
    const sid = token();
    const csrf = token();
    await db.query("INSERT INTO users VALUES($1,$2,$3,'teacher',$4)", [
      teacherId,
      "race-teacher@codelab.local",
      "Race Teacher",
      await hashPasswordAsync("Strong-Race-Pass-123!"),
    ]);
    await db.query("INSERT INTO classes VALUES($1,$2,$3)", [
      classId,
      "Concurrency Class",
      teacherId,
    ]);
    await db.query(
      "INSERT INTO sessions VALUES($1,$2,$3,now()+interval '1 hour')",
      [digest(sid), teacherId, csrf],
    );

    const wrappedDb = {
      ...db,
      transaction: async <T>(fn: (tx: typeof db) => Promise<T>) => {
        return db.transaction(async (tx) => {
          const racingTx = {
            ...tx,
            query: async (sql: string, params?: any[]) => {
              if (sql.startsWith("INSERT INTO users")) {
                throw Object.assign(new Error("duplicate key value violates unique constraint"), {
                  code: "23505",
                });
              }
              return tx.query(sql, params);
            },
          };
          return fn(racingTx);
        });
      },
    };

    const app = await createApp(wrappedDb, {
      origin: "http://localhost:5173",
      secure: false,
      executionApproved: false,
      model: "",
      image: "",
    });
    try {
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/classes/${classId}/students`,
        headers: {
          cookie: `sid=${sid}`,
          origin: "http://localhost:5173",
          "x-csrf-token": csrf,
        },
        payload: {
          email: "student-race@codelab.local",
          name: "Race Student",
          password: "Student-Passphrase-2026!",
        },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toContain("账号已存在");
    } finally {
      await app.close();
      await db.close();
    }
  });
});
