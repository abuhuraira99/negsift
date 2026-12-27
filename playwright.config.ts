import { defineConfig } from '@playwright/test';

/** Two copies run side by side: the one that lives in the browser, and the one with a server. */
export default defineConfig({
  testDir: 'apps/web/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 3,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  webServer: [
    {
      command:
        'npm run build -w @negsift/web && npm run preview -w @negsift/web -- --port 5192',
      url: 'http://localhost:5192/app/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'npm run build:server -w @negsift/web && node apps/web/server.ts',
      url: 'http://localhost:5193/app/',
      env: { PORT: '5193', DATA_DIR: 'memory://' },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
