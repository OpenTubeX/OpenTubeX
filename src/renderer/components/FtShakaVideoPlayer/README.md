# Shaka player customizations

## Structure

`FtShakaVideoPlayer.vue` creates the player, connects its features, and tears it down. The features live next to it:

- `opentubex/use*.js`: one composable per feature, which owns its state, watchers, and cleanup. It takes `...playerContext` (see `playerContext.js`) and the composables it works with, such as `seeking` or `sponsorBlock`, and returns only what others use.
- `opentubex/playbackState.js`: state of the current playback that several features change and nothing renders.
- `overlays/`: the parts of the template that cover the video, each with its own stylesheet. They take the composables' objects as props.
- `opentubex/*.css`: styles for Shaka's elements, and rules that apply to several overlays.
- `player-components/`: controls that extend Shaka's UI elements.

Each video gets a player of its own: the pages key the component, so `videoId` and `externalUrl` never change while it is mounted.

Overlay styles load before the player's own. Vue scopes a selector like `.a :is(.b, .c)` on `.a`, so it only works in the component that renders `.a`.

## Overflow-menu controls

Custom overflow-menu controls must hide while a submenu is open: override `checkAvailability()` and toggle `shaka-hidden` from `isSubMenuOpened`, which `shaka.ui.Element` updates on `submenuopen` / `submenuclose`.

## Controls visibility

Shaka keeps state that depends on `isOpaque()` in sync only through `showingui` and `hidingui`, which it dispatches only when the `shown` or `casting` attribute changes. Its range inputs (seek and volume bars) stay disabled after the controls were not opaque until the next `showingui`. When our code changes opacity any other way, such as `ui.setEnabled()` or setting or removing `shown` directly, dispatch the matching event once `isOpaque()` has changed. Test such changes from a paused player too: its controls stay shown throughout, so no transition announces them.

Shaka hides the controls on its own timer, which it stops only while a finger moves. `usePlayerTouch.js` keeps them while a finger is on the player at all. Code that hides the controls for a touch that has not ended has to call `endPlayerTouch()` first. Hold anything else with `keepControlsShown()`, and restart the timer with `showUI()` afterwards.

## Input

Shaka handles pointer events and the `click` of a tap, not mouse or touch events (since 5.4). Canceling `pointerdown`, as its range inputs do, also keeps the browser from sending `mousedown`, `mousemove`, and `mouseup`. They don't cancel it while they are disabled, so after a tap on the hidden controls those events can reach a slider that the tap has just enabled, see `keepBrowserFromMovingSlider()`. Our patch adds hooks that the player sets on the controls: `ftIgnoresPointer` keeps a pointer from showing the controls, without stopping an event that other code needs, `ftAllowsTapWhileHidden` lets a control take a tap while the controls are hidden, and `ftHandlesMenuKey` moves the focus through menus by position.

Its range inputs also stop the `pointerdown` and `pointerup` of a press, so follow a press on them in the capture phase, and they take the focus for every pointer, which `:focus-visible` can match. Check `getOutlinesHidden` too before treating a focus as keyboard use. Shaka shows its hidden controls only once one of them gets the focus, which `visibility: hidden` prevents (see `letTabReachHiddenControls()`).

Shaka turns the buttons of its menus into menu items, which report their state through `aria-checked`. Set the state of toggles with `setPressed()` (`helpers/player/toggleState.js`), which works in menus and on the control bar.

## Upgrading shaka-player

When `shaka-player` changes version, including through an upstream merge, diff the old and new `ui/` sources and check our customizations against them, then compare both versions by hand. A passing E2E suite missed the 5.3 regressions, and in 5.4 the diff and the comparison each found regressions that the other missed.

### Check the diff

Check:

- icon constants by how Shaka's own buttons use them, not by name (5.3 swapped the meaning of `LOOP` and `UNLOOP`);
- the signatures of methods our subclasses override, passing new arguments through to `super` (5.3 added `onChangeStart(fromTouchEvent)`);
- our CSS overrides against Shaka's new rules, including pseudo-elements (5.3 moved the submenu chevron to `::after`);
- how often Shaka dispatches the events we react to, and where it moves focus (5.3 sends `submenuclose` on every seek bar input and focuses the player container, 5.4 focuses a range input that a finger touches);
- which mouse, touch, and key events Shaka handles, cancels, or stops listening to, against the ones that we send, stop, or listen to ourselves, including on `window` (5.4 moved to pointer events, added arrow keys in menus, and stopped a finger's `pointerup` inside `.shaka-no-propagation`, so drags of our own handles never ended);
- the roles, ARIA attributes, and classes that our CSS and tests match, also in the network, performance, and Android tests, which the offline suite leaves out (5.4 replaced `aria-pressed` with `aria-checked` in menus, so the autoplay tile looked off while it was on);
- new options that are on by default and duplicate our own features, or offer choices that our settings can't save (5.4 added hold to speed up, an up next countdown, and caption fonts);
- which state Shaka now updates only on transitions or events, and whether our code changes that state without them (see Controls visibility);
- that every hunk of `patches/shaka-player@<version>.patch` is ported to both its `lib/` or `ui/` source file and the compiled `dist/shaka-player.ui-es2021.js` the app runs. Don't edit the minified file by hand: `python3 _scripts/shaka/compilePatch.py WORK_DIR` compiles the patched sources with Shaka's own build and refreshes the patch, see its description.

If `development` changed the old version's patch after you branched, port that change too before you delete the file. When you adapt a test to new events or roles, make sure that it still fails without the code it covers.

### Compare both versions by hand

Build `development` with the old version and go through the same steps in both builds, with the regular and the phone layout:

- Use the seek and volume bars with the mouse, with a finger, and with the mouse right after a key press. Also use the seek bar in a video that opened without a tap, for example from a shared link. Afterwards the controls hide, no focus ring stays, and the keyboard shortcuts work.
- End a seek bar drag and a hold to speed up in other ways than a normal release: outside the bar, canceled by the system, by switching the tab, and by a setting that rebuilds the controls. The playback continues as before, and the next gesture works.
- Drag our own handles with a finger while the controls show: the A-B repeat markers and the fullscreen docks (width, height, and order).
- Use the player with the keyboard only: Tab from the playing video while the controls are hidden, then the arrow keys, Space, and Enter in the menus, as a grid and as a list. The focus stays in the menu, the playback doesn't pause, and every entry shows its state.
- Change the quality and the audio track in the middle of DASH and HLS videos with several segments. Use test media with the frame number in the picture, so that a wrong position is visible.
