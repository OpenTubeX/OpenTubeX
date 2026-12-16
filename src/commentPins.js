// @ts-check

// Personal comment pins, by `getCommentPinStorageKey`: the IDs of the pinned
// comments of a video or post, with copies of them that stay shown when
// YouTube no longer returns them. Main and renderer processes share this.

export const REPLY_PIN_MARKER_PREFIX = 'opentubex-reply-pin:'

const COMMENT_STRING_FIELDS = [
  'author',
  'authorId',
  'authorLink',
  'authorThumb',
  'creatorThumbnail',
  'dataType',
  'memberIconUrl',
  'text',
  'time',
  'translatedLanguage',
  'translatedText',
  'translationText'
]
const COMMENT_BOOLEAN_FIELDS = [
  'authorVerified',
  'authorVerifiedArtist',
  'hasOwnerReplied',
  'isEdited',
  'isFlatReply',
  'isHearted',
  'isMember',
  'isOwner',
  'isPinned',
  'showReplies',
  'showTranslated'
]
const COMMENT_NUMBER_FIELDS = ['likes', 'numReplies', 'published']

// The latest time a Date holds. Later times are corrupt, as no clock reaches them.
const MAX_PIN_UPDATED_AT = 8.64e15

/**
 * The time of a change saved over a record of time `savedAt`, which outranks
 * it even when the clock went back.
 * @param {number} at When the change was made
 * @param {number} savedAt
 * @returns {number}
 */
export function nextPinUpdatedAt(at, savedAt) {
  // At the limit, the change ties with the saved record, which merges both.
  return Math.min(Math.max(at, savedAt + 1), MAX_PIN_UPDATED_AT)
}

/**
 * @typedef {{ commentIds: string[], commentSnapshots: Record<string, any>[], updatedAt: number }} CommentPinState
 * @typedef {CommentPinState & { _id: string }} CommentPinRecord
 */

export function getReplyPinMarkerPrefix(rootCommentId) {
  return `${REPLY_PIN_MARKER_PREFIX}${encodeURIComponent(rootCommentId)}:`
}

function sanitizeImageDimensions(image) {
  return Object.fromEntries(['width', 'height'].flatMap(field => {
    const value = image[field]
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? [[field, value]] : []
  }))
}

/** @param {any} attachment */
function sanitizeImageAttachment(attachment) {
  if (attachment === null || typeof attachment !== 'object' || Array.isArray(attachment)) return null

  const sources = Array.isArray(attachment.image?.sources)
    ? attachment.image.sources.filter(source => {
        if (source === null || typeof source !== 'object' || Array.isArray(source) || typeof source.url !== 'string') return false
        try {
          return new URL(source.url).protocol === 'https:'
        } catch {
          return false
        }
      }).map(source => ({ url: source.url, ...sanitizeImageDimensions(source) }))
    : []
  if (sources.length === 0 && (typeof attachment.unavailableText !== 'string' || attachment.unavailableText === '')) return null

  /** @type {Record<string, any>} */
  const snapshot = { ...sanitizeImageDimensions(attachment), image: { sources } }
  if (typeof attachment.unavailableText === 'string') {
    snapshot.unavailableText = attachment.unavailableText
  }
  const label = attachment.rendererContext?.accessibilityContext?.label
  if (typeof label === 'string') {
    snapshot.rendererContext = { accessibilityContext: { label } }
  }
  return snapshot
}

/**
 * @param {any} comment
 * @returns {Record<string, any> | null}
 */
export function sanitizeCommentSnapshot(comment) {
  if (comment === null || typeof comment !== 'object' || Array.isArray(comment) ||
    typeof comment.id !== 'string' || comment.id === '' ||
    typeof comment.author !== 'string' || typeof comment.text !== 'string' ||
    !Array.isArray(comment.replies)) {
    return null
  }

  const snapshot = {
    id: comment.id,
    hasReplyToken: false,
    replies: []
  }

  for (const field of COMMENT_STRING_FIELDS) {
    if (typeof comment[field] === 'string') {
      snapshot[field] = comment[field]
    }
  }

  for (const field of COMMENT_BOOLEAN_FIELDS) {
    if (typeof comment[field] === 'boolean') {
      snapshot[field] = comment[field]
    }
  }

  for (const field of COMMENT_NUMBER_FIELDS) {
    if (typeof comment[field] === 'number' && Number.isFinite(comment[field])) {
      snapshot[field] = comment[field]
    }
  }

  const imageAttachment = sanitizeImageAttachment(comment.imageAttachment)
  if (imageAttachment) snapshot.imageAttachment = imageAttachment

  snapshot.replies = comment.replies
    .map(sanitizeCommentSnapshot)
    .filter(Boolean)

  return snapshot
}

/**
 * @param {any} pinState
 * @returns {CommentPinState}
 */
export function normalizePinState(pinState) {
  if (pinState === null || typeof pinState !== 'object' || Array.isArray(pinState)) {
    return { commentIds: [], commentSnapshots: [], updatedAt: 0 }
  }

  const commentIds = Array.isArray(pinState.commentIds)
    ? pinState.commentIds.filter(commentId => typeof commentId === 'string')
    : []
  const commentIdSet = new Set(commentIds)
  const commentSnapshots = Array.isArray(pinState.commentSnapshots)
    ? pinState.commentSnapshots
        .map(sanitizeCommentSnapshot)
        .filter(snapshot => snapshot !== null && (
          commentIdSet.has(snapshot.id) || hasPinnedCommentReply(commentIdSet, snapshot.id)
        ))
    : []
  // Pins saved before they synced have no time, which every change is newer than.
  // Devices whose clocks are ahead save times in the future, but no corrupt
  // value may outrank every later change.
  const updatedAt = Number.isSafeInteger(pinState.updatedAt) && pinState.updatedAt > 0 &&
    pinState.updatedAt <= MAX_PIN_UPDATED_AT
    ? pinState.updatedAt
    : 0

  return { commentIds, commentSnapshots, updatedAt }
}

export function hasPinnedCommentReply(commentIds, rootCommentId) {
  const markerPrefix = getReplyPinMarkerPrefix(rootCommentId)
  return Array.from(commentIds).some(commentId => commentId.startsWith(markerPrefix))
}

/**
 * Reads one video's or post's saved pins.
 * @param {unknown} record
 * @returns {CommentPinRecord | null} null for a record that is no pin record
 */
export function normalizeCommentPinRecord(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return null
  const { _id } = /** @type {{ _id?: unknown }} */ (record)
  if (typeof _id !== 'string' || _id === '') return null
  const pinState = normalizePinState(record)
  // A record without pins and time removes nothing.
  return pinState.commentIds.length === 0 && pinState.updatedAt === 0 ? null : { _id, ...pinState }
}

const pinStateText = pinState => JSON.stringify([pinState.commentIds, pinState.commentSnapshots])
const compareText = (/** @type {string} */ a, /** @type {string} */ b) => a < b ? -1 : a > b ? 1 : 0

/**
 * Combines two devices' copies of the same comments, keeping the replies of
 * both, and picks alike on every device whichever copy it has first.
 * @param {Record<string, any>[]} left
 * @param {Record<string, any>[]} right
 * @returns {Record<string, any>[]} by ID
 */
function combineSnapshots(left, right) {
  /** @type {Map<string, Record<string, any>>} */
  const byId = new Map()
  for (const snapshot of [...left, ...right]) {
    const other = byId.get(snapshot.id)
    if (!other) {
      byId.set(snapshot.id, snapshot)
      continue
    }
    // Replies combine on their own, so the combined copy keeps winning.
    const withoutReplies = (/** @type {Record<string, any>} */ { replies: _, ...fields }) => JSON.stringify(fields)
    const [first, second] = compareText(withoutReplies(snapshot), withoutReplies(other)) > 0 ? [snapshot, other] : [other, snapshot]
    byId.set(snapshot.id, { ...first, replies: combineSnapshots(first.replies, second.replies) })
  }
  return [...byId.values()].sort((a, b) => compareText(a.id, b.id))
}

/**
 * The pins of every video and post, by `getCommentPinStorageKey`, as sync
 * shares them. A video whose last pin was removed keeps an entry without pins
 * that holds the time of the removal, so sync removes the pins elsewhere too.
 * @param {unknown} value
 * @returns {Record<string, CommentPinState>}
 */
export function normalizeCommentPins(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([contentKey, pinState]) => {
    const record = normalizeCommentPinRecord({ ...(pinState !== null && typeof pinState === 'object' ? pinState : {}), _id: contentKey })
    if (record === null) return []
    const { _id, ...state } = record
    return [[contentKey, state]]
  }).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
}

/**
 * Combines the pins of devices: the last change of each video's pins wins.
 * Pins saved before they synced are combined instead.
 * @param {...unknown} values Pins by `getCommentPinStorageKey`
 * @returns {Record<string, CommentPinState>}
 */
export function mergeCommentPins(...values) {
  /** @type {Record<string, CommentPinState>} */
  const merged = {}
  for (const value of values) {
    for (const [contentKey, pinState] of Object.entries(normalizeCommentPins(value))) {
      const existing = merged[contentKey]
      if (!existing || pinState.updatedAt > existing.updatedAt) {
        merged[contentKey] = pinState
      } else if (pinState.updatedAt === existing.updatedAt && pinStateText(pinState) !== pinStateText(existing)) {
        // Sorted, so every device combines them alike and the result stays put.
        merged[contentKey] = normalizePinState({
          commentIds: [...new Set([...existing.commentIds, ...pinState.commentIds])].sort(),
          commentSnapshots: combineSnapshots(existing.commentSnapshots, pinState.commentSnapshots),
          updatedAt: existing.updatedAt,
        })
      }
    }
  }
  return normalizeCommentPins(merged)
}

/**
 * Whether a `getCommentPinStorageKey` belongs to the profile.
 * @param {string} key
 * @param {string} profileId
 */
export function isProfileCommentPinKey(key, profileId) {
  return key.startsWith(`${profileId}:video:`) || key.startsWith(`${profileId}:post:`)
}

/**
 * The profile a `getCommentPinStorageKey` belongs to. Profile IDs can contain
 * colons, so the longest one that fits owns it.
 * @param {string} key
 * @param {Iterable<string>} profileIds
 * @returns {string | null}
 */
export function commentPinKeyOwner(key, profileIds) {
  /** @type {string | null} */
  let owner = null
  for (const profileId of profileIds) {
    if (isProfileCommentPinKey(key, profileId) && (owner === null || profileId.length > owner.length)) owner = profileId
  }
  return owner
}

/**
 * @param {Iterable<unknown>} records
 * @returns {Record<string, CommentPinState>}
 */
export function commentPinsByKey(records) {
  /** @type {Record<string, CommentPinState>} */
  const pins = {}
  for (const record of records) {
    const normalized = normalizeCommentPinRecord(record)
    if (normalized === null) continue
    const { _id, ...pinState } = normalized
    pins[_id] = pinState
  }
  return pins
}

/**
 * The saved records that merging `incoming` into them changes, see
 * `mergeCommentPins`.
 * @param {Iterable<unknown>} saved
 * @param {Iterable<unknown>} incoming
 * @returns {CommentPinRecord[]}
 */
export function changedCommentPinRecords(saved, incoming) {
  const current = commentPinsByKey(saved)
  const merged = mergeCommentPins(current, commentPinsByKey(incoming))
  return Object.entries(merged)
    .filter(([_id, pinState]) => JSON.stringify(pinState) !== JSON.stringify(current[_id]))
    .map(([_id, pinState]) => ({ _id, ...pinState }))
}
