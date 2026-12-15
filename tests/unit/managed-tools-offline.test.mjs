import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'
import { classifyRequestFailure } from '../../src/renderer/helpers/api/requestDiagnostics.js'
import { createNetworkRecovery } from '../../src/renderer/helpers/networkRecovery.js'
import { managedToolErrorMessage } from '../../src/renderer/helpers/managedToolErrors.js'
import { MINIMUM_RECOMMENDED_YT_DLP_VERSION, MINIMUM_SIGNED_IN_YT_DLP_VERSION, isOutdatedYtDlpVersion, minimumRecommendedYtDlpVersion } from '../../src/ytDlpVersion.js'

const source = await readFile(new URL('../../src/renderer/composables/useManagedExternalSoftware.js', import.meta.url), 'utf8')
const initializeSource = source.slice(source.indexOf('  async function initializeManagedExternalSoftware('), source.indexOf('  /**\n   * Checks installed managed tools'))
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve() }

function setup(t, online, checkInternet) {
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
  const context = vm.createContext({
    isElectron: false,
    isCapacitor: true,
    supportsYtDlp: true,
    initializeNetworkRecovery: () => recovery,
    classifyRequestFailure,
    managedToolErrorMessage,
    isOutdatedYtDlpVersion,
    minimumRecommendedYtDlpVersion,
    hasConfiguredRestrictedPlaybackAuthentication: () => signedIn.value,
    notifyAboutManagedExternalSoftwareUpdates: async skipped => offeredUpdates.push(skipped),
    AbortController,
    getConnectionState: () => recovery.state,
    navigator: { get onLine() { return online } },
    store: { getters: { getExternalSoftwareUpdateMode: 'automatic', getYtDlpSource: 'managed', getYtDlpFfmpegSource: 'managed' } },
    ytDlp: {
      ytDlpGetInfo: async () => ({ ytDlp: { available: false }, ffmpeg: { available: true }, ffprobe: { available: true } }),
      addYtDlpBinaryDownloadProgressListener: () => () => {},
      ytDlpDownloadBinary: async () => { calls.push('download'); return online ? { version: '1', updated: true } : { error: 'Unable to resolve host "api.github.com"' } },
    },
    showProgressStartToast: { value: true },
    t: key => key,
    showToast: toast => toasts.push(toast),
    recordNotification: notification => recorded.push(notification),
    removeOverNotifications: async isOver => { removals.push(isOver) },
    MANAGED_TOOL_UPDATES_KEY: 'managedToolUpdatedAt',
    localStorage: { items: new Map(), getItem(key) { return this.items.get(key) ?? null }, setItem(key, value) { this.items.set(key, value) }, removeItem(key) { this.items.delete(key) } },
    getSettingsNotificationTarget: section => ({ path: '/settings', query: { section } }),
    startProgressBarOperation: () => ({ update() {}, finish() {} }),
  })
  context.loadYtDlp = async () => ({ ytDlp: context.ytDlp })
  vm.runInContext(initializeSource, context)
  return { calls, toasts, recorded, removals, signedIn, offeredUpdates, context, connect(value) { online = value; events.dispatchEvent(new Event(value ? 'online' : 'offline')) } }
}

test('iOS startup skips unsupported managed tools without network probes or toasts', async t => {
  const app = setup(t, true, async () => { assert.fail('Unexpected connectivity probe') })
  app.context.supportsYtDlp = false
  app.context.ytDlp.ytDlpGetInfo = async () => { assert.fail('Unexpected managed tool access') }
  await app.context.initializeManagedExternalSoftware()
  assert.deepEqual(app.calls, [])
  assert.deepEqual(app.toasts, [])
})

test('Android startup defers missing managed tools without progress or error toasts while offline, then resumes', async t => {
  const app = setup(t, false)
  const pending = app.context.initializeManagedExternalSoftware()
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
  const app = setup(t, true)
  let attempts = 0
  app.context.ytDlp.ytDlpDownloadBinary = async () => {
    attempts++
    if (attempts === 1) {
      app.connect(false)
      return { error: 'Unable to resolve host "api.github.com"' }
    }
    return { version: '1', updated: true }
  }
  const pending = app.context.initializeManagedExternalSoftware()
  await flush()
  assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
  app.connect(true)
  await pending
  assert.equal(attempts, 2)
})

test('managed tool failures while connected remain visible', async t => {
  const app = setup(t, true)
  app.context.ytDlp.ytDlpDownloadBinary = async () => ({ error: 'Invalid archive' })
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.toasts.some(toast => toast.message.includes('Error')), true)
  // The bell keeps the failure after the toast is gone,
  assert.deepEqual(app.recorded.map(notification => notification.kind), ['tool-update-failed'])
  const entry = { ...app.recorded[0], id: '1', createdAt: 1, read: false }
  assert.equal(app.removals.at(-1)(entry), false)
  // until later updates installed each tool that failed, also separately and
  // across restarts, which keep only what is in storage.
  const bothFailed = { ...entry, query: { ...entry.query, tools: 'yt-dlp,ffmpeg' } }
  app.context.ytDlp.ytDlpDownloadBinary = async () => ({ version: '1', updated: true })
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.removals.at(-1)(entry), true)
  assert.equal(app.removals.at(-1)(bothFailed), false)
  app.context.store.getters.getExternalSoftwareUpdateMode = 'ask'
  app.context.notifyAboutManagedExternalSoftwareUpdates = async () => {}
  app.context.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { available: true }, ffmpeg: { available: false }, ffprobe: { available: true } })
  app.context.ytDlp.ytDlpDownloadBinary = async binary => {
    assert.equal(binary, 'ffmpeg')
    return { version: '1', updated: true }
  }
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.removals.at(-1)(bothFailed), true)
})

for (const stage of ['info', 'download']) {
  test(`disconnecting during ${stage} also handles native promise rejection quietly`, async t => {
    const app = setup(t, true)
    if (stage === 'info') {
      const getInfo = app.context.ytDlp.ytDlpGetInfo
      app.context.ytDlp.ytDlpGetInfo = async () => {
        app.connect(false)
        return getInfo()
      }
    } else {
      let attempts = 0
      app.context.ytDlp.ytDlpDownloadBinary = async () => {
        if (++attempts === 1) {
          app.connect(false)
          throw new Error('Unable to resolve host')
        }
        return { version: '1', updated: true }
      }
    }
    const pending = app.context.initializeManagedExternalSoftware()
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
  const app = setup(t, true, async () => reachable)
  const pending = app.context.initializeManagedExternalSoftware()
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
  const app = setup(t, true, async () => reachable)
  let attempts = 0
  app.context.ytDlp.ytDlpDownloadBinary = async () => {
    if (++attempts === 1) {
      reachable = false
      return { error: 'Unable to resolve host' }
    }
    return { version: '1', updated: true }
  }
  const pending = app.context.initializeManagedExternalSoftware()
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
    const app = setup(t, true, async () => true)
    let attempts = 0
    app.context.ytDlp.ytDlpDownloadBinary = async () => {
      if (++attempts === 1) {
        if (failure.code) throw Object.assign(new Error(failure.message), { code: failure.code })
        return failure
      }
      return { version: '1', updated: true }
    }
    const pending = app.context.initializeManagedExternalSoftware()
    await flush()
    assert.equal(app.toasts.some(toast => toast.message.includes('Error')), false)
    t.mock.timers.tick(5000)
    await pending
    assert.equal(attempts, 2)
  })
}

test('an outdated system yt-dlp is reported once per version and minimum until a current one replaces it', async t => {
  const app = setup(t, true)
  app.context.isCapacitor = false
  Object.assign(app.context.store.getters, { getYtDlpSource: 'system', getYtDlpFfmpegSource: 'system' })
  let version = '2026.08.10'
  let source = 'system'
  app.context.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { source, available: true, version }, ffmpeg: { available: true }, ffprobe: { available: true } })

  await app.context.initializeManagedExternalSoftware()
  await app.context.initializeManagedExternalSoftware()
  assert.deepEqual(app.recorded.map(notification => notification.kind), ['tool-outdated'])
  assert.deepEqual(app.toasts.map(toast => toast.message), ['Settings.External Software Settings.Outdated System yt-dlp Template'])

  // The same version from the other source gets that source's advice, and its entry replaces the earlier one
  source = 'managed'
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.toasts[1].message, 'Settings.External Software Settings.Outdated Managed yt-dlp Template')
  assert.equal(app.recorded.length, 2)
  assert.equal(app.removals.length, 2)
  assert.equal(app.removals[1]({ kind: 'tool-outdated' }), true)
  source = 'system'

  version = MINIMUM_RECOMMENDED_YT_DLP_VERSION
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.removals.length, 3)
  assert.equal(app.removals[2]({ kind: 'tool-outdated' }), true)

  // Signed-in playback needs a newer yt-dlp
  app.signedIn.value = true
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.toasts.length, 3)

  version = MINIMUM_SIGNED_IN_YT_DLP_VERSION
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.removals.length, 5)
  assert.equal(app.calls.length, 0)
})

test('an outdated managed yt-dlp is reported even when the ask prompt cannot check for updates, and its toast closes once current', async t => {
  const app = setup(t, true)
  app.context.isCapacitor = false
  Object.assign(app.context.store.getters, { getExternalSoftwareUpdateMode: 'ask', getYtDlpFfmpegSource: 'system' })
  let version = '2026.06.09'
  app.context.ytDlp.ytDlpGetInfo = async () => ({ ytDlp: { source: 'managed', available: true, version }, ffmpeg: { available: true }, ffprobe: { available: true } })

  await app.context.initializeManagedExternalSoftware()
  assert.deepEqual(app.recorded.map(notification => notification.kind), ['tool-outdated'])
  // The warning offers the update, so the generic prompt leaves yt-dlp out
  assert.deepEqual(app.offeredUpdates.map(skipped => [...skipped]), [['yt-dlp']])

  version = MINIMUM_SIGNED_IN_YT_DLP_VERSION
  await app.context.initializeManagedExternalSoftware()
  assert.equal(app.toasts[0].abortSignal.aborted, true)
  assert.deepEqual([...app.offeredUpdates[1]], [])
})
