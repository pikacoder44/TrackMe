// Local stand-in for Supabase, for browser tests only: PostgreSQL + the real GoTrue
// (Auth) and PostgREST containers behind one gateway on 127.0.0.1:54321.
// It never reads .env.local and only listens on 127.0.0.1. Stop it with Ctrl-C.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const PG_PORT = 54329;
const GATEWAY_PORT = 54321;
const GOTRUE_PORT = 54399;
const REST_PORT = 54398;
const JWT_SECRET = process.env.E2E_JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error("E2E_JWT_SECRET is required (set by playwright.config.ts)");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trackme-e2e-"));
const data = path.join(dir, "data");
const names = ["trackme-e2e-gotrue", "trackme-e2e-rest"];
let gateway;

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
const psql = (file, db = "postgres") =>
  sh("psql", ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "postgres", "-d", db, "-q", "-v", "ON_ERROR_STOP=1", "-f", file]);
const psqlc = (sql, db = "postgres") =>
  sh("psql", ["-h", "127.0.0.1", "-p", String(PG_PORT), "-U", "postgres", "-d", db, "-q", "-v", "ON_ERROR_STOP=1", "-c", sql]);

function cleanup() {
  for (const n of names) {
    try { sh("docker", ["rm", "-f", n]); } catch {}
  }
  try { gateway?.close(); } catch {}
  try { sh("pg_ctl", ["-D", data, "-m", "immediate", "stop"]); } catch {}
  fs.rmSync(dir, { recursive: true, force: true });
}
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup(); process.exit(0); });
process.on("exit", cleanup);

async function waitFor(url, label, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).status < 500) return; } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`${label} did not start`);
}

for (const n of names) { try { sh("docker", ["rm", "-f", n]); } catch {} }

// 1. PostgreSQL
sh("initdb", ["-D", data, "-A", "trust", "-U", "postgres"]);
sh("pg_ctl", ["-D", data, "-o", `-p ${PG_PORT} -k ${dir} -c listen_addresses=127.0.0.1 -c max_connections=200`, "-l", path.join(dir, "log"), "-w", "start"]);
psqlc("CREATE DATABASE trackme");
const DB = "trackme";

// 2. Roles and the pieces Supabase's own image creates before Auth runs
fs.writeFileSync(path.join(dir, "roles.sql"), `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator LOGIN NOINHERIT; GRANT anon, authenticated, service_role TO authenticator;
CREATE SCHEMA IF NOT EXISTS auth; CREATE SCHEMA IF NOT EXISTS extensions;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')) $$;
GRANT USAGE ON SCHEMA auth, public, extensions TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
`);
psql(path.join(dir, "roles.sql"), DB);

// 3. GoTrue (real Supabase Auth). Mail is auto-confirmed: no mail server in tests.
sh("docker", ["run", "-d", "--rm", "--network", "host", "--name", names[0],
  "-e", `DATABASE_URL=postgres://postgres@127.0.0.1:${PG_PORT}/${DB}?search_path=auth`,
  "-e", "GOTRUE_DB_DRIVER=postgres", "-e", `GOTRUE_DB_DATABASE_URL=postgres://postgres@127.0.0.1:${PG_PORT}/${DB}?search_path=auth`,
  "-e", "DB_NAMESPACE=auth", "-e", "GOTRUE_DB_NAMESPACE=auth",
  "-e", `GOTRUE_API_HOST=127.0.0.1`, "-e", `PORT=${GOTRUE_PORT}`, "-e", `GOTRUE_API_PORT=${GOTRUE_PORT}`,
  "-e", `API_EXTERNAL_URL=http://127.0.0.1:${GATEWAY_PORT}`, "-e", "GOTRUE_SITE_URL=http://127.0.0.1:3100",
  "-e", `GOTRUE_JWT_SECRET=${JWT_SECRET}`, "-e", "GOTRUE_JWT_EXP=3600", "-e", "GOTRUE_JWT_AUD=authenticated",
  "-e", "GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated", "-e", "GOTRUE_DISABLE_SIGNUP=false",
  "-e", "GOTRUE_EXTERNAL_EMAIL_ENABLED=true", "-e", "GOTRUE_MAILER_AUTOCONFIRM=true",
  "-e", "GOTRUE_RATE_LIMIT_EMAIL_SENT=1000", "-e", "GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED=true",
  "supabase/gotrue:v2.158.1"]);
await waitFor(`http://127.0.0.1:${GOTRUE_PORT}/health`, "GoTrue");

// 4. The app's own migrations, in order, on a clean install
for (const f of fs.readdirSync(path.join(root, "supabase/migrations")).sort()) {
  try { psql(path.join(root, "supabase/migrations", f), DB); }
  catch (e) { console.error(`migration ${f} failed:\n${e.stderr}`); throw e; }
}
psqlc("ALTER ROLE authenticator SET statement_timeout='15s'", DB);

// 5. PostgREST
sh("docker", ["run", "-d", "--rm", "--network", "host", "--name", names[1],
  "-e", `PGRST_DB_URI=postgres://authenticator@127.0.0.1:${PG_PORT}/${DB}`, "-e", "PGRST_DB_SCHEMAS=public",
  "-e", "PGRST_DB_ANON_ROLE=anon", "-e", `PGRST_JWT_SECRET=${JWT_SECRET}`, "-e", `PGRST_SERVER_PORT=${REST_PORT}`,
  "-e", "PGRST_SERVER_HOST=127.0.0.1",
  "postgrest/postgrest:v12.2.3"]);
await waitFor(`http://127.0.0.1:${REST_PORT}/`, "PostgREST");

// 6. One gateway, like Supabase's: /auth/v1 -> GoTrue, /rest/v1 -> PostgREST
gateway = http.createServer((req, res) => {
  const m = /^\/(auth|rest)\/v1(\/.*)?$/.exec(req.url ?? "");
  if (!m) { res.writeHead(404).end(); return; }
  const port = m[1] === "auth" ? GOTRUE_PORT : REST_PORT;
  const up = http.request({ host: "127.0.0.1", port, path: m[2] ?? "/", method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => res.writeHead(502).end());
  req.pipe(up);
});
gateway.on("upgrade", (_req, socket) => socket.destroy()); // no Realtime locally; clients fall back to polling
gateway.listen(GATEWAY_PORT, "127.0.0.1");
await waitFor(`http://127.0.0.1:${GATEWAY_PORT}/auth/v1/health`, "gateway");
console.log(`E2E_STACK_READY db=${PG_PORT} api=${GATEWAY_PORT}`);
setInterval(() => {}, 1 << 30);
