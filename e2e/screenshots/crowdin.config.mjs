import { defineConfig } from '@playwright/test'

// Kept outside the normal suites: only `pnpm run screenshots:crowdin` takes these pictures.
export default defineConfig({
  testDir: '.',
  testMatch: 'crowdin.spec.mjs',
  outputDir: '../results/crowdin',
  fullyParallel: true,
  workers: 10,
  retries: 0,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
})
