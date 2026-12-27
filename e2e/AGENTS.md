# E2E test instructions

These rules extend the root [`AGENTS.md`](../AGENTS.md). Paths and commands are relative to the repository root.

- Before running E2E tests, run `pnpm run test:e2e:pack` if `dist-e2e` is missing, the sources, assets, or build configuration changed since it was built, or you are unsure, including when running unchanged tests against application changes.
- For filtered runs, invoke Playwright directly, for example `pnpm exec playwright test -c e2e/playwright.config.mjs e2e/tests/network/channel.spec.mjs --project=network --grep "test name"`. Never use `pnpm run test:e2e -- ...`; the extra `--` breaks argument parsing and can launch the full suite.
- Tests, including throwaway reproductions and captures, use the default Tally themes: keep `baseTheme`, `systemDarkTheme`, and `systemLightTheme` at their defaults, or set `baseTheme` to `openTubeXDark` or `openTubeXLight` for a fixed one, and match the body class with `defaultThemeClass`. Seed the classic `dark` and `light` themes or another theme only when the test covers that theme or needs main and secondary colors, which Tally themes lack, and say why in a comment.
- Never run a whole E2E project locally; it loads the machine for one to two hours. That includes changes to shared components, theme tokens, or fixtures, dependency and Playwright upgrades, and audits. Pick specs by grepping for the changed component, class, token, or helper and for assertions on the changed behavior; for changes that affect every test, start with one spec per area. If a change still needs the full suite, push the branch and run `gh workflow run e2e.yml --ref <branch> -f project=offline`, or ask the user.
- On a user's graphical desktop, keep test windows out of their session: on Linux with Xvfb installed, each worker starts a private display automatically (do not set `E2E_XVFB=0`); otherwise install Xvfb or use another private X server. CI and headless environments don't need this.
- Playwright can't verify SABR playback against the real YouTube. It starts the app with `--remote-debugging-port`, which sets `navigator.webdriver`, so YouTube never trusts its PO tokens: the console says "SABR session still pending attestation", and media stops after about a minute. That says nothing about the app. Don't hide the automation; start the built app without Playwright instead, with a scratch profile, where the first token is normally trusted:

  ```bash
  profile="$(mktemp -d)"
  echo '{"_id":"builtInStreams","value":"sabr"}' > "$profile/settings.db"
  OPENTUBEX_E2E_USER_DATA_DIR="$profile" ELECTRON_OZONE_PLATFORM_HINT=x11 timeout -k 5 120 \
    xvfb-run -a pnpm exec electron --inspect=0 dist-e2e/main.js --ozone-platform=x11 --mute-audio \
    --enable-logging=stderr 'https://www.youtube.com/watch?v=<id>'
  ```

  `settings.db` seeds settings, one per line. Without this one, most videos don't use SABR. stderr shows the renderer's console and the inspector's WebSocket URL. To drive the page, send `Runtime.evaluate` with `includeCommandLineAPI: true` there and call `require('electron').BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(…)`. Play past 90 seconds, run at most three at once, and stop leftover Electron processes of your profiles by PID.
- Tag an offline test with `@scale` only when fractional UI Scale can break what it measures (scroll-range clamping, virtualized lists, drag and position math, measured overflow), instead of looping over scales. The `offline-95` and `offline-125` projects rerun these tests, tripling each one's cost; the `uiScale` fixture holds the current value.
- Put performance checks in `*-performance.spec.mjs` files or tag them `@performance`. Prefer deterministic work counts over wall-clock budgets. The performance project runs nightly, not on PRs; compare timings between builds with `pnpm run test:performance` when a change targets performance.
- Flaky E2E tests: CI retries each E2E test once. Tests that pass only on retry don't fail the PR but get an inline warning and an entry in the open "Flaky E2E tests" issue, which the Flaky Tests workflow maintains; leave those entries alone unless asked to fix flaky tests. To investigate one, read the failed attempt in the run's `playwright-report-*` artifact (failure screenshot, app trace with DOM snapshots, console, and network, and main process output), then reproduce it with its listed project, `--repeat-each=20 --retries=0`, and enough `--workers` to load the machine like CI. If it only fails on CI, add `E2E_CPU_THROTTLE` (see `e2e/README.md`).
- For scroll-range tests and overlay scroll containers, follow "Scrolling" in `src/AGENTS.md`.
- On PRs, the `repeat` E2E shards run changed offline tests five times without retries. If one fails, the PR's own test is flaky. Fix it in the PR; do not rerun the job until it passes.
