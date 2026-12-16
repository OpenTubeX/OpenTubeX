// @ts-check

/**
 * The comment ratings datastore keeps the ratings YouTube confirmed for the
 * signed-in YouTube account, one document per channel and comment, with the
 * like count each was made with. Comments load without the account, so these
 * are the only ratings the app knows. A new sign-in starts without any, and
 * signing out deletes them.
 * @typedef {object} CommentRating
 * @property {string} _id see {@link commentRatingId}
 * @property {string} signInId the sign-in's `signInId`
 * @property {string} pageId the channel's page ID, empty for the Google account's own
 * @property {string} commentId
 * @property {'LIKE' | 'DISLIKE'} rating
 * @property {number | null} count the public like count shown when it was made
 * @property {boolean} includesOwn whether that count included the account's earlier like
 * @property {number} ratedAt
 */

/** The ratings kept, the oldest going first. Enough for a long time of rating. */
export const MAX_COMMENT_RATINGS = 2000

/**
 * @param {string} signInId
 * @param {string} pageId
 * @param {string} commentId
 */
export function commentRatingId(signInId, pageId, commentId) {
  return `${signInId}\n${pageId}\n${commentId}`
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !value.includes('\n')

/**
 * Whether a window's write is a valid rating.
 * @param {any} rating
 * @returns {rating is CommentRating}
 */
export function isCommentRating(rating) {
  return rating !== null && typeof rating === 'object' && !Array.isArray(rating) &&
    // Nothing besides the rating, so windows store and send no other data.
    Object.keys(rating).length === 8 &&
    isId(rating.signInId) && (rating.pageId === '' || isId(rating.pageId)) && isId(rating.commentId) &&
    rating._id === commentRatingId(rating.signInId, rating.pageId, rating.commentId) &&
    (rating.rating === 'LIKE' || rating.rating === 'DISLIKE') &&
    (rating.count === null || (typeof rating.count === 'number' && Number.isFinite(rating.count) && rating.count >= 0)) &&
    typeof rating.includesOwn === 'boolean' &&
    // Not later than now, so that the oldest ratings go first.
    Number.isSafeInteger(rating.ratedAt) && rating.ratedAt >= 0 && rating.ratedAt <= Date.now()
}

/**
 * @param {unknown} ids
 * @returns {ids is string[]}
 */
export function isCommentRatingIdList(ids) {
  // No more than the datastore keeps, of IDs no longer than its own.
  return Array.isArray(ids) && ids.length <= MAX_COMMENT_RATINGS &&
    ids.every(id => typeof id === 'string' && id.length <= 3 * 256 + 2)
}
