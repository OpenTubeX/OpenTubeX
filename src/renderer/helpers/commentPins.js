import { DBCommentPinsHandlers, withDataScope } from '../../datastores/handlers/index.js'
import { isValidSeparateProfileId } from '../../datastores/profileDatastoreNames.js'
import { commentPinKeyOwner, getReplyPinMarkerPrefix, hasPinnedCommentReply, normalizeCommentPinRecord, normalizePinState, sanitizeCommentSnapshot } from '../../commentPins.js'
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
 * The pins of one video or post.
 * @param {string} contentKey A `getCommentPinStorageKey`
 * @param {string | null} scope The data scope of the key's profile, which a
 *   profile switch can make active only later
 */
export async function loadCommentPins(contentKey, scope) {
  await legacyMigration
  return toPins(await withDataScope(scope, () => DBCommentPinsHandlers.findOne(contentKey)))
}

/**
 * Saves the pins of one video or post. Removing its last pin keeps a record
 * without pins, so sync removes them on other devices too.
 * @param {string} contentKey A `getCommentPinStorageKey`
 * @param {{ commentIds: Set<string>, commentSnapshots: object[] }} pins
 * @param {string | null} scope The data scope of the key's profile
 */
export async function saveCommentPins(contentKey, { commentIds, commentSnapshots }, scope) {
  const { updatedAt: _, ...pinState } = normalizePinState({ commentIds: Array.from(commentIds), commentSnapshots })
  await withDataScope(scope, () => DBCommentPinsHandlers.upsert({ _id: contentKey, ...pinState, updatedAt: Date.now() }))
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
    // Keys name their profile, so the records of other data scopes match no
    // comments shown. Only clearing every pin sends no records, which nothing
    // shown needs.
    window.ftElectron.handleSyncCommentPins((_event, records) => {
      if (Array.isArray(records)) emitCommentPinsChanged(records)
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
 * @param {string[]} profileIds The other profiles
 */
export async function removeProfileCommentPins(profileId, profileIds) {
  const removed = await withDataScope(null, () => DBCommentPinsHandlers.removeProfile(profileId, profileIds))
  if (removed.length === 0) return
  emitCommentPinsChanged(removed)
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
  const profileById = new Map(profiles.map(profile => [profile._id, profile]))
  /** @type {Map<string | null, object[]>} */
  const byScope = new Map()
  for (const [_id, pinState] of Object.entries(stored)) {
    const owner = profileById.get(commentPinKeyOwner(_id, profileById.keys()))
    // Pins of profiles that no longer exist go to the shared data, as before.
    const scope = owner?.separate === true && isValidSeparateProfileId(owner._id) ? owner._id : null
    if (!byScope.has(scope)) byScope.set(scope, [])
    byScope.get(scope).push({ ...(pinState !== null && typeof pinState === 'object' ? pinState : {}), _id })
  }
  for (const [scope, records] of byScope) {
    // Pins saved before a newer version moved them merge with the moved ones.
    await withDataScope(scope, () => DBCommentPinsHandlers.mergeImported(records))
  }
  storage.removeItem(LEGACY_STORAGE_KEY)
}
