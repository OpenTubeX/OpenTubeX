/**
 * What nearly every feature of the player needs.
 * @typedef {object} PlayerContext
 * @property {Readonly<Record<string, any>>} props the player's props
 * @property {(event: string, ...args: any[]) => void} emit
 * @property {(key: string, ...args: any[]) => string} t
 * @property {import('vue').Ref<string>} locale
 * @property {string | undefined} tabId `undefined` without tabs, such as in the web build
 * @property {string} mediaTabId identifies this player's tab to the media coordinator, also without tabs
 * @property {import('vue').ComputedRef<string>} mediaKey the video's ID, or its URL on other platforms
 * @property {EventTarget} events connects the player to its Shaka controls
 * @property {Readonly<import('vue').ShallowRef<HTMLDivElement | null>>} container
 * @property {Readonly<import('vue').ShallowRef<HTMLVideoElement | null>>} video
 * @property {import('vue').ComputedRef<boolean>} isActiveTab
 * @property {import('vue').Ref<boolean>} isLive
 * @property {import('vue').Ref<boolean>} hasLoaded whether Shaka has loaded the current source
 * @property {import('vue').Ref<boolean>} hasPlaybackPosition whether the media element's position is the video's, not the 0 before a source has loaded
 * @property {import('vue').Ref<boolean>} videoLayoutReady whether the current source has reached its first canplay
 * @property {import('vue').Ref<boolean>} playerPaused
 * @property {import('vue').Ref<boolean>} playbackEnded
 * @property {import('vue').ComputedRef<boolean>} seekingIsPossible
 * @property {import('vue').Ref<boolean>} showPoster
 * @property {import('vue').Ref<boolean>} shortsNavigationSuspended whether this Short was swiped away and waits for the viewer to return
 * @property {() => shaka.Player | null} getPlayer `null` before mounting and once the player is destroyed
 * @property {() => shaka.ui.Overlay | null} getUi `null` before mounting and once the player is destroyed
 */

/**
 * Creates what `FtShakaVideoPlayer.vue` spreads into the options of its
 * composables: `useSeekHistory({ ...playerContext, seeking })`.
 *
 * Add something to it only when many features use it. Otherwise pass it to the
 * composables that need it, so that their options show what they depend on.
 * @param {PlayerContext} context
 * @returns {PlayerContext}
 */
export function definePlayerContext(context) {
  return context
}
