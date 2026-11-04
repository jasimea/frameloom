import { defineConfig, devices } from '@playwright/test'

/**
 * Performance budgets against the production build (PLAN §13), separate from the functional
 * suite because dev-mode React and unbundled modules would make every number meaningless.
 * Run: pnpm perf
 */
export default defineConfig({
  testDir: './e2e/perf',
  testMatch: '**/*.perf.ts',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4173', trace: 'off', ...devices['Desktop Chrome'] },
  webServer: {
    command:
      'pnpm build && node scripts/preview-env.mjs 4173 && pnpm db:migrate:local && vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/sign-in',
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
  },
})
