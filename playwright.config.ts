import { defineConfig } from '@playwright/test';

const PORT = 4179;

/** Runs against a production build, so relative URLs and lazy chunks are tested too. */
export default defineConfig({
  testDir: 'e2e',
  // The longest takes 90 s on a slow machine of GitHub's.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'list',
  outputDir: 'node_modules/.cache/e2e',
  // A service worker answers before a test can stop a request. e2e/offline.spec.ts plays with it.
  use: { baseURL: `http://localhost:${PORT}/`, trace: 'retain-on-failure', serviceWorkers: 'block' },
  webServer: {
    // By number: where localhost means ::1 first, the server would not answer as 127.0.0.1, the other site of a test.
    command: `npx vite build --logLevel error && npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
});
