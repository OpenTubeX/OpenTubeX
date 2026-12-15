// @ts-check
import { computed, shallowRef } from 'vue'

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
  const refreshingHere = shallowRef(false)
  /** The locks that other windows hold while they refresh */
  const otherWindowRefreshes = shallowRef(/** @type {ReadonlySet<string>} */ (new Set()))
  /** @type {{ controller: AbortController, lockName: string | null } | null} */
  let active = null
  /** @type {BroadcastChannel | null} */
  let channel = null

  /** @param {string} lockName */
  function trackOtherWindowRefresh(lockName) {
    if (otherWindowRefreshes.value.has(lockName) || lockName === active?.lockName) return
    otherWindowRefreshes.value = new Set([...otherWindowRefreshes.value, lockName])
    // Granted once the refresh ends, also when its window closes or crashes
    navigator.locks.request(lockName, () => {
      otherWindowRefreshes.value = new Set([...otherWindowRefreshes.value].filter(other => other !== lockName))
    })
  }

  if (typeof window !== 'undefined' && navigator.locks && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(`opentubex-${name}-refresh`)
    channel.addEventListener('message', ({ data }) => {
      if (data?.type === 'started' && typeof data.lockName === 'string' && data.lockName.startsWith(lockPrefix)) {
        trackOtherWindowRefresh(data.lockName)
      }
      // Only the refreshes the other window saw, not one that started since
      if (data?.type === 'cancel' && active?.lockName && Array.isArray(data.lockNames) && data.lockNames.includes(active.lockName)) {
        active.controller.abort()
      }
    })
    navigator.locks.query().then(({ held }) => {
      for (const { name: lockName } of held ?? []) {
        if (lockName?.startsWith(lockPrefix)) trackOtherWindowRefresh(lockName)
      }
    })
  }

  return {
    /** Whether this or another window refreshes */
    refreshing: computed(() => refreshingHere.value || otherWindowRefreshes.value.size > 0),

    /**
     * Starts a refresh in this window, which replaces the one it runs.
     * @returns {{ signal: AbortSignal, end: () => void }} `end` must run once the refresh ends
     */
    start() {
      active?.controller.abort()
      /** @type {{ controller: AbortController, lockName: string | null }} */
      const run = { controller: new AbortController(), lockName: null }
      active = run
      refreshingHere.value = true
      let release = () => {}
      if (channel) {
        const lockName = lockPrefix + crypto.randomUUID()
        run.lockName = lockName
        const released = new Promise((resolve) => { release = () => resolve(undefined) })
        const announcer = channel
        navigator.locks.request(lockName, () => {
          announcer.postMessage({ type: 'started', lockName })
          return released
        })
      }
      return {
        signal: run.controller.signal,
        end() {
          release()
          if (active === run) {
            active = null
            refreshingHere.value = false
          }
        }
      }
    },

    /** Stops the running refreshes of every window */
    cancel() {
      active?.controller.abort()
      channel?.postMessage({ type: 'cancel', lockNames: [...otherWindowRefreshes.value] })
    }
  }
}
