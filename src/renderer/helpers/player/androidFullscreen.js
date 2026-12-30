import { bindGuardedFullscreenToggle } from './fullscreenToggle.js'

// Request native rotation while the inline page is intact, then let Chromium
// enter fullscreen in the same turn. Waiting for a fullscreen paint first
// exposes a portrait fullscreen frame and an incomplete header in the snapshot.
export function bindAndroidFullscreen(controls, { isActive, prepareEnter, finishEnter }) {
  return bindGuardedFullscreenToggle(controls, {
    isActive,
    // A rejected orientation preference must not prevent fullscreen.
    before: async () => {
      await prepareEnter().catch(() => {})
      return true
    },
    // Shaka reports requestFullscreen failures as events, not rejections.
    after: () => finishEnter(controls.isFullScreenEnabled()),
  })
}

// Watch keeps its fullscreen host while it replaces the player for another
// video. Android rotation fullscreen passes from one player to the next here.
export const androidRotationFullscreenHandoffs = new WeakMap()

/**
 * While no player has adopted rotation fullscreen, tells whether the poster of
 * the next video is behind the status bar. It is on black in every theme,
 * unlike the shimmer before it.
 */
export function setAndroidRotationFullscreenPosterShown(host, shown) {
  androidRotationFullscreenHandoffs.get(host)?.setPosterShown(shown)
}

/** Ends rotation fullscreen that no player adopted before its page closed. */
export function releaseAndroidRotationFullscreenHandoff(host) {
  androidRotationFullscreenHandoffs.get(host)?.release()
}
