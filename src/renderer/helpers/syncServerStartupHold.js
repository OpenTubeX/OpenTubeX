// @ts-check

/** @type {Set<Promise<void>>} */
const holds = new Set()

/**
 * Keeps syncs from starting until `promise` settles, for startup work that
 * must finish before the first sync.
 * @param {Promise<unknown>} promise
 */
export function holdSyncServerUntil(promise) {
  const hold = promise.then(() => {}, () => {})
  holds.add(hold)
  hold.then(() => holds.delete(hold))
}

/** Resolves once no hold is pending, including ones added meanwhile. */
export async function whenSyncServerUnheld() {
  while (holds.size > 0) await Promise.all(holds)
}
