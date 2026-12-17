import assert from 'node:assert/strict'
import test from 'node:test'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

const calls = []
let loadThemes = async () => []
let checkReplies = async () => calls.push('replies')
/** @type {{ action: string, text: string, scope?: string | null }[]} */
let sharedActions = []
/** @type {(() => Promise<unknown>) | null} */
let notificationSync = null
// Notifications wait for this sync, so it must not skip a recent one.
const SYNC = 'initializeSyncServer {"skipIfRecent":false}'

const [{ runAndroidBackgroundTasks }] = await importWithStubs([sourceUrl('src/renderer/startup/androidBackgroundTasks.js')], {
  [sourceUrl('src/renderer/i18n/index.js')]: { default: { global: { t: key => key } } },
  [sourceUrl('src/datastores/index.js')]: { waitForDatastores: async () => calls.push('datastores') },
  [sourceUrl('src/renderer/helpers/androidBackgroundSync.js')]: {
    finishAndroidBackgroundTasks: async () => calls.push('finish'),
    markAndroidNotificationsSynced: () => calls.push('synced for notifications'),
    setAndroidNotificationSync: sync => { notificationSync = sync },
    setPeriodicBackgroundTask: (task, enabled) => calls.push(`periodic ${task} ${enabled}`),
    syncsOnlyBeforeAndroidNotifications: false,
  },
  [sourceUrl('src/renderer/helpers/commentReplyNotifications.js')]: { checkCommentRepliesInBackground: () => checkReplies() },
  [sourceUrl('src/renderer/helpers/twitchLiveNotifications.js')]: { checkTwitchLiveInBackground: async () => calls.push('twitch') },
  [sourceUrl('src/renderer/helpers/androidStorage.js')]: { handleRestoredAndroidAppData: async () => calls.push('restore check') },
  [sourceUrl('src/renderer/helpers/androidNotificationSuppressions.js')]: {
    suppressWatchedAndroidNotifications: async () => calls.push('suppress watched'),
  },
  [sourceUrl('src/renderer/helpers/customTheme.js')]: { loadCustomThemes: () => loadThemes() },
  [sourceUrl('src/datastores/handlers/index.js')]: { setDataScope: scope => calls.push(`scope ${scope}`) },
  [sourceUrl('src/renderer/helpers/shareActionQueue.js')]: {
    pendingShareActions: async () => sharedActions.slice(),
    drainShareActions: async (run, accepts) => {
      for (const entry of sharedActions.filter(accepts)) {
        sharedActions.splice(sharedActions.indexOf(entry), 1)
        calls.push(`toast ${await run(entry)}`)
      }
    },
  },
  [sourceUrl('src/renderer/helpers/shareActions.js')]: {
    runShareAction: async action => {
      calls.push(`share ${action}`)
      return { ok: true, message: `${action} done` }
    },
    // A profile that no longer exists shares its actions with the shared data.
    shareActionScope: scope => scope === 'deleted-profile' ? null : scope ?? null,
  },
})

// What each loader resolves to after a successful read
const loaded = {
  grabUserSettings: { hasExistingSettings: true },
  grabAllProfiles: true,
  grabHistory: true,
}

function createStore(settings, results = loaded) {
  const store = {
    state: {
      playlists: { playlistsReady: true },
      settings: {
        syncServerEnabled: true,
        syncServerToken: 'token',
        syncServerAutoSync: true,
        syncServerSyncPlaylists: true,
        syncServerLastSyncAt: 0,
        ...settings,
      },
    },
    getters: { getActiveDataScope: 'separate-profile' },
    commit: (mutation, value) => calls.push(`${mutation} ${JSON.stringify(value)}`),
    dispatch: async (action, value) => {
      calls.push(value === undefined ? action : `${action} ${JSON.stringify(value)}`)
      // A sync that ran records when.
      if (action === 'initializeSyncServer') store.state.settings.syncServerLastSyncAt++
      return results[action]
    },
  }
  return store
}

test('the hidden renderer loads everything the sync compares before syncing', async () => {
  calls.length = 0
  loadThemes = async () => [{ id: 'saved' }]
  notificationSync = null
  await runAndroidBackgroundTasks(createStore())
  const sync = calls.indexOf(SYNC)
  assert.notEqual(sync, -1)
  // A collection that isn't loaded looks deleted to the sync, which would
  // upload the deletion to every device.
  for (const step of [
    'grabUserSettings',
    'restore check',
    'loadAndroidProxySettings',
    'setCustomThemes [{"id":"saved"}]',
    'grabAllProfiles "Profile.All Channels"',
    'grabHistory',
    'grabAllPlaylists',
  ]) {
    const index = calls.indexOf(step)
    assert.ok(index !== -1 && index < sync, `${step} before the sync`)
  }
  // Android leaves out uploads the sync brought in as watched.
  assert.ok(calls.indexOf('suppress watched') > sync)
  assert.equal(calls.at(-1), 'finish')
})

test('the hidden renderer does not sync when it cannot load the data', async () => {
  const error = console.error
  console.error = () => {}
  try {
    // A loader that throws, and one that only reports its failure
    for (const [themes, results] of [
      [async () => { throw new Error('Unreadable themes') }, loaded],
      [async () => [], { ...loaded, grabHistory: false }],
    ]) {
      calls.length = 0
      loadThemes = themes
      await runAndroidBackgroundTasks(createStore({}, results))
      // Nor for a notification a check finds later.
      await notificationSync().catch(() => {})
      assert.equal(calls.some(call => call.startsWith('initializeSyncServer') || call.startsWith('syncSyncServerInBackground')), false)
      assert.equal(calls.at(-1), 'finish')
    }
  } finally {
    console.error = error
  }
})

test('a later notification syncs again after the first sync failed on a loaded library', async () => {
  const error = console.error
  console.error = () => {}
  try {
    calls.length = 0
    loadThemes = async () => []
    const store = createStore()
    const dispatch = store.dispatch
    store.dispatch = async (action, value) => {
      const result = await dispatch(action, value)
      if (action === 'initializeSyncServer') throw new Error('Offline')
      return result
    }
    await runAndroidBackgroundTasks(store)
    calls.length = 0
    await notificationSync()
    assert.deepEqual(calls, ['syncSyncServerInBackground true', 'suppress watched'])
  } finally {
    console.error = error
  }
})

test('the hidden renderer turns the sync task off once automatic sync is off', async () => {
  calls.length = 0
  loadThemes = async () => []
  await runAndroidBackgroundTasks(createStore({ syncServerAutoSync: false }))
  assert.ok(calls.includes('periodic sync false'))
  assert.equal(calls.some(call => call.startsWith('initializeSyncServer')), false)
  // The other tasks still run.
  assert.ok(calls.includes('replies') && calls.includes('twitch'))
  assert.equal(calls.at(-1), 'finish')
})

test('the hidden renderer reports the end only once every task ended', async () => {
  const error = console.error
  console.error = () => {}
  try {
    for (const failing of [false, true]) {
      calls.length = 0
      loadThemes = async () => []
      let release
      checkReplies = () => new Promise((resolve, reject) => {
        release = () => {
          calls.push('replies')
          if (failing) reject(new Error('Unreachable'))
          else resolve()
        }
      })
      const run = runAndroidBackgroundTasks(createStore())
      // The sync can end first; the slower check keeps the job running.
      await new Promise(resolve => setTimeout(resolve, 0))
      assert.ok(calls.includes(SYNC))
      assert.equal(calls.includes('finish'), false)
      release()
      await run
      assert.deepEqual(calls.slice(-2), ['replies', 'finish'])
    }
  } finally {
    console.error = error
    checkReplies = async () => calls.push('replies')
  }
})

test('notifications that the hidden checks find wait for its sync', async () => {
  calls.length = 0
  loadThemes = async () => []
  let finishSync
  const store = createStore()
  const dispatch = store.dispatch
  store.dispatch = async (action, value) => {
    const result = await dispatch(action, value)
    if (action === 'initializeSyncServer') await new Promise(resolve => { finishSync = resolve })
    return result
  }
  // The notification helper waits for the registered sync before showing one.
  checkReplies = async () => {
    await notificationSync()
    calls.push('reply notification')
  }
  try {
    const run = runAndroidBackgroundTasks(store)
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.ok(calls.includes(SYNC))
    assert.equal(calls.includes('reply notification'), false)
    finishSync()
    await run
    // Android leaves out what the sync brought in as read, removed or watched.
    assert.ok(calls.indexOf('reply notification') > calls.indexOf('suppress watched'))
    // Notifications found soon after rely on it, and later ones sync again.
    assert.ok(calls.includes('synced for notifications'))
    calls.length = 0
    await notificationSync()
    assert.deepEqual(calls, ['syncSyncServerInBackground true', 'suppress watched'])
  } finally {
    checkReplies = async () => calls.push('replies')
  }
})

const ended = []
const delivered = []
/** @type {(data: { id: string, beforeNotifications?: boolean }) => void} */
let wake
let appHidden = false
const plugin = {
  addListener: async (event, listener) => { if (event === 'sync') wake = listener },
  end: async ({ id }) => ended.push(id),
  deliverNotification: async ({ id }) => delivered.push(id),
}
/** @type {Promise<any> | undefined} */
let helpersImport

/** The notification helpers on Android, imported once as the module stays cached. */
function importHelpers() {
  helpersImport ??= (async () => {
    const { IS_CAPACITOR, IS_IOS, IS_ANDROID } = process.env
    process.env.IS_CAPACITOR = 'true'
    process.env.IS_ANDROID = 'true'
    delete process.env.IS_IOS
    globalThis.window ??= /** @type {any} */ ({})
    try {
      const [helpers] = await importWithStubs([sourceUrl('src/renderer/helpers/androidBackgroundSync.js')], {
        '@capacitor/core': { registerPlugin: () => plugin },
        [sourceUrl('src/renderer/helpers/appVisibility.js')]: { isAppHidden: () => appHidden },
      })
      return helpers
    } finally {
      if (IS_CAPACITOR === undefined) delete process.env.IS_CAPACITOR
      else process.env.IS_CAPACITOR = IS_CAPACITOR
      if (IS_IOS !== undefined) process.env.IS_IOS = IS_IOS
      if (IS_ANDROID === undefined) delete process.env.IS_ANDROID
      else process.env.IS_ANDROID = IS_ANDROID
    }
  })()
  return helpersImport
}

test('a hidden app stays awake until every periodic task ended', async () => {
  const helpers = await importHelpers()
  const error = console.error
  console.error = () => {}
  try {
    let release
    helpers.onPeriodicBackgroundTask(async () => { throw new Error('Offline') })
    helpers.onPeriodicBackgroundTask(() => new Promise(resolve => { release = resolve }))
    wake({ id: 'hold' })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(ended, [])
    release()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.deepEqual(ended, ['hold'])
  } finally {
    console.error = error
  }
})

test('the share menu\'s actions run in the data of the profile they were shared to, and the sync in the shared data', async () => {
  calls.length = 0
  loadThemes = async () => []
  sharedActions = [
    { id: '1', action: 'favorites', text: 'https://youtu.be/abcdefghijk', scope: 'separate-profile' },
    { id: '2', action: 'queue', text: 'https://youtu.be/abcdefghijk', scope: 'deleted-profile' },
  ]
  await runAndroidBackgroundTasks(createStore(), 'periodic')
  const favorites = calls.indexOf('share favorites')
  const queue = calls.indexOf('share queue')
  const separate = calls.indexOf('scope separate-profile')
  assert.ok(separate < favorites && calls.indexOf('grabAllPlaylists') < favorites, 'its playlists load before the action')
  assert.ok(calls.includes('toast favorites done'))
  // The other action runs in the shared data, with its playlists.
  const playlists = calls.indexOf('grabAllPlaylists', favorites)
  assert.ok(calls.indexOf('scope null', favorites) < playlists && playlists < queue)
  assert.equal(calls.slice(favorites, queue).includes('scope separate-profile'), false)
  // A separate profile's data that the sync compared with the shared data
  // would look like changes to every device.
  const reset = calls.lastIndexOf('scope null')
  assert.ok(reset > queue && reset < calls.indexOf(SYNC))
  assert.ok(calls.lastIndexOf('setAllPlaylists []') > queue)
  assert.equal(calls.at(-1), 'finish')
})

test('a renderer loaded for the share menu runs only its actions', async () => {
  calls.length = 0
  loadThemes = async () => []
  sharedActions = [{ id: '1', action: 'queue', text: 'https://youtu.be/abcdefghijk' }]
  await runAndroidBackgroundTasks(createStore(), 'share')
  assert.ok(calls.includes('share queue'))
  for (const task of [SYNC, 'replies', 'twitch']) assert.equal(calls.includes(task), false, task)
  assert.equal(calls.at(-1), 'finish')
})

test('the hidden renderer loads no profile data without shared actions', async () => {
  calls.length = 0
  loadThemes = async () => []
  sharedActions = []
  await runAndroidBackgroundTasks(createStore({ syncServerAutoSync: false }), 'periodic')
  assert.equal(calls.some(call => call.startsWith('scope ')), false)
})

test('a hidden app shows notifications once it synced what other devices dismissed', async t => {
  const helpers = await importHelpers()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const settle = () => new Promise(setImmediate)
  const notification = id => ({ feedType: 'comment-reply', id, title: 'Reply', body: '', mode: () => 'both' })
  /** @type {(synced?: boolean) => void} */
  let finishSync = () => {}
  let syncs = 0
  helpers.setAndroidNotificationSync(() => {
    syncs++
    return new Promise(resolve => { finishSync = (synced = true) => resolve(synced) })
  })
  appHidden = true
  try {
    // Checks that find news together share one sync.
    const shown = Promise.all([helpers.deliverAndroidNotification(notification('a/1')), helpers.deliverAndroidNotification(notification('b/2'))])
    await settle()
    assert.equal(syncs, 1)
    assert.deepEqual(delivered, [])
    finishSync()
    await shown
    assert.deepEqual(delivered, ['a/1', 'b/2'])

    // A sync that never ends delays notifications, but does not lose them.
    t.mock.timers.tick(60_000)
    const late = helpers.deliverAndroidNotification(notification('c/3'))
    await settle()
    assert.equal(syncs, 2)
    t.mock.timers.tick(2 * 60_000)
    await late
    assert.deepEqual(delivered, ['a/1', 'b/2', 'c/3'])
    // The next one tries again, also after a sync that was skipped, as while offline.
    const retried = helpers.deliverAndroidNotification(notification('e/5'))
    await settle()
    assert.equal(syncs, 3)
    finishSync(false)
    await retried
    const afterSkip = helpers.deliverAndroidNotification(notification('f/6'))
    await settle()
    assert.equal(syncs, 4)
    finishSync()
    await afterSkip

    // A sync that ran without the helper serves notifications found soon after.
    t.mock.timers.tick(60_000)
    helpers.markAndroidNotificationsSynced()
    t.mock.timers.tick(59_000)
    await helpers.deliverAndroidNotification(notification('d/4'))
    assert.equal(syncs, 4)

    // Android asks for the sync alone before showing what its own checks found.
    t.mock.timers.tick(60_000)
    let periodicRuns = 0
    helpers.onPeriodicBackgroundTask(async () => { periodicRuns++ })
    wake({ id: 'before notifications', beforeNotifications: true })
    await settle()
    assert.equal(syncs, 5)
    assert.equal(ended.includes('before notifications'), false)
    finishSync()
    await settle()
    assert.equal(periodicRuns, 0)
    assert.equal(ended.at(-1), 'before notifications')
  } finally {
    appHidden = false
  }
})
