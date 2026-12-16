import { reactive, shallowReactive } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { SyncEvents } from '../../constants'
import { commentRatingId } from '../../commentRatings'
import { DBCommentRatingHandlers } from '../../datastores/handlers/index'
import { performYouTubeCommentAction } from './api/youtube-account'
import { countWithOwn, createAccountActionState, getChangeCount } from './accountActionState'

/**
 * The ratings YouTube confirmed for the sign-in in use, by ID, as saved in
 * the comment ratings datastore, see `src/commentRatings.js`.
 * @type {Map<string, import('../../commentRatings').CommentRating>}
 */
const stored = shallowReactive(new Map())
/** @type {string | null} */
let loadedSignInId = null
/** @type {Promise<void>} */
let loading = Promise.resolve()
let listening = false

/**
 * Reads the saved ratings once per sign-in, and deletes those of earlier ones.
 * @param {string} signInId
 */
function load(signInId) {
  if (loadedSignInId === signInId) return loading
  loadedSignInId = signInId
  loading = (async () => {
    const ratings = await DBCommentRatingHandlers.find()
    if (loadedSignInId !== signInId) return
    stored.clear()
    const earlier = []
    for (const rating of ratings) {
      if (rating.signInId === signInId) stored.set(rating._id, rating)
      else earlier.push(rating._id)
    }
    // After filling them, so the changes made since the read apply on top.
    if (!listening) {
      listening = true
      DBCommentRatingHandlers.onChange(applyChange)
    }
    if (earlier.length > 0) await DBCommentRatingHandlers.delete(earlier)
  })().catch(error => console.error('Could not load the comment ratings', error))
  return loading
}

/**
 * Applies another window's change.
 * @param {number} event
 * @param {any} data
 */
function applyChange(event, data) {
  switch (event) {
    case SyncEvents.GENERAL.UPSERT:
      for (const id of data.removed) forget(id)
      if (data.rating.signInId === loadedSignInId) {
        forget(data.rating._id)
        stored.set(data.rating._id, data.rating)
      }
      break
    case SyncEvents.GENERAL.DELETE_MULTIPLE:
      for (const id of data) forget(id)
      break
    case SyncEvents.GENERAL.DELETE_ALL:
      stored.clear()
      ratings.forgetAll()
      for (const id of [...shownCounts.keys()]) {
        if (!ratings.isPending(id)) shownCounts.delete(id)
      }
      break
  }
}

/**
 * Forgets a rating, also as made here, unless it is still going out.
 * @param {string} id
 */
function forget(id) {
  stored.delete(id)
  if (ratings.isPending(id)) return
  ratings.forget(id)
  shownCounts.delete(id)
}

const ratings = createAccountActionState(id => stored.get(id)?.rating ?? null)

/**
 * The like count each rating made here was made with, by ID.
 * @type {Map<string, import('./accountActionState').ShownCount>}
 */
const shownCounts = reactive(new Map())

/** @param {string} id */
function getKnownCount(id) {
  return shownCounts.has(id) ? shownCounts.get(id) : stored.get(id) ?? null
}

/**
 * The ID of the rating of the channel in use, which keeps its own ratings
 * apart from the other channels of the sign-in.
 * @param {import('./api/youtube-account').YouTubeAccount | null} account
 * @param {string} commentId
 */
function getId(account, commentId) {
  const signInId = account?.signInId
  if (typeof signInId !== 'string') return null
  load(signInId)
  return commentRatingId(signInId, account.pageId ?? '', commentId)
}

/**
 * The rating of the channel in use, as made here.
 * @param {string} commentId
 * @returns {'LIKE' | 'DISLIKE' | null}
 */
export function getCommentRating(commentId) {
  const id = getId(store.getters.getYouTubeAccount, commentId)
  return id === null ? null : ratings.get(id)
}

/**
 * The like count with the like the channel in use made here.
 * @param {string} commentId
 * @param {number} likeCount as loaded
 */
export function getShownCommentLikeCount(commentId, likeCount) {
  const id = getId(store.getters.getYouTubeAccount, commentId)
  if (id === null) return likeCount
  return countWithOwn(getKnownCount(id), likeCount, ratings.get(id) === 'LIKE') ?? likeCount
}

/**
 * Likes or dislikes a comment, or takes the rating back when it has it.
 * @param {string} commentId
 * @param {import('./api/youtube-account-parsers').YouTubeCommentTarget} target
 * @param {'LIKE' | 'DISLIKE'} type
 * @param {number} likeCount the like count as loaded
 */
export async function rateComment(commentId, target, type, likeCount) {
  // Rates as the channel that clicked, even after a switch while it goes out.
  const account = store.getters.getYouTubeAccount
  const id = getId(account, commentId)
  if (id === null) return
  // From the saved rating, which decides how to take it back.
  await load(account.signInId)
  const previous = ratings.get(id)
  shownCounts.set(id, getChangeCount(getKnownCount(id), likeCount, ratings.confirmed(id) === 'LIKE'))
  const next = previous === type ? null : type
  ratings.change(id, next, confirmed => {
    // Liking replaces a dislike and the reverse, like on YouTube.
    const action = next === 'LIKE' ? 'like' : next === 'DISLIKE' ? 'dislike' : confirmed === 'LIKE' ? 'unlike' : 'undislike'
    return performYouTubeCommentAction(action, commentId, target, account)
  }, error => i18n.global.t('YouTube Account.Rating Failed', { error }), () => {
    // Signing out meanwhile deleted the ratings.
    if (store.getters.getYouTubeAccount?.signInId !== account.signInId) return
    if (next === null) {
      stored.delete(id)
      DBCommentRatingHandlers.delete([id]).catch(error => console.error('Could not save the comment rating', error))
      return
    }
    const count = shownCounts.get(id)
    /** @type {import('../../commentRatings').CommentRating} */
    const rating = {
      _id: id,
      signInId: account.signInId,
      pageId: account.pageId ?? '',
      commentId,
      rating: next,
      count: count?.count ?? null,
      includesOwn: count?.includesOwn ?? false,
      ratedAt: Date.now()
    }
    stored.set(id, rating)
    DBCommentRatingHandlers.save(rating)
      // The oldest ones go beyond the limit.
      .then(removed => removed.forEach(forget))
      .catch(error => console.error('Could not save the comment rating', error))
  })
}
