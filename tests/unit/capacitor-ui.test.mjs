import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = (await readFile(new URL('../../src/renderer/helpers/capacitorUi.js', import.meta.url), 'utf8'))
  .replace(/^import .*\n/gm, '')
  .replace(/^export /gm, '')

function loadUi(platform, ScreenOrientation, SettingsLauncher, globals) {
  const exports = '{ setFullscreenOrientation, setLandscapeOrientation, isRequestedTurnPending, openNotificationSettings }'
  return vm.runInNewContext(`${source}\n(${exports})`, {
    Capacitor: { isNativePlatform: () => platform !== 'web' },
    OrientationType: { LANDSCAPE: 'landscape' },
    ScreenOrientation,
    SettingsLauncher,
    navigator: { userAgent: '' },
    performance,
    ...globals,
  })
}

test('android locks landscape playback and releases orientation for other player states', async () => {
  const calls = []
  const ui = loadUi('android', {
    lock: async ({ type }) => calls.push(type),
    unlock: async () => calls.push('unlock'),
  })
  const landscape = { videoWidth: 1920, videoHeight: 1080 }
  await ui.setFullscreenOrientation(true, landscape)
  await ui.setFullscreenOrientation(false, landscape)
  await ui.setFullscreenOrientation(true, landscape, false)
  await ui.setFullscreenOrientation(true, { videoWidth: 1080, videoHeight: 1920 })
  await ui.setFullscreenOrientation(true, { videoWidth: 1080, videoHeight: 1080 })
  await ui.setFullscreenOrientation(true, null)
  assert.deepEqual(calls, ['landscape', 'unlock', 'unlock', 'unlock', 'unlock'])
})

test('android retains the fullscreen orientation while replacement dimensions are unknown', async () => {
  const calls = []
  const ui = loadUi('android', {
    lock: async ({ type }) => calls.push(type),
    unlock: async () => calls.push('unlock'),
  })
  await ui.setFullscreenOrientation(true, { videoWidth: 1920, videoHeight: 1080 })
  await ui.setFullscreenOrientation(true, { videoWidth: 0, videoHeight: 0 })
  assert.deepEqual(calls, ['landscape'])
  await ui.setFullscreenOrientation(true, { videoWidth: 1280, videoHeight: 720 })
  await ui.setFullscreenOrientation(false, null)
  assert.deepEqual(calls, ['landscape', 'landscape', 'unlock'])
})

test('android falls back to app settings when notification settings are unavailable', async () => {
  const calls = []
  const ui = loadUi('android', {}, {
    openNotificationSettings: async () => {
      calls.push('notifications')
      throw new Error('Notification settings unavailable')
    },
    openAppSettings: async () => calls.push('app'),
  })
  await ui.openNotificationSettings()
  assert.deepEqual(calls, ['notifications', 'app'])
})

test('fullscreen uses the known aspect ratio before video dimensions arrive', async () => {
  const calls = []
  const ui = loadUi('android', {
    lock: async ({ type }) => calls.push(type), unlock: async () => calls.push('unlock'),
  })
  const loadingVideo = { videoWidth: 0, videoHeight: 0 }

  await ui.setFullscreenOrientation(true, loadingVideo, true, 16 / 9)
  await ui.setFullscreenOrientation(true, loadingVideo, true, 9 / 16)
  await ui.setFullscreenOrientation(false, loadingVideo, true, 16 / 9)
  // The video's own dimensions beat the metadata
  await ui.setFullscreenOrientation(true, { videoWidth: 1080, videoHeight: 1920 }, true, 16 / 9)

  assert.deepEqual(calls, ['landscape', 'unlock', 'unlock', 'unlock'])
})

test('a turn that fullscreen requested is told apart from the user turning the device', async () => {
  let now = 0
  const orientation = { type: 'portrait-primary' }
  const load = userAgent => loadUi('ios', { lock: async () => {}, unlock: async () => {} }, undefined, {
    navigator: { userAgent },
    performance: { now: () => now },
    screen: { orientation },
  })

  // Leaving before the screen has turned to landscape: that turn still arrives.
  const phone = load('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)')
  await phone.setLandscapeOrientation(true)
  now += 300
  await phone.setLandscapeOrientation(false)
  now += 900
  assert.equal(phone.isRequestedTurnPending(), true)
  now += 1000
  assert.equal(phone.isRequestedTurnPending(), false, 'Later turns come from the user')

  // Only the user turns an iPad, also while a lock that it ignores is set or freed.
  const tablet = load('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
  await tablet.setLandscapeOrientation(true)
  assert.equal(tablet.isRequestedTurnPending(), false)
  orientation.type = 'landscape-primary'
  await tablet.setLandscapeOrientation(false)
  assert.equal(tablet.isRequestedTurnPending(), false)
})
