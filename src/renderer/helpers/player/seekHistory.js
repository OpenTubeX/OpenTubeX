import { shallowReactive } from 'vue'

/**
 * The places a viewer jumped away from in a video, so that a misclicked seek
 * never loses their position. Like an editor's jump list, stepping back and
 * forward walks the entries, and a new jump keeps the newer entries instead of
 * discarding them.
 */

/** Shorter jumps adjust the position instead of leaving a place. */
export const SEEK_HISTORY_MIN_JUMP_SECONDS = 15
/** Positions closer than this are the same place. */
const SEEK_HISTORY_SAME_PLACE_SECONDS = 5
const SEEK_HISTORY_MAX_ENTRIES = 50
const SEEK_HISTORY_MAX_VIDEOS = 50
const INCOGNITO_KEY_PREFIX = 'incognito '

/**
 * @typedef {object} SeekHistoryEntry
 * @property {number} position
 * @property {number} leftAt When the viewer last left the position, in milliseconds since the epoch.
 * @property {boolean} stayed Whether the viewer stayed there, instead of only passing it while searching.
 */

/**
 * @typedef {object} SeekHistory
 * @property {readonly SeekHistoryEntry[]} entries Places jumped away from, oldest first.
 * @property {number} index The entry being revisited, or `entries.length` while none is.
 */

/** @typedef {{ history: SeekHistory, target: number }} SeekHistoryStep */

/** @type {SeekHistory} */
export const EMPTY_SEEK_HISTORY = Object.freeze({ entries: Object.freeze([]), index: 0 })

/**
 * Histories last for the app session, so they survive player reloads and
 * reopening a video. They are reactive so that every player showing a video
 * follows changes made in another.
 * @type {Map<string, SeekHistory>}
 */
const histories = shallowReactive(new Map())

/**
 * @param {string} key
 * @returns {SeekHistory}
 */
export function getSeekHistory(key) {
  return histories.get(key) ?? EMPTY_SEEK_HISTORY
}

/**
 * @param {string} key
 * @param {SeekHistory} history
 */
export function setSeekHistory(key, history) {
  // Reinsert so that the least recently changed video is evicted first.
  histories.delete(key)
  if (history.entries.length === 0) return

  histories.set(key, history)
  if (histories.size > SEEK_HISTORY_MAX_VIDEOS) {
    histories.delete(histories.keys().next().value)
  }
}

/** @param {Iterable<string>} keys */
export function forgetSeekHistories(keys) {
  for (const key of keys) histories.delete(key)
}

export function clearSeekHistories() {
  histories.clear()
}

/**
 * Incognito tabs keep their histories to themselves, until they close.
 * @param {string} tabId
 * @param {string} key
 */
export function getIncognitoSeekHistoryKey(tabId, key) {
  return `${INCOGNITO_KEY_PREFIX}${tabId} ${key}`
}

/** @param {ReadonlySet<string>} openTabIds the incognito tabs that are still open, also while hidden */
export function forgetClosedIncognitoSeekHistories(openTabIds) {
  for (const key of histories.keys()) {
    if (key.startsWith(INCOGNITO_KEY_PREFIX) && !openTabIds.has(key.split(' ')[1])) histories.delete(key)
  }
}

/**
 * @param {readonly SeekHistoryEntry[]} entries
 * @param {SeekHistoryEntry} entry
 * @returns {SeekHistoryEntry[]}
 */
function appendEntry(entries, entry) {
  const isSamePlace = ({ position }) => Math.abs(position - entry.position) < SEEK_HISTORY_SAME_PLACE_SECONDS
  return [
    ...entries.filter(other => !isSamePlace(other)),
    { ...entry, stayed: entry.stayed || entries.some(other => isSamePlace(other) && other.stayed) },
  ].slice(-SEEK_HISTORY_MAX_ENTRIES)
}

/**
 * Another player may have returned to the entry, so its stay only counts for a
 * viewer who is still there.
 * @param {SeekHistoryEntry | undefined} revisited
 * @param {SeekHistoryEntry} left
 * @returns {SeekHistoryEntry}
 */
function keepStay(revisited, left) {
  const stillThere = !!revisited && Math.abs(left.position - revisited.position) < SEEK_HISTORY_MIN_JUMP_SECONDS
  return { ...left, stayed: left.stayed || (stillThere && revisited.stayed) }
}

/**
 * Replaces the revisited entry with the place it is left at.
 * @param {SeekHistory} history
 * @param {SeekHistoryEntry} left
 * @returns {SeekHistoryEntry[]}
 */
function leaveRevisitedEntry({ entries, index }, left) {
  return entries.with(index, keepStay(entries[index], left))
}

/**
 * The entries worth offering in a list, newest first. Stepping back and forward
 * walks the others too. The newest entry is always listed, as it may be the
 * place that a misclick just left.
 * @param {SeekHistory} history
 * @returns {SeekHistoryEntry[]}
 */
export function getListedSeekHistoryEntries({ entries, index }) {
  return entries
    .filter((entry, entryIndex) => entry.stayed || entryIndex === index || entryIndex === entries.length - 1)
    .reverse()
}

/**
 * Records leaving `from` with a new jump. A revisited entry moves to the end,
 * as it is the place being left.
 * @param {SeekHistory} history
 * @param {number} from
 * @param {boolean} stayed
 * @param {number} [now]
 * @returns {SeekHistory}
 */
export function recordSeekHistoryJump(history, from, stayed, now = Date.now()) {
  const entries = appendEntry(
    history.entries.filter((_, index) => index !== history.index),
    keepStay(history.entries[history.index], { position: from, leftAt: now, stayed })
  )
  return { entries, index: entries.length }
}

/**
 * @param {SeekHistory} history
 * @param {number} current
 * @param {boolean} stayed
 * @param {number} [now]
 * @returns {SeekHistoryStep | null}
 */
export function stepSeekHistoryBack(history, current, stayed, now = Date.now()) {
  // Remember the place being left so that stepping forward returns to it.
  const left = { position: current, leftAt: now, stayed }
  const entries = history.index < history.entries.length
    ? leaveRevisitedEntry(history, left)
    : appendEntry(history.entries, left)
  const index = Math.min(history.index, entries.length - 1)

  if (index <= 0) return null

  return { history: { entries, index: index - 1 }, target: entries[index - 1].position }
}

/**
 * @param {SeekHistory} history
 * @param {number} current
 * @param {boolean} stayed
 * @param {number} [now]
 * @returns {SeekHistoryStep | null}
 */
export function stepSeekHistoryForward(history, current, stayed, now = Date.now()) {
  const { index } = history
  if (index >= history.entries.length - 1) return null

  const entries = leaveRevisitedEntry(history, { position: current, leftAt: now, stayed })
  return { history: { entries, index: index + 1 }, target: entries[index + 1].position }
}
