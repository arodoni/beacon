import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    // The Editor's GitHub panel only shows when a repository is detected.
    // This is the variable GitHub Actions sets, and it outranks the local git
    // remote. e2e/editor.spec.ts mocks every call to the repository.
    env: { GITHUB_REPOSITORY: "test-owner/test-repo" },
  },
});
