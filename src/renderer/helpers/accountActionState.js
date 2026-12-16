import { reactive } from 'vue'

import { ERROR_TOAST_ICON, showToast } from './utils'

/**
 * What the account did with something here, like rating a comment or voting
 * in a poll. Content loads without the account, so what it did elsewhere is
 * unknown and only what it does here shows.
 * @param {(key: string) => any} [getKnown] the value known from before, for keys not changed here
 */
export function createAccountActionState(getKnown = () => null) {
  /** @type {Map<string, any>} */
  const values = reactive(new Map())
  /**
   * Changes of a key go out one at a time, in the order they were made. The
   * value YouTube has is what a failed change returns to.
   * @type {Map<string, { pending: number, promise: Promise<void>, confirmed: any, hideConfirmed?: boolean }>}
   */
  const queues = new Map()

  /** @param {string} key */
  const get = key => values.has(key) ? values.get(key) : getKnown(key)

  return {
    get,
    /**
     * The value YouTube last confirmed, which changes still going out lack.
     * @param {string} key
     */
    confirmed: key => queues.has(key) ? queues.get(key).confirmed : get(key),
    /**
     * Whether a change of the key is still going out.
     * @param {string} key
     */
    isPending: key => queues.has(key),
    /**
     * Shows the known value again after it changed elsewhere. Changes still
     * going out continue from it, and a failed one returns to it.
     * @param {string} key
     */
    forget(key) {
      const queue = queues.get(key)
      if (queue) queue.confirmed = getKnown(key)
      else values.delete(key)
    },
    /**
     * Shows the known value once the changes of a key went out, rather than
     * the value YouTube confirmed, which later changes still go out from.
     * @param {string} key
     */
    hideConfirmed(key) {
      const queue = queues.get(key)
      if (queue) queue.hideConfirmed = true
      else values.delete(key)
    },
    /** Like `forget`, for every key. */
    forgetAll() {
      for (const queue of queues.values()) queue.confirmed = null
      for (const key of values.keys()) {
        if (!queues.has(key)) values.delete(key)
      }
    },
    /**
     * @param {string} key
     * @param {any} value null for none
     * @param {(confirmed: any) => Promise<void>} send changes YouTube's value, as last confirmed, to `value`
     * @param {(error: string) => string} failedMessage the toast for a failed change
     * @param {() => void} [onSent]
     * @param {(last: boolean) => void} [onFailed] `last` when no later change of the key waits to go out
     */
    change(key, value, send, failedMessage, onSent, onFailed) {
      let queue = queues.get(key)
      if (!queue) {
        queue = { pending: 0, promise: Promise.resolve(), confirmed: get(key) }
        queues.set(key, queue)
      }
      values.set(key, value)
      queue.pending++
      queue.promise = queue.promise.then(async () => {
        try {
          // From what YouTube has, as an earlier change in the queue can fail.
          if (queue.confirmed !== value) await send(queue.confirmed)
          queue.confirmed = value
          onSent?.()
        } catch (error) {
          console.error(error)
          showToast({ message: failedMessage(error?.message ?? String(error)), icon: ERROR_TOAST_ICON })
          onFailed?.(queue.pending === 1)
        } finally {
          // Once every change went out, show the value YouTube has.
          if (--queue.pending === 0) {
            queues.delete(key)
            // A value known anyway needs no entry, so they don't pile up.
            if (queue.hideConfirmed || queue.confirmed === getKnown(key)) values.delete(key)
            else values.set(key, queue.confirmed)
          }
        }
      })
    }
  }
}

/**
 * The public count shown when the account last changed its vote or like here,
 * and whether it includes the account's earlier one.
 * @typedef {{ count: number | null, includesOwn: boolean }} ShownCount
 */

/**
 * The count a change is made with. Counts load without the account, so one
 * loaded before any change here lacks it, and one loaded after an earlier
 * change includes that.
 * @param {ShownCount | null | undefined} known
 * @param {number | null} count
 * @param {boolean} hadOwn whether YouTube had the account's vote or like before the change, as last confirmed
 * @returns {ShownCount}
 */
export function getChangeCount(known, count, hadOwn) {
  return { count, includesOwn: known ? (known.count === count ? known.includesOwn : hadOwn) : false }
}

/**
 * The count shown with the account's vote or like made here. A count loaded
 * since the last change includes it already.
 * @param {ShownCount | null | undefined} known
 * @param {number | null} count
 * @param {boolean} hasOwn whether the account has its vote or like
 */
export function countWithOwn(known, count, hasOwn) {
  if (count == null || known?.count !== count) return count
  return Math.max(0, count + (hasOwn ? 1 : 0) - (known.includesOwn ? 1 : 0))
}
