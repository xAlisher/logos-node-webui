import { defineConfig, devices } from "@playwright/test";

// Overflow guard: drives the BUILT app (vite preview over dist/) with the node API mocked
// (page.route) using long real values, at phone / tablet / desktop widths. No live node.
//   npm run build && npx playwright test -c playwright.overflow.config.ts
export default defineConfig({
  testDir: "./e2e",
  testMatch: /overflow\.spec\.ts/,
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:4173" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npx vite preview --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
