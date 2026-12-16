import { reactive, shallowReactive } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { SyncEvents } from '../../constants'
import { commentRatingId } from '../../commentRatings'
import { DBCommentRatingHandlers } from '../../datastores/handlers/index'
import { performYouTubeCommentAction } from './api/youtube-account'
import { countWithOwn, createAccountActionState, getChangeCount } from './accountActionState'
import { ERROR_TOAST_ICON, showToast } from './utils'

/**
 * The ratings YouTube confirmed for the sign-in in use, by ID, as saved in
 * the comment ratings datastore, see `src/commentRatings.js`.
 * @type {Map<string, import('../../commentRatings').CommentRating>}
 */
const stored = shallowReactive(new Map())
/** @type {string | null} */
let loadedSignInId = null
/** @type {Promise<unknown>} the error of a failed read, or null */
let loading = Promise.resolve(null)
let listening = false
/**
 * What other windows changed while a read is under way, which is newer than
 * its snapshot: the ratings they saved and removed, or whether they removed
 * `all` of the sign-in's.
 * @type {{ saved: Set<string>, removed: Set<string>, all: boolean } | null}
 */
let changedDuringRead = null

/**
 * Reads the saved ratings once per sign-in. Those of earlier sign-ins stay
 * hidden until the limit drops them, as sign-out deletes them already.
 * @param {string} signInId
 */
function load(signInId) {
  if (loadedSignInId === signInId) return loading
  loadedSignInId = signInId
  const changed = { saved: new Set(), removed: new Set(), all: false }
  changedDuringRead = changed
  loading = (async () => {
    let ratings
    try {
      ratings = await DBCommentRatingHandlers.find()
    } finally {
      if (changedDuringRead === changed) changedDuringRead = null
    }
    if (loadedSignInId !== signInId) return null
    // The snapshot replaces what earlier reads left, except for newer changes.
    for (const id of stored.keys()) {
      if (!changed.saved.has(id)) stored.delete(id)
    }
    if (!changed.all) {
      for (const rating of ratings) {
        const id = rating._id
        if (rating.signInId === signInId && !changed.saved.has(id) && !changed.removed.has(id)) stored.set(id, rating)
      }
    }
    // After filling them, so the changes made since the read apply on top.
    if (!listening) {
      listening = true
      DBCommentRatingHandlers.onChange(applyChange)
    }
    return null
  })().catch(error => {
    console.error('Could not load the comment ratings', error)
    // The next use reads them again.
    if (loadedSignInId === signInId) loadedSignInId = null
    return error
  })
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
      for (const id of data.removed) evict(id)
      if (data.rating.signInId === loadedSignInId) {
        changedDuringRead?.saved.add(data.rating._id)
        stored.set(data.rating._id, data.rating)
        refresh(data.rating._id)
      }
      break
    case SyncEvents.GENERAL.DELETE_MULTIPLE:
      for (const id of data) forget(id)
      break
    // A sign-in ended, see `deleteSignIn`
    case SyncEvents.GENERAL.DELETE_ALL:
      if (data !== loadedSignInId) break
      if (changedDuringRead) changedDuringRead.all = true
      stored.clear()
      ratings.forgetAll()
      for (const id of [...shownCounts.keys()]) {
        if (!ratings.isPending(id)) shownCounts.delete(id)
      }
      break
  }
}

/**
 * Forgets a rating that another window took back.
 * @param {string} id
 */
function forget(id) {
  stored.delete(id)
  changedDuringRead?.removed.add(id)
  changedDuringRead?.saved.delete(id)
  refresh(id)
}

/**
 * Forgets a rating the limit dropped. YouTube still has it, so a change of it
 * still going out continues from what YouTube confirmed.
 * @param {string} id
 */
function evict(id) {
  stored.delete(id)
  changedDuringRead?.removed.add(id)
  changedDuringRead?.saved.delete(id)
  if (!ratings.isPending(id)) refresh(id)
}

/**
 * Shows the saved rating again after it changed elsewhere. A rating still
 * going out keeps the count it was made with.
 * @param {string} id
 */
function refresh(id) {
  ratings.forget(id)
  if (!ratings.isPending(id)) shownCounts.delete(id)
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
  const error = await load(account.signInId)
  if (error) {
    showToast({ message: i18n.global.t('YouTube Account.Rating Failed', { error: error?.message ?? String(error) }), icon: ERROR_TOAST_ICON })
    return
  }
  const previous = ratings.get(id)
  // Saved with this change, as later clicks replace the shown one.
  const count = getChangeCount(getKnownCount(id), likeCount, ratings.confirmed(id) === 'LIKE')
  shownCounts.set(id, count)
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
    /** @type {import('../../commentRatings').CommentRating} */
    const rating = {
      _id: id,
      signInId: account.signInId,
      pageId: account.pageId ?? '',
      commentId,
      rating: next,
      count: count.count,
      includesOwn: count.includesOwn,
      ratedAt: Date.now()
    }
    stored.set(id, rating)
    DBCommentRatingHandlers.save(rating)
      // The oldest ones go beyond the limit.
      .then(removed => removed.forEach(evict))
      .catch(error => console.error('Could not save the comment rating', error))
  })
}
