import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PW_PORT ?? 4173); // several copies of the project can be tested side by side
const local = !process.env.CI; // the sandbox used during development has Chromium only
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: `http://localhost:${port}/`, locale: "ar-EG", timezoneId: "Africa/Cairo",
    // a service worker makes its requests itself, past the mock: tests must never reach the real server
    serviceWorkers: "block",
    ...(process.env.PW_CHROMIUM ? { launchOptions: { executablePath: process.env.PW_CHROMIUM } } : {}) },
  webServer: { command: `npx vite preview --port ${port} --strictPort`, port, reuseExistingServer: true },
  projects: [
    { name: "desktop-1440", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "laptop-1280", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 720 } } },
    { name: "tablet-768", use: { ...devices["Desktop Chrome"], viewport: { width: 768, height: 1024 }, hasTouch: true } },
    { name: "android-pixel7", use: { ...devices["Pixel 7"] } },
    { name: "small-360", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 740 } } },
    // the layout gate only: a 320 px wide phone stands in for a 360 px phone with the system text size turned up
    { name: "small-320", testMatch: /layout\.spec\.ts/, use: { ...devices["Pixel 7"], viewport: { width: 320, height: 700 } } },
    // the layout gate only: a phone browser in "desktop site" mode, the narrowest screen that shows the side menu
    { name: "wide-980", testMatch: /layout\.spec\.ts/, use: { ...devices["Desktop Chrome"], viewport: { width: 980, height: 1400 }, hasTouch: true } },
    ...(local ? [] : [
      { name: "iphone-14-safari", use: { ...devices["iPhone 14"] } },
      { name: "ipad-safari", use: { ...devices["iPad (gen 7)"] } },
    ]),
  ],
});
