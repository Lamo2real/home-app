import { defineConfig, devices } from '@playwright/test';

// The screens the owner uses: iPhone 17, MacBook Pro 14" and 16" (default scaling), a 32" monitor.
export default defineConfig({
  testDir: './e2e',
  // Software WebGL on GitHub's runners makes every step ~3 s; a 7-scene test needs the room.
  timeout: process.env.CI ? 180_000 : 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // GitHub's runners draw the 3D home with software WebGL at retina sizes: one browser at a time
  // there, or two starve each other and confirmations arrive late.
  workers: process.env.CI ? 1 : 2,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  // Service workers are blocked so network stubs see every request (WebKit routes SW traffic past them).
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure', serviceWorkers: 'block' },
  webServer: {
    command: 'npx vite build --logLevel error && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'iphone-17',
      use: {
        ...devices['iPhone 15 Pro'],
        browserName: 'webkit',
        viewport: { width: 402, height: 874 },
        screen: { width: 402, height: 874 },
        deviceScaleFactor: 3,
      },
    },
    { name: 'macbook-14', use: { browserName: 'chromium', viewport: { width: 1512, height: 982 }, deviceScaleFactor: 2 } },
    { name: 'macbook-16', use: { browserName: 'chromium', viewport: { width: 1728, height: 1117 }, deviceScaleFactor: 2 } },
    { name: 'monitor-32', use: { browserName: 'chromium', viewport: { width: 2560, height: 1440 }, deviceScaleFactor: 1 } },
  ],
});
