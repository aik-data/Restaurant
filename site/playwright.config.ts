/*
 * Browser tests (tests/e2e). Run with `npm test` (builds first), or
 * `npx playwright test` once dist/ and dist-test/ are built.
 * Each test runs on a desktop and a phone-sized screen.
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1, // the email log on the test server is shared
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:8788/Restaurant/",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: {
    command: "node tests/server.mjs",
    url: "http://localhost:8788/Restaurant/",
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
  },
});
