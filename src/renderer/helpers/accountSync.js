import store from '../store/index'
import { ERROR_TOAST_ICON, showToast } from './utils'

// What the syncs with the YouTube and Twitch accounts share.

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
 * The state an account sync saves in a setting, for the sign-in it belongs to.
 * @template {{ key: string }} State
 * @param {object} options
 * @param {string} options.getter The getter of the setting
 * @param {string} options.action The action that saves the setting
 * @param {(key: string) => State} options.initial The state of a sign-in that has not synced
 * @param {string} options.service For errors
 */
export function createAccountSyncState({ getter, action, initial, service }) {
  /**
   * @param {string} key
   * @returns {State}
   */
  function get(key) {
    const state = store.getters[getter]
    return state?.key === key ? state : initial(key)
  }

  /**
   * @param {string} key
   * @param {Partial<State>} changes
   */
  async function update(key, changes) {
    if (!await store.dispatch(action, { ...get(key), ...changes })) {
      throw new Error(`Could not save the ${service} sync state`)
    }
  }

  return { get, update }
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
