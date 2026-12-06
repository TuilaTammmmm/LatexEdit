import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  // Vitest ignores *.e2e.ts (its include is *.test/spec.ts); Playwright
  // only runs these files.
  testMatch: "**/*.e2e.ts",
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://localhost:3100" },
  webServer: {
    // Requires a production build first: `npm run build`.
    command: "npx next start -p 3100",
    url: "http://localhost:3100",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
