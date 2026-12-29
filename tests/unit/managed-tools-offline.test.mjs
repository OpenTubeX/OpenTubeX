import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyRequestFailure } from '../../src/renderer/helpers/api/requestDiagnostics.js'
import { createNetworkRecovery } from '../../src/renderer/helpers/networkRecovery.js'
import { managedToolErrorMessage } from '../../src/renderer/helpers/managedToolErrors.js'
import { MINIMUM_RECOMMENDED_YT_DLP_VERSION, MINIMUM_SIGNED_IN_YT_DLP_VERSION, isOutdatedYtDlpVersion, minimumRecommendedYtDlpVersion } from '../../src/ytDlpVersion.js'

import { memoryStorage } from '../helpers/globals.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve() }

async function setup(t, online, { checkInternet, isCapacitor = true, supportsYtDlp = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = new EventTarget()
  const recovery = createNetworkRecovery({ eventTarget: events, isOnline: () => online, checkInternet })
  t.after(() => recovery.dispose())
  const calls = []
  const toasts = []
  const recorded = []
  const removals = []
  const signedIn = { value: false }
  const offeredUpdates = []
  const getters = { getExternalSoftwareUpdateMode: 'automatic', getYtDlpSource: 'managed', getYtDlpFfmpegSource: 'managed' }
  const ytDlp = {
    ytDlpGetInfo: async () => ({ ytDlp: { available: false }, ffmpeg: { available: true }, ffprobe: { available: true } }),
    addYtDlpBinaryDownloadProgressListener: () => () => {},
    ytDlpDownloadBinary: async () => { calls.push('download'); return online ? { version: '1', updated: true } : { error: 'Unable to resolve host "api.github.com"' } },
  }
  const saved = new Map()
  const { useManagedExternalSoftware } = await loadModule('src/renderer/composables/useManagedExternalSoftware.js', {
    process: { env: { IS_CAPACITOR: isCapacitor } },
    supportsYtDlp,
    loadYtDlp: async () => ({ ytDlp }),
    initializeNetworkRecovery: () => recovery,
    classifyRequestFailure,
    managedToolErrorMessage,
    isOutdatedYtDlpVersion,
    minimumRecommendedYtDlpVersion,
    hasConfiguredRestrictedPlaybackAuthentication: () => signedIn.value,
    notifyAboutManagedExternalSoftwareUpdates: async skipped => offeredUpdates.push(skipped),
    showToast: toast => toasts.push(toast),
    recordNotification: notification => recorded.push(notification),
    removeOverNotifications: async isOver => { removals.push(isOver) },
    localStorage: memoryStorage(saved),
    getSettingsNotificationTarget: section => ({ path: '/settings', query: { section } }),
    startProgressBarOperation: () => ({ update() {}, finish() {} }),
    onBeforeUnmount() {},
    onMounted() {},
  }, { shallow: true })
  const { initializeManagedExternalSoftware: initialize } = useManagedExternalSoftware({ store: { getters }, t: key => key, showProgressStartToast: { value: true } })
  return { calls, toasts, recorded, removals, signedIn, offeredUpdates, getters, ytDlp, initialize, connect(value) { online = value; events.dispatchEvent(new Event(value ? 'online' : 'offline')) } }
}

test('iOS startup skips unsupported managed tools without network probes or toasts', async t => {
  const app = await setup(t, true, { checkInternet: async () => { assert.fail('Unexpected connectivity probe') }, supportsYtDlp: false })
  app.ytDlp.ytDlpGetInfo = async () => { assert.fail('Unexpected managed tool access') }
  await app.initialize()
  assert.deepEqual(app.calls, [])
  assert.deepEqual(app.toasts, [])
})

test('Android startup defers missing managed tools without progress or error toasts while offline, then resumes', async t => {
  const app = await setup(t, false)
  const pending = app.initialize()
  await flush()
  assert.deepEqual(app.calls, [])
  assert.deepEqual(app.toasts, [])
  t.mock.timers.tick(3600000)
  await flush()
  assert.deepEqual(app.calls, [])
  app.connect(true)
  await pending
  assert.deepEqual(app.calls, ['download'])
  assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
})

test('going offline during a native managed tool download defers its failure and retries after reconnection', async t => {
  const app = await setup(t, true)
  let attempts = 0
  app.ytDlp.ytDlpDownloadBinary = async () => {
    attempts++
    if (attempts === 1) {
      app.connect(false)
      return { error: 'Unable to resolve host "api.github.com"' }
    }
    return { version: '1', updated: true }
  }
  const pending = app.initialize()
  await flush()
  assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
  app.connect(true)
  await pending
  assert.equal(attempts, 2)
})

test('managed tool failures while connected remain visible', async t => {
  const app = await setup(t, true)
  app.ytDlp.ytDlpDownloadBinary = async () => ({ error: 'Invalid archive' })
  await app.initialize()
  assert.equal(app.toasts.some(toast => toast.message.includes('Error')), true)
  // The bell keeps the failure after the toast is gone,
  assert.deepEqual(app.recorded.map(notification => notification.kind), ['tool-update-failed'])
  const entry = { ...app.recorded[0], id: '1', createdAt: 1, read: false }
  assert.equal(app.removals.at(-1)(entry), false)
  // until later updates installed each tool that failed, also separately and
  // across restarts, which keep only what is in storage.
  const bothFailed = { ...entry, query: { ...entry.query, tools: 'yt-dlp,ffmpeg' } }
  app.ytDlp.ytDlpDownloadBinary = async () => ({ version: '1', updated: true })
  await app.initialize()
  assert.equal(app.removals.at(-1)(entry), true)
  assert.equal(app.removals.at(-1)(bothFailed), false)
  app.getters.getExternalSoftwareUpdateMode = 'ask'
  app.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { available: true }, ffmpeg: { available: false }, ffprobe: { available: true } })
  app.ytDlp.ytDlpDownloadBinary = async binary => {
    assert.equal(binary, 'ffmpeg')
    return { version: '1', updated: true }
  }
  await app.initialize()
  assert.equal(app.removals.at(-1)(bothFailed), true)
})

for (const stage of ['info', 'download']) {
  test(`disconnecting during ${stage} also handles native promise rejection quietly`, async t => {
    const app = await setup(t, true)
    if (stage === 'info') {
      const getInfo = app.ytDlp.ytDlpGetInfo
      app.ytDlp.ytDlpGetInfo = async () => {
        app.connect(false)
        return getInfo()
      }
    } else {
      let attempts = 0
      app.ytDlp.ytDlpDownloadBinary = async () => {
        if (++attempts === 1) {
          app.connect(false)
          throw new Error('Unable to resolve host')
        }
        return { version: '1', updated: true }
      }
    }
    const pending = app.initialize()
    await flush()
    assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
    if (stage === 'info') assert.deepEqual(app.toasts, [])
    app.connect(true)
    await pending
    assert.equal(app.toasts.some(toast => toast.message.includes('Finished')), true)
  })
}

test('Android startup also defers native tool downloads when the network link is up but internet is unreachable', async t => {
  let reachable = false
  const app = await setup(t, true, { checkInternet: async () => reachable })
  const pending = app.initialize()
  await flush()
  assert.deepEqual(app.calls, [])
  assert.deepEqual(app.toasts, [])
  reachable = true
  t.mock.timers.tick(5000)
  await pending
  assert.deepEqual(app.calls, ['download'])
})

test('a native tool failure checks WAN reachability before showing an error', async t => {
  let reachable = true
  const app = await setup(t, true, { checkInternet: async () => reachable })
  let attempts = 0
  app.ytDlp.ytDlpDownloadBinary = async () => {
    if (++attempts === 1) {
      reachable = false
      return { error: 'Unable to resolve host' }
    }
    return { version: '1', updated: true }
  }
  const pending = app.initialize()
  await flush()
  assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
  assert.equal(attempts, 1)
  reachable = true
  t.mock.timers.tick(5000)
  await pending
  assert.equal(attempts, 2)
})

for (const failure of [
  { error: 'Unable to resolve host "api.github.com"' },
  { code: 'UnknownHostException', message: 'Download failed' },
]) {
  test(`managed tool transport failure retries even when GrapheneOS is reachable: ${failure.code ?? failure.error}`, async t => {
    const app = await setup(t, true, { checkInternet: async () => true })
    let attempts = 0
    app.ytDlp.ytDlpDownloadBinary = async () => {
      if (++attempts === 1) {
        if (failure.code) throw Object.assign(new Error(failure.message), { code: failure.code })
        return failure
      }
      return { version: '1', updated: true }
    }
    const pending = app.initialize()
    await flush()
    assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
    t.mock.timers.tick(5000)
    await pending
    assert.equal(attempts, 2)
  })
}

test('an outdated system yt-dlp is reported once per version and minimum until a current one replaces it', async t => {
  const app = await setup(t, true, { isCapacitor: false })
  Object.assign(app.getters, { getYtDlpSource: 'system', getYtDlpFfmpegSource: 'system' })
  let version = '2026.08.10'
  let source = 'system'
  app.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { source, available: true, version }, ffmpeg: { available: true }, ffprobe: { available: true } })

  await app.initialize()
  await app.initialize()
  assert.deepEqual(app.recorded.map(notification => notification.kind), ['tool-outdated'])
  assert.deepEqual(app.toasts.map(toast => toast.message), ['Settings.External Software Settings.Outdated System yt-dlp Template'])

  // The same version from the other source gets that source's advice, and its entry replaces the earlier one
  source = 'managed'
  await app.initialize()
  assert.equal(app.toasts[1].message, 'Settings.External Software Settings.Outdated Managed yt-dlp Template')
  assert.equal(app.recorded.length, 2)
  assert.equal(app.removals.length, 2)
  assert.equal(app.removals[1]({ kind: 'tool-outdated' }), true)
  source = 'system'

  version = MINIMUM_RECOMMENDED_YT_DLP_VERSION
  await app.initialize()
  assert.equal(app.removals.length, 3)
  assert.equal(app.removals[2]({ kind: 'tool-outdated' }), true)

  // Signed-in playback needs a newer yt-dlp
  app.signedIn.value = true
  await app.initialize()
  assert.equal(app.toasts.length, 3)

  version = MINIMUM_SIGNED_IN_YT_DLP_VERSION
  await app.initialize()
  assert.equal(app.removals.length, 5)
  assert.equal(app.calls.length, 0)
})

test('an outdated managed yt-dlp is reported even when the ask prompt cannot check for updates, and its toast closes once current', async t => {
  const app = await setup(t, true, { isCapacitor: false })
  Object.assign(app.getters, { getExternalSoftwareUpdateMode: 'ask', getYtDlpFfmpegSource: 'system' })
  let version = '2026.06.09'
  app.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { source: 'managed', available: true, version }, ffmpeg: { available: true }, ffprobe: { available: true } })

  await app.initialize()
  assert.deepEqual(app.recorded.map(notification => notification.kind), ['tool-outdated'])
  // The warning offers the update, so the generic prompt leaves yt-dlp out
  assert.deepEqual(app.offeredUpdates.map(skipped => [...skipped]), [['yt-dlp']])

  version = MINIMUM_SIGNED_IN_YT_DLP_VERSION
  await app.initialize()
  assert.equal(app.toasts[0].abortSignal.aborted, true)
  assert.deepEqual([...app.offeredUpdates[1]], [])
})

test('the outdated yt-dlp warning on Android says that app stores do not check the update it offers', async t => {
  const app = await setup(t, true)
  app.getters.getExternalSoftwareUpdateMode = 'manual'
  app.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { source: 'managed', available: true, version: '2026.06.09' }, ffmpeg: { available: true }, ffprobe: { available: true } })
  await app.initialize()
  assert.match(app.toasts[0].message, /Outdated Managed yt-dlp Template .*Managed Tools Update Source Notice$/)
})
