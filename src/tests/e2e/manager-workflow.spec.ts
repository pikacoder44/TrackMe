import { test, expect, createOrg, createUser, db, login } from "./helpers";

async function addEntry(orgId: string, userId: string, status: string, hours: number, note: string) {
  await db().query(
    `INSERT INTO public.time_entries (organization_id,user_id,entry_type,approval_status,started_at,ended_at,duration_seconds,description)
     VALUES ($1,$2,'manual',$3::public.approval_status, now() - interval '2 hours', now() - interval '1 hour', $4, $5)`,
    [orgId, userId, status, hours * 3600, note],
  );
}

test.describe("manager with two teams", () => {
  test("every page follows the chosen team; approve and decline work; hours are split by status", async ({ page }) => {
    const a = await createOrg({ name: "Alpha E2E" });
    const b = await createOrg({ name: "Beta E2E" });
    const manager = await createUser({ role: "manager", orgId: a.id });
    await db().query(
      "INSERT INTO public.organization_members (organization_id,user_id,role,approval_status) VALUES ($1,$2,'manager','approved')",
      [b.id, manager.id],
    );
    const ann = await createUser({ role: "member", approved: true, orgId: a.id, name: "Ann Alpha" });
    const bob = await createUser({ role: "member", approved: true, orgId: b.id, name: "Bob Beta" });
    await addEntry(a.id, ann.id, "pending", 1, "alpha work one");
    await addEntry(a.id, ann.id, "pending", 1, "alpha work two");
    await addEntry(a.id, ann.id, "approved", 2, "alpha done");
    await addEntry(b.id, bob.id, "pending", 1, "beta work");
    await addEntry(b.id, bob.id, "rejected", 3, "beta declined");

    await login(page, manager);
    await expect(page).toHaveURL(/\/manager/);
    await page.goto("/manager/members");
    await expect(page.getByText("alpha work one")).toBeVisible();
    await expect(page.getByText("beta work")).toHaveCount(0);

    // Dashboard agrees with the approvals page.
    await page.goto("/manager");
    await expect(page.getByText("2 work approvals")).toBeVisible();
    await expect(page.getByText("Ann Alpha")).toBeVisible();
    await expect(page.getByText("Bob Beta")).toHaveCount(0);

    // Analytics: approved hours only by default, other statuses listed separately.
    await page.goto("/manager/analytics");
    await expect(page.getByText("hours approved", { exact: true })).toBeVisible();
    await expect(page.getByText(/2\.0h approved, 2\.0h waiting for approval, 0\.0h not approved/)).toBeVisible();
    await expect(page.getByText("2 work approvals waiting")).toBeVisible();

    // Switch team: everything follows.
    await page.getByLabel("Team", { exact: false }).selectOption(b.id);
    await expect(page.getByText(/0\.0h approved, 1\.0h waiting for approval, 3\.0h not approved/)).toBeVisible();
    await page.goto("/manager/members");
    await expect(page.getByText("beta work")).toBeVisible();
    await expect(page.getByText("alpha work one")).toHaveCount(0);
    await page.goto("/manager");
    await expect(page.getByText("Bob Beta")).toBeVisible();
    await expect(page.getByText("Ann Alpha")).toHaveCount(0);

    // Decline in Beta; Alpha's queue is untouched.
    await page.goto("/manager/members");
    await page.getByRole("button", { name: "Decline", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Decline hours" }).click();
    await expect(page.getByText("There's nothing to review right now")).toBeVisible();
    const { rows } = await db().query("SELECT approval_status s FROM public.time_entries WHERE description='beta work'");
    expect(rows[0].s).toBe("rejected");
    const alpha = await db().query("SELECT count(*)::int n FROM public.time_entries WHERE organization_id=$1 AND approval_status='pending'", [a.id]);
    expect(alpha.rows[0].n).toBe(2);

    // Approve in Alpha (mobile width too).
    await page.getByLabel("Team", { exact: false }).selectOption(a.id);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/manager/members");
    await page.getByRole("button", { name: "Approve" }).first().click();
    await expect(page.getByText("alpha work one").or(page.getByText("alpha work two"))).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
