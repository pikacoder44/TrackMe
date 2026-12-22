import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Pool } from "pg";

const root = path.resolve(__dirname, "../../..");
const migrationsDir = path.join(root, "supabase/migrations");

/** True when a local Postgres server binary is available to start. */
export const hasPostgres =
  spawnSync("initdb", ["--version"], { stdio: "ignore" }).status === 0;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

export interface TestServer {
  pool: (database?: string) => Pool;
  createDatabase: (name: string, upToMigration?: string) => Promise<void>;
  applyFile: (database: string, file: string) => Promise<void>;
  stop: () => void;
}

/** A throwaway PostgreSQL server (not Supabase): real transactions, locks, RLS and grants. */
export async function startServer(): Promise<TestServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-pg-"));
  const data = path.join(dir, "data");
  const port = await freePort();
  execFileSync("initdb", ["-D", data, "-A", "trust", "-U", "postgres"], { stdio: "ignore" });
  execFileSync(
    "pg_ctl",
    ["-D", data, "-o", `-p ${port} -k ${dir} -c listen_addresses=''`, "-l", path.join(dir, "log"), "-w", "start"],
    { stdio: "ignore" },
  );
  const pools: Pool[] = [];
  const pool = (database = "postgres") => {
    const p = new Pool({ host: dir, port, user: "postgres", database, max: 40 });
    pools.push(p);
    return p;
  };
  const psql = (database: string, file: string) =>
    execFileSync("psql", ["-h", dir, "-p", String(port), "-U", "postgres", "-d", database, "-q", "-v", "ON_ERROR_STOP=1", "-f", file], {
      stdio: ["ignore", "ignore", "pipe"],
    });
  const applyFile = async (database: string, file: string) => {
    try {
      psql(database, file);
    } catch (e) {
      const err = e as { stderr?: Buffer };
      throw new Error(err.stderr?.toString() || String(e));
    }
  };
  const createDatabase = async (name: string, upTo?: string) => {
    execFileSync("createdb", ["-h", dir, "-p", String(port), "-U", "postgres", name], { stdio: "ignore" });
    await applyFile(name, path.join(__dirname, "shim.sql"));
    for (const f of fs.readdirSync(migrationsDir).sort()) {
      if (upTo && f > upTo) break;
      await applyFile(name, path.join(migrationsDir, f));
    }
  };
  return {
    pool,
    createDatabase,
    applyFile,
    stop: () => {
      pools.forEach((p) => void p.end().catch(() => {}));
      try {
        execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "stop"], { stdio: "ignore" });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * Run one statement the way PostgREST does: its own transaction, as the
 * `authenticated` (or `anon`) role, with the user's id in the JWT claims.
 */
export async function asUser<T = Record<string, unknown>>(
  pool: Pool,
  userId: string | null,
  sql: string,
  params: unknown[] = [],
  role: "authenticated" | "anon" | "service_role" = "authenticated",
): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    const res = await client.query(sql, params);
    await client.query("COMMIT");
    return res.rows as T[];
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
