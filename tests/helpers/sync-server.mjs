import * as errors from '../../src/renderer/helpers/sync-server-errors.js'
import { loadModule } from './load-module.mjs'

/**
 * Loads `helpers/sync-server.js`, whose functions a test can call whether they
 * are exported or not. It throws the error classes that tests import.
 * @param {Record<string, any>} [stand] replaces imports and globals as `loadModule` does
 * @param {Parameters<typeof loadModule>[2]} [options]
 */
export function loadSyncServer(stand, options) {
  return loadModule('src/renderer/helpers/sync-server.js', stand, {
    reuse: true,
    ...options,
    modules: { 'src/renderer/helpers/sync-server-errors.js': errors, ...options?.modules },
  })
}

/**
 * Loads the store module `sync-server.js`, with the real modules it uses.
 * @param {Record<string, any>} [stand]
 * @param {Parameters<typeof loadModule>[2]} [options]
 */
export function loadSyncStore(stand, options) {
  return loadModule('src/renderer/store/modules/sync-server.js', stand, options)
}

/**
 * What a sync gives `syncPlaylists` to save its baselines, from a sync that
 * has merged nothing yet.
 * @param {Record<string, any>} settings with the baselines in `syncServerSnapshot`
 * @param {(action: string, value: any) => any} dispatch gets the actions of the baseline writes
 */
export async function getPlaylistSyncStore(settings, dispatch) {
  let store
  const { runSync } = await loadSyncStore({
    DBSettingHandlers: { findValue: async id => settings[id] },
    enabledSyncCollections: () => ['playlists'],
    syncPlaylists: async (_client, syncStore) => {
      store = syncStore
      return {}
    },
    SyncServerClient: class {
      cancel() {}
      async getCapabilities() { return {} }
    },
  }, { reuse: true })
  Object.assign(settings, { syncServerEnabled: true, syncServerToken: 'token', syncServerUrl: 'https://sync.example' })
  let running = true
  await runSync({
    commit() {},
    dispatch: async (action, value) => running ? undefined : dispatch(action, value),
    rootGetters: {},
    rootState: { settings, profiles: { profileList: [] } },
    state: {},
  })
  running = false
  return store
}
