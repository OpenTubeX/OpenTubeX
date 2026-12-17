// @ts-check
import { computed, shallowRef, watch } from 'vue'

/**
 * The refresh state that the RSS and platform feeds share between windows.
 */

/**
 * A timestamp in the local storage, such as when a feed last refreshed, that
 * follows the changes of other windows.
 * @param {string} key
 * @param {string} description for the error when it can't be saved
 */
export function storedTimestamp(key, description) {
  /** @returns {number | null} */
  function load() {
    try {
      const timestamp = Number(localStorage.getItem(key))
      return timestamp > 0 ? timestamp : null
    } catch {
      return null
    }
  }

  const ref = shallowRef(load())
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === key) ref.value = load()
    })
  }

  return {
    ref,
    load,
    /** @param {number | null} timestamp */
    set(timestamp) {
      ref.value = timestamp
      try {
        if (timestamp === null) localStorage.removeItem(key)
        else localStorage.setItem(key, String(timestamp))
      } catch (error) {
        console.error(`Failed to save ${description}`, error)
      }
    }
  }
}

/**
 * A feed refresh that every window shows and can cancel. The refreshing window
 * holds a lock until its refresh ends, and names it to the others, which wait
 * for it, so a refresh also ends for them when its window closes or crashes.
 * @param {string} name names the lock and the channel between the windows
 */
export function createCrossWindowRefresh(name) {
  const lockPrefix = `opentubex-${name}-refresh:`
  // Not a refresh lock, as it doesn't start with the prefix
  const checkLockName = `opentubex-${name}-refresh-check`
  // Held by the windows that canceled the refreshes or whose refresh was canceled, and named after when that happened
  const cancelMarkPrefix = `opentubex-${name}-refresh-canceled:`
  const refreshingHere = shallowRef(false)
  /** When this or another window last canceled the refreshes, as far as this one knows */
  const lastCancel = shallowRef(0)
  /** Releases the lock that marks the last canceled refresh of this window */
  let releaseCancelMark = () => {}
  /** The locks that other windows hold while they refresh */
  const otherWindowRefreshes = shallowRef(/** @type {ReadonlySet<string>} */ (new Set()))
  /** @typedef {{ controller: AbortController, lockName: string | null, locked: Promise<void>, canceledAt: number | null }} Run */
  /** @type {Run | null} */
  let active = null
  /** @type {BroadcastChannel | null} */
  let channel = null
  /**
   * What the running refreshes of every window load, by their lock name, or
   * `here` for this window's refresh without locks
   * @type {Map<string, string[]>}
   */
  const attemptedByRefresh = new Map()
  let localRefreshes = 0
  /**
   * What the refreshes load that run while checks wait for them, one set for each check
   * @type {Set<Set<string>>}
   */
  const attemptedWhileWaiting = new Set()

  /**
   * @param {string} refresh
   * @param {string[]} keys
   */
  function recordAttempt(refresh, keys) {
    attemptedByRefresh.set(refresh, keys)
    for (const attempted of attemptedWhileWaiting) keys.forEach(key => attempted.add(key))
  }

  /** A time that the windows can compare */
  function now() {
    return performance.timeOrigin + performance.now()
  }

  /**
   * @param {Run} run
   * @param {number} at when a window canceled it
   */
  function cancelRun(run, at) {
    run.canceledAt = at
    run.controller.abort()
  }

  /**
   * Holds a lock that tells the other windows when the refreshes were
   * canceled, as the message about it can reach them after a refresh ended,
   * then calls `then`. A canceled refresh releases its own lock there, which
   * ends it for the other windows.
   * @param {number} at
   * @param {() => void} [then]
   */
  function markCanceled(at, then = () => {}) {
    // A check that an older cancel skips skips for the newest one too
    const releasePrevious = releaseCancelMark
    const held = new Promise((resolve) => { releaseCancelMark = () => resolve(undefined) })
    // Shared, as the canceling and the canceled window mark the same cancel
    navigator.locks.request(cancelMarkPrefix + at, { mode: 'shared' }, () => {
      releasePrevious()
      then()
      return held
    })
  }

  /** @param {string} lockName */
  function trackOtherWindowRefresh(lockName) {
    if (otherWindowRefreshes.value.has(lockName) || lockName === active?.lockName) return
    otherWindowRefreshes.value = new Set([...otherWindowRefreshes.value, lockName])
    // Granted once the refresh ends, also when its window closes or crashes
    navigator.locks.request(lockName, () => {
      attemptedByRefresh.delete(lockName)
      otherWindowRefreshes.value = new Set([...otherWindowRefreshes.value].filter(other => other !== lockName))
    })
  }

  if (typeof window !== 'undefined' && navigator.locks && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(`opentubex-${name}-refresh`)
    channel.addEventListener('message', ({ data }) => {
      if (data?.type === 'started' && typeof data.lockName === 'string' && data.lockName.startsWith(lockPrefix)) {
        trackOtherWindowRefresh(data.lockName)
      }
      if (data?.type === 'attempted' && typeof data.lockName === 'string' && data.lockName.startsWith(lockPrefix) &&
        Array.isArray(data.keys)) {
        // Forgotten once the refresh ends
        trackOtherWindowRefresh(data.lockName)
        recordAttempt(data.lockName, data.keys.filter(key => typeof key === 'string'))
      }
      // A window that opened during the refresh
      if (data?.type === 'query' && active?.lockName && attemptedByRefresh.has(active.lockName)) {
        channel?.postMessage({ type: 'attempted', lockName: active.lockName, keys: attemptedByRefresh.get(active.lockName) })
      }
      if (data?.type === 'cancel' && typeof data.at === 'number') {
        lastCancel.value = Math.max(lastCancel.value, data.at)
        // Only the refreshes the other window saw, not one that started since
        if (active?.lockName && Array.isArray(data.lockNames) && data.lockNames.includes(active.lockName)) {
          cancelRun(active, data.at)
        }
      }
    })
    navigator.locks.query().then(({ held }) => {
      const running = (held ?? []).map(lock => lock.name ?? '').filter(lockName => lockName.startsWith(lockPrefix))
      running.forEach(trackOtherWindowRefresh)
      if (running.length > 0) channel?.postMessage({ type: 'query' })
    })
  }

  /** Whether this or another window refreshes */
  const refreshing = computed(() => refreshingHere.value || otherWindowRefreshes.value.size > 0)

  /**
   * @param {() => boolean} canceled
   * @returns {Promise<void>} once no window refreshes, or `canceled` returns true
   */
  function whenIdle(canceled) {
    if (!refreshing.value || canceled()) return Promise.resolve()
    return new Promise((resolve) => {
      const stop = watch([refreshing, lastCancel], ([value]) => {
        if (value && !canceled()) return
        stop()
        resolve()
      })
    })
  }

  /** @type {Promise<void> | null} */
  let pendingCheck = null

  /**
   * Runs `check` once no window refreshes. The windows run their checks one at
   * a time, and one whose check starts a refresh holds the others until that
   * refresh holds its lock, so they wait for it instead of starting another.
   * @param {(attempted: ReadonlySet<string>) => void} check
   * @param {Set<string>} attempted
   * @param {number | null} since skips the check once a window cancels the refreshes after this time
   */
  async function runCheck(check, attempted, since) {
    const canceledSince = () => since !== null && lastCancel.value > since
    for (;;) {
      await whenIdle(canceledSince)
      if (canceledSince()) return
      if (!channel) {
        check(attempted)
        return
      }
      const checked = await navigator.locks.request(checkLockName, async () => {
        // A refresh that a window started since, which this one may not know about yet
        const { held } = await navigator.locks.query()
        const names = (held ?? []).map(lock => lock.name ?? '')
        const running = names.filter(lockName => lockName.startsWith(lockPrefix))
        if (running.length > 0) {
          running.forEach(trackOtherWindowRefresh)
          return false
        }
        // A cancel whose message didn't arrive yet
        const canceledAt = names.filter(lockName => lockName.startsWith(cancelMarkPrefix))
          .map(lockName => Number(lockName.slice(cancelMarkPrefix.length)))
        if (since !== null && canceledAt.some(at => at > since)) return true
        if (canceledSince()) return true
        check(attempted)
        await active?.locked
        return true
      })
      if (checked) return
    }
  }

  /**
   * @param {(attempted: ReadonlySet<string>) => void} check
   * @param {Set<string>} attempted
   * @param {number | null} since
   */
  function startCheck(check, attempted, since) {
    attemptedWhileWaiting.add(attempted)
    return runCheck(check, attempted, since)
      .catch(error => console.error(`Failed to check whether the ${name} needs a refresh`, error))
      .finally(() => attemptedWhileWaiting.delete(attempted))
  }

  return {
    refreshing,

    /**
     * Checks whether the window needs a refresh once the running refreshes of
     * every window end, as they may not cover what changed since they started.
     * Calls made while the check waits share it.
     * @param {(attempted: ReadonlySet<string>) => void} check starts a refresh
     * if the window still needs one. `attempted` holds what the refreshes it
     * waited for loaded, see `attempt`, so what failed in them doesn't start
     * another refresh.
     */
    checkWhenIdle(check) {
      if (pendingCheck) return pendingCheck
      pendingCheck = startCheck(check, new Set([...attemptedByRefresh.values()].flat()), null)
        .finally(() => { pendingCheck = null })
      return pendingCheck
    },

    /**
     * Starts a refresh in this window, which replaces the one it runs.
     * @returns {{
     *   signal: AbortSignal,
     *   attempt: (keys: string[]) => void,
     *   end: () => void,
     *   checkWhenIdle: (check: (attempted: ReadonlySet<string>) => void) => Promise<void>
     * }}
     * `attempt` tells the other windows what the refresh loads, and `end` must
     * run once it ends. After that, `checkWhenIdle` checks, like the one of the
     * windows, whether the refresh left something to load, unless a window
     * canceled the refreshes since it started. Only what the refreshes load
     * while it waits counts as attempted.
     */
    start() {
      active?.controller.abort()
      const startedAt = now()
      /** @type {Run} */
      const run = { controller: new AbortController(), lockName: null, locked: Promise.resolve(), canceledAt: null }
      active = run
      refreshingHere.value = true
      let release = () => {}
      if (channel) {
        const lockName = lockPrefix + crypto.randomUUID()
        run.lockName = lockName
        const released = new Promise((resolve) => { release = () => resolve(undefined) })
        const announcer = channel
        let markLocked = () => {}
        run.locked = new Promise((resolve) => { markLocked = () => resolve(undefined) })
        navigator.locks.request(lockName, () => {
          markLocked()
          announcer.postMessage({ type: 'started', lockName })
          return released
        })
      }
      const id = run.lockName ?? `here:${++localRefreshes}`
      return {
        signal: run.controller.signal,
        attempt(keys) {
          recordAttempt(id, keys)
          // After the message that names the refresh
          if (run.lockName) {
            const lockName = run.lockName
            run.locked.then(() => channel?.postMessage({ type: 'attempted', lockName, keys }))
          }
        },
        end() {
          if (run.canceledAt !== null && run.lockName) markCanceled(run.canceledAt, release)
          else release()
          attemptedByRefresh.delete(id)
          if (active === run) {
            active = null
            refreshingHere.value = false
          }
        },
        checkWhenIdle(check) {
          return startCheck(check, new Set(), startedAt)
        }
      }
    },

    /** Stops the running refreshes of every window */
    cancel() {
      const at = now()
      lastCancel.value = Math.max(lastCancel.value, at)
      if (active) cancelRun(active, at)
      // Also for the refreshes of other windows that end before the message reaches them
      if (channel) markCanceled(at)
      channel?.postMessage({ type: 'cancel', at, lockNames: [...otherWindowRefreshes.value] })
    }
  }
}
