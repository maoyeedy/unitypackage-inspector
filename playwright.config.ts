import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "packages/frontend/e2e",
  timeout: 30_000,
  fullyParallel: true,
  retries: 1,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
  },
  webServer: {
    command:
      "bun --cwd packages/frontend run build && bun --cwd packages/frontend run preview -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
