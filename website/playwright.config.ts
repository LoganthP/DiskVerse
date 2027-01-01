import { defineConfig } from '@playwright/test';

/** `SITE_URL` tests a published site instead of the build in `dist`. */
const url = process.env.SITE_URL ?? 'http://127.0.0.1:5191/DiskVerse/';
export default defineConfig({
  testDir: 'tests', timeout: 60_000, retries: process.env.CI ? 1 : 0, reporter: 'list',
  use: {
    baseURL: url, trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: process.env.SITE_URL ? undefined : { command: 'npx vite preview --port 5191 --host 127.0.0.1 --strictPort', url, reuseExistingServer: false },
});
