import fs from "node:fs";
import path from "node:path";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { createOrg, createUser, db, expect, login, test, tokenFor, type TestUser } from "./helpers";
import { E2E } from "./keys";
import { sealToken } from "../../lib/extension-token";

/** The security boundary of the extension's credential. Real app, Auth and database API. */

const EXTENSION = "chrome-extension://okgjcdhmldmbigdggphijoagcbmkdifb";
const REDIRECT = "https://okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/trackme";
// Its own address, so the per-address limits are not used up by the rest of the suite.
const caller = () => ({ "x-forwarded-for": `198.51.${randomBytes(1)[0]}.${randomBytes(1)[0]}` });
const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());

interface Credential {
  accessToken: string;
  refreshToken: string;
}

/** Every answer that gives the extension a session holds sealed tokens and nothing else. */
async function sealedOnly(res: Awaited<ReturnType<APIRequestContext["post"]>>): Promise<Credential> {
  expect(res.status()).toBe(200);
  const body = (await res.json()) as Credential & { expiresAt: number };
  expect(Object.keys(body).sort()).toEqual(["accessToken", "expiresAt", "refreshToken"]);
  expect(body.accessToken).toMatch(/^tmx1\./);
  expect(body.refreshToken).toMatch(/^tmx1\./);
  expect(Object.keys(claimsOf(body.accessToken)).sort()).toEqual(["exp", "sub"]);
  expect(claimsOf(body.refreshToken)).toEqual({});
  return body;
}

const paired = async (page: Page, request: APIRequestContext) => {
  const made = await page.request.post("/api/v1/extension/pair", { headers: { origin: E2E.appUrl }, data: { agreed: true } });
  const { code } = await made.json();
  return sealedOnly(await request.post(`${E2E.appUrl}/api/v1/extension/pair/exchange`, { headers: caller(), data: { code } }));
};

/** `page` is signed in on the website. */
const ISSUE: Record<string, (page: Page, request: APIRequestContext, user: TestUser) => Promise<Credential>> = {
  "pairing code": paired,
  "browser sign-in": async (page, request) => {
    const verifier = randomBytes(32).toString("base64url");
    let redirected = null as URL | null;
    await page.route("https://*.chromiumapp.org/**", (route) => {
      redirected = new URL(route.request().url());
      return route.fulfill({ status: 200, body: "ok" });
    });
    const query = new URLSearchParams({
      response_type: "code", code_challenge_method: "S256", code_challenge: challengeOf(verifier),
      redirect_uri: REDIRECT, state: "state-1234567890",
    });
    await page.goto(`/extension/authorize?${query}`);
    await page.getByRole("button", { name: "Agree and connect" }).click();
    await expect.poll(() => redirected?.searchParams.get("code")).toBeTruthy();
    return sealedOnly(await request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, {
      headers: caller(),
      data: { code: redirected!.searchParams.get("code"), codeVerifier: verifier, redirectUri: REDIRECT },
    }));
  },
  "automatic connection": async (page, request, user) => {
    const verifier = randomBytes(32).toString("base64url");
    const { code } = await (await page.request.post("/api/v1/extension/grant", {
      headers: { origin: E2E.appUrl },
      data: { codeChallenge: challengeOf(verifier), agreed: true, userId: user.id },
    })).json();
    return sealedOnly(await request.post(`${E2E.appUrl}/api/v1/extension/authorize/token`, {
      headers: { origin: EXTENSION, ...caller() },
      data: { grant: "web", code, codeVerifier: verifier, deviceKey: randomBytes(32).toString("base64url") },
    }));
  },
};

const refresh = (request: APIRequestContext, refreshToken: string) =>
  request.post(`${E2E.appUrl}/api/v1/extension/refresh`, { data: { refreshToken } });

/** A request carrying `token`, to the app (`/api`, pages) or to Supabase. */
const bearer = (request: APIRequestContext, token: string) => (method: string, url: string, data?: object) =>
  request.fetch(/^\/(auth|rest)\//.test(url) ? E2E.apiUrl + url : E2E.appUrl + url, {
    method,
    headers: { authorization: `Bearer ${token}`, apikey: E2E.anonKey, origin: E2E.appUrl },
    data,
    maxRedirects: 0,
  });

const alive = async (request: APIRequestContext, c: Credential) =>
  (await bearer(request, c.accessToken)("GET", "/api/v1/sessions/current")).status();

async function member(orgId?: string) {
  const org = orgId ?? (await createOrg({ requireApproval: false })).id;
  return { orgId: org, user: await createUser({ role: "member", approved: true, orgId: org }) };
}

async function signedIn(page: Page, user: TestUser) {
  await login(page, user);
  await page.waitForURL(/\/member/);
}

const clockIn = async (request: APIRequestContext, user: TestUser) => {
  const res = await request.post(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
    headers: { authorization: `Bearer ${await tokenFor(user)}` },
    data: {},
  });
  expect(res.ok()).toBe(true);
  return (await db().query("SELECT id FROM public.work_sessions WHERE user_id=$1 AND ended_at IS NULL", [user.id])).rows[0].id as string;
};

const tick = (extra: object = {}) => ({
  idempotency_key: randomUUID(), event_type: "active_tick", timestamp: new Date().toISOString(), ...extra,
});

/** Everything a thief might try. All of it must be refused, and change nothing. */
function attacks(me: string, org: string, victim: { id: string; session: string }, factor: string) {
  return [
    ["GET", "/auth/v1/user"],
    ["PUT", "/auth/v1/user", { password: "Attacker-pass-123!" }],
    ["PUT", "/auth/v1/user", { email: "attacker@e2e.test" }],
    ["PUT", "/auth/v1/user", { data: { role: "super_admin" } }],
    ["GET", "/auth/v1/reauthenticate"],
    ["POST", "/auth/v1/factors", { factor_type: "totp", friendly_name: "attacker" }],
    ["DELETE", `/auth/v1/factors/${factor}`],
    ["POST", `/auth/v1/factors/${factor}/challenge`],
    ["POST", "/auth/v1/logout?scope=global"],
    ["GET", "/rest/v1/profiles?select=*"],
    ["GET", `/rest/v1/profiles?id=eq.${victim.id}`],
    ["PATCH", `/rest/v1/profiles?id=eq.${me}`, { full_name: "Hijacked" }],
    ["GET", `/rest/v1/work_sessions?user_id=eq.${victim.id}`],
    ["GET", `/rest/v1/activity_events?user_id=eq.${victim.id}`],
    ["GET", `/rest/v1/time_entries?user_id=eq.${victim.id}`],
    ["POST", "/rest/v1/activity_events", { user_id: me, organization_id: org, event_type: "active_tick" }],
    ["PATCH", `/rest/v1/work_sessions?id=eq.${victim.session}`, { status: "completed" }],
    ["POST", "/rest/v1/rpc/attendance_command", { p_operation: "clock_in", p_organization_id: org }],
    ["POST", "/rest/v1/rpc/attendance_current", { p_organization_id: org }],
  ] as const;
}

/** Every API route on disk. A new one is refused here until someone decides otherwise. */
function apiRoutes() {
  const root = path.resolve(__dirname, "../../app/api");
  return (fs.readdirSync(root, { recursive: true }) as string[])
    .filter((f) => f.endsWith("route.ts"))
    .flatMap((f) => {
      const source = fs.readFileSync(path.join(root, f), "utf8");
      const url = "/api/" + path.dirname(f).split(path.sep).join("/").replace("[id]", randomUUID());
      return ["GET", "POST", "PUT", "PATCH", "DELETE"]
        .filter((m) => new RegExp(`export (async function|const) ${m}\\b`).test(source))
        .map((method) => ({ method, url }));
    });
}
/** The extension's own routes, and public ones that take no account from the token. */
const OPEN = new Set(["GET /api/health", "GET /api/v1/auth/status", "GET /api/v1/sessions/current", "POST /api/v1/events/sync", "POST /api/v1/extension/revoke"]);

test("only the extension's routes can open a sealed token", () => {
  const src = path.resolve(__dirname, "../..");
  const users = (fs.readdirSync(src, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("tests"))
    .filter((f) => /from "@\/lib\/extension-token"/.test(fs.readFileSync(path.join(src, f), "utf8")))
    .map((f) => f.split(path.sep).join("/"))
    .sort();
  expect(users).toEqual([
    "app/api/v1/auth/status/route.ts",
    "app/api/v1/events/sync/route.ts",
    "app/api/v1/extension/refresh/route.ts",
    "app/api/v1/extension/revoke/route.ts",
    "app/api/v1/sessions/current/route.ts",
    "lib/extension-session.ts",
  ]);
});

for (const [name, issue] of Object.entries(ISSUE)) {
  test(`${name}: the credential is sealed and reaches nothing but tracking`, async ({ page, request }) => {
    const { orgId, user } = await member();
    const victim = (await member(orgId)).user;
    const victimSession = await clockIn(request, victim);
    const mfa = await (await bearer(request, await tokenFor(user))("POST", "/auth/v1/factors", { factor_type: "totp", friendly_name: "own" })).json();
    await signedIn(page, user);
    const issued = await issue(page, request, user);
    const renewed = await sealedOnly(await refresh(request, issued.refreshToken));

    const state = async () => ({
      account: (await db().query("SELECT email, encrypted_password, raw_user_meta_data FROM auth.users WHERE id=$1", [user.id])).rows,
      factors: (await db().query("SELECT id, status FROM auth.mfa_factors WHERE user_id=$1", [user.id])).rows,
      profiles: (await db().query("SELECT id, full_name, role FROM public.profiles WHERE id = ANY($1) ORDER BY id", [[user.id, victim.id]])).rows,
      shifts: (await db().query("SELECT id, status, ended_at FROM public.work_sessions WHERE user_id = ANY($1)", [[user.id, victim.id]])).rows,
    });
    const before = await state();
    expect(before.factors).toHaveLength(1);

    for (const token of [renewed.accessToken, renewed.refreshToken]) {
      const stolen = bearer(request, token);
      for (const [method, url, data] of attacks(user.id, orgId, { id: victim.id, session: victimSession }, mfa.id)) {
        expect((await stolen(method, url, data)).status(), `${method} ${url}`).toBeGreaterThanOrEqual(400);
      }
      for (const { method, url } of apiRoutes()) {
        if (OPEN.has(`${method} ${url}`)) continue;
        const res = await stolen(method, url, method === "GET" ? undefined : { session_id: victimSession, action: "start", agreed: true });
        expect(res.status(), `${method} ${url}`).toBeGreaterThanOrEqual(400);
      }
      for (const url of ["/member", "/manager", "/admin"]) {
        const res = await stolen("GET", url);
        expect(await res.text(), url).not.toContain(user.email);
      }
    }
    // Sealed refresh tokens are not Supabase refresh tokens either.
    const exchanged = await request.post(`${E2E.apiUrl}/auth/v1/token?grant_type=refresh_token`, {
      headers: { apikey: E2E.anonKey },
      data: { refresh_token: renewed.refreshToken },
    });
    expect(exchanged.status()).toBeGreaterThanOrEqual(400);
    expect(await state()).toEqual(before);

    // The routes it may use show and write this person's data only.
    const own = bearer(request, renewed.accessToken);
    expect(await (await own("GET", "/api/v1/auth/status")).json()).toMatchObject({ userId: user.id, canTrack: true });
    expect((await (await own("GET", "/api/v1/sessions/current")).json()).session).toBeNull();
    const mine = await clockIn(request, user);
    expect((await (await own("GET", "/api/v1/sessions/current")).json()).session.sessionId).toBe(mine);
    const sync = async (body: object) => (await own("POST", "/api/v1/events/sync", body)).json();
    expect(await sync({ session_id: mine, events: [tick()] })).toMatchObject({ synced: 1, session_verified: true });
    expect(await sync({ session_id: victimSession, events: [tick()] })).toMatchObject({ synced: 0 });
    expect(await sync({ session_id: mine, events: [tick({ user_id: victim.id }), tick({ event_type: "break_start" })] })).toMatchObject({ synced: 0, rejected: 2 });
    expect((await own("POST", "/api/v1/events/sync", { organization_id: randomUUID(), events: [tick()] })).status()).toBe(403);
    expect((await db().query("SELECT count(*) FROM public.activity_events WHERE user_id=$1", [victim.id])).rows[0].count).toBe("0");
  });
}

test("expiry, tampering, account switching, rotation and every way of revoking", async ({ page, request, browser }) => {
  test.setTimeout(90_000);
  const { orgId, user } = await member();
  const other = (await member(orgId)).user;
  await signedIn(page, user);

  // Expiry: the same session, once in date and once not, sealed exactly as the server seals.
  process.env.SUPABASE_SERVICE_ROLE_KEY = E2E.serviceKey;
  const claims = claimsOf(await tokenFor(user));
  const signed = (exp: number) => {
    const body = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ ...claims, exp })).toString("base64url")}`;
    const jwt = `${body}.${createHmac("sha256", E2E.jwtSecret).update(body).digest("base64url")}`;
    return { accessToken: sealToken("access", jwt, { sub: user.id, exp })!, refreshToken: "" };
  };
  const now = Math.floor(Date.now() / 1000);
  expect(await alive(request, signed(now + 600))).toBe(200);
  expect(await alive(request, signed(now - 600))).toBe(401);

  // Tampering and swapping kinds.
  const first = await paired(page, request);
  const [prefix, , sealed] = first.accessToken.split(".");
  const asOther = `${prefix}.${Buffer.from(JSON.stringify({ sub: other.id, exp: now + 600 })).toString("base64url")}.${sealed}`;
  expect(await alive(request, { ...first, accessToken: asOther })).toBe(401);
  expect((await refresh(request, first.accessToken)).status()).toBe(401);
  expect(await alive(request, { ...first, accessToken: first.refreshToken })).toBe(401);

  // Account switching: each credential stays with its own account.
  const theirs = await clockIn(request, other);
  const context: BrowserContext = await browser.newContext({ baseURL: E2E.appUrl, extraHTTPHeaders: caller() });
  const otherPage = await context.newPage();
  await signedIn(otherPage, other);
  const second = await paired(otherPage, request);
  expect((await (await bearer(request, second.accessToken)("GET", "/api/v1/auth/status")).json()).userId).toBe(other.id);
  expect((await (await bearer(request, first.accessToken)("GET", "/api/v1/auth/status")).json()).userId).toBe(user.id);
  const cross = await bearer(request, first.accessToken)("POST", "/api/v1/events/sync", { session_id: theirs, events: [tick()] });
  expect(await cross.json()).toMatchObject({ synced: 0 });

  // Rotation. Auth still answers the token just replaced (a client that lost the reply), with the
  // current one. Anything older ends the whole session once the ten second grace has passed.
  const rotated = await sealedOnly(await refresh(request, first.refreshToken));
  const latest = await sealedOnly(await refresh(request, rotated.refreshToken));
  await page.waitForTimeout(11_000);
  expect((await refresh(request, first.refreshToken)).status()).toBe(401);
  expect((await refresh(request, latest.refreshToken)).status()).toBe(401);

  const dead = async (c: Credential) => {
    expect(await alive(request, c)).toBe(401);
    expect((await refresh(request, c.refreshToken)).status()).toBe(401);
  };
  // Disconnect.
  const disconnected = await paired(page, request);
  expect((await bearer(request, disconnected.accessToken)("POST", "/api/v1/extension/revoke", {})).status()).toBe(204);
  await dead(disconnected);

  // Password changed by the account owner.
  const beforePassword = await paired(page, request);
  expect(await alive(request, beforePassword)).toBe(200);
  const changed = await bearer(request, await tokenFor(user))("PUT", "/auth/v1/user", { password: "Owner-new-pass-123!" });
  expect(changed.status()).toBe(200);
  await dead(beforePassword);

  // Website sign-out.
  const beforeSignOut = await paired(otherPage, request);
  await otherPage.getByRole("button", { name: "Sign out" }).click();
  await otherPage.waitForURL(/\/login/);
  await dead(beforeSignOut);
  await dead(second);

  // Removed from the workspace, then deleted: nothing more is recorded.
  await signedIn(otherPage, other);
  const removed = await paired(otherPage, request);
  await db().query("DELETE FROM public.organization_members WHERE user_id=$1", [other.id]);
  const refused = await bearer(request, removed.accessToken)("POST", "/api/v1/events/sync", { events: [tick()] });
  expect(refused.status()).toBe(403);
  const gone = await request.delete(`${E2E.apiUrl}/auth/v1/admin/users/${other.id}`, {
    headers: { apikey: E2E.serviceKey, authorization: `Bearer ${E2E.serviceKey}` },
  });
  expect(gone.ok()).toBe(true);
  await dead(removed);
  await context.close();
});

test("a genuine pre-sealing extension session cannot issue more, and is upgraded on refresh", async ({ page, request, browser }) => {
  const { user } = await member();
  await signedIn(page, user);

  // Exactly what earlier builds received: an admin magic link traded at Supabase Auth.
  const admin = { apikey: E2E.serviceKey, authorization: `Bearer ${E2E.serviceKey}` };
  const link = await (await request.post(`${E2E.apiUrl}/auth/v1/admin/generate_link`, { headers: admin, data: { type: "magiclink", email: user.email } })).json();
  const legacy = await (await request.post(`${E2E.apiUrl}/auth/v1/verify`, { headers: { apikey: E2E.anonKey }, data: { type: "magiclink", token_hash: link.hashed_token } })).json();
  expect(claimsOf(legacy.access_token).amr.map((m: { method: string }) => m.method)).toEqual(["otp"]);

  const issued = async () =>
    (await db().query("SELECT count(*) FROM public.extension_pairing_codes WHERE user_id=$1", [user.id])).rows[0].count;
  const before = await issued();

  // As a bearer token, and copied into the website's cookie.
  const cookieName = (await page.context().cookies()).find((c) => /^sb-.+-auth-token/.test(c.name))!.name.replace(/\.\d+$/, "");
  const value = `base64-${Buffer.from(JSON.stringify(legacy)).toString("base64url")}`;
  const forged: BrowserContext = await browser.newContext({ baseURL: E2E.appUrl, extraHTTPHeaders: caller() });
  await forged.addCookies([{ name: cookieName, value, url: E2E.appUrl }]);
  const attacker = await forged.newPage();
  const verifier = randomBytes(32).toString("base64url");
  for (const headers of [{}, { authorization: `Bearer ${legacy.access_token}` }] as Record<string, string>[]) {
    const own = { origin: E2E.appUrl, ...headers };
    const pair = await attacker.request.post("/api/v1/extension/pair", { headers: own, data: { agreed: true } });
    const grant = await attacker.request.post("/api/v1/extension/grant", { headers: own, data: { codeChallenge: challengeOf(verifier), agreed: true, userId: user.id } });
    expect([pair.status(), grant.status()]).toEqual([401, 401]);
  }
  // The consent page's Server Action: the cookie reads as signed in there, the action refuses.
  let redirected = false;
  await attacker.route("https://*.chromiumapp.org/**", (route) => ((redirected = true), route.abort()));
  const query = new URLSearchParams({
    response_type: "code", code_challenge_method: "S256", code_challenge: challengeOf(verifier),
    redirect_uri: REDIRECT, state: "state-1234567890",
  });
  await attacker.goto(`/extension/authorize?${query}`);
  const answered = attacker.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/extension/authorize"));
  await attacker.getByRole("button", { name: "Agree and connect" }).click();
  await answered;
  await attacker.waitForTimeout(2_000);
  expect(redirected).toBe(false);
  expect(await issued()).toBe(before);
  await forged.close();

  // Its refresh token is exchanged for a sealed session; the plain one is then used up.
  const upgraded = await sealedOnly(await refresh(request, legacy.refresh_token));
  expect(await alive(request, upgraded)).toBe(200);
  // Known limit until it expires: the old access token itself is still an ordinary Supabase token.
  expect((await bearer(request, legacy.access_token)("GET", "/auth/v1/user")).status()).toBe(200);
  // Ending the session ends the old token too.
  expect((await bearer(request, upgraded.accessToken)("POST", "/api/v1/extension/revoke", {})).status()).toBe(204);
  expect((await bearer(request, legacy.access_token)("GET", "/auth/v1/user")).status()).toBeGreaterThanOrEqual(400);
});

test("the rollout SQL ends old extension sessions and keeps website sign-ins", async ({ page, request }) => {
  const { user } = await member();
  await signedIn(page, user);
  const admin = { apikey: E2E.serviceKey, authorization: `Bearer ${E2E.serviceKey}` };
  const link = await (await request.post(`${E2E.apiUrl}/auth/v1/admin/generate_link`, { headers: admin, data: { type: "magiclink", email: user.email } })).json();
  const legacy = await (await request.post(`${E2E.apiUrl}/auth/v1/verify`, { headers: { apikey: E2E.anonKey }, data: { type: "magiclink", token_hash: link.hashed_token } })).json();
  const plain = (refreshToken: string) =>
    request.post(`${E2E.apiUrl}/auth/v1/token?grant_type=refresh_token`, { headers: { apikey: E2E.anonKey }, data: { refresh_token: refreshToken } });

  // Why it is needed: after the app upgraded it, a copy of the plain token still works at Supabase.
  await sealedOnly(await refresh(request, legacy.refresh_token));
  const copied = await plain(legacy.refresh_token);
  expect(copied.status()).toBe(200);
  const stolen = await copied.json();

  // The statement as documented, limited to this account so parallel tests keep their sessions.
  const doc = fs.readFileSync(path.resolve(__dirname, "../../../docs/DEPLOYMENT.md"), "utf8");
  const sql = /-- end-legacy-extension-sessions\n([\s\S]*?);\n```/.exec(doc)![1];
  await db().query(`${sql.replace("'DEPLOY_TIME'", "now()")} AND s.user_id = $1`, [user.id]);

  expect((await plain(stolen.refresh_token)).status()).toBe(400);
  expect((await bearer(request, stolen.access_token)("GET", "/auth/v1/user")).status()).toBeGreaterThanOrEqual(400);
  expect((await bearer(request, stolen.access_token)("POST", "/api/v1/events/sync", { events: [] })).status()).toBe(401);
  expect((await page.request.get("/api/v1/extension/grant")).status()).toBe(200);
  expect(await (await page.request.get("/api/v1/extension/grant")).json()).toMatchObject({ userId: user.id });
});
