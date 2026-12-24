# Apple TV instructions

These rules extend the root [`AGENTS.md`](../AGENTS.md). Paths and commands are relative to the repository root.

- PRs don't run the Apple TV tests (`.github/workflows/tvos.yml`). Pushes to `development` that change its listed paths run them on an Apple TV simulator, and the nightly run covers changes to the shared code in `src/tvos`. Run them (`xcodebuild -project tvos/OpenTubeX.xcodeproj -scheme OpenTubeX test` with a tvOS simulator destination) before changes to `tvos/` or `src/tvos/` are merged. Failed tests are not retried.
