import { DBCommentPinsHandlers, getDataScope, withDataScope } from '../../datastores/handlers/index.js'
import { isValidSeparateProfileId } from '../../datastores/profileDatastoreNames.js'
import { getReplyPinMarkerPrefix, hasPinnedCommentReply, normalizeCommentPinRecord, normalizePinState, sanitizeCommentSnapshot } from '../../commentPins.js'
import { emitCommentPinsChanged, emitCommentPinsSaved, onCommentPinsChanged as onChanged } from './sync-comment-pins.js'

export { hasPinnedCommentReply }

/** Where versions before the datastore kept every profile's pins */
export const LEGACY_STORAGE_KEY = 'opentubex-comment-pins'

export function createCommentPinSnapshot(comment) {
  return sanitizeCommentSnapshot(comment)
}

export function getCommentPinStorageKey(profileId, contentId, isPost = false) {
  return `${profileId}:${isPost ? 'post' : 'video'}:${contentId}`
}

export function getCommentReplyPinMarker(rootCommentId, replyId) {
  return `${getReplyPinMarkerPrefix(rootCommentId)}${encodeURIComponent(replyId)}`
}

const emptyPins = () => ({ commentIds: new Set(), commentSnapshots: [] })

/**
 * @param {unknown} record
 * @returns {{ commentIds: Set<string>, commentSnapshots: object[] }}
 */
function toPins(record) {
  const pinState = normalizeCommentPinRecord(record)
  return pinState ? { commentIds: new Set(pinState.commentIds), commentSnapshots: pinState.commentSnapshots } : emptyPins()
}

/**
 * The pins of one video or post in the data the app shows.
 * @param {string} contentKey A `getCommentPinStorageKey`
 */
export async function loadCommentPins(contentKey) {
  await legacyMigration
  return toPins(await DBCommentPinsHandlers.findOne(contentKey))
}

/**
 * Saves the pins of one video or post. Removing its last pin keeps a record
 * without pins, so sync removes them on other devices too.
 * @param {string} contentKey A `getCommentPinStorageKey`
 * @param {{ commentIds: Set<string>, commentSnapshots: object[] }} pins
 */
export async function saveCommentPins(contentKey, { commentIds, commentSnapshots }) {
  const { updatedAt: _, ...pinState } = normalizePinState({ commentIds: Array.from(commentIds), commentSnapshots })
  await DBCommentPinsHandlers.upsert({ _id: contentKey, ...pinState, updatedAt: Date.now() })
  emitCommentPinsSaved()
}

let electronChangesInstalled = false

/**
 * Runs `listener` with the pins of `contentKey` whenever sync or another
 * window changes them.
 * @param {() => string} contentKey
 * @param {(pins: { commentIds: Set<string>, commentSnapshots: object[] }) => void} listener
 * @returns {() => void} removes the listener
 */
export function onCommentPinsChanged(contentKey, listener) {
  if (process.env.IS_ELECTRON && !electronChangesInstalled) {
    electronChangesInstalled = true
    window.ftElectron.handleSyncCommentPins((_event, records, scope) => {
      if (scope === getDataScope()) emitCommentPinsChanged(records)
    })
  }
  return onChanged(records => {
    const record = records.find(record => record._id === contentKey())
    if (record) listener(toPins(record))
  })
}

export function mergePinnedCommentSnapshots(liveComments, commentSnapshots) {
  const liveCommentIds = new Set(liveComments.map(comment => comment.id))
  const persistedEntries = commentSnapshots
    .filter(comment => !liveCommentIds.has(comment.id))
    .map(comment => ({ comment, index: null, persisted: true }))
  const liveEntries = liveComments.map((comment, index) => ({
    comment,
    index,
    persisted: false
  }))

  return persistedEntries.concat(liveEntries)
}

/**
 * Unpins the comments of a removed profile that shares its data with others,
 * also on the devices it syncs with. A separate profile's pins go with its
 * datastores.
 * @param {string} profileId
 */
export async function removeProfileCommentPins(profileId) {
  const prefix = `${profileId}:`
  const now = Date.now()
  // Later than each pin, also when it came from a device whose clock is ahead
  const removed = (await withDataScope(null, () => DBCommentPinsHandlers.find()))
    .filter(record => record._id.startsWith(prefix) && record.commentIds.length > 0)
    .map(({ _id, updatedAt }) => ({ _id, commentIds: [], commentSnapshots: [], updatedAt: Math.max(now, updatedAt + 1) }))
  if (removed.length === 0) return
  await withDataScope(null, () => DBCommentPinsHandlers.mergeImported(removed))
  emitCommentPinsSaved()
}

/** @type {Promise<void> | null} */
let legacyMigration = null

/**
 * Moves the pins that versions before the datastore saved in the local
 * storage into the datastores of their profiles, once per window. A separate
 * profile's pins go to its own data, the other profiles' to the data they
 * share. Reads of pins wait for it.
 * @param {{ _id: string, separate?: boolean }[]} profiles
 * @param {Pick<Storage, 'getItem' | 'removeItem'>} [storage]
 * @returns {Promise<void>}
 */
export function migrateLegacyCommentPins(profiles, storage = localStorage) {
  // A failed move keeps the stored pins, and the next start tries again.
  legacyMigration ??= moveLegacyCommentPins(profiles, storage)
    .catch(error => console.error('Unable to move the pinned comments', error))
  return legacyMigration
}

async function moveLegacyCommentPins(profiles, storage) {
  let stored
  try {
    stored = JSON.parse(storage.getItem(LEGACY_STORAGE_KEY) ?? 'null')
  } catch {
    stored = null
  }
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
    storage.removeItem(LEGACY_STORAGE_KEY)
    return
  }
  const separate = new Set(profiles.filter(profile => profile.separate === true && isValidSeparateProfileId(profile._id)).map(profile => profile._id))
  /** @type {Map<string | null, object[]>} */
  const byScope = new Map()
  for (const [_id, pinState] of Object.entries(stored)) {
    const profileId = _id.slice(0, _id.indexOf(':'))
    const scope = separate.has(profileId) ? profileId : null
    if (!byScope.has(scope)) byScope.set(scope, [])
    byScope.get(scope).push({ ...(pinState !== null && typeof pinState === 'object' ? pinState : {}), _id })
  }
  for (const [scope, records] of byScope) {
    // Pins saved before a newer version moved them merge with the moved ones.
    await withDataScope(scope, () => DBCommentPinsHandlers.mergeImported(records))
  }
  storage.removeItem(LEGACY_STORAGE_KEY)
}
