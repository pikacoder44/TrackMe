import { defineConfig, devices } from "@playwright/test";
import { E2E } from "./src/tests/e2e/keys";

/**
 * Browser tests run against a LOCAL stack (scripts/e2e-stack.mjs: PostgreSQL +
 * the real Supabase Auth and PostgREST images) and a dev server on port 3100.
 * Every Supabase value is set explicitly below, so .env.local (which may point at
 * a hosted project) is never used. Needs Docker and `npx playwright install chromium`.
 */
export default defineConfig({
  testDir: "./src/tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: E2E.appUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node scripts/e2e-stack.mjs",
      url: `${E2E.apiUrl}/auth/v1/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 20_000 },
      env: { E2E_JWT_SECRET: E2E.jwtSecret },
    },
    {
      command: "npx next dev -p 3100 -H 127.0.0.1",
      url: `${E2E.appUrl}/login`,
      reuseExistingServer: false,
      timeout: 180_000,
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
      env: {
        NEXT_DIST_DIR: ".next-e2e",
        NEXT_PUBLIC_SUPABASE_URL: E2E.apiUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: E2E.anonKey,
        SUPABASE_SERVICE_ROLE_KEY: E2E.serviceKey,
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  ],
});
