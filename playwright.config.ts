import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const local = '/opt/pw-browsers/chromium';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: process.env['CI'] ? 2 : 4,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    locale: 'uk-UA',
    launchOptions: existsSync(local) ? { executablePath: local } : {},
  },
  webServer: { command: 'npm run preview', url: 'http://localhost:4173/', reuseExistingServer: true, timeout: 30_000 },
});
