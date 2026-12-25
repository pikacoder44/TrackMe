import { test, expect, db, createOrg, createUser, login, uid, PASSWORD } from "./helpers";

async function register(page: import("@playwright/test").Page, f: { role: "Employee" | "Manager"; email: string; username: string; teamCode?: string }) {
  await page.goto("/register");
  await page.getByRole("group", { name: /account type/i }).getByText(f.role, { exact: false }).first().click();
  if (f.teamCode) await page.locator('input[name="teamCode"]').fill(f.teamCode);
  await page.locator('input[name="firstName"]').fill("Ada");
  await page.locator('input[name="lastName"]').fill("Tester");
  await page.locator('input[name="email"]').fill(f.email);
  await page.locator('input[name="username"]').fill(f.username);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('form button[type="submit"]').click();
}

test.describe("registration and login", () => {
  test("an employee joins with a Team Code, waits for approval, and can sign in by username or email", async ({ page }) => {
    const org = await createOrg({ requireApproval: true });
    const tag = uid();
    const email = `emp.${tag}@e2e.test`;
    await register(page, { role: "Employee", email, username: `emp${tag}`, teamCode: org.teamCode });
    await expect(page).toHaveURL(/\/install\?registered=true/);

    const { rows } = await db().query(
      "SELECT m.approval_status AS m_status, p.role, p.approval_status AS p_status FROM public.organization_members m JOIN public.profiles p ON p.id=m.user_id WHERE p.email=$1 AND m.organization_id=$2",
      [email, org.id],
    );
    expect(rows).toEqual([{ m_status: "pending", role: "member", p_status: "pending" }]);

    await page.context().clearCookies();
    await login(page, { username: `emp${tag}`, password: PASSWORD });
    await expect(page).toHaveURL(/\/pending/);
    await expect(page.getByRole("heading", { name: /awaiting approval|pending/i })).toBeVisible();

    await page.context().clearCookies();
    await login(page, { email, password: PASSWORD });
    await expect(page).toHaveURL(/\/pending/);
  });

  test("a team that does not need approval lets the employee straight in", async ({ page }) => {
    const org = await createOrg({ requireApproval: false });
    const tag = uid();
    await register(page, { role: "Employee", email: `open.${tag}@e2e.test`, username: `open${tag}`, teamCode: org.teamCode });
    await expect(page).toHaveURL(/\/install\?status=approved/);
    await page.goto("/member");
    await expect(page.getByRole("button", { name: /clock in/i })).toBeVisible();
  });

  test("an unknown Team Code creates no account", async ({ page }) => {
    const tag = uid();
    await register(page, { role: "Employee", email: `bad.${tag}@e2e.test`, username: `bad${tag}`, teamCode: "NOSUCHCODE1" });
    await expect(page.getByText(/invalid team/i)).toBeVisible();
    const { rowCount } = await db().query("SELECT 1 FROM auth.users WHERE email=$1", [`bad.${tag}@e2e.test`]);
    expect(rowCount).toBe(0);
  });

  test("a manager registers, is locked at the pending page, and gets no team", async ({ page }) => {
    const tag = uid();
    const email = `mgr.${tag}@e2e.test`;
    await register(page, { role: "Manager", email, username: `mgr${tag}` });
    await expect(page).toHaveURL(/\/pending/);
    const { rows } = await db().query("SELECT role, approval_status FROM public.profiles WHERE email=$1", [email]);
    expect(rows).toEqual([{ role: "manager", approval_status: "pending" }]);
    for (const path of ["/manager", "/manager/members", "/admin", "/member"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/pending|\/login/);
    }
  });

  test("a good sign-in or registration never flashes an error, and signing out returns to sign in", async ({ page }) => {
    // Records every alert and button state the person could have seen, however briefly.
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { __seen: seen });
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[role="alert"]')) if (el.textContent) seen.push(`alert: ${el.textContent}`);
        const button = document.querySelector<HTMLButtonElement>('form button[type="submit"]');
        if (button) seen.push(`${button.textContent} ${button.disabled ? "off" : "on"}`);
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    const seen = () => page.evaluate(() => (window as unknown as { __seen: string[] }).__seen);

    const tag = uid();
    const email = `flash.${tag}@e2e.test`;
    await register(page, { role: "Manager", email, username: `flash${tag}` });
    await expect(page).toHaveURL(/\/pending/);
    expect(await seen()).toContain("Creating account... off");
    expect((await seen()).filter((s) => s.startsWith("alert"))).toEqual([]);

    await page.getByRole("button", { name: /sign out/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await login(page, { email, password: PASSWORD });
    await expect(page).toHaveURL(/\/pending/);
    expect(await seen()).toContain("Signing in... off");
    expect((await seen()).filter((s) => s.startsWith("alert"))).toEqual([]);
  });

  test("a real connection failure is reported, and the form works again", async ({ page }) => {
    const org = await createOrg();
    const user = await createUser({ role: "member", approved: true, orgId: org.id });
    await page.route("**/login", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await login(page, user);
    await expect(page.getByText(/could not reach the server/i)).toBeVisible();
    await page.unroute("**/login");
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await expect(page).toHaveURL(/\/member/);
  });

  test("a duplicate username is refused before any account is made", async ({ page }) => {
    const org = await createOrg();
    const existing = await createUser({ role: "member", approved: true, orgId: org.id });
    await register(page, { role: "Employee", email: `dup.${uid()}@e2e.test`, username: existing.username, teamCode: org.teamCode });
    await expect(page.getByText(/username is taken/i)).toBeVisible();
  });

  test("wrong password and unknown username give the same message", async ({ page }) => {
    const org = await createOrg();
    const user = await createUser({ role: "member", approved: true, orgId: org.id });
    await login(page, { username: user.username, password: "wrong-password" });
    const known = await page.getByText(/could not sign in/i).textContent();
    await page.goto("/login");
    await login(page, { username: `nobody${uid()}`, password: "wrong-password" });
    const unknown = await page.getByText(/could not sign in/i).textContent();
    expect(unknown).toBe(known);
    await expect(page).toHaveURL(/\/login/);
  });

  test("repeated failed sign-ins are rate limited, and a good sign-in is refused while limited", async ({ page }) => {
    const org = await createOrg();
    const user = await createUser({ role: "member", approved: true, orgId: org.id });
    for (let i = 0; i < 10; i++) {
      await login(page, { username: user.username, password: `wrong-${i}` });
      await expect(page.getByText(/could not sign in/i)).toBeVisible();
    }
    await login(page, { username: user.username, password: PASSWORD });
    await expect(page.getByText(/too many attempts/i)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("when the rate-limit counter breaks, sign-in is refused instead of left unlimited", async ({ page }) => {
    const org = await createOrg();
    const user = await createUser({ role: "member", approved: true, orgId: org.id });
    await db().query("REVOKE EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) FROM service_role");
    try {
      await login(page, user);
      await expect(page.getByText(/temporarily unavailable/i)).toBeVisible();
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await db().query("GRANT EXECUTE ON FUNCTION public.rate_limit_hit(text, integer, integer) TO service_role");
    }
    await login(page, user);
    await expect(page).toHaveURL(/\/member/);
  });

  test("the anonymous API cannot look up emails or join teams", async ({ request }) => {
    const user = await createUser({ role: "member", approved: true });
    const { E2E } = await import("./keys");
    const headers = { apikey: E2E.anonKey, Authorization: `Bearer ${E2E.anonKey}`, "Content-Type": "application/json" };
    const email = await request.post(`${E2E.apiUrl}/rest/v1/rpc/get_email_by_username`, { headers, data: { p_username: user.username } });
    expect(email.status()).toBe(401);
    expect(await email.text()).not.toContain(user.email);
    const org = await createOrg();
    const join = await request.post(`${E2E.apiUrl}/rest/v1/rpc/join_org_by_team_code`, { headers, data: { p_user_id: user.id, p_team_code: org.teamCode } });
    expect(join.status()).toBe(401);
    const { rowCount } = await db().query("SELECT 1 FROM public.organization_members WHERE user_id=$1", [user.id]);
    expect(rowCount).toBe(0);
  });
});
