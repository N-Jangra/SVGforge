import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  outputDir: "../target/e2e-results",
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: "http://localhost:4173",
    // Uses the installed Chrome rather than downloading a browser.
    channel: "chrome",
    viewport: { width: 1280, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  },
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
