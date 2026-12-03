import assert from 'node:assert/strict'
import test from 'node:test'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const queue = []
const configured = []
const ran = []
let dataScope = 'old-profile'
/** @type {Promise<void> | null} */
let loading = null

const store = {
  getters: {
    getActiveDataScope: 'new-profile',
    getPlaylistsReady: true,
    getEnableDownloads: true,
    getPlaylist: () => undefined,
  },
  watch: (getter, callback) => {
    callback(getter(), undefined)
    return () => {}
  },
}

const [{ initializeAppShareActions }] = await importWithStubs([sourceUrl('src/renderer/helpers/appShareActions.js')], {
  [sourceUrl('src/renderer/store/index.js')]: { default: store },
  [sourceUrl('src/datastores/handlers/index.js')]: { getDataScope: () => dataScope },
  [sourceUrl('src/renderer/helpers/sync-data-scope.js')]: { dataScopeLoading: () => loading },
  [sourceUrl('src/renderer/helpers/ytDlpCapabilities.js')]: { supportsYtDlp: true },
  // iOS shows the results as in-app toasts.
  [sourceUrl('src/renderer/helpers/utils.js')]: { showToast: () => {} },
  [sourceUrl('src/renderer/helpers/sharePlaylist.js')]: { getSharePlaylistId: () => 'watchLater' },
  [sourceUrl('src/renderer/helpers/shareActions.js')]: {
    SHARE_ACTIONS: new Set(['favorites', 'playlist', 'queue', 'download']),
    shareActionScope: scope => scope ?? null,
    runShareAction: async action => {
      ran.push(action)
      return { ok: true, message: action }
    },
  },
  [sourceUrl('src/renderer/helpers/shareActionQueue.js')]: {
    configureShareActions: configuration => configured.push(configuration),
    onShareActionsQueued: async () => () => {},
    drainShareActions: async (run, accepts) => {
      for (const entry of queue.filter(accepts)) {
        queue.splice(queue.indexOf(entry), 1)
        await run(entry)
      }
    },
  },
})

test('shared actions for a profile wait until the switch to it loaded its data', async () => {
  const { IS_CAPACITOR } = process.env
  process.env.IS_CAPACITOR = 'true'
  try {
    // The app switched to the action's profile, but still shows the old one's data.
    queue.push({ id: '1', action: 'queue', text: 'https://youtu.be/abcdefghijk', scope: 'new-profile' })
    let loaded
    loading = new Promise(resolve => { loaded = resolve })
    const stop = await initializeAppShareActions()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(ran, [])
    dataScope = 'new-profile'
    loading = null
    loaded()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(ran, ['queue'])
    stop()
  } finally {
    if (IS_CAPACITOR === undefined) delete process.env.IS_CAPACITOR
    else process.env.IS_CAPACITOR = IS_CAPACITOR
  }
})

test('later shares go to the profile the app shows before its playlists loaded', async () => {
  const { IS_CAPACITOR } = process.env
  process.env.IS_CAPACITOR = 'true'
  store.getters.getActiveDataScope = 'next-profile'
  store.getters.getPlaylistsReady = false
  configured.length = 0
  try {
    const stop = await initializeAppShareActions()
    assert.equal(configured.at(-1).scope, 'next-profile')
    stop()
  } finally {
    store.getters.getPlaylistsReady = true
    if (IS_CAPACITOR === undefined) delete process.env.IS_CAPACITOR
    else process.env.IS_CAPACITOR = IS_CAPACITOR
  }
})
