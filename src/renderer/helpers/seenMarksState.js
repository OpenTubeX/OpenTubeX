// @ts-check
import { markRaw, shallowReactive } from 'vue'
import { applySeenMarkChanges, indexRetainedSeenMarks, isSeenMarksState, isUnseenMark } from '../../seenMarks.js'

/**
 * Seen marks as the store keeps them. Merges change `byId` in place, so only
 * what reads a changed item updates, and replace this object, so watchers
 * learn that the marks changed.
 * @param {import('../../seenMarks.js').SeenMarkKind<any>} kind
 * @param {unknown} value a saved value, as a JSON string or an array, or the store's marks
 * @returns {import('../../seenMarks.js').SeenMarksState}
 */
export function seenMarksState(kind, value) {
  if (isSeenMarksState(value)) return value
  const byId = indexRetainedSeenMarks(kind, value)
  let unseenCount = 0
  for (const entry of byId.values()) {
    if (isUnseenMark(entry)) unseenCount++
  }
  return markRaw({
    byId: shallowReactive(byId),
    dropped: new Map(),
    unseenCount,
  })
}

/**
 * The store's marks after a merge's changes.
 * @param {import('../../seenMarks.js').SeenMarkKind<any>} kind
 * @param {import('../../seenMarks.js').SeenMarksState} marks
 * @param {import('../../seenMarks.js').SeenMarkChanges<unknown> | null | undefined} changes
 * @returns {import('../../seenMarks.js').SeenMarksState}
 */
export function withSeenMarkChanges(kind, marks, changes) {
  const stats = typeof marks.unseenCount === 'number' ? { unseenCount: marks.unseenCount } : null
  if (!applySeenMarkChanges(kind, marks.byId, changes, marks.dropped, stats)) return marks
  return markRaw({
    byId: marks.byId,
    dropped: marks.dropped,
    ...(stats ? { unseenCount: stats.unseenCount } : {}),
  })
}
