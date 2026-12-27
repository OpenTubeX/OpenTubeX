# Application code instructions

These rules extend the root [`AGENTS.md`](../AGENTS.md). Paths and commands are relative to the repository root.

## Performance

Build features fast from the start: most past performance fixes were in new features checked only on a fast desktop with little data, which turned slow on phones, with large libraries, or under load. Stylelint enforces some of these rules.

- Gestures, drags, and animations change only `transform` and `opacity` per frame, and apply size changes once, after settling. Don't write reactive state or read layout on each pointer event: use the cached size from `src/renderer/helpers/viewport.js`, and read all measurements before writing in one pass per frame. Keep elements that move promoted for as long as they can move; adding `will-change` when a gesture starts flickers on Android.
- Hide large subtrees with `content-visibility: hidden`, not by toggling `display`, `visibility`, `inert`, or `pointer-events` on them, and don't set inherited custom properties on large containers. Register properties that only their own element reads with `@property { inherits: false }` in `src/renderer/themes.css`.
- Don't set custom properties on `:root` in lazily loaded CSS. Set a class from the component or `useRootClass()` instead.
- Lists that can grow, such as feeds, chat, history, transcripts, and notifications: no per-row observers, transitions, components that are expensive to mount, or parsers. Share one observer, cap how many rows stay in the DOM, and batch streaming updates. Use `shallowRef` for large arrays, keep computed results stable when their content is unchanged, and don't rebuild a whole list when one item changes. Pause list windowing (`holdWindowedLists()`) while an animation transforms or clips the page.
- Pass changing values such as `currentTime`, progress, or countdowns as getters or to small components, not as props of large templates. Never measure layout during render.
- Work that grows with the library (subscriptions, history, playlists, the channel index) must not use nested lookups, full scans, or whole-file rewrites per update.
- Hidden and offscreen UI does no work: stop offscreen animations, timers, and observers, ignore the 0×0 sizes of hidden elements, and defer background refreshes during gestures (`holdPageGesture()`).
- On phones, avoid `backdrop-filter` behind or around anything that moves.
- Overlays that open other overlays hand off directly instead of waiting for the first one's exit animation.
- Before handoff, measure anything with animations, gestures, growing lists, or work that scales with the library: count layouts, restyled elements, renders, or DOM mutations with a large data set and `E2E_CPU_THROTTLE=4`, and check gestures on an Android emulator as `android/AGENTS.md` describes. Report the numbers, and don't claim a speedup you didn't measure. Add or extend a `*-performance.spec.mjs` when the change meets the test bar.
- After fixing a performance problem, fix the same pattern in sibling code.

## Scrolling

- Every nested scrollable element must use `v-overlay-scrollbars` (or `addOverlayScrollbars` outside Vue) to match the theme and scrollbar settings. Native nested scrollbars are a bug unless documented as an exception. Verify the integration whenever you add or change scrollable CSS.
- Give nested scrollers that keep the wheel from the page `overscroll-behavior: contain`. The overlay scrollbars lift it on axes with nothing to scroll, so the page scrolls instead, and wheel handlers in code must do the same: call `preventDefault()` only when there is something to scroll. Surfaces that cover the page and don't lock it, such as the Settings window, set both `overflow: hidden` and the containment themselves.
- Overlay scrollbars are positioned against their scroll container, so never make one `position: static`; use `position: relative` to keep it in normal flow. The app logs an error for static containers and E2E tests fail on it.
- Keep headers outside the scroll viewport so content and scrollbars cannot pass behind them; prefer a fixed header with a separate inner scroller.
- When switching menu views, restore the viewport position of elements with overlay scrollbars with `restoreOverlayScrollTop`. After DOM updates that reduce the scroll range, call `clampOverlayScrollTop` with the rendered content end, observing a stable content wrapper when practical. Do not rely on focus, DOM replacement, or a possibly stale `scrollHeight`.
- Cover the range-reducing triggers a surface supports (resize, responsive layout changes, searching, filtering, collapsing, removing, replacing content) with regression tests, extending the surface's existing scroll-range test if it has one: scroll to the bottom first, then verify valid offsets, no empty space, and scrollbar thumb and overflow state matching the new range.

## UI controls

- Before adding or changing Shaka player controls or how they are enabled, shown, or hidden, read `src/renderer/components/FtShakaVideoPlayer/README.md`.
- Labeled action buttons, such as Enable, Load more, Refresh, and Reset, need a relevant icon from the registry beside their visible label. `FtIcon` already hides itself from assistive technology, so don't add `aria-hidden`.
- Keep a settings row's visible `description` to one or two short sentences, about 100 characters in English (translations run up to a third longer), that say what the setting does. Shorten the text first, then put exceptions, conditions, and explanations of options in the row's `tooltip`. Deleted data and privacy effects, such as what a service learns, stay visible.

### Icons

- Register new icons in the icon registry (`src/renderer/icons/iconMap.json`) and map them for every supported pack: Material and Remix. If neither pack has a suitable glyph, use a raw custom icon without a registry entry.
- After changing the mapping of an icon in the tray or dock menu (`names` in `_scripts/generate/trayMenuIcons.mjs`), run `pnpm run generate-iconify-bundle` and then `pnpm run generate-tray-menu-icons`.
- Visually inspect Material and Remix glyphs when adding or changing mappings. Ask for human confirmation only when their meaning or fit is ambiguous.

## WebView support

The renderer also runs in Android WebViews from Chrome 111 (`MIN_CHROME_VERSION` in `_scripts/rspack/minimizers.js`), such as TV boxes that the Play Store does not update. The build lowers syntax and most CSS, but not newer built-ins, selectors in code, or values that come from custom properties. ESLint and Stylelint flag the common cases and say what to write instead. The web build and the iOS app also target Firefox 125 and Safari 17.4 (`WEB_TARGETS`, same file).

- Give JavaScript APIs missing from Chrome 111, Firefox 125, or Safari 17.4 feature detection or a polyfill in `src/renderer/helpers/polyfills.js`, and use all others without a check. Keep the checks for APIs that the Apple TV runtime (`src/tvos/runtime`) lacks, such as `BroadcastChannel` and `navigator.locks`, in code that it shares. Don't pass newer selectors to `matches()`, `closest()`, or `querySelector()`.
- Declare relative colors (`rgb(from …)`) as theme tokens in `src/renderer/themes.css`, which `src/renderer/helpers/relativeColorPolyfill.js` resolves, and use the token as the fallback for a component's own relative color in `@supports (color: rgb(from red r g b))`.
- Check new CSS and APIs in Chromium 111, which `pnpm dlx playwright@1.31.2 install chromium` downloads, against the web build (`pnpm run pack:web`).
