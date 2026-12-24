import AxeBuilder from "@axe-core/playwright";
import { test, expect, db, createOrg, createUser, login, tokenFor, rest, uid } from "./helpers";
import { E2E } from "./keys";

test.describe("cross-organization isolation", () => {
  test("a manager reaches nothing of another team: data, approvals, invitations, settings", async ({ page }) => {
    const a = await createOrg({ name: `Alpha ${uid()}` });
    const b = await createOrg({ name: `Beta ${uid()}` });
    const mgrA = await createUser({ role: "manager", approved: true, orgId: a.id });
    const mgrB = await createUser({ role: "manager", approved: true, orgId: b.id });
    const memberB = await createUser({ role: "member", approved: true, orgId: b.id, name: "Bea Beta" });
    const pendingB = await createUser({ role: "member", approved: false, orgId: b.id });
    await db().query("INSERT INTO public.time_entries (organization_id,user_id,started_at,ended_at,duration_seconds) VALUES ($1,$2,now()-interval '1 hour',now(),3600)", [b.id, memberB.id]);

    const t = await tokenFor(mgrA);
    // Reads: B's rows are invisible.
    for (const table of ["time_entries", "work_sessions", "activity_events"]) {
      const rows = await (await rest(`${table}?select=id&organization_id=eq.${b.id}`, t)).json();
      expect(rows, table).toEqual([]);
    }
    const members = await (await rest(`organization_members?select=user_id&organization_id=eq.${b.id}`, t)).json();
    expect(members).toEqual([]);
    expect(await (await rest(`organizations?select=id&id=eq.${b.id}`, t)).json()).toEqual([]);

    // Writes: B's approvals, team code, invitations and memberships stay put.
    const mid = (await db().query("SELECT id FROM public.organization_members WHERE user_id=$1", [pendingB.id])).rows[0].id;
    const approve = await rest("rpc/manager_set_member_approval", t, { method: "POST", body: JSON.stringify({ p_membership_id: mid, p_approval_status: "approved" }) });
    expect(approve.ok).toBe(false);
    await rest(`organizations?id=eq.${b.id}`, t, { method: "PATCH", body: JSON.stringify({ team_code: "HIJACK1234" }) });
    const invite = await (await rest("rpc/invite_member_by_email", t, { method: "POST", body: JSON.stringify({ p_org: b.id, p_email: "x@y.io" }) })).json();
    expect(invite).toMatchObject({ ok: false, code: "forbidden" });
    const steal = await rest("organization_members", t, { method: "POST", body: JSON.stringify({ organization_id: a.id, user_id: memberB.id, role: "member", approval_status: "approved" }) });
    expect(steal.ok).toBe(false);
    const { rows } = await db().query("SELECT (SELECT approval_status FROM public.organization_members WHERE id=$1) m, (SELECT team_code FROM public.organizations WHERE id=$2) c, (SELECT count(*)::int FROM public.team_invitations WHERE organization_id=$2) i, (SELECT count(*)::int FROM public.organization_members WHERE user_id=$3 AND organization_id=$4) s", [mid, b.id, memberB.id, a.id]);
    expect(rows[0]).toEqual({ m: "pending", c: b.teamCode, i: 0, s: 0 });

    // The pages never show B's people to A's manager.
    await login(page, mgrA);
    await expect(page).toHaveURL(/\/manager/);
    for (const path of ["/manager", "/manager/members", `/manager/members/${memberB.id}`, "/manager/analytics", "/manager/settings"]) {
      await page.goto(path);
      const text = await page.locator("body").innerText();
      expect(text, path).not.toContain("Bea Beta");
      expect(text, path).not.toContain(b.name);
      expect(text, path).not.toContain(b.teamCode);
    }
    expect(mgrB.id).toBeTruthy();
  });

  test("a member's attendance always belongs to their own team, whatever the request claims", async () => {
    const a = await createOrg();
    const b = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: a.id });
    const token = await tokenFor(member);
    const res = await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-organization-id": b.id },
      body: JSON.stringify({ organization_id: b.id, organizationId: b.id }),
    });
    expect(res.status).toBeLessThan(300);
    const { rows } = await db().query("SELECT organization_id FROM public.work_sessions WHERE user_id=$1", [member.id]);
    expect(rows).toEqual([{ organization_id: a.id }]);
  });

  test("roles cannot enter each other's areas, and signed-out visitors are sent to sign in", async ({ page, browser }) => {
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    const manager = await createUser({ role: "manager", approved: true, orgId: org.id });

    for (const path of ["/admin", "/manager", "/member", "/member/history", "/pending"]) {
      const ctx = await browser.newContext({ baseURL: E2E.appUrl });
      const p = await ctx.newPage();
      await p.goto(path);
      await expect(p, path).toHaveURL(/\/login/);
      await ctx.close();
    }

    await login(page, member);
    await expect(page).toHaveURL(/\/member/);
    for (const path of ["/admin", "/manager", "/manager/settings"]) {
      await page.goto(path);
      await expect(page, path).not.toHaveURL(new RegExp(`${path}$`));
    }
    await page.context().clearCookies();
    await login(page, manager);
    await expect(page).toHaveURL(/\/manager/);
    for (const path of ["/admin", "/member"]) {
      await page.goto(path);
      await expect(page, path).not.toHaveURL(new RegExp(`${path}$`));
    }
  });

  test("a member cannot promote themselves or write attendance through the API", async () => {
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    const t = await tokenFor(member);
    const promote = await rest(`profiles?id=eq.${member.id}`, t, { method: "PATCH", body: JSON.stringify({ role: "super_admin" }) });
    expect(promote.ok).toBe(false);
    const session = await rest("work_sessions", t, { method: "POST", body: JSON.stringify({ user_id: member.id, organization_id: org.id, status: "active", started_at: new Date().toISOString() }) });
    expect(session.ok).toBe(false);
    const { rows } = await db().query("SELECT role FROM public.profiles WHERE id=$1", [member.id]);
    expect(rows[0].role).toBe("member");
  });
});

test.describe("error and empty states", () => {
  test("a manager cannot reject or delete an approved member around the removal function", async () => {
    const org = await createOrg();
    const manager = await createUser({ role: "manager", approved: true, orgId: org.id });
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    const memberToken = await tokenFor(member);
    await fetch(`${E2E.appUrl}/api/v1/sessions/clock-in`, { method: "POST", headers: { Authorization: `Bearer ${memberToken}` } });
    const token = await tokenFor(manager);
    const row = `organization_members?user_id=eq.${member.id}`;
    const headers = { Prefer: "return=representation" };

    const reject = await rest(row, token, { method: "PATCH", headers, body: JSON.stringify({ approval_status: "rejected" }) });
    expect(await reject.json()).toEqual([]);
    const remove = await rest(row, token, { method: "DELETE", headers });
    expect(await remove.json()).toEqual([]);
    const state = async () =>
      (await db().query(
        `SELECT (SELECT approval_status::text FROM public.organization_members WHERE user_id=$1) AS membership,
                (SELECT status::text FROM public.work_sessions WHERE user_id=$1) AS shift,
                (SELECT count(*)::int FROM public.attendance_audit WHERE user_id=$1 AND operation='member_removed') AS audited`,
        [member.id],
      )).rows[0];
    expect(await state()).toEqual({ membership: "approved", shift: "active", audited: 0 });

    const proper = await rest("rpc/manager_remove_member", token, {
      method: "POST",
      body: JSON.stringify({ p_org: org.id, p_user: member.id, p_reason: "Left the company" }),
    });
    expect(await proper.json()).toMatchObject({ ok: true });
    expect(await state()).toEqual({ membership: null, shift: "completed", audited: 1 });
  });

  test("an invalid join link explains itself and offers a way back", async ({ page }) => {
    await page.goto("/join/NOPE-NOPE-1");
    await expect(page.getByText("Invalid Team Link")).toBeVisible();
    await expect(page.getByRole("link", { name: /back to login/i })).toBeVisible();
  });

  test("a valid join link shows the team and leads to registration with the code", async ({ page }) => {
    const org = await createOrg({ name: `Join Co ${uid()}` });
    await page.goto(`/join/${org.teamCode}`);
    await expect(page.getByText(`Join ${org.name}`)).toBeVisible();
    await page.getByRole("link", { name: /create account with this team/i }).click();
    await expect(page.locator('input[name="teamCode"]')).toHaveValue(org.teamCode);
  });

  test("no other site can frame the app", async ({ request }) => {
    const headers = (await request.get("/login")).headers();
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
  });

  test("an unknown page shows a clear not-found page", async ({ page }) => {
    const res = await page.goto("/definitely-not-a-page");
    expect(res?.status()).toBe(404);
  });

  test("a new employee with no shifts sees an empty history, not an error", async ({ page }) => {
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    await login(page, member);
    await page.goto("/member/history");
    await expect(page.getByText(/something went wrong|error|undefined|null/i)).toHaveCount(0);
  });
});

test.describe("accessibility and layout", () => {
  const publicPages = ["/", "/login", "/register"];
  // Entrance animations briefly fade text, which axe reads as low contrast.
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  for (const path of publicPages) {
    test(`${path}: no serious accessibility violations`, async ({ page }) => {
      await page.goto(path);
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.html.slice(0, 160)} [${(n.any[0]?.message ?? "").slice(0, 120)}]`).slice(0, 4).join(" | ")}`)).toEqual([]);
    });
  }

  test("signed-in pages: no serious accessibility violations", async ({ page }) => {
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    const manager = await createUser({ role: "manager", approved: true, orgId: org.id });
    const check = async (path: string) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
      const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${path} ${v.id}: ${v.nodes.map((n) => `${n.html.slice(0, 160)} [${(n.any[0]?.message ?? "").slice(0, 120)}]`).slice(0, 4).join(" | ")}`)).toEqual([]);
    };
    await login(page, member);
    await expect(page).toHaveURL(/\/member/);
    await check("/member");
    await check("/member/history");
    await page.context().clearCookies();
    await login(page, manager);
    await expect(page).toHaveURL(/\/manager/);
    for (const p of ["/manager", "/manager/members", "/manager/analytics", "/manager/settings"]) await check(p);
    await page.context().clearCookies();
    const sa = await createUser({ role: "super_admin" });
    await login(page, sa);
    await expect(page).toHaveURL(/\/admin/);
    await check("/admin");
    await page.context().clearCookies();
    const waiting = await createUser({ role: "member", approved: false });
    await login(page, waiting);
    await expect(page).toHaveURL(/\/pending/);
    await check("/pending");
  });

  test("small screens: no sideways scrolling on the main pages", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    const manager = await createUser({ role: "manager", approved: true, orgId: org.id });
    const overflow = async (path: string) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const w = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
      expect(w.s, `${path} scrollWidth`).toBeLessThanOrEqual(w.c + 1);
    };
    await overflow("/login");
    await overflow("/register");
    await login(page, member);
    await expect(page).toHaveURL(/\/member/);
    await overflow("/member");
    await overflow("/member/history");
    await page.context().clearCookies();
    await login(page, manager);
    await expect(page).toHaveURL(/\/manager/);
    for (const p of ["/manager", "/manager/members", "/manager/settings"]) await overflow(p);
  });

  test("navigation links on each dashboard resolve to real pages", async ({ page }) => {
    const org = await createOrg();
    const manager = await createUser({ role: "manager", approved: true, orgId: org.id });
    await login(page, manager);
    await expect(page).toHaveURL(/\/manager/);
    const hrefs = await page.locator("nav[aria-label='Main navigation'] a[href^='/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")!))]);
    expect(hrefs.length).toBeGreaterThan(1);
    for (const href of hrefs) {
      const res = await page.goto(href.split("#")[0]);
      expect(res?.status(), href).toBeLessThan(400);
    }
  });
});
