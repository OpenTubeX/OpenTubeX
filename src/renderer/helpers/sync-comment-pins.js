// @ts-check
import { commentPinsByKey, mergeCommentPins, normalizeCommentPins } from '../../commentPins.js'

/** @typedef {import('../../commentPins.js').CommentPinRecord} CommentPinRecord */

/** Notified after this window pinned or unpinned comments */
const savedListeners = new Set()
/** Notified with the records that sync or another window changed */
const changedListeners = new Set()

/**
 * @param {() => void} listener
 * @returns {() => void} removes the listener
 */
export function onCommentPinsSaved(listener) {
  savedListeners.add(listener)
  return () => { savedListeners.delete(listener) }
}

export function emitCommentPinsSaved() {
  for (const listener of savedListeners) listener()
}

/**
 * @param {(records: CommentPinRecord[]) => void} listener
 * @returns {() => void} removes the listener
 */
export function onCommentPinsChanged(listener) {
  changedListeners.add(listener)
  return () => { changedListeners.delete(listener) }
}

/** @param {CommentPinRecord[]} records */
export function emitCommentPinsChanged(records) {
  if (records.length === 0) return
  for (const listener of changedListeners) listener(records)
}

/**
 * Merges this device's pins with the synced ones, see `mergeCommentPins`.
 * @param {{ getCommentPins: () => Promise<unknown>, putCommentPins: (pins: Record<string, unknown>) => Promise<void> }} client
 * @param {{ find: () => Promise<unknown[]>, mergeImported: (records: CommentPinRecord[]) => Promise<CommentPinRecord[]> }} handlers
 *   The pins' datastore handlers
 * @returns {Promise<number>} how many videos and posts have pins
 */
export async function syncCommentPins(client, handlers) {
  const [remoteValue, local] = await Promise.all([client.getCommentPins(), handlers.find()])
  const remote = normalizeCommentPins(remoteValue)
  const merged = mergeCommentPins(commentPinsByKey(local), remote)
  // Pins saved meanwhile are newer, so applying the merge keeps them, and the
  // sync they schedule uploads them.
  const changed = await handlers.mergeImported(Object.entries(merged).map(([_id, pinState]) => ({ _id, ...pinState })))
  emitCommentPinsChanged(changed)
  if (JSON.stringify(merged) !== JSON.stringify(remote)) await client.putCommentPins(merged)
  return Object.values(merged).filter(pinState => pinState.commentIds.length > 0).length
}
