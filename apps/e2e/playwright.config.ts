import { defineConfig, devices } from "@playwright/test";

const BASE_URL = "http://127.0.0.1:4310";

export default defineConfig({
  testDir: "tests",
  retries: process.env.CI ? 1 : 0,
  // On CI the github reporter turns failures into annotations readable without signing in.
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "tsx server.ts",
    url: `${BASE_URL}/api/health`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    // SIGTERM (not the default SIGKILL) so the server stops its Postgres container.
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
  },
});
