import { defineConfig } from '@playwright/test';

/** Each test starts its own engine on its own real folder. Needs `npm run build` and
 *  `cargo build --release -p diskverse-bridge` first. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    viewport: { width: 1360, height: 860 },
    trace: 'retain-on-failure',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined,
      // Software WebGL, so the 3D views are really drawn on machines without a graphics card.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
});
