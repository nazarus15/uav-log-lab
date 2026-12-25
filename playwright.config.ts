import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const local = '/opt/pw-browsers/chromium';
const port = process.env['E2E_PORT'] ?? '4173';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: process.env['CI'] ? 2 : 4,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${port}/`,
    locale: 'uk-UA',
    launchOptions: existsSync(local) ? { executablePath: local } : {},
  },
  webServer: { command: `npx vite preview --port ${port} --strictPort`, url: `http://localhost:${port}/`, reuseExistingServer: true, timeout: 30_000 },
});
