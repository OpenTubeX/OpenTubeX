# Apple TV instructions

These rules extend the root [`AGENTS.md`](../AGENTS.md). Paths and commands are relative to the repository root.

- PRs don't run the Apple TV tests (`.github/workflows/tvos.yml`). Pushes to `development` that change its listed paths run them on an Apple TV simulator, and the nightly run covers changes to the shared code in `src/tvos`. Run them (`xcodebuild -project tvos/OpenTubeX.xcodeproj -scheme OpenTubeX test` with a tvOS simulator destination) before changes to `tvos/` or `src/tvos/` are merged. Failed tests are not retried.
- Debug builds take launch arguments that open a screen without a remote, for simulator screenshots: `-tab subscriptions|search|library|playlists|channels|settings`, `-query <text>` with `-tab search`, `-channel <ID>` with `-tab channels`, `-play <video ID>` with `-startAt <seconds>` and `-subtitles <language>`, and `-syncServer <URL> -pair YES -confirmPairing YES` with `-tab settings`.
