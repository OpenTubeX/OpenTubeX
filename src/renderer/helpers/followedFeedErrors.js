import { shallowRef } from 'vue'

import { buildRequestDiagnostic, formatRequestDiagnostic } from './api/requestDiagnostics.js'

/**
 * @typedef {object} FollowedFeedError
 * @property {unknown} error what failed
 * @property {string} trace technical details for bug reports
 */

/**
 * @param {unknown} error
 * @param {string} source what failed to refresh, for bug reports
 * @param {{ category: string, backend: string }} context
 * @returns {FollowedFeedError}
 */
export function toFollowedFeedError(error, source, context) {
  return { error, trace: `${source}: ${formatRequestDiagnostic(buildRequestDiagnostic(error, context))}` }
}

/**
 * The sources of the RSS or platform feed that failed in their last refresh, by
 * key, and whether the user closed the box that lists them. It stays closed
 * until others fail.
 */
export function createFollowedFeedErrors() {
  const errors = shallowRef(/** @type {ReadonlyMap<string, FollowedFeedError>} */ (new Map()))
  const dismissed = shallowRef(false)
  return {
    errors,
    dismissed,
    /** @param {ReadonlyMap<string, FollowedFeedError>} next */
    set(next) {
      const previous = errors.value
      if (next.size !== previous.size || [...next.keys()].some(key => !previous.has(key))) dismissed.value = false
      errors.value = next
    }
  }
}

/**
 * Channels that do not exist anymore come first, as they need the user's action.
 * @template {{ name: string, unavailable: boolean }} T
 * @param {T[]} rows
 */
export function sortErrorRows(rows) {
  return rows.sort((a, b) => Number(b.unavailable) - Number(a.unavailable) || a.name.localeCompare(b.name))
}
