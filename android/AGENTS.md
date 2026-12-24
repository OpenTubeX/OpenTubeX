# Android instructions

These rules extend the root [`AGENTS.md`](../AGENTS.md). Paths and commands are relative to the repository root.

- Debug builds install as `org.opentubex.app.dev` (OpenTubeX Dev). Launch `org.opentubex.app.dev/org.opentubex.app.MainActivity`; instrumentation uses `org.opentubex.app.dev.test`. Use `assembleNightly` only to build the published nightly identity.
- Verify Android-targeted work (native code, Capacitor behavior, mobile-only components affecting Android, bugs seen on Android) on an emulator with a current debug APK, and report the API level, WebView version, and result. Electron tests and mobile-sized viewports do not replace this.
- iOS-only changes don't need an emulator, nor do shared renderer or CSS changes just because the component also appears on phones; cover responsive effects with Electron tests. Use the emulator if an Android-specific failure emerges.
- PRs don't run the Android instrumentation tests. Pushes to `development` that change the paths in `.github/workflows/android-tests.yml` run them, and the nightly run covers everything. Before native changes are merged, run the affected tests on an emulator, for example in a loop to reproduce a flaky one, with `./android/gradlew --project-dir android :app:connectedDebugAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=<class>#<method>`. Each shard reruns its failed tests once; tests that pass only on that retry get a warning and an entry in the open "Flaky Android tests" issue.
