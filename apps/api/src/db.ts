import pg from "pg";
import { runMigrations, type MigrationSource } from "./migrations.js";
export interface DB {
  query(sql: string, params?: any[]): Promise<{ rows: any[] }>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (db: DB) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export interface PoolLike {
  query(sql: string, params?: any[]): Promise<{ rows: any[] }>;
  connect(): Promise<{
    query(sql: string, params?: any[]): Promise<{ rows: any[] }>;
    release(err?: Error | boolean): void;
  }>;
  end(): Promise<void>;
}
// Both execution and standalone analysis claims must acquire this transaction lock.
export const GLOBAL_QUEUE_LOCK_ID = 41722;

export function wrapPool(pool: PoolLike): DB {
  let savepointNumber = 0;
  const wrap = (
    client: Pick<PoolLike, "query">,
    inTransaction = false,
  ): DB => ({
    query: async (sql, p = []) => client.query(sql, p),
    exec: async (sql) => {
      await client.query(sql);
    },
    transaction: async (fn) => {
      if (inTransaction) {
        const savepoint = `codelab_sp_${++savepointNumber}`;
        await client.query(`SAVEPOINT ${savepoint}`);
        try {
          const value = await fn(wrap(client, true));
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
          return value;
        } catch (error) {
          try {
            await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            await client.query(`RELEASE SAVEPOINT ${savepoint}`);
          } catch {
            // Preserve the original failure so outer transaction handles cleanup.
          }
          throw error;
        }
      }
      const c = await pool.connect();
      let releaseError: Error | undefined;
      try {
        await c.query("BEGIN");
        const value = await fn(wrap(c, true));
        await c.query("COMMIT");
        return value;
      } catch (e) {
        try {
          await c.query("ROLLBACK");
        } catch (rollbackErr) {
          // Tell pg.Pool to destroy the broken client instead of returning dirty state.
          releaseError =
            rollbackErr instanceof Error
              ? rollbackErr
              : new Error(String(rollbackErr));
        }
        throw e;
      } finally {
        c.release(releaseError);
      }
    },
    close: () => pool.end(),
  });
  return wrap(pool);
}

export function postgres(url = process.env.DATABASE_URL): DB {
  if (!url) throw new Error("DATABASE_URL 未配置");
  const pool = new pg.Pool({ connectionString: url, max: 8 });
  // pg removes failed idle clients itself. Handle its notification so an idle
  // disconnect cannot become an unhandled EventEmitter error and kill the API.
  // Query/transaction failures still reject their callers; never log credentials.
  pool.on("error", () => console.error("DATABASE_IDLE_CONNECTION_LOST"));
  return wrapPool(pool);
}
export async function migrate(db: DB, sources?: readonly MigrationSource[]) {
  return runMigrations(db, sources);
}
