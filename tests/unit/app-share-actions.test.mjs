import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from '../helpers/load-module.mjs'

const queue = []
const configured = []
const ran = []
let dataScope = 'old-profile'
/** @type {Promise<void> | null} */
let loading = null
let playlistName = 'Watch Later'
/** Runs the watchers again, like a change in the store does. */
let update = () => {}

const store = {
  getters: {
    getActiveDataScope: 'new-profile',
    getPlaylistsReady: true,
    getEnableDownloads: true,
    getPlaylist: () => undefined,
  },
  watch: (getter, callback) => {
    let previous
    update = () => {
      const value = getter()
      if (value !== previous) callback(value, previous)
      previous = value
    }
    update()
    return () => {}
  },
}

const { initializeAppShareActions } = await loadModule('src/renderer/helpers/appShareActions.js', {
  store,
  getDataScope: () => dataScope,
  dataScopeLoading: () => loading,
  supportsYtDlp: true,
  // iOS shows the results as in-app toasts.
  showToast: () => {},
  getSharePlaylistId: () => 'watchLater',
  systemNotificationButtons: () => ({ labels: { playlist: playlistName }, playlistId: 'watchLater' }),
  SHARE_ACTIONS: new Set(['favorites', 'playlist', 'queue', 'download']),
  shareActionScope: scope => scope ?? null,
  runShareAction: async action => {
    ran.push(action)
    return { ok: true, message: action }
  },
  configureShareActions: configuration => configured.push(configuration),
  onShareActionsQueued: async () => () => {},
  drainShareActions: async (run, accepts) => {
    for (const entry of queue.filter(accepts)) {
      queue.splice(queue.indexOf(entry), 1)
      await run(entry)
    }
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

test("a profile switch never pairs one profile's notification buttons with another's data", async () => {
  const { IS_CAPACITOR } = process.env
  process.env.IS_CAPACITOR = 'true'
  dataScope = 'old-profile'
  store.getters.getActiveDataScope = 'old-profile'
  configured.length = 0
  try {
    const stop = await initializeAppShareActions()
    assert.equal(configured.at(-1).notificationButtons.labels.playlist, 'Watch Later')
    // The switch settles the old profile's writes before it clears its playlists.
    store.getters.getActiveDataScope = 'new-profile'
    update()
    assert.equal(configured.at(-1).scope, 'new-profile')
    assert.equal(configured.at(-1).notificationButtons, undefined)
    dataScope = 'new-profile'
    store.getters.getPlaylistsReady = false
    update()
    assert.equal(configured.at(-1).notificationButtons, undefined)
    playlistName = 'Later'
    store.getters.getPlaylistsReady = true
    update()
    assert.equal(configured.at(-1).notificationButtons.labels.playlist, 'Later')
    stop()
  } finally {
    store.getters.getPlaylistsReady = true
    if (IS_CAPACITOR === undefined) delete process.env.IS_CAPACITOR
    else process.env.IS_CAPACITOR = IS_CAPACITOR
  }
})
