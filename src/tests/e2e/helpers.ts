import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E } from "./keys";

let pool: Pool | null = null;
/** Direct database access as the owner, for setup and for checking what the UI did. */
export function db() {
  pool ??= new Pool({ host: "127.0.0.1", port: E2E.dbPort, user: "postgres", database: "trackme", max: 5 });
  return pool;
}

export const PASSWORD = "e2e-pass-123";
export const uid = () => randomUUID().slice(0, 8);

/** Every test gets its own client address, so per-address limits never leak between tests. */
export const test = base.extend({
  context: async ({ context }, provide) => {
    const n = () => Math.floor(Math.random() * 250) + 1;
    await context.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.${n()}.${n()}` });
    await provide(context);
  },
});
export { expect };

export interface TestUser {
  id: string;
  email: string;
  username: string;
  password: string;
}

/** Creates a confirmed account through the real Auth service, then fixes role and approval in the database. */
export async function createUser(opts: {
  role: "member" | "manager" | "super_admin";
  approved?: boolean;
  orgId?: string;
  name?: string;
}): Promise<TestUser> {
  const tag = uid();
  const email = `${opts.role}.${tag}@e2e.test`;
  const username = `${opts.role.replace("_", "")}${tag}`;
  const res = await fetch(`${E2E.apiUrl}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: E2E.serviceKey, Authorization: `Bearer ${E2E.serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: opts.name ?? `${opts.role} ${tag}`, username, role: opts.role === "manager" ? "manager" : "member" },
    }),
  });
  if (!res.ok) throw new Error(`create user failed: ${res.status} ${await res.text()}`);
  const { id } = (await res.json()) as { id: string };
  const approved = opts.approved ?? opts.role !== "member";
  await db().query(
    "UPDATE public.profiles SET role=$2, approval_status=$3::public.approval_status, is_pending_signup=$4 WHERE id=$1",
    [id, opts.role, approved ? "approved" : "pending", !approved],
  );
  if (opts.orgId) {
    await db().query(
      "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,$3::public.user_role,$4::public.approval_status)",
      [opts.orgId, id, opts.role, approved ? "approved" : "pending"],
    );
  }
  return { id, email, username, password: PASSWORD };
}

export async function createOrg(opts: { name?: string; requireApproval?: boolean } = {}) {
  const id = randomUUID();
  const teamCode = `E2E${uid().toUpperCase()}`;
  const name = opts.name ?? `Team ${uid()}`;
  await db().query(
    "INSERT INTO public.organizations (id,name,slug,team_code,require_approval) VALUES ($1,$2,$3,$4,$5)",
    [id, name, `s-${id}`, teamCode, opts.requireApproval ?? true],
  );
  return { id, name, teamCode };
}

export async function login(page: Page, who: { username?: string; email?: string; password: string }) {
  await page.goto("/login");
  await page.locator('input[name="username"]').fill(who.username ?? who.email ?? "");
  await page.locator('input[name="password"]').fill(who.password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
}

/** A password-grant token for direct API calls as that user (what the browser would hold). */
export async function tokenFor(user: TestUser) {
  const res = await fetch(`${E2E.apiUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: E2E.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  return ((await res.json()) as { access_token: string }).access_token;
}

export async function rest(path: string, token: string, init: RequestInit = {}) {
  return fetch(`${E2E.apiUrl}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: E2E.anonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
}
