// @ts-check

/**
 * The work that holds or waits for each lock where Web Locks are missing, as
 * in the Apple TV app's runtime, which runs one context.
 * @type {Map<string, { tail: Promise<void>, pending: number }>}
 */
const localLocks = new Map()

/**
 * Runs `callback` while holding the lock `name`, which all windows share.
 * Without Web Locks, the lock covers this context.
 * @template T
 * @param {string} name
 * @param {() => T | PromiseLike<T>} callback
 * @param {{ ifAvailable?: boolean, mode?: LockMode }} [options] `ifAvailable` resolves with
 *   null instead of running `callback` while other work holds or waits for the lock.
 *   Work in `shared` mode may hold the lock at the same time. Without Web Locks,
 *   it waits for its turn like exclusive work.
 * @returns {Promise<T | null>}
 */
export function withLock(name, callback, { ifAvailable = false, mode = 'exclusive' } = {}) {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    if (ifAvailable) return navigator.locks.request(name, { ifAvailable, mode }, lock => lock ? callback() : null)
    return mode === 'shared'
      ? navigator.locks.request(name, { mode }, () => callback())
      : navigator.locks.request(name, () => callback())
  }
  const lock = localLocks.get(name) ?? { tail: Promise.resolve(), pending: 0 }
  if (ifAvailable && lock.pending > 0) return Promise.resolve(null)
  localLocks.set(name, lock)
  lock.pending++
  // Released before the caller continues, like Web Locks
  const result = lock.tail.then(callback).finally(() => {
    if (--lock.pending === 0 && localLocks.get(name) === lock) localLocks.delete(name)
  })
  lock.tail = result.then(() => {}, () => {})
  return result
}
