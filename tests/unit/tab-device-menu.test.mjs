import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { loadWatch } from '../helpers/watch.mjs'

async function setup({ enabled = true, live = true, devices = [{ id: 'laptop', name: 'Laptop', platform: 'linux' }], error = null, errorVideoId = null, timestamps = {}, history = {}, progressSaving = 'auto', routeQueries = {}, downloads = {} } = {}) {
  const calls = []
  const toasts = []
  const { getTabDeviceMenuItem } = await loadModule('src/renderer/helpers/tab-device-menu.js', {
    store: {
      getters: { getSyncServerEnabled: enabled, getSyncServerLiveSupported: live, getSyncServerDevices: devices, getWatchTimestamp: id => timestamps[id] ?? null, getRememberHistory: true, getWatchedProgressSavingMode: progressSaving, getHistoryCacheById: history, getTabById: id => routeQueries[id] ? { route: { query: routeQueries[id] } } : null, getYtDlpDownloads: downloads },
      async dispatch(action, request) {
        if (action === 'ensureHistoryEntries') return true
        calls.push({ action, ...request })
        if (error && (!errorVideoId || request.videoId === errorVideoId)) throw new Error(error)
      },
    },
    getSyncServerDeviceIcon: platform => ['fas', platform === 'android' ? 'smartphone' : 'display'],
    showToast: toast => toasts.push(toast),
  })
  return { menu: tabs => getTabDeviceMenuItem(tabs, key => key), calls, toasts }
}

const video = { route: { fullPath: '/watch/jNQXAC9IVRw?timestamp=12' }, title: 'Video', contentTitle: 'Video title' }

test('device menu requires live sync', async () => {
  assert.equal((await setup({ live: false })).menu([video]), null)
})

test('device menu sends every selected video with its title to the chosen device', async () => {
  const { menu, calls, toasts } = await setup()
  const item = menu([video, { route: { fullPath: '/watch/aqz-KE-bpKQ' }, title: 'Second video' }])
  assert.equal(item.enabled, true)
  assert.equal(item.submenu[0].label, 'Laptop')
  assert.deepEqual(item.submenu[0].icon, ['fas', 'display'])
  await item.submenu[0].run()
  assert.deepEqual(calls, [
    { action: 'sendSyncServerVideo', recipient: 'laptop', videoId: 'jNQXAC9IVRw', title: 'Video title', position: 12 },
    { action: 'sendSyncServerVideo', recipient: 'laptop', videoId: 'aqz-KE-bpKQ', title: 'Second video', position: 0 },
  ])
  assert.equal(toasts.length, 1)
  assert.ok(toasts[0].message.startsWith('Settings.Sync Settings.Video Sent'))
})

test('a partial bulk send reports which videos succeeded and failed and continues', async () => {
  const { menu, calls, toasts } = await setup({ error: 'Device unavailable', errorVideoId: 'aqz-KE-bpKQ' })
  const videos = [
    video,
    { route: { fullPath: '/watch/aqz-KE-bpKQ' }, title: 'Second video' },
    { route: { fullPath: '/watch/dQw4w9WgXcQ' }, title: 'Third video' },
  ]
  await menu(videos).submenu[0].run()
  assert.equal(calls.length, 3)
  assert.equal(toasts.length, 2)
  assert.equal(toasts[0].message, 'Second video: Device unavailable')
  assert.ok(toasts[1].message.includes('(2/3)'))
  assert.ok(toasts[1].message.includes('Video title'))
  assert.ok(toasts[1].message.includes('Third video'))
  assert.ok(!toasts[1].message.includes('Second video'))
})

test('device handoff reads each tab playback position when sending, independently of synced history', async () => {
  const timestamps = { first: 30, second: 0 }
  const { menu, calls } = await setup({ timestamps })
  const item = menu([{ ...video, id: 'first' }, { ...video, id: 'second' }])
  timestamps.first = 125.75
  await item.submenu[0].run()
  assert.deepEqual(calls.map(call => call.position), [125.75, 0])
})

test('a downloaded section is sent at its position in the whole video', async () => {
  const { menu, calls } = await setup({
    timestamps: { section: 1.5, whole: 1.5 },
    routeQueries: { section: { downloadId: '7' }, whole: {} },
    downloads: { 7: { retryPayload: { startTime: '10:00' } } },
  })
  await menu([{ ...video, id: 'section' }, { ...video, id: 'whole' }]).submenu[0].run()
  assert.deepEqual(calls.map(call => call.position), [601.5, 1.5])
})

test('videos without a playing tab continue where the history left them', async () => {
  const history = {
    jNQXAC9IVRw: { watchProgress: 125.75, lengthSeconds: 300 },
    'aqz-KE-bpKQ': { watchProgress: 299, lengthSeconds: 300 },
  }
  const tabs = ['jNQXAC9IVRw', 'aqz-KE-bpKQ', 'dQw4w9WgXcQ'].map(id => ({ id, route: { fullPath: `/watch/${id}` } }))
  const saved = await setup({ history })
  await saved.menu(tabs).submenu[0].run()
  assert.deepEqual(saved.calls.map(call => call.position), [125.75, 0, 0])
  const unsaved = await setup({ history, progressSaving: 'never' })
  await unsaved.menu(tabs).submenu[0].run()
  assert.deepEqual(unsaved.calls.map(call => call.position), [0, 0, 0])
})

test('media from other sites is sent by its address, and other pages are not', async () => {
  const url = 'https://media.example/videos/1?quality=high'
  const { menu, calls } = await setup({ timestamps: { media: 40 } })
  const media = { id: 'media', title: 'Media', route: { fullPath: `/external-media?${new URLSearchParams({ url })}` } }
  await menu([media]).submenu[0].run()
  assert.deepEqual(calls, [{ action: 'sendSyncServerVideo', recipient: 'laptop', videoId: url, title: 'Media', position: 40 }])
  assert.equal(menu([media, { route: { fullPath: '/history' } }]), null)
  assert.equal(menu([{ route: { fullPath: '/external-media?url=file%3A%2F%2F%2Fetc%2Fpasswd' } }]), null)
})

test('devices that cannot open tabs are not offered', async () => {
  const devices = ['web', 'tvos', 'android'].map(platform => ({ id: platform, name: platform, platform }))
  assert.deepEqual((await setup({ devices })).menu([video]).submenu.map(item => item.label), ['android'])
})

for (const sameVideo of [false, true]) {
  test(`sending during ${sameVideo ? 'a reload keeps its position' : 'same-tab navigation drops the previous video position'}`, async () => {
    const { methods: { reloadView: reload } } = await loadWatch()
    const timestamps = { first: 125 }
    const { menu, calls } = await setup({ timestamps })
    const nextId = sameVideo ? 'jNQXAC9IVRw' : 'aqz-KE-bpKQ'
    const { promise: routeChange, resolve: release } = Promise.withResolvers()
    const watch = {
      tabId: 'first',
      videoId: 'jNQXAC9IVRw',
      videoLoadGeneration: 0,
      tabRoute: { params: { id: nextId } },
      saveShortsPlaybackPosition() {},
      startPlaybackStartGate() {},
      prefetchLocalVideoInfo: () => null,
      handleRouteChange: () => routeChange,
      isCurrentVideoLoad: () => false,
      isPlaybackPresented: () => true,
      $store: {
        commit(action, { tabId, value }) {
          assert.equal(action, 'setCurrentWatchTimestamp')
          timestamps[tabId] = value
        }
      },
    }
    const loading = reload.call(watch)
    try {
      await menu([{ id: 'first', route: { fullPath: `/watch/${nextId}` } }]).submenu[0].run()
      assert.equal(calls[0].position, sameVideo ? 125 : 0)
    } finally {
      release()
      await loading
    }
  })
}

test('late time updates from the outgoing video cannot restore its handoff position', async () => {
  const { methods: { handleTimeUpdate: update } } = await loadWatch({ getShortsCompletionState: () => ({}) })
  const timestamps = {}
  const { menu, calls } = await setup({ timestamps })
  const watch = {
    tabId: 'first',
    videoId: 'jNQXAC9IVRw',
    tabRoute: { params: { id: 'aqz-KE-bpKQ' } },
    currentTime: 125,
    rememberHistory: false,
    updateCurrentTime() {},
    updateCurrentChapter() {},
    $store: { commit(_action, { tabId, value }) { timestamps[tabId] = value } },
  }
  update.call(watch, 126)
  await menu([{ id: 'first', route: { fullPath: '/watch/aqz-KE-bpKQ' } }]).submenu[0].run()
  assert.equal(calls[0].position, 0)
})
