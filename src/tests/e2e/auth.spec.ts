import { test, expect } from "@playwright/test";

test.describe("Authentication & Dashboard Access Flow", () => {
  test("login page renders form elements accurately", async ({ page }) => {
    await page.goto("/login");

    // Verify page header
    await expect(
      page.getByRole("heading", { name: /^welcome back$/i }),
    ).toBeVisible();

    // Verify form inputs
    const usernameInput = page.getByLabel(/username or work email/i);
    const passwordInput = page.getByLabel(/password/i);
    const submitButton = page.getByRole("button", { name: /sign in/i });

    await expect(usernameInput).toBeVisible();
    await expect(passwordInput).toBeVisible();
    await expect(submitButton).toBeVisible();

    // Verify link to signup
    const signupLink = page.getByRole("link", {
      name: /register for an account/i,
    });
    await expect(signupLink).toBeVisible();
  });

  test("validates required fields on empty submit", async ({ page }) => {
    await page.goto("/login");

    const usernameInput = page.getByLabel(/username or work email/i);
    const passwordInput = page.getByLabel(/password/i);

    // Verify native HTML5 form validation attributes
    await expect(usernameInput).toHaveAttribute("required", "");
    await expect(passwordInput).toHaveAttribute("required", "");
    await expect(usernameInput).toHaveAttribute("type", "text");
  });

  test("unauthenticated users accessing protected dashboard are redirected", async ({
    page,
  }) => {
    // Attempting to visit /dashboard directly without session should redirect to /login
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
});
