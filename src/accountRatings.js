// @ts-check

/**
 * What the signed-in YouTube account rated or voted for: comments, videos and
 * posts it liked or disliked, and the choice it voted for in a poll or
 * answered in a quiz.
 * @typedef {'comment' | 'video' | 'post' | 'poll'} AccountRatingKind
 */

/** @type {readonly AccountRatingKind[]} */
export const ACCOUNT_RATING_KINDS = Object.freeze(['comment', 'video', 'post', 'poll'])

/** The most choices a poll has, with room to spare. */
const MAX_POLL_CHOICE = 99

/**
 * The account ratings datastore keeps the ratings YouTube confirmed for the
 * signed-in YouTube account, one document per channel and item, with the
 * count each was made with. Content loads without the account, so these are
 * the ratings the app knows, unless it may read them from YouTube. A new
 * sign-in starts without any, and signing out deletes them.
 * @typedef {object} AccountRating
 * @property {string} _id see {@link accountRatingId}
 * @property {string} signInId the sign-in's `signInId`
 * @property {string} pageId the channel's page ID, empty for the Google account's own
 * @property {AccountRatingKind} kind
 * @property {string} itemId the comment, video, or post ID
 * @property {'LIKE' | 'DISLIKE' | number} rating the choice's index for polls
 * @property {number | null} count the public like count shown when it was made, the vote count for polls
 * @property {boolean} includesOwn whether that count included the account's earlier like or vote
 * @property {number} ratedAt
 */

/** The ratings kept, the oldest going first. Enough for a long time of rating. */
export const MAX_ACCOUNT_RATINGS = 5000

/**
 * @param {string} signInId
 * @param {string} pageId
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 */
export function accountRatingId(signInId, pageId, kind, itemId) {
  return `${signInId}\n${pageId}\n${kind}\n${itemId}`
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.includes('\n')

/**
 * @param {AccountRatingKind} kind
 * @param {unknown} rating
 */
const isRatingOf = (kind, rating) => kind === 'poll'
  ? Number.isSafeInteger(rating) && /** @type {number} */ (rating) >= 0 && /** @type {number} */ (rating) <= MAX_POLL_CHOICE
  : rating === 'LIKE' || rating === 'DISLIKE'

/**
 * Whether a window's write is a valid rating.
 * @param {any} rating
 * @returns {rating is AccountRating}
 */
export function isAccountRating(rating) {
  return rating !== null && typeof rating === 'object' && !Array.isArray(rating) &&
    // Nothing besides the rating, so windows store and send no other data.
    Object.keys(rating).length === 9 &&
    isId(rating.signInId) && (rating.pageId === '' || isId(rating.pageId)) &&
    ACCOUNT_RATING_KINDS.includes(rating.kind) && isId(rating.itemId) &&
    rating._id === accountRatingId(rating.signInId, rating.pageId, rating.kind, rating.itemId) &&
    isRatingOf(rating.kind, rating.rating) &&
    (rating.count === null || (typeof rating.count === 'number' && Number.isFinite(rating.count) && rating.count >= 0)) &&
    typeof rating.includesOwn === 'boolean' &&
    // Not later than now, so that the oldest ratings go first.
    Number.isSafeInteger(rating.ratedAt) && rating.ratedAt >= 0 && rating.ratedAt <= Date.now()
}

/**
 * @param {unknown} ids
 * @returns {ids is string[]}
 */
export function isAccountRatingIdList(ids) {
  // No more than the datastore keeps, of IDs no longer than its own.
  return Array.isArray(ids) && ids.length <= MAX_ACCOUNT_RATINGS &&
    ids.every(id => typeof id === 'string' && id.length <= 3 * 256 + 10)
}
