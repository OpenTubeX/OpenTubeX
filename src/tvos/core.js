// @ts-check
// The core of the Apple TV app. tvOS has no WebKit, so the app draws its
// interface natively (tvos/OpenTubeX) and calls this API, which runs the shared
// YouTube, library and sync code in a JSContext. The app calls
// `OpenTubeXCore.invoke(method, argumentsJson, callback)`, and sets
// `OpenTubeXCore.emit(name, dataJson)` for events.

import * as library from './library.js'
import * as sync from './sync.js'
import * as youtube from './youtube.js'
import * as testing from './testing.js'

/**
 * Reads of a profile's history and playlists wait while a profile switch
 * loads another data scope, as the store still holds the previous profile's
 * data until then. Without a switch, they read right away.
 * @param {(input: any) => unknown} read
 */
function afterScopeChange(read) {
  return async (/** @type {any} */ input) => {
    await library.dataScopeSettled()
    return read(input)
  }
}

/** @type {Record<string, (input: any) => unknown>} */
const api = {
  start: library.start,
  visibility,
  messages: library.messages,

  search: youtube.search,
  searchMore: youtube.searchMore,
  searchSuggestions: youtube.searchSuggestions,
  channel: youtube.channel,
  channelMore: youtube.channelMore,
  playlist: youtube.playlist,
  playlistMore: youtube.playlistMore,
  playback: youtube.playback,

  profiles: library.profiles,
  switchProfile: library.switchProfile,
  subscriptions: library.subscriptions,
  subscribe: library.subscribe,
  unsubscribe: library.unsubscribe,
  feed: afterScopeChange(library.feed),
  history: afterScopeChange(library.history),
  continueWatching: afterScopeChange(library.continueWatching),
  saveProgress: library.saveProgress,
  removeFromHistory: library.removeFromHistory,
  playlists: afterScopeChange(library.playlists),
  userPlaylist: afterScopeChange(library.userPlaylist),
  userPlaylistMore: library.userPlaylistMore,
  addToPlaylist: library.addToPlaylist,
  removeFromPlaylist: library.removeFromPlaylist,
  playlistsContaining: afterScopeChange(library.playlistsContaining),

  syncStatus: sync.status,
  syncNow: sync.syncNow,
  syncDisconnect: sync.disconnect,
  startPairing: sync.startPairing,
  pairing: sync.pairing,
  confirmPairing: sync.confirmPairing,
  cancelPairing: sync.cancelPairing,
}

if (process.env.TVOS_CORE_TESTING) {
  api.testRegister = testing.register
  api.testApprovePairing = testing.approvePairing
  api.testCreateProfile = testing.createProfile
  api.testHoldScopedAction = testing.holdScopedAction
  api.testReleaseScopedAction = testing.releaseScopedAction
}

/**
 * The app left or returned to the screen. Shared code saves its work on
 * `pagehide` and pauses and resumes sync on `visibilitychange`.
 * @param {{ visible: boolean }} input
 */
function visibility({ visible }) {
  Object.assign(document, { visibilityState: visible ? 'visible' : 'hidden', hidden: !visible })
  document.dispatchEvent(new Event('visibilitychange'))
  globalThis.dispatchEvent(new Event(visible ? 'pageshow' : 'pagehide'))
}

const core = {
  /**
   * @param {string} method
   * @param {string} input JSON
   * @param {(error: string | null, result: string | null) => void} callback
   */
  invoke(method, input, callback) {
    const run = Object.hasOwn(api, method)
      ? Promise.resolve().then(() => api[method](JSON.parse(input)))
      : Promise.reject(new Error(`Unknown core method ${method}`))
    run.then(
      result => callback(null, JSON.stringify(result ?? null)),
      error => {
        console.error(`${method} failed`, error)
        callback(JSON.stringify({ message: String(error?.message || error), code: error?.code }), null)
      }
    )
  },
  /**
   * Replaced by the app.
   * @param {string} _name
   * @param {string} _data JSON
   */
  emit(_name, _data) {},
}

/**
 * @param {string} name
 * @param {unknown} data
 */
function emit(name, data) {
  core.emit(name, JSON.stringify(data ?? null))
}
library.setEmitter(emit)
sync.setEmitter(emit)

// @ts-ignore read by the app
globalThis.OpenTubeXCore = core
