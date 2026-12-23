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
  // Held by a window whose refresh settled, until its next one did, and named after its lock
  const finishedMarkPrefix = `opentubex-${name}-refresh-finished:`
  const refreshingHere = shallowRef(false)
  /** When this or another window last canceled the refreshes, as far as this one knows */
  const lastCancel = shallowRef(0)
  /** Releases the lock that marks the newest cancel this window marked */
  let releaseCancelMark = () => {}
  /** When the cancel was that this window marked last, and once its lock is held */
  let marked = { at: 0, held: Promise.resolve() }
  /** Releases the lock that marks the refresh of this window that settled last */
  let releaseFinishedMark = () => {}
  /** The locks that other windows hold while they refresh */
  const otherWindowRefreshes = shallowRef(/** @type {ReadonlySet<string>} */ (new Set()))
  /** @typedef {{ controller: AbortController, lockName: string | null, locked: Promise<void>, startedAt: number, canceledAt: number | null }} Run */
  /** @type {Run | null} */
  let active = null
  /** @type {BroadcastChannel | null} */
  let channel = null
  /** @typedef {{ keys: string[], startedAt: number }} Attempt */
  /**
   * What the running refreshes of every window load, by their lock name, or
   * `here` for this window's refresh without locks
   * @type {Map<string, Attempt>}
   */
  const attemptedByRefresh = new Map()
  let localRefreshes = 0
  /**
   * What the refreshes that settle while checks wait for them loaded, one set
   * for each check, with the time after which they have to start to count, if any
   * @type {Map<Set<string>, number | null>}
   */
  const attemptedWhileWaiting = new Map()

  /**
   * @param {string} refresh
   * @param {string[]} keys
   * @param {number} startedAt
   */
  function recordAttempt(refresh, keys, startedAt) {
    // Replaces what it named before, such as the channels that a platform sync unfollowed meanwhile
    attemptedByRefresh.set(refresh, { ...attemptedByRefresh.get(refresh), keys, startedAt })
  }

  /**
   * The refreshes of other windows that this one knows were canceled or that
   * told it they finished, until their lock tells it that they ended. Their
   * attempts count also when their window closed before this one found their
   * mark, see `markFinished`.
   * @type {Set<string>}
   */
  const settledElsewhere = new Set()

  /** @param {unknown[]} lockNames */
  function recordSettled(lockNames) {
    for (const lockName of lockNames) {
      if (typeof lockName !== 'string' || !lockName.startsWith(lockPrefix) || lockName === active?.lockName) continue
      settledElsewhere.add(lockName)
      // Forgotten once the refresh ends
      trackOtherWindowRefresh(lockName)
    }
  }

  /**
   * Counts what a refresh loaded for the waiting checks, once it published
   * that or was canceled, but not when its window closed or failed before
   * @param {Attempt} attempt
   */
  function countAttempt({ keys, startedAt }) {
    for (const [attempted, after] of attemptedWhileWaiting) {
      if (after === null || startedAt > after) keys.forEach(key => attempted.add(key))
    }
  }

  /**
   * Holds a lock that tells the other windows that a refresh settled, as they
   * only learn that it ended from its lock, then calls `then`, which releases it
   * @param {string} lockName
   * @param {() => void} then
   */
  function markFinished(lockName, then) {
    const releasePrevious = releaseFinishedMark
    const released = new Promise((resolve) => { releaseFinishedMark = () => resolve(undefined) })
    navigator.locks.request(finishedMarkPrefix + lockName.slice(lockPrefix.length), () => {
      releasePrevious()
      then()
      return released
    })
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
    run.canceledAt = Math.max(run.canceledAt ?? 0, at)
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
    // A check that an older cancel skips skips for the newest one too, so
    // only that one stays marked
    if (at <= marked.at) {
      marked.held.then(then)
      return
    }
    const releasePrevious = releaseCancelMark
    const released = new Promise((resolve) => { releaseCancelMark = () => resolve(undefined) })
    marked = {
      at,
      held: new Promise((resolve) => {
        // Shared, as the canceling and the canceled window mark the same cancel
        navigator.locks.request(cancelMarkPrefix + at, { mode: 'shared' }, () => {
          releasePrevious()
          resolve(undefined)
          return released
        })
      })
    }
    marked.held.then(then)
  }

  /** @param {string} lockName */
  function trackOtherWindowRefresh(lockName) {
    if (otherWindowRefreshes.value.has(lockName) || lockName === active?.lockName) return
    otherWindowRefreshes.value = new Set([...otherWindowRefreshes.value, lockName])
    // Granted once the refresh ends, also when its window closes or crashes
    navigator.locks.request(lockName, () => {}).then(async () => {
      const finished = attemptedByRefresh.has(lockName) && attemptedWhileWaiting.size > 0 && !settledElsewhere.has(lockName) &&
        (await navigator.locks.query()).held?.some(lock => lock.name === finishedMarkPrefix + lockName.slice(lockPrefix.length))
      const attempt = attemptedByRefresh.get(lockName)
      // Windows of earlier versions don't tell whether their refresh settled
      if (attempt && (finished || settledElsewhere.has(lockName) || attempt.startedAt === -Infinity)) countAttempt(attempt)
      attemptedByRefresh.delete(lockName)
      settledElsewhere.delete(lockName)
      otherWindowRefreshes.value = new Set([...otherWindowRefreshes.value].filter(other => other !== lockName))
    })
  }

  if (typeof window !== 'undefined' && navigator.locks && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(`opentubex-${name}-refresh`)
    channel.addEventListener('message', ({ data }) => {
      if (data?.type === 'started' && typeof data.lockName === 'string' && data.lockName.startsWith(lockPrefix)) {
        trackOtherWindowRefresh(data.lockName)
      }
      // Not for a refresh that already ended here, which tracking would show again
      if (data?.type === 'finished' && otherWindowRefreshes.value.has(data.lockName)) settledElsewhere.add(data.lockName)
      if (data?.type === 'attempted' && typeof data.lockName === 'string' && data.lockName.startsWith(lockPrefix) &&
        Array.isArray(data.keys)) {
        // Forgotten once the refresh ends
        trackOtherWindowRefresh(data.lockName)
        // Windows of earlier versions don't tell when the refresh started
        const startedAt = typeof data.startedAt === 'number' ? data.startedAt : -Infinity
        recordAttempt(data.lockName, data.keys.filter(key => typeof key === 'string'), startedAt)
      }
      // A window that opened during the refresh
      if (data?.type === 'query' && active?.lockName && attemptedByRefresh.has(active.lockName)) {
        channel?.postMessage({
          type: 'attempted',
          lockName: active.lockName,
          keys: attemptedByRefresh.get(active.lockName)?.keys,
          startedAt: active.startedAt
        })
      }
      if (data?.type === 'cancel') {
        // Windows of earlier versions don't tell when they canceled
        const at = typeof data.at === 'number' ? data.at : now()
        lastCancel.value = Math.max(lastCancel.value, at)
        // Only the refreshes the other window saw, not one that started since
        if (active?.lockName && Array.isArray(data.lockNames) && data.lockNames.includes(active.lockName)) {
          cancelRun(active, at)
        }
        if (Array.isArray(data.lockNames)) recordSettled(data.lockNames)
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

  /** The check of `checkWhenIdle` that didn't run yet */
  const pendingCheck = shallowRef(/** @type {Promise<void> | null} */ (null))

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
   * @param {number | null} since see `runCheck`
   * @param {number | null} after only the refreshes that start after this time count as attempts
   */
  function startCheck(check, attempted, since, after) {
    attemptedWhileWaiting.set(attempted, after)
    return runCheck(check, attempted, since)
      .catch(error => console.error(`Failed to check whether the ${name} needs a refresh`, error))
      .finally(() => attemptedWhileWaiting.delete(attempted))
  }

  return {
    refreshing,

    /**
     * Whether a check of `checkWhenIdle` still has to run. It also waits for
     * the checks of other windows, so what it would load doesn't load yet.
     */
    checkPending: computed(() => pendingCheck.value !== null),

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
      if (pendingCheck.value) return pendingCheck.value
      const pending = startCheck((attempted) => {
        // Calls from now on need another check, as this one doesn't see what changed for them
        pendingCheck.value = null
        check(attempted)
      }, new Set(), null, null)
        .finally(() => { if (pendingCheck.value === pending) pendingCheck.value = null })
      pendingCheck.value = pending
      return pending
    },

    /**
     * Starts a refresh in this window, which replaces the one it runs.
     * @returns {{
     *   signal: AbortSignal,
     *   attempt: (keys: string[]) => void,
     *   end: (finished?: boolean) => void,
     *   checkWhenIdle: (check: (attempted: ReadonlySet<string>) => void) => Promise<void>
     * }}
     * `attempt` tells the other windows what the refresh loads, and `end` must
     * run once it ends, with `finished` once it published what it loaded. Only
     * then, or once a window canceled it, its attempt counts for the waiting
     * checks, which load what a refresh that failed or whose window closed
     * left. After that, `checkWhenIdle` checks, like the one of the
     * windows, whether the refresh left something to load, unless a window
     * canceled the refreshes since it started. Only what the refreshes that
     * start while it waits load counts as attempted.
     */
    start() {
      active?.controller.abort()
      const startedAt = now()
      /** @type {Run} */
      const run = { controller: new AbortController(), lockName: null, locked: Promise.resolve(), startedAt, canceledAt: null }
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
          recordAttempt(id, keys, startedAt)
          // After the message that names the refresh
          if (run.lockName) {
            const lockName = run.lockName
            run.locked.then(() => channel?.postMessage({ type: 'attempted', lockName, keys, startedAt }))
          }
        },
        end(finished = false) {
          const attempt = attemptedByRefresh.get(id)
          attemptedByRefresh.delete(id)
          const settled = attempt !== undefined && (finished || run.canceledAt !== null)
          if (settled) countAttempt(attempt)
          const lockName = run.lockName
          // The message also reaches the other windows when this one closes before they find the mark
          if (settled && lockName) channel?.postMessage({ type: 'finished', lockName })
          const releaseLock = settled && lockName ? () => markFinished(lockName, release) : release
          if (run.canceledAt !== null && lockName) markCanceled(run.canceledAt, releaseLock)
          else releaseLock()
          if (active === run) {
            active = null
            refreshingHere.value = false
          }
        },
        checkWhenIdle(check) {
          // A refresh that started before this one ended may have loaded an earlier follow
          return startCheck(check, new Set(), startedAt, now())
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
      const lockNames = [...otherWindowRefreshes.value]
      recordSettled(lockNames)
      channel?.postMessage({ type: 'cancel', at, lockNames })
    }
  }
}
