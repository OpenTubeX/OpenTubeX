// @ts-check
import { sleep } from './sharedUtils.js'

/** The user denied a sign-in with a code, or let the code expire. */
export class DeviceSignInError extends Error {
  /** @param {'denied' | 'expired'} reason */
  constructor(reason) {
    super(reason === 'denied' ? 'The sign-in was denied' : 'The sign-in code expired')
    this.name = 'DeviceSignInError'
    this.reason = reason
  }
}

/**
 * Asks a service until the user approved a sign-in code there.
 * @template T
 * @param {{ interval: number, expiresAt: number }} code the seconds between two polls, and when the code expires
 * @param {() => Promise<T | 'pending' | 'slow_down'>} poll asks the service once
 * @param {AbortSignal} signal stops polling when the user cancels
 * @returns {Promise<T>}
 * @throws {DeviceSignInError} once the code expired
 */
export async function waitForDeviceSignIn(code, poll, signal) {
  let interval = Math.max(code.interval, 1) * 1000
  while (Date.now() < code.expiresAt) {
    await sleep(interval, signal)
    const result = await poll()
    if (result === 'slow_down') interval += 5000
    else if (result !== 'pending') return result
  }
  throw new DeviceSignInError('expired')
}
