# iOS instructions

These rules extend the root [`AGENTS.md`](../AGENTS.md). Paths and commands are relative to the repository root.

- The tests live in `ios/App/AppTests`, one `AppTests` extension per area (DLNA, downloads, files, network, and the app itself in `AppTests.swift`). Register a new file in `ios/App/App.xcodeproj/project.pbxproj`. Run page scripts through `callPageScript` and `evaluatePageScript`, which fail a hung script instead of hanging the runner. Select tests with `-only-testing:AppTests/AppTests/<method>` and count the tests that ran; a misspelled selector runs none.
- `_scripts/ios/setupYtDlp.sh` downloads the Python runtime with `gh`. On a Mac or VM without `gh`, run it on another machine and copy the Git-ignored `ios/App/Python.xcframework` and `ios/App/python-packages` into that checkout before the iOS sync.
- PRs don't run the iOS simulator tests (`.github/workflows/ios.yml`). Pushes to `development` that change its listed paths run them on an iPhone simulator, and the nightly run covers everything on an iPhone and an iPad. Run the affected tests on an iOS simulator before native iOS changes, or renderer changes those tests cover, are merged. Failed tests rerun once; tests that pass only on that retry get a warning and an entry in the open "Flaky iOS tests" issue.
