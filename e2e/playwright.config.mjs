import { cpus } from 'node:os'

import { defineConfig } from '@playwright/test'

const useFixtures = !!process.env.E2E_USE_FIXTURES
const record = !!process.env.E2E_RECORD
// Performance checks live in *-performance.spec.mjs files or carry the tag.
const performanceTests = [/-performance\.spec\.mjs/, /@performance/]
// Offline tests abort requests to hosts they have not mocked (see helpers/app.mjs).
const offline = { blockUnmockedHosts: true }

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.mjs',
  outputDir: './results',
  // CI uploads this folder, so it leaves out the captures of passing tests.
  preserveOutput: process.env.CI ? 'failures-only' : 'always',
  fullyParallel: true,
  timeout: 60_000,
  // A CI retry keeps unrelated flaky tests from failing PRs. The flaky
  // reporter records each one for the flaky-test issue.
  retries: process.env.CI ? 1 : 0,
  expect: {
    timeout: 15_000
  },
  // Workers that share an X server can move each other's cursor and interrupt
  // drags or auto-hide timers, so on Linux each worker gets a private Xvfb
  // display (see helpers/app.mjs). CI sets E2E_XVFB=1 to require it.
  // CI runners have 4 vCPUs; a third Electron worker makes timing checks flaky.
  // Playwright's local default, half of all CPU threads, overloads large machines
  // that run several suites at once, so cap it. --workers still overrides this.
  workers: process.env.CI
    ? (process.env.E2E_XVFB ? 2 : 1)
    : Math.min(4, Math.max(1, Math.floor(cpus().length / 2))),
  reporter: [['list'], ['html', { outputFolder: 'report', open: 'never' }], ['./flaky-reporter.mjs']],
  use: {
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'offline',
      testMatch: 'offline/**/*.spec.mjs',
      grepInvert: performanceTests,
      use: offline
    },
    // Layout, scrolling and measurement checks tagged @scale also run at a
    // fractional downscale and upscale. See the uiScale fixture option.
    ...[95, 125].map(uiScale => ({
      name: `offline-${uiScale}`,
      testMatch: 'offline/**/*.spec.mjs',
      grep: /@scale/,
      grepInvert: performanceTests,
      use: { ...offline, uiScale }
    })),
    {
      // Tracing would distort the measurements.
      name: 'performance',
      workers: 1,
      testMatch: 'offline/**/*.spec.mjs',
      grep: performanceTests,
      use: { ...offline, trace: 'off' }
    },
    {
      name: 'browser',
      testMatch: 'browser/**/*.spec.mjs'
    },
    {
      name: 'network',
      // Parallel requests to the real YouTube servers invite bot checks.
      workers: 1,
      testMatch: 'network/**/*.spec.mjs',
      timeout: 120_000,
      // First attempt talks to the real YouTube servers. If that fails
      // (e.g. bot checks on CI runners), the retry replays recorded fixtures.
      retries: useFixtures || record ? 0 : 1
    }
  ]
})
