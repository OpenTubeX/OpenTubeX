import store from '../store/index'
import { DBSettingHandlers } from '../../datastores/handlers/index'
import { withLock } from './locks.js'
import { ERROR_TOAST_ICON, showToast } from './utils'

// What the syncs with the YouTube, Twitch and Odysee accounts share.

export const STARTUP_SYNC_INTERVAL_MS = 5 * 60_000
// Feed refreshes, settings changes, and every window ask for a sync.
export const MIN_SYNC_INTERVAL_MS = 60_000

/** Stops sync work for an account that was signed out or replaced meanwhile, which is no failure. */
export class AccountChangedError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message)
    this.name = 'AccountChangedError'
  }
}

/** @param {unknown} error */
export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The state an account sync saves in a setting, for the sign-in it belongs to,
 * and the lock its work runs in, one at a time across windows.
 *
 * Only work in the lock saves the state. The next window can take the lock
 * before the broadcast of the previous one's last save reached its store, so
 * work in the lock reads the saved state instead of the store's copy. Saving
 * that copy would drop changes waiting to be sent again, or send ones that
 * another window already sent.
 * @template {{ key: string }} State
 * @param {object} options
 * @param {string} options.setting The setting's ID
 * @param {string} options.getter The getter of the setting
 * @param {string} options.action The action that saves the setting
 * @param {string} options.lockName
 * @param {(key: string) => State} options.initial The state of a sign-in that has not synced
 * @param {string} options.service For errors
 */
export function createAccountSyncState({ setting, getter, action, lockName, initial, service }) {
  /**
   * The saved state while this window holds the lock.
   * @type {{ state: State | null } | null}
   */
  let locked = null

  /**
   * @param {string} key
   * @returns {State}
   */
  function get(key) {
    const state = locked ? locked.state : store.getters[getter]
    return state?.key === key ? state : initial(key)
  }

  /**
   * @param {string} key
   * @param {Partial<State>} changes
   */
  async function update(key, changes) {
    const state = { ...get(key), ...changes }
    if (!await store.dispatch(action, state)) {
      throw new Error(`Could not save the ${service} sync state`)
    }
    if (locked) locked.state = state
  }

  /**
   * Runs sync work one at a time, also across windows.
   * @template T
   * @param {() => Promise<T>} callback
   * @param {boolean} [ifAvailable] skips the work instead of waiting for other work
   * @returns {Promise<T | null>}
   */
  function withSyncLock(callback, ifAvailable = false) {
    return withLock(lockName, async () => {
      try {
        locked = { state: (await DBSettingHandlers.findValue(setting)) ?? null }
      } catch (error) {
        // The store's copy is still better than skipping the work, such as a sign-out.
        console.error(`Could not read the saved ${service} sync state`, error)
      }
      try {
        return await callback()
      } finally {
        locked = null
      }
    }, { ifAvailable })
  }

  return { get, update, withSyncLock }
}

/**
 * Follows and unfollows channels here as the account did on its platform.
 * @param {string} platform
 * @param {import('./platformFeed').FollowedChannel[]} added
 * @param {string[]} removedIds
 */
export async function saveAccountFollows(platform, added, removedIds) {
  const removed = new Set(removedIds)
  // The channels may have changed while the platform answered.
  const saved = await store.dispatch('updateFollowedChannels', followed => {
    const kept = followed.filter(channel => !(channel.platform === platform && removed.has(channel.id)))
    const keptIds = new Set(kept.filter(channel => channel.platform === platform).map(channel => channel.id))
    return [...kept, ...added.filter(channel => !keptIds.has(channel.id))]
  })
  if (saved === false) throw new Error('Could not save the followed channels')
}

/**
 * Runs one part of an account sync. Failures other than an account change are
 * logged, and shown when the user started the sync.
 * @param {() => Promise<unknown>} part
 * @param {boolean} manual
 * @param {(error: string) => string} failedMessage
 * @returns {Promise<boolean>} whether the part succeeded
 */
export async function runAccountSyncPart(part, manual, failedMessage) {
  try {
    await part()
    return true
  } catch (error) {
    if (error instanceof AccountChangedError) return false
    console.error(error)
    if (manual) showToast({ message: failedMessage(errorMessage(error)), icon: ERROR_TOAST_ICON })
    return false
  }
}
