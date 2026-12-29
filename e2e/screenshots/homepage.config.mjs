import { defineConfig } from '@playwright/test'

// Kept outside the normal suites: only `pnpm run screenshots:homepage` takes these pictures.
export default defineConfig({
  testDir: '.',
  testMatch: 'homepage.spec.mjs',
  outputDir: '../results/homepage',
  fullyParallel: true,
  workers: 4,
  // YouTube sometimes refuses the first request for a video.
  retries: 1,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
})
