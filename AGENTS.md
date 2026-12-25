# Project instructions

These rules apply to everyone working on OpenTubeX with a coding agent, including from forks. Maintainers, who have push access (`gh api repos/OpenTubeX/OpenTubeX --jq .permissions.push` prints `true`), also read and follow [.github/MAINTAINER_AGENT_INSTRUCTIONS.md](.github/MAINTAINER_AGENT_INSTRUCTIONS.md) at the start of each task. Everyone else skips it: it covers merging, milestones, review bots, project tracking issues, and pushes to `development`.

Remote names vary between checkouts, so these files name repositories: OpenTubeX is `OpenTubeX/OpenTubeX`; FreeTube, whose `development` branch OpenTubeX regularly merges, is `FreeTubeApp/FreeTube`.

## Area instructions

These files hold the rest of the rules. Read every matching file, in full, before you write, change, or review work in its area:

- [`src/AGENTS.md`](src/AGENTS.md) (performance, scrolling, UI controls, icons, Android WebView support): any code or styles under `src/`; native code with gestures, animations, or growing lists, or with work that scales with the library; dependency upgrades and build configuration changes that affect the renderer.
- [`e2e/AGENTS.md`](e2e/AGENTS.md): running, writing, or investigating E2E tests, including throwaway reproductions, captures, and flaky tests.
- [`android/AGENTS.md`](android/AGENTS.md): Android-targeted work (native code, Capacitor behavior, mobile-only components that affect Android, bugs seen on Android), Android emulator checks, and the Android instrumentation tests.
- [`ios/AGENTS.md`](ios/AGENTS.md): iOS-targeted work (native code, Capacitor behavior, iOS-only renderer code, bugs seen on iOS), iOS simulator checks, the iOS tests in `ios/App/AppTests`, and renderer changes those tests may cover.
- [`tvos/AGENTS.md`](tvos/AGENTS.md): changes to `tvos/` or `src/tvos/`.

## Contributors

- Open pull requests from your fork against OpenTubeX's `development` branch.
- Do not post bot commands (`@coderabbitai …`, `@cubic-dev-ai …`) or comment on project tracking issues; maintainers handle review bots, milestones, and merging. Address review findings on your PR as usual.
- List unrelated test failures you found, and follow-ups you leave for later, in the PR description.
- When you cannot run a check these rules ask for (an Android emulator, an iOS simulator, a full E2E project), say in the PR what you verified instead.

## Pull requests

Open a PR only when the user explicitly requests or approves one for that repository. Requests such as "implement issue #X" authorize local changes, not a PR, and approval for an application PR does not cover a website PR, or vice versa.

- Before starting a fix or feature, check `development`'s recent commits, open PRs, and other agent threads if your harness lists them, for the same work, landed or in progress. Do not duplicate it; tell the user what you found and build on it or stop.
- Follow `release-notes/README.md` and `.github/PULL_REQUEST_AGENT_INSTRUCTIONS.md` for release notes and their screenshots and recordings.
- Never end a turn waiting for something only you or the user can cause. Before you go quiet, name the event that will wake you (a check, a bot reply, a review you requested); if there is none, act or ask the user.
- End the PR description with a blurb naming the model and harness that made the changes: the public model name the harness reports for the model that made them, or the harness name if it exposes none. Do not guess.

## Issues

- When you ask an issue's reporter for information, add the `U: Waiting for Response from Author` label as you post the question (`gh issue edit <number> --add-label "U: Waiting for Response from Author"`). The No Response workflow removes it when the reporter comments and closes the issue after 7 days without an answer, so use it only for questions to the reporter. Without triage access, skip the label.

## User examples

Screenshots, recordings, logs, URLs, and data the user shares show their own content (video titles, channel names, thumbnails, video and playlist IDs, comments, account details). Use it only to understand the task and in replies to the user. Never put it anywhere public or persistent: committed files (code, tests, fixtures, comments), commit messages, PR and issue text, review replies, release notes, or uploaded screenshots and recordings. Use neutral, made-up placeholders that reproduce the property that matters (length, script, special characters, aspect ratio), and check captures for leftovers before uploading them.

## Follow-ups

Finish the whole task before you hand off; do not leave parts of it as follow-ups. The task includes everything the request and its linked issue ask for; rough edges, gaps, and missing polish in what you built; missing tests, edge cases, and cleanups; bugs in the components and flows you touched, or of the same kind as the one you are fixing, even if they predate your change; and failures within the task's own scope, such as another failing workflow or test when your task is fixing failed workflows.

Size, risk, a different root cause, new strings and their translations, native or platform work, more test runs, "it predates this PR", and "it affects other places too" are not reasons to defer. Split a change too large for one PR into several PRs; give a risky change more verification. When part of the task needs the user's decision, ask with your question tool and keep working on the rest instead of listing it as open.

Record a follow-up only when it lies in an area the task does not touch, needs something you cannot get (hardware, an account, an upstream fix or release, a reply from someone else), or the user chose to leave it for later. Something that cannot be done at all is a limitation: explain it in your reply instead. Contributors list follow-ups in the PR description; maintainers record them as their instructions describe.

## Code

- Search for an existing component, composable, or helper before writing one. When a new one replaces an old one, move every caller and delete the old one in the same change.
- Add no parameter, prop, or export without a caller in the same change, and export nothing only for tests.
- Validate data where it enters the app (network, files, IPC, routes, storage), not again behind it.
- A comment gives a reason the code cannot show. It does not retell the code or its history.
- A script under `_scripts` needs a caller: a workflow, `package.json`, or a document that says when to run it.

## Documentation

- Create new documentation, writeups, implementation notes, plans, or summaries only when requested; explain changes and validation in the PR description. Update existing documentation only when the change makes it inaccurate.
- When a behavior change could invalidate a user guide in `OpenTubeX/opentubex.github.io`, check it. For a material inaccuracy, name the guide and the passage, step, or screenshot, explain the mismatch, and get approval before changing the website, unless already authorized. Update only those inaccuracies and link the application and website PRs. New features and cosmetic differences alone need no update or approval request.
- Use American English spelling (center, color, behavior) in code, comments, tests, commit messages, and PR text, even where nearby comments use British spelling. Translations in `static/locales` keep their locale's spelling.

## Testing

- Run the relevant checks: `pnpm run test:unit` (unit tests and AI locale validation), `pnpm run lint` (JavaScript/Vue, styles, release notes, unused strings, static JSON, YAML, and types in files marked `// @ts-check`; its parts run alone as `eslint-lint`, `lint-style`, `lint-locales`, `lint-json`, `lint-yml`, and `typecheck`), and filtered E2E tests for affected Electron flows.
- Before every push that changes more than documentation, run the full `pnpm run lint` and `pnpm run test:unit`, unless both passed after your last edit, rebase, or merge. This includes small review fixes: most lint and unit test failures on PRs came from edits made after the last full run.
- Keep fixes for unrelated test failures (tests that fail locally, or fail CI even after its retry) out of the current task's branch and PR. Never skip, quarantine, or defer a failing test (`test.fixme`, `test.skip`, new follow-up issues), and never loosen an assertion to hide a regression. Widen a geometry tolerance only for the fractional UI Scale geometry described under UI, never to make an unexplained failure pass.
- PRs don't run the full offline E2E suite, which runs after each push to `development`, or the Android, iOS, and Apple TV tests. Before a PR is merged, run its affected offline E2E tests locally, and the affected Android, iOS, and Apple TV tests as their area files describe, including iOS tests for renderer changes they cover.
- For bugfixes, demonstrate the failure first and verify the fix. Add a regression test only when it meets the test bar below; otherwise report the evidence (reproduction, screenshot, recording) in the PR. Verify new features with checks appropriate to the affected code. If automated verification is impractical, explain why and report the evidence used, unless the user waived verification.
- When changing sync-server collections or capabilities, follow `e2e/sync-server/README.md`.

### Test bar

Each test costs CI time and flake risk on every run, so add one only when its failure would mean:

- lost or corrupted user data (databases, migrations, sync protocol and conflicts, backups, history, playlists, subscriptions, profiles, persisted settings)
- a security or privacy problem (URL and protocol allowlists, IPC guards, paths, CSP, credentials, permissions, requests to unexpected hosts)
- a broken core flow (playback, quality, audio and caption selection, search, feeds, channel and playlist pages, navigation and tabs, mini player, downloads, casting, sync, app launch), including one that becomes unusable on phones or at narrow widths
- wrong parsing of external formats (YouTube, Innertube, Invidious, RSS and SABR responses, subtitles, imports, takeout files)
- a race, cancellation, or recovery bug that leaves the app stuck, duplicated, or showing stale data
- lost keyboard or focus access to a core control, or content in a core flow that becomes clipped, hidden, or unreachable
- a broken release, installer, portable mode, or update metadata

Do not add tests that assert exact cosmetic styling (colors, spacing, alignment, radii, icon glyphs, font weights, hover styles, label wording), restate constants, defaults, configuration, or source text, mirror mocks, or assert wall-clock durations. Show cosmetic fixes with a screenshot in the PR instead. Prefer a unit test over an E2E test when the logic can be tested on its own, extending an existing test over adding a new one, and one representative case over looping across icon packs, themes, locales, widths, or near-identical inputs unless another case takes a different code path.

## UI

- After any visual change or implementation, show the user a screenshot (static appearance) or short recording (interaction, animation, transitions) of the finished result in the final response, linking a copy outside `e2e/results`, which the next test run clears. Follow the settling rules in `.github/PULL_REQUEST_AGENT_INSTRUCTIONS.md` for these too: capture Electron with `captureAppFramebuffer` (which waits for running animations and transitions), never after a fixed delay, and inspect each image for half-applied themes, fades, or other transition artifacts before showing it.
- UI Scale changes Electron's zoom factor, so fractional CSS-pixel geometry is legitimate. Scrolling, measurements, positioning, reflow, and animation boundaries must work at non-100% scales; do not treat subpixel differences from integer layout properties as stale or invalid state.

## Dependencies and data formats

- The npm `allow` list in `.github/dependabot.yml` must contain exactly the direct dependencies in `package.json` that are absent from the latest `package.json` on FreeTube's `development` branch; FreeTube manages shared ones. Fetch FreeTube's `development` and resync the list whenever dependencies or the Dependabot configuration change.
- Do not add migrations, compatibility aliases, or legacy handling for behavior or data formats introduced only by unshipped changes in the current PR. Change them directly; if that breaks local development data, tell the user instead of shipping a migration path.
- When `shaka-player` changes version, including through an upstream merge, follow the upgrade checklist in `src/renderer/components/FtShakaVideoPlayer/README.md`.

## Translations

When adding or changing translatable strings:

1. Update `en-US`, and the human translations of other languages you know; Crowdin handles the rest.
2. Add or update AI completions for every other active locale except `en-GB`, which falls back to `en-US`, in `static/locales/ai`, preserving placeholders and plural forms.
3. Run `node _scripts/i18n/aiTranslations.mjs cleanup --all --write` to drop AI entries that now have human translations.

When removing a string, also remove it from the other files in `static/locales` and `static/locales/ai`. Keep human translations that FreeTube's copy of the file still has.

The Local API browser extension keeps its strings in `browser-extension/_locales/<locale>/messages.json`, a separate Crowdin file. Update its `en` file and the human translations of other languages you know, but add no AI translations for it.

## Naming

- Never use the FreeTube name or branding to promote OpenTubeX: not in repository descriptions or tags, store or package-repository listings (AUR, APT, RPM, Flatpak), the website, or other marketing material. See discussion #391.
