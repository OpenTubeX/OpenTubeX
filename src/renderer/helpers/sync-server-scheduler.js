// @ts-check
import { holdAndroidBackgroundWork, setPeriodicBackgroundTask } from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility.js'
import { AUTO_SYNC_INTERVAL_MS, isRecentSync, isSyncReasonEnabled } from './sync-server-scheduling'

const EVENT_SYNC_DEBOUNCE_MS = 1500
/** @type {Record<string, { delay: number, maxWait: number }>} */
const EVENT_SYNC_DELAYS = {
  sessions: { delay: 10000, maxWait: 30000 },
  history: { delay: 30000, maxWait: 60000 },
  // Playback records watch time every few seconds, and each upload replaces the
  // whole collection. Sync soon after playback stops, but only every few
  // minutes while it continues.
  watchStats: { delay: 30000, maxWait: 10 * 60 * 1000 },
  // Progress saved every few seconds during playback, likewise
  playbackHistory: { delay: 30000, maxWait: 10 * 60 * 1000 },
}

/**
 * @typedef {object} SyncRequestOptions
 * @property {boolean} [automatic] Started without a user action; stopping automatic sync cancels it.
 * @property {boolean} [background] Started without a user action, but not stopped with automatic sync.
 * @property {boolean} [remoteOnly] Only checks for remote changes, so local edits stay pending.
 * @property {boolean} [skipIfRecent] Skips the sync if the last one finished recently.
 */

/**
 * Decides when to sync with the sync server; sync-server-scheduling.js
 * decides which changes need one. Runs one sync at a time, queues a full
 * sync behind a remote-only check, waits for a pause in local edits per
 * collection, checks periodically while automatic sync is on, syncs pending
 * edits right away when the Android app may be leaving, and replays
 * edits that came due while iOS had the app hidden.
 * @param {object} options
 * @param {() => any} options.getSettings The current settings
 * @param {() => { syncServerStatus: string, syncServerLiveRemindersPending: boolean, syncServerDeletionMarksPending: boolean }} options.getSyncState
 * @param {(options: SyncRequestOptions & Record<string, unknown>) => Promise<unknown>} options.runSync Syncs once.
 *   Its `account` option names the server URL and token the sync was requested for.
 * @param {(options: SyncRequestOptions) => Promise<unknown>} options.requestSync
 *   Starts a scheduled sync. The store passes it through its actions, which stay the
 *   only entry points, and back to {@link sync}.
 * @param {(restart: boolean) => unknown} options.requestAutoSync Starts or restarts
 *   automatic sync the same way, through {@link start} or {@link restart}
 * @param {<T>(callback: () => T | Promise<T>) => Promise<T>} options.withSyncLock Excludes syncs in other windows
 * @param {() => boolean} options.isOffline
 * @param {() => boolean} [options.isPaused] Whether syncs that start on their own wait, which
 *   they also do while offline
 * @param {() => unknown} [options.getDataScope] The data the store shows, which a sync that waited
 *   for another one must still sync
 * @param {() => Promise<boolean>} options.isLiveConnected Whether a live connection reports remote changes
 * @param {() => unknown} options.startLive
 * @param {() => unknown} options.stopLive
 * @param {(callback: () => void) => void} [options.afterIdle] Runs the callback once timed
 *   syncs may start, which the store delays until page gestures end, as merged data changes the pages
 */
export function createSyncScheduler({
  getSettings,
  getSyncState,
  runSync,
  requestSync,
  requestAutoSync,
  withSyncLock,
  isOffline,
  isPaused = isOffline,
  getDataScope = () => null,
  isLiveConnected,
  startLive,
  stopLive,
  afterIdle = callback => callback(),
}) {
  /**
   * @typedef {object} ActiveSync
   * @property {Promise<unknown>} promise
   * @property {boolean} remoteOnly
   * @property {boolean} startedOnItsOwn
   * @property {boolean} interrupted a pause cancelled it, so it returns no result
   * @property {string} account the server URL and token it syncs with
   */
  /** @type {ActiveSync | null} */
  let activeSync = null
  /** @type {ReturnType<typeof setTimeout> | null} */
  let autoSyncTimer = null
  let autoSyncController = new AbortController()
  /**
   * @typedef {object} PendingEventSync
   * @property {number} firstChangeAt
   * @property {ReturnType<typeof setTimeout> | null} timer
   * @property {() => void} releaseHold
   * @property {() => Promise<void>} run Syncs the pending edits without waiting for the timer
   */
  /** @type {Map<string, PendingEventSync>} */
  const eventSyncTimers = new Map()
  // Event syncs that came due while the iOS app was hidden; replayed on resume.
  /** @type {Set<string>} */
  const hiddenEventSyncReasons = new Set()

  function clearEventSyncTimers() {
    for (const pending of eventSyncTimers.values()) {
      clearTimeout(pending.timer ?? undefined)
      pending.releaseHold()
    }
    eventSyncTimers.clear()
  }

  const isAutoSyncEnabled = settings =>
    settings.syncServerEnabled && settings.syncServerAutoSync && settings.syncServerToken

  /** @param {SyncRequestOptions} options */
  const startsOnItsOwn = options => options.automatic === true || options.background === true
  /** @param {SyncRequestOptions} options */
  const cannotSync = options => startsOnItsOwn(options) ? isPaused() : isOffline()
  const accountOf = settings => `${settings.syncServerUrl}\n${settings.syncServerToken}`

  /**
   * @param {SyncRequestOptions & Record<string, unknown>} [options]
   * @returns {Promise<unknown>}
   */
  function sync(options = {}) {
    const autoSyncSignal = autoSyncController.signal
    if (!getSettings().syncServerEnabled) {
      return Promise.reject(new Error('Enable sync first'))
    }
    if (!getSettings().syncServerToken) {
      return Promise.reject(new Error('Connect to a sync server first'))
    }
    if (cannotSync(options) || (options.automatic && autoSyncSignal.aborted)) return Promise.resolve(null)
    const account = accountOf(getSettings())
    const dataScope = getDataScope()
    /**
     * Syncs once the running sync settled, for the account and data this request was for
     * @param {ActiveSync} active
     */
    const syncAfter = active => {
      // The running check releases its hold before the queued sync takes one.
      const releaseHold = holdAndroidBackgroundWork()
      return active.promise.catch(() => {}).then(() => {
        if (options.automatic && autoSyncSignal.aborted) return null
        if (accountOf(getSettings()) !== account || getDataScope() !== dataScope) return null
        return sync(options)
      }).finally(releaseHold)
    }
    const active = activeSync
    // A sync for another account returns nothing for this one.
    if (active && active.account !== account) return syncAfter(active)
    if (active) {
      // A remote-only check may skip all merges, so it cannot consume local work.
      if (active.remoteOnly && !options.remoteOnly) return syncAfter(active)
      if (active.startedOnItsOwn && !startsOnItsOwn(options)) {
        // A sync the user starts runs, while a paused one that started on its
        // own skips. One it joined runs again if a pause interrupts it.
        if (isPaused() || active.interrupted) return syncAfter(active)
        return active.promise.then(
          result => active.interrupted ? syncAfter(active) : result,
          error => active.interrupted ? syncAfter(active) : Promise.reject(error)
        )
      }
      return active.promise
    }
    let syncStarted = false
    const releaseHold = holdAndroidBackgroundWork()
    /** @type {ActiveSync} */
    const started = { promise: Promise.resolve(null), remoteOnly: options.remoteOnly === true, startedOnItsOwn: startsOnItsOwn(options), interrupted: false, account }
    started.promise = withSyncLock(() => {
      if (!getSettings().syncServerEnabled || cannotSync(options) ||
          (options.automatic && autoSyncSignal.aborted)) return null
      // Another window may have signed in to another account meanwhile.
      if (accountOf(getSettings()) !== account) return null
      if (options.skipIfRecent &&
          isRecentSync(getSettings().syncServerLastSyncAt)) {
        return null
      }
      syncStarted = !options.remoteOnly
      if (syncStarted) {
        // A full sync includes every collection, consuming all pending edits.
        clearEventSyncTimers()
      }
      return runSync({ ...options, account })
    }).finally(() => {
      if (activeSync === started) activeSync = null
      if (!autoSyncSignal.aborted) requestAutoSync(syncStarted)
      releaseHold()
    })
    activeSync = started
    return started.promise
  }

  /** Records that a pause cancelled the running sync, if it started on its own. */
  function interrupt() {
    if (activeSync?.startedOnItsOwn) activeSync.interrupted = true
  }

  /** Waits for a running sync. Resolves to whether there was one. */
  async function waitForActiveSync() {
    const pending = activeSync?.promise
    if (!pending) return false
    await pending.catch(() => {})
    return true
  }

  function start() {
    startLive()
    if (autoSyncTimer || !isAutoSyncEnabled(getSettings())) {
      return
    }

    if (autoSyncController.signal.aborted) autoSyncController = new AbortController()
    if (!isSyncReasonEnabled(getSettings(), 'automatic')) return
    setPeriodicBackgroundTask('sync', true)
    const { signal } = autoSyncController
    autoSyncTimer = setTimeout(async () => {
      autoSyncTimer = null
      try {
        const connected = await isLiveConnected()
        const settings = getSettings()
        if (signal.aborted || !isAutoSyncEnabled(settings) || isPaused()) return
        // A hidden mobile app has stopped its live connection on purpose; the
        // visibility handler syncs once it is shown again instead of polling
        // in the background.
        if (process.env.IS_CAPACITOR && isAppHidden()) return
        // Live notifications replace periodic downloads, but failed uploads,
        // unshared deletions and reminders awaiting permission still need a retry.
        const syncState = getSyncState()
        const retryPending = syncState.syncServerStatus === 'error' ||
          syncState.syncServerDeletionMarksPending ||
          (syncState.syncServerLiveRemindersPending &&
            isSyncReasonEnabled(settings, 'liveReminders'))
        if (!connected || retryPending) {
          await new Promise(resolve => afterIdle(() => resolve(undefined)))
          if (signal.aborted) return
          await requestSync({ skipIfRecent: !retryPending, automatic: true })
        }
      } catch (error) {
        console.error('Sync server automatic sync failed', error)
      } finally {
        if (!signal.aborted) requestAutoSync(false)
      }
    }, AUTO_SYNC_INTERVAL_MS)
  }

  function restart() {
    clearTimeout(autoSyncTimer ?? undefined)
    autoSyncTimer = null
    start()
  }

  function stop() {
    autoSyncController.abort()
    stopLive()
    setPeriodicBackgroundTask('sync', false)
    clearTimeout(autoSyncTimer ?? undefined)
    clearEventSyncTimers()
    hiddenEventSyncReasons.clear()
    autoSyncTimer = null
  }

  /** @param {string} reason the collection that changed, or `automatic` */
  function schedule(reason = 'data') {
    const settings = getSettings()
    if (autoSyncController.signal.aborted || isPaused() ||
        !isAutoSyncEnabled(settings) ||
        !isSyncReasonEnabled(settings, reason)) {
      return
    }
    const previous = eventSyncTimers.get(reason)
    const firstChangeAt = previous?.firstChangeAt ?? Date.now()
    const { delay, maxWait } = EVENT_SYNC_DELAYS[reason] ?? { delay: EVENT_SYNC_DEBOUNCE_MS, maxWait: Infinity }
    clearTimeout(previous?.timer ?? undefined)
    /** @type {PendingEventSync} */
    const pending = {
      firstChangeAt,
      timer: null,
      // Keep a hidden Android app running until the pending edits are synced.
      releaseHold: previous?.releaseHold ?? holdAndroidBackgroundWork(),
      run: async () => {
        // Edits made during a sync retain their own deadline. Once due, wait for
        // that sync to finish rather than starting a second debounce period.
        for (let syncing = activeSync?.promise; syncing; syncing = activeSync?.promise) {
          await syncing.catch(() => {})
        }
        if (eventSyncTimers.get(reason) !== pending) return
        eventSyncTimers.delete(reason)
        try {
          const settings = getSettings()
          if (isPaused() ||
              !isAutoSyncEnabled(settings) ||
              !isSyncReasonEnabled(settings, reason)) return
          // iOS suspends a hidden app, which would stall the sync until it resumes.
          if (process.env.IS_IOS && isAppHidden()) {
            hiddenEventSyncReasons.add(reason)
            return
          }
          // The sync holds the app running from here on.
          requestSync({
            skipIfRecent: reason === 'automatic',
            automatic: true,
          }).catch(error => {
            console.error('Sync server event sync failed', error)
          })
        } finally {
          pending.releaseHold()
        }
      },
    }
    eventSyncTimers.set(reason, pending)
    // `flush` runs it at once, without waiting for gestures, when the app may be leaving
    pending.timer = setTimeout(() => afterIdle(pending.run), Math.max(0, Math.min(delay, firstChangeAt + maxWait - Date.now())))
  }

  /**
   * Syncs pending edits now instead of after their delay. Once the Android app
   * is swiped away, it cannot sync until it opens again.
   */
  function flush() {
    for (const pending of eventSyncTimers.values()) {
      clearTimeout(pending.timer ?? undefined)
      pending.timer = null
      pending.run()
    }
  }

  function resumeHidden() {
    const reasons = [...hiddenEventSyncReasons]
    hiddenEventSyncReasons.clear()
    for (const reason of reasons) schedule(reason)
  }

  return { sync, interrupt, waitForActiveSync, start, restart, stop, schedule, flush, resumeHidden }
}
