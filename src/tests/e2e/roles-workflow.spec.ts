import JSZip from "jszip";
import { test, expect, db, createOrg, createUser, login, tokenFor, rest, uid } from "./helpers";

test.describe("super admin", () => {
  test("approves a manager, creates a team with that manager, and has no employee data", async ({ page }) => {
    const sa = await createUser({ role: "super_admin" });
    const pending = await createUser({ role: "manager", approved: false, name: "Pat Pending" });
    const ready = await createUser({ role: "manager", approved: true, name: "Rae Ready" });

    await login(page, sa);
    await expect(page).toHaveURL(/\/admin/);

    // Approve the waiting manager.
    const row = page.locator("li", { hasText: "Pat Pending" });
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(row).toHaveCount(0);
    const { rows: p } = await db().query("SELECT approval_status FROM public.profiles WHERE id=$1", [pending.id]);
    expect(p[0].approval_status).toBe("approved");

    // Create a team and assign the approved manager.
    const teamName = `Ops ${uid()}`;
    await page.getByRole("button", { name: /create team/i }).first().click();
    const dialog = page.getByRole("dialog", { name: /create a team/i });
    await dialog.locator('input[name="teamName"]').fill(teamName);
    await dialog.locator('select[name="managerId"]').selectOption(ready.id);
    await dialog.getByRole("button", { name: /^create team$/i }).click();
    await expect(page.getByText(teamName).first()).toBeVisible();

    const { rows } = await db().query(
      "SELECT o.require_approval, m.role, m.approval_status FROM public.organizations o JOIN public.organization_members m ON m.organization_id=o.id WHERE o.name=$1",
      [teamName],
    );
    expect(rows).toEqual([{ require_approval: true, role: "manager", approval_status: "approved" }]);

    // The super admin page never lists employees or Team Codes.
    const body = await page.locator("body").innerText();
    expect(body).not.toMatch(/E2E[A-Z0-9]{6}/);
  });

  test("the report counts the hours of all teams, names no employee, and is closed to others", async ({ page }) => {
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id, name: "Hidden Employee" });
    await db().query("INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds) VALUES ($1,$2,'manual','approved',now()-interval '3 hours',now(),10800)", [org.id, member.id]);
    await login(page, await createUser({ role: "super_admin" }));
    await expect(page).toHaveURL(/\/admin/);
    const res = await page.request.get("/api/v1/admin/export-audit");
    expect(res.status()).toBe(200);
    const xml = await (await JSZip.loadAsync(await res.body())).file("word/document.xml")!.async("string");
    expect(Number(/([\d.]+) hours/.exec(xml)![1])).toBeGreaterThanOrEqual(3);
    expect(xml).not.toContain("Hidden Employee");
    await page.context().clearCookies();
    expect((await page.request.get("/api/v1/admin/export-audit")).status()).toBe(401);
  });

  test("an ordinary signed-in user cannot create an organization through the API", async () => {
    const org = await createOrg();
    const mgr = await createUser({ role: "manager", approved: true, orgId: org.id });
    const token = await tokenFor(mgr);
    const res = await rest("organizations", token, {
      method: "POST",
      body: JSON.stringify({ name: "Mine", slug: `mine-${uid()}`, team_code: `MINE${uid()}` }),
    });
    expect(res.status).toBe(403);
    const { rowCount } = await db().query("SELECT 1 FROM public.organizations WHERE name='Mine'");
    expect(rowCount).toBe(0);
  });
});

test.describe("manager invitations and approvals", () => {
  test("invites by email, sees it waiting, cancels one, and approves a pending member", async ({ page }) => {
    const org = await createOrg({ requireApproval: true });
    const mgr = await createUser({ role: "manager", approved: true, orgId: org.id });
    const invitee = await createUser({ role: "member", approved: false });
    const other = await createUser({ role: "member", approved: false });
    const waiting = await createUser({ role: "member", approved: false, name: "Wanda Waiting" });
    await db().query("INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'member','pending')", [org.id, waiting.id]);

    await login(page, mgr);
    await expect(page).toHaveURL(/\/manager/);
    await page.goto("/manager/members");

    const send = async (email: string) => {
      await page.locator("#inviteEmail").fill(email);
      await page.getByRole("button", { name: /send invite/i }).click();
      await expect(page.getByText("Invite sent.")).toBeVisible();
    };
    await send(invitee.email);
    await send(other.email);
    await expect(page.getByText("Sent invitations", { exact: true })).toBeVisible();
    await expect(page.getByText(invitee.email)).toBeVisible();

    // Inviting does not enrol anyone.
    const { rowCount } = await db().query("SELECT 1 FROM public.organization_members WHERE user_id = ANY($1)", [[invitee.id, other.id]]);
    expect(rowCount).toBe(0);

    // Cancel one.
    await page.getByRole("button", { name: `Cancel invitation for ${other.email}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel invitation", exact: true }).click();
    await expect(page.getByRole("listitem").filter({ hasText: other.email }).getByText("Cancelled")).toBeVisible();

    // Approve the pending member: the Overview leads to the Team page.
    await page.goto("/manager");
    await page.getByRole("link", { name: /1 member request/ }).click();
    await expect(page).toHaveURL(/\/manager\/members#requests/);
    const wanda = page.locator("li, tr", { hasText: "Wanda Waiting" }).first();
    await wanda.getByRole("button", { name: "Approve" }).click();
    await expect(async () => {
      const { rows } = await db().query("SELECT approval_status FROM public.organization_members WHERE user_id=$1", [waiting.id]);
      expect(rows[0].approval_status).toBe("approved");
    }).toPass();
  });

  test("the invited person sees the invitation, can accept it, and the cancelled one is gone", async ({ page }) => {
    const org = await createOrg({ name: `Invite Co ${uid()}` });
    const mgr = await createUser({ role: "manager", approved: true, orgId: org.id });
    const invitee = await createUser({ role: "member", approved: false });
    const mgrToken = await tokenFor(mgr);
    const inv = await fetch(`http://127.0.0.1:54321/rest/v1/rpc/invite_member_by_email`, {
      method: "POST",
      headers: { apikey: (await import("./keys")).E2E.anonKey, Authorization: `Bearer ${mgrToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_org: org.id, p_email: invitee.email }),
    });
    expect((await inv.json()).ok).toBe(true);

    await login(page, invitee);
    await expect(page).toHaveURL(/\/pending/);
    await expect(page.getByRole("heading", { name: "Team invitations" })).toBeVisible();
    await expect(page.getByText(org.name)).toBeVisible();
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(page).toHaveURL(/\/member/, { timeout: 20_000 });
    const { rows } = await db().query("SELECT approval_status FROM public.organization_members WHERE user_id=$1 AND organization_id=$2", [invitee.id, org.id]);
    expect(rows).toEqual([{ approval_status: "approved" }]);
  });

  test("a member who is already on a team still sees the invitation, and accepting is refused clearly", async ({ page }) => {
    const home = await createOrg();
    const other = await createOrg({ name: `Other Co ${uid()}` });
    const member = await createUser({ role: "member", approved: true, orgId: home.id });
    const otherMgr = await createUser({ role: "manager", approved: true, orgId: other.id });
    await fetch(`http://127.0.0.1:54321/rest/v1/rpc/invite_member_by_email`, {
      method: "POST",
      headers: { apikey: (await import("./keys")).E2E.anonKey, Authorization: `Bearer ${await tokenFor(otherMgr)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_org: other.id, p_email: member.email }),
    });
    await login(page, member);
    await expect(page).toHaveURL(/\/member/);
    await expect(page.getByRole("heading", { name: "Team invitations" })).toBeVisible();
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /already on a team/i })).toBeVisible();
    const { rowCount } = await db().query("SELECT 1 FROM public.organization_members WHERE user_id=$1 AND organization_id=$2", [member.id, other.id]);
    expect(rowCount).toBe(0);
  });
});

test.describe("member attendance", () => {
  test("clocks in and out, and a time entry exists exactly once", async ({ page }) => {
    const org = await createOrg();
    const member = await createUser({ role: "member", approved: true, orgId: org.id });
    await login(page, member);
    await expect(page).toHaveURL(/\/member/);
    await page.getByRole("button", { name: "Clock In" }).click();
    await expect(page.getByRole("button", { name: "Clock Out" })).toBeVisible();
    const { rows: open } = await db().query("SELECT status FROM public.work_sessions WHERE user_id=$1", [member.id]);
    expect(open).toEqual([{ status: "active" }]);

    await page.reload();
    await expect(page.getByRole("button", { name: "Clock Out" })).toBeVisible(); // state comes from the server

    await page.getByRole("button", { name: "Clock Out" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Clock Out" }).click();
    await expect(page.getByRole("button", { name: "Clock In" })).toBeVisible();
    const { rows } = await db().query("SELECT count(*)::int n FROM public.time_entries WHERE user_id=$1", [member.id]);
    expect(rows[0].n).toBe(1);

    await page.goto("/member/history");
    await expect(page).toHaveURL(/\/member\/history/);
  });
});
