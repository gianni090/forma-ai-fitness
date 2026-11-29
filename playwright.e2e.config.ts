import { defineConfig, devices } from "@playwright/test";

const databaseUrl = process.env.DATABASE_URL;
const db = databaseUrl ? new URL(databaseUrl) : null;
if (process.env.INTEGRATION_TESTS !== "true" || !db || !["localhost", "127.0.0.1"].includes(db.hostname) || !db.pathname.endsWith("_test")) {
  throw new Error("Use INTEGRATION_TESTS=true and a dedicated local PostgreSQL database ending in _test.");
}

const app = "http://127.0.0.1:3100";
const services = "http://127.0.0.1:3101";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.e2e.ts",
  workers: 1,
  timeout: 90_000,
  outputDir: "e2e-test-results",
  reporter: [["list"]],
  use: { baseURL: app, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    { command: "node tests/fixtures/e2e-services.mjs", url: services + "/health" },
    {
      command: "npm run dev -- -H 127.0.0.1 -p 3100",
      url: app + "/api/health",
      timeout: 90_000,
      env: {
        DATABASE_URL: databaseUrl!,
        DIRECT_URL: databaseUrl!,
        APP_URL: app,
        AUTH_DEMO_MODE: "false",
        NEXT_PUBLIC_SUPABASE_URL: services,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-only-key",
        AI_PROVIDER: "ollama",
        OLLAMA_BASE_URL: services,
      },
    },
  ],
});
