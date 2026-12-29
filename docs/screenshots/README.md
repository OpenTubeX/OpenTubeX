# Updating the README, website, and Crowdin screenshots

From the repository root, run:

```sh
pnpm run screenshots
```

Install `yt-dlp`, its JavaScript runtime such as Deno, and `ffmpeg` on your PATH
for the app's yt-dlp playback engine, which the original watch screenshot used.
On Linux, also install `xorg-server-xvfb` and `xorg-xauth`.

The command packs the current app, then uses Playwright to capture its Electron
window at 1710 × 1026 in English. It starts a private X server on Linux so capture
windows stay off your desktop, including on Wayland.

The command creates or replaces six PNGs in this directory:

| Files | View |
| --- | --- |
| `OpenTubeX1-dark.png`, `OpenTubeX1-light.png` | Subscriptions, with Kurzgesagt's current videos |
| `OpenTubeX2-dark.png`, `OpenTubeX2-light.png` | [Flying over Japan](https://www.youtube.com/watch?v=AY5qcIq5u2g&t=13318), paused at 3:41:58 |
| `OpenTubeX3-dark.png`, `OpenTubeX3-light.png` | Settings, maximized on the General category |

Both themes use the same loaded feed and paused video. The script uses a fresh
temporary profile and removes it when finished. Your subscriptions, settings,
history, and cookies are not used.

Internet access is required. Metadata, thumbnails, and playback come from
YouTube through the app. If YouTube blocks playback or an image fails to load,
the command fails without replacing the existing screenshots. Captures from
that attempt and a failure screenshot are kept in `e2e/results/screenshots/`.
Review the images before committing them. Video lists and metadata can change
between runs.

The capture sequence lives in `e2e/screenshots/capture.spec.mjs`. The channel,
video, timestamp, and dimensions live in `e2e/helpers/screenshots.mjs`, shared
with the automatic theme discussion previews. If you already packed the current source,
run `node _scripts/generate/screenshots.mjs` to repeat the capture without repacking.
The regular E2E suites do not update these files.

When new PNGs reach `development`, the Update Website Screenshots workflow
converts them to WebP and pushes them to the website, which then redeploys.

YouTube blocks GitHub-hosted runners, so the theme discussion previews replay a
recording of the same scenes from `e2e/fixtures/theme-previews/` and
`e2e/fixtures/innertube/capture/`. It only holds the images the scenes showed,
so re-record it after changing the channel, video, or timestamp, or the scenes'
layout, such as how many videos fit in the feed, or to refresh the content. Put any exported custom theme in
a directory as `theme.json`, pack the app, and run:

```sh
E2E_RECORD=1 THEME_PREVIEW_DIR=<directory> pnpm exec playwright test -c e2e/theme-previews/playwright.config.mjs
```

Recording needs the same tools as the README capture. Commit the two fixture
directories, but not the player script it also records under
`e2e/fixtures/innertube/shared/`.

The Flatpark and Flatpak release workflows put these committed images into the
AppStream metadata with `_scripts/linux/syncAppStreamScreenshots.mjs`.

## Android

The README and website show phone screenshots of the Android app. To refresh
them, build the debug APK, start an emulator, and pass its serial:

```sh
pnpm run capacitor:sync:android
(cd android && ./gradlew assembleDebug)
pnpm run screenshots:android emulator-5554
```

The command installs `android/app/build/outputs/apk/debug/app-debug.apk`, which
is the OpenTubeX Dev app, and **clears that app's data** so the captures start
from app defaults. Use an emulator, or a device where losing the Dev app's data
is fine. The device language must be English (United States).

It connects to the app's WebView with Playwright, captures the same views as
the desktop command, and saves the full screen with `adb screencap`:

| Files | View |
| --- | --- |
| `OpenTubeX1-mobile-dark.png`, `OpenTubeX1-mobile-light.png` | Subscriptions |
| `OpenTubeX2-mobile-dark.png`, `OpenTubeX2-mobile-light.png` | Flying over Japan, paused at 3:41:58 |
| `OpenTubeX3-mobile-dark.png`, `OpenTubeX3-mobile-light.png` | Settings, on the General category |

Unlike the desktop command, the watch page uses the default built-in playback
engine. Clearing the app's data restores the yt-dlp version bundled in the
APK, which can be too old for YouTube to serve its streams.

The command changes the display size and density, the system theme, and the
status bar while capturing, and restores them afterwards. If a scene fails, no
images are replaced, and the command prints the directory with that attempt's
captures and a failure screenshot.

The command also copies the dark captures to
`fastlane/metadata/android/en-US/images/phoneScreenshots/` as `1.png` to
`3.png`. F-Droid shows those in its app listing. The
[OpenTubeX F-Droid repository](https://github.com/OpenTubeX/fdroid) downloads
them from `development` each time it publishes. Pushing new images publishes a
nightly, which triggers that.

## Website homepage

The website's homepage plays a film over pictures of the app. Refresh them before
a release when the app's look has changed. Check out
[opentubex.github.io](https://github.com/OpenTubeX/opentubex.github.io) next to
this repository, run `bun install` there, and then run this here:

```sh
pnpm run screenshots:homepage
```

If the website is somewhere else, add its path. The command needs the same setup
on Linux as the first one on this page, but not yt-dlp. It can't run on GitHub,
because YouTube blocks its runners.

It packs the app and opens it with a fixed profile, in the desktop, phone and TV
layouts. The videos in the feed, view counts, downloads and SponsorBlock segments
are made up or fixed, so they are the same in every run. Thumbnails and channel
icons come from YouTube and can change. Then it writes to `src/assets/home` in
the website:

- the pictures that look different from the ones there, as WebP
- `positions.json`, which says where the video is in the pictures, so the film
  still fits after a layout change

If a picture fails, nothing is replaced. Review the changes in the website and
open a pull request there.

The website draws the player, its menu, the SponsorBlock notice, the mini player
and the command palette itself, so they work. The command can't update those.
Compare them with the pictures in `e2e/results/homepage/` that it names at the
end, and adjust `src/components/HomePlayer.astro`, `HomeMenu.astro` and
`HomePalette.astro` if they differ.

The scenes are in `e2e/screenshots/homepage.spec.mjs`. `poster.webp` is a frame of
the film, not a picture of the app.

## Crowdin

Translators on Crowdin see pictures of the app next to the strings in them.
Refresh them when the app's look has changed or new screens were added. This
needs the same setup on Linux as the first command on this page, but not yt-dlp:

```sh
pnpm run screenshots:crowdin
```

It packs the app and walks through its settings, pages, dialogs and player with
made-up content. For every picture in `e2e/results/crowdin/` it also writes down
which strings of `static/locales/en-US.yaml` are visible, and where. It marks the
strings with invisible characters for that, so nothing is guessed from the text.

Look at the pictures, because everyone can see them on Crowdin. Then upload them
with a [personal access token](https://crowdin.com/settings#api-key) that can read
projects and source strings and write screenshots:

```sh
CROWDIN_PERSONAL_TOKEN=... pnpm run screenshots:crowdin:upload
```

A picture replaces the one on Crowdin with the same name, along with its tags.
Pictures on Crowdin that this run didn't take stay, and the command lists them.
Strings that Crowdin doesn't have yet are left out, so push new strings first.

The scenes are in `e2e/screenshots/crowdin.spec.mjs`. Add one for a new screen.
