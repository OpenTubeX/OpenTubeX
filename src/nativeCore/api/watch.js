// @ts-check
// The Watch page. `watch.open` runs the page of a tab. Its state reaches the
// app as slices, and what it does as events:
// - `watch.player`: a command for the native player, see watch/player.js
// - `watch.navigate`: the page went on to another route
// - `watch.title`: the title of the tab
// - `watch.expectsVideo`: whether a video that is still loading is going to play, see tabs/TabMediaCoordinator.js
// - `watch.failed`: the page shows why its video can't play
// - `watch.leave`, `watch.stopCasting`, `watch.customizeDownload`
import { shallowRef } from 'vue'
import { readStored, writeStored } from '../../renderer/helpers/deviceStorage.js'
import { defineSlices } from '../slices.js'
import { findSession, getSession } from '../watch/sessions.js'

/** @typedef {typeof import('../watch/index.js')} WatchModule */
/** @typedef {{ sessionId: string }} SessionInput */

/** @type {import('vue').ShallowRef<WatchModule | null>} */
const loaded = shallowRef(null)

/** Loads with the first video, so that the app starts without it. @returns {Promise<WatchModule>} */
export async function useWatch() {
  loaded.value ??= await import('../watch/index.js')
  return loaded.value
}

/** Null until the first video opened. */
export const loadedWatch = () => loaded.value

/**
 * A slice of an open page, null while there is none.
 * @param {(watch: WatchModule, session: import('../watch/WatchSession.js').WatchSession, input: any) => unknown} read
 * @returns {(input: SessionInput) => unknown}
 */
export const pageSlice = read => input => {
  const session = findSession(input)
  return loaded.value && session ? read(loaded.value, session, input) : null
}

/**
 * The methods of a table of actions on a page.
 * @param {string} area
 * @param {string[]} names
 * @param {(watch: WatchModule) => Record<string, (session: any, input: any) => unknown>} table
 */
export function pageMethods(area, names, table) {
  return Object.fromEntries(names.map(name => [`${area}.${name}`, async (/** @type {SessionInput} */ input) => {
    const session = getSession(input)
    if (area === 'watch' && session.actions) {
      if (!Object.hasOwn(session.actions, name)) throw new Error(`The page has no ${name}`)
      return await session.actions[name](session, input)
    }
    return await table(await useWatch())[name](session, input)
  }]))
}

const ACTIONS = [
  'seek', 'skipNext', 'skipPrevious', 'toggleAutoplay', 'cancelCountdown', 'playNextNow', 'playUpNext', 'activity',
  'dismissRecoveryNotice', 'playInBackground', 'setFormat', 'setEngine', 'useDownload', 'useOnline', 'retry', 'reload',
  'retryConnection', 'toggleReminder', 'action', 'rate', 'toggleOriginalTitle', 'toggleDescriptionTranslation', 'copyDescription',
  'toggleVoiceOver', 'voiceOverFailed', 'setVolumeBoost', 'saveChannelSetting', 'forgetChannelSetting', 'openPanel', 'togglePanel', 'dockPanel', 'toggleTheater', 'loopChapter', 'navigateShort',
  'setAutoSkip', 'setChannelWhitelisted', 'cast', 'castDlna',
]

/** Where the WebView interface keeps the heights of its panels, and what of them its height leaves out. */
const PANEL_HEIGHTS = /** @type {const} */ ({
  chapters: { key: 'opentubex-chapters-panel-height', header: 60 },
  sponsorBlock: { key: 'opentubex-sponsorblock-panel-height', header: 0 },
  transcript: { key: 'opentubex-transcript-panel-height', header: 120 },
  chat: { key: 'opentubex-live-chat-panel-height', header: 0 },
  queue: { key: 'opentubex-queue-panel-height', header: 60 },
  playlist: { key: 'opentubex-playlist-panel-height', header: 120 },
})

export const watchApi = {
  ...pageMethods('watch', ACTIONS, watch => watch.pageActions),
  /** Opens the page of a tab, or shows another video in the one it has. @param {import('../watch/WatchSession.js').OpenInput} input */
  'watch.open': async input => (await useWatch()).openWatchPage(input),
  /** Shows another route in the page. @param {SessionInput & { route: string, title?: string, previousRoute?: string | null, background?: 'audio' | null }} input */
  'watch.navigate': input => getSession(input).navigate(input),
  /** @param {SessionInput & { presented: boolean, detached?: boolean }} input */
  'watch.presented': input => getSession(input).setPresented(input.presented, input.detached),
  /** The shape of the window, which decides between panels and sheets. @param {SessionInput & Partial<import('../watch/WatchSession.js').PageLayout>} input */
  'watch.layout': input => {
    const { layout } = getSession(input)
    for (const field of /** @type {const} */ (['phone', 'portrait', 'narrow', 'wide', 'lightTheme'])) {
      if (input[field] !== undefined) layout[field] = input[field]
    }
  },
  /** The heights that the user gave to panels, by their IDs. */
  'watch.panelHeights': () => Object.fromEntries(Object.entries(PANEL_HEIGHTS).flatMap(([panel, { key, header }]) => {
    const height = Number.parseFloat(readStored(key) ?? '')
    return height > 0 ? [[panel, height + header]] : []
  })),
  /** Without a height, the panel gets the usual one again. @param {{ panel: keyof typeof PANEL_HEIGHTS, height?: number }} input */
  'watch.setPanelHeight': ({ panel, height }) => {
    const { key, header } = PANEL_HEIGHTS[panel]
    writeStored(key, height === undefined ? null : String(Math.round(height - header)))
  },
  /** What the native player reports, see watch/player.js. @param {SessionInput & Parameters<import('../watch/WatchSession.js').WatchSession['handlePlayerEvent']>[0]} input */
  'watch.playerEvent': input => findSession(input)?.handlePlayerEvent(input),
  /** Ends the page, and answers once its history is saved. @param {SessionInput} input */
  'watch.close': async input => {
    const session = findSession(input)
    if (session) await (await useWatch()).closeWatchPage(session)
  },
  /** Saves every open page, before the app hides or ends. */
  'watch.flush': async () => loaded.value?.flushWatchPages(),
  /** @param {SessionInput} input */
  'watch.sabrToken': async input => ({ poToken: await (await useWatch()).mintSabrToken(getSession(input)) }),
  /** @param {SessionInput} input */
  'watch.downloadMenu': async input => (await useWatch()).downloadMenu(getSession(input)).map((/** @type {any} */ { type, label, icon, checked }, index) => ({
    index,
    separator: type === 'separator',
    label: label ?? '',
    icon: icon?.at(-1) ?? null,
    checked: checked === true,
  })),
  /** @param {SessionInput & { index: number }} input */
  'watch.runDownloadMenu': async input => /** @type {any} */ ((await useWatch()).downloadMenu(getSession(input))[input.index])?.run?.(),
}

// Pages of other sites' media, see src/nativeCore/media, answer in the same shapes.
defineSlices({
  'watch.video': pageSlice((watch, session) => session.views ? session.views.video() : watch.videoView(session)),
  'watch.state': pageSlice((watch, session) => session.views ? session.views.state() : watch.pageState(session)),
  'watch.player': pageSlice((watch, session) => session.views ? session.views.player() : session.vm.value && watch.playerInfo(session.vm.value)),
  'watch.media': pageSlice((watch, session) => session.views ? session.views.media() : session.vm.value && watch.mediaInfo(session.vm.value)),
  /** @param {SessionInput & { offset?: number, limit?: number }} input */
  'watch.upNext': pageSlice((watch, session, input) => watch.upNextView(session, input)),
  'watch.tvUpNext': pageSlice((watch, session) => watch.tvUpNextView(session)),
  'watch.voiceOver': pageSlice((_watch, session) => session.player.value?.voiceOver.view.value ?? null),
  'watch.volumeBoost': pageSlice((_watch, session) => session.player.value?.boost.volumeBoost.value ?? null),
})
