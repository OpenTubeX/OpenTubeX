import { reactive, shallowReactive, watch } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { SyncEvents } from '../../constants'
import { accountRatingId } from '../../accountRatings'
import { DBAccountRatingHandlers } from '../../datastores/handlers/index'
import { getCurrentYouTubeAccount, performYouTubeCommentAction, rateYouTubeVideo } from './api/youtube-account'
import { countWithOwn, createAccountActionState, getChangeCount } from './accountActionState'
import { getYouTubeSyncKey } from './youtube-account-state'
import { ERROR_TOAST_ICON, showToast } from './utils'

/**
 * @typedef {import('../../accountRatings').AccountRatingKind} AccountRatingKind
 * @typedef {'LIKE' | 'DISLIKE' | number} AccountRatingValue the choice's index for polls
 * @typedef {import('./api/youtube-account').YouTubeAccount} YouTubeAccount
 */

/**
 * The ratings YouTube confirmed for the sign-in in use, by ID, as saved in
 * the account ratings datastore, see `src/accountRatings.js`.
 * @type {Map<string, import('../../accountRatings').AccountRating>}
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
      ratings = await DBAccountRatingHandlers.find()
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
      DBAccountRatingHandlers.onChange(applyChange)
    }
    return null
  })().catch(error => {
    console.error('Could not load the account ratings', error)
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
        // Newer than reads from YouTube that started before it.
        changedAt.set(data.rating._id, ++changeCount)
        stored.set(data.rating._id, data.rating)
        fromAccount.delete(data.rating._id)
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
      fromAccount.clear()
      ratings.forgetAll()
      for (const counts of [shownCounts, secondaryCounts]) {
        for (const id of [...counts.keys()]) {
          if (!ratings.isPending(id)) counts.delete(id)
        }
      }
      break
  }
}

/**
 * Forgets a rating that another window took back.
 * @param {string} id
 */
function forget(id) {
  changedAt.set(id, ++changeCount)
  stored.delete(id)
  fromAccount.delete(id)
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
 * Shows the known rating again after it changed elsewhere. A rating still
 * going out keeps the count it was made with.
 * @param {string} id
 */
function refresh(id) {
  ratings.forget(id)
  if (!ratings.isPending(id)) {
    shownCounts.delete(id)
    secondaryCounts.delete(id)
  }
}

/**
 * The ratings read from YouTube with the account, by ID, null for none. Only
 * shown while the setting allows reading them, and newer than the saved ones.
 * @type {Map<string, AccountRatingValue | null>}
 */
const fromAccount = shallowReactive(new Map())
/** The ratings read from YouTube that are kept, the oldest going first. */
const MAX_FROM_ACCOUNT = 5000

const readsFromAccount = () => store.getters.getYouTubeAccountLoadRatings === true

/**
 * The ratings whose counts were made with a rating read from YouTube, while a
 * change of them still went out when reading turned off.
 * @type {Set<string>}
 */
const countsFromAccount = new Set()

// Turning it off shows only the ratings made here again.
watch(readsFromAccount, reads => {
  if (reads) return
  for (const id of fromAccount.keys()) {
    // Including what a failed change would return to.
    ratings.hideConfirmed(id)
    // Counts made with a rating read from YouTube count it. A change still
    // going out keeps them if it goes through, see `changeAccountRating`.
    if (ratings.isPending(id)) {
      countsFromAccount.add(id)
    } else {
      shownCounts.delete(id)
      secondaryCounts.delete(id)
    }
  }
  fromAccount.clear()
})

/**
 * Counts each change made here, so that a read from YouTube that started
 * before one doesn't replace it.
 */
let changeCount = 0
/** @type {Map<string, number>} */
const changedAt = new Map()

/** @param {string} id */
function getKnown(id) {
  if (readsFromAccount() && fromAccount.has(id)) return fromAccount.get(id)
  return stored.get(id)?.rating ?? null
}

const ratings = createAccountActionState(getKnown)

/**
 * The count each rating made here was made with, by ID: the like count, or
 * the vote count for polls.
 * @type {Map<string, import('./accountActionState').ShownCount>}
 */
const shownCounts = reactive(new Map())
/**
 * The dislike count each video rating made here was made with, by ID. Not
 * saved, as the counts come from estimates that rarely include it.
 * @type {Map<string, import('./accountActionState').ShownCount>}
 */
const secondaryCounts = reactive(new Map())

/** @param {string} id */
function getKnownCount(id) {
  if (shownCounts.has(id)) return shownCounts.get(id)
  // Counts load after YouTube had the rating, so they include it.
  if (readsFromAccount() && fromAccount.has(id)) return null
  return stored.get(id) ?? null
}

/**
 * Whether a rating adds to the count the rating is made with.
 * @param {AccountRatingKind} kind
 * @param {AccountRatingValue | null} value
 */
const addsToCount = (kind, value) => kind === 'poll' ? value !== null : value === 'LIKE'

/**
 * The ID of the rating of a channel, which keeps its own ratings apart from
 * the other channels of the sign-in.
 * @param {YouTubeAccount | null} account
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 */
function getId(account, kind, itemId) {
  const signInId = account?.signInId
  if (typeof signInId !== 'string') return null
  load(signInId)
  return accountRatingId(signInId, account.pageId ?? '', kind, itemId)
}

/**
 * The IDs of an item's ratings by the channels of the sign-in in use, the
 * channel in use first.
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @returns {string[]}
 */
function getChannelIds(kind, itemId) {
  const account = store.getters.getYouTubeAccount
  const id = getId(account, kind, itemId)
  if (id === null) return []
  const ids = new Set([id])
  for (const profile of account.profiles ?? []) ids.add(accountRatingId(account.signInId, profile.pageId ?? '', kind, itemId))
  return [...ids]
}

/**
 * The count with the ratings each channel of the sign-in made here, which the
 * loaded count lacks, unless it loaded since.
 * @param {string[]} ids see `getChannelIds`
 * @param {number | null} count as loaded
 * @param {(id: string) => import('./accountActionState').ShownCount | null | undefined} getCount the count the rating was made with
 * @param {(id: string) => boolean} hasOwn whether the rating adds to the count
 */
function countWithChannels(ids, count, getCount, hasOwn) {
  if (count == null || ids.length === 0) return count
  let shown = count
  for (const id of ids) shown += countWithOwn(getCount(id), count, hasOwn(id)) - count
  return Math.max(0, shown)
}

/**
 * The rating of the channel in use, as made here or read from YouTube.
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @returns {AccountRatingValue | null}
 */
export function getAccountRating(kind, itemId) {
  const id = getId(store.getters.getYouTubeAccount, kind, itemId)
  return id === null ? null : ratings.get(id)
}

/**
 * The count with the ratings the channels of the sign-in made here: the like
 * count, or the vote count for polls.
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @param {number | null} count as loaded
 */
export function getShownAccountCount(kind, itemId, count) {
  return countWithChannels(getChannelIds(kind, itemId), count, getKnownCount, id => addsToCount(kind, ratings.get(id)))
}

/**
 * Changes the rating of the channel in use, which rates even after a switch
 * while it goes out.
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @param {(previous: AccountRatingValue | null) => AccountRatingValue | null | undefined} getNext undefined to leave it
 * @param {number | null} count the like or vote count as loaded
 * @param {(confirmed: AccountRatingValue | null, next: AccountRatingValue | null, account: YouTubeAccount) => Promise<void>} send
 *   changes YouTube's rating, as last confirmed, to `next`
 * @param {(error: string) => string} failedMessage
 * @param {object} [options]
 * @param {number | null} [options.dislikeCount] a video's dislike count as loaded
 * @param {(next: AccountRatingValue | null) => void} [options.onSent]
 */
export async function changeAccountRating(kind, itemId, getNext, count, send, failedMessage, { dislikeCount, onSent } = {}) {
  const account = store.getters.getYouTubeAccount
  const id = getId(account, kind, itemId)
  if (id === null) return
  // From the saved rating, which decides how to take it back.
  const error = await load(account.signInId)
  if (error) {
    showToast({ message: failedMessage(error?.message ?? String(error)), icon: ERROR_TOAST_ICON })
    return
  }
  const next = getNext(ratings.get(id))
  if (next === undefined) return
  const confirmed = ratings.confirmed(id)
  // Saved with this change, as later clicks replace the shown one.
  // A count loaded after YouTube had a rating read from it includes that rating.
  const readFromAccount = readsFromAccount() && fromAccount.has(id)
  const known = getKnownCount(id) ?? (readFromAccount ? { count, includesOwn: addsToCount(kind, confirmed) } : null)
  const shownCount = getChangeCount(known, count, addsToCount(kind, confirmed))
  shownCounts.set(id, shownCount)
  if (dislikeCount !== undefined) {
    const knownDislikes = secondaryCounts.get(id) ?? (readFromAccount ? { count: dislikeCount, includesOwn: confirmed === 'DISLIKE' } : null)
    secondaryCounts.set(id, getChangeCount(knownDislikes, dislikeCount, confirmed === 'DISLIKE'))
  }
  changedAt.set(id, ++changeCount)
  ratings.change(id, next, confirmed => send(confirmed, next, account), failedMessage, () => {
    countsFromAccount.delete(id)
    onSent?.(next)
    saveConfirmed(account, kind, itemId, id, next, shownCount)
  }, last => {
    // It returns to a rating read from YouTube, which is no longer shown,
    // unless a later change goes through.
    if (!last || !countsFromAccount.delete(id)) return
    shownCounts.delete(id)
    secondaryCounts.delete(id)
  })
}

/**
 * Saves a rating YouTube confirmed.
 * @param {YouTubeAccount} account the sign-in and channel that made it
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @param {string} id
 * @param {AccountRatingValue | null} value
 * @param {import('./accountActionState').ShownCount} shownCount
 */
function saveConfirmed(account, kind, itemId, id, value, shownCount) {
  // Signing out meanwhile deleted the ratings.
  if (store.getters.getYouTubeAccount?.signInId !== account.signInId) return
  // Saved now, which is newer than reads from YouTube that started before.
  changedAt.set(id, ++changeCount)
  fromAccount.delete(id)
  if (value === null) {
    stored.delete(id)
    DBAccountRatingHandlers.delete([id]).catch(error => console.error('Could not save the account rating', error))
    return
  }
  /** @type {import('../../accountRatings').AccountRating} */
  const rating = {
    _id: id,
    signInId: account.signInId,
    pageId: account.pageId ?? '',
    kind,
    itemId,
    rating: value,
    count: shownCount.count,
    includesOwn: shownCount.includesOwn,
    ratedAt: Date.now()
  }
  stored.set(id, rating)
  DBAccountRatingHandlers.save(rating)
    // The oldest ones go beyond the limit.
    .then(removed => removed.forEach(evict))
    .catch(error => console.error('Could not save the account rating', error))
}

/**
 * Starts a rating that the app makes on YouTube some other way, such as
 * liking the videos added to the synced Liked videos playlist. Call before
 * sending it.
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @param {YouTubeAccount} account the sign-in and channel that makes it
 * @returns {(value: AccountRatingValue | null) => Promise<void>} saves the rating once YouTube confirmed it
 */
export function startAccountRatingRecord(kind, itemId, account) {
  const startedAt = changeCount
  return async value => {
    const id = getId(account, kind, itemId)
    if (id === null) return
    // After the saved ratings, which would replace it.
    await load(account.signInId)
    // A rating made or saved meanwhile is newer.
    if (ratings.isPending(id) || (changedAt.get(id) ?? 0) > startedAt) return
    // Without a count, the counts as loaded show, which load after it.
    saveConfirmed(account, kind, itemId, id, value, { count: null, includesOwn: false })
    refresh(id)
  }
}

/**
 * Starts reading ratings from YouTube with the account in use, when the
 * setting allows it.
 * @returns {{ account: YouTubeAccount, apply: (kind: AccountRatingKind, entries: Iterable<[string, AccountRatingValue | null]>) => Promise<void> } | null}
 *   `apply` shows the ratings the read found
 */
export function startAccountRatingsRead() {
  const account = getCurrentYouTubeAccount()
  if (!readsFromAccount() || typeof account?.signInId !== 'string') return null
  const startedAt = changeCount
  const syncKey = getYouTubeSyncKey(account)
  return {
    account,
    async apply(kind, entries) {
      // After the saved ratings, so it can remove those YouTube no longer has.
      // A failed read is tried again, as a later one would bring them back.
      let error = await load(account.signInId)
      for (let attempt = 0; error && attempt < 2; attempt++) error = await load(account.signInId)
      if (error) return
      // Turned off, signed out, or switched channels meanwhile.
      if (!readsFromAccount() || getYouTubeSyncKey(store.getters.getYouTubeAccount) !== syncKey) return
      for (const [itemId, value] of entries) {
        const id = accountRatingId(account.signInId, account.pageId ?? '', kind, itemId)
        // Changes made here since the read started are newer, and the read
        // may lack those still going out.
        if (ratings.isPending(id) || (changedAt.get(id) ?? 0) > startedAt) continue
        // Moves it to the end, so the oldest go first.
        fromAccount.delete(id)
        fromAccount.set(id, value)
        // A saved rating that YouTube no longer has, for example after a
        // change on YouTube, would show again once reading stops.
        if (stored.has(id) && stored.get(id).rating !== value) {
          stored.delete(id)
          changedDuringRead?.removed.add(id)
          DBAccountRatingHandlers.delete([id]).catch(error => console.error('Could not save the account rating', error))
        }
        ratings.forget(id)
      }
      for (const id of fromAccount.keys()) {
        if (fromAccount.size <= MAX_FROM_ACCOUNT) break
        fromAccount.delete(id)
      }
    }
  }
}

/** @param {string} error */
export const ratingFailed = error => i18n.global.t('YouTube Account.Rating Failed', { error })

/**
 * Liking replaces a dislike and the reverse, like on YouTube, and rating the
 * same again takes it back.
 * @param {'LIKE' | 'DISLIKE'} type
 */
const toggleRating = type => previous => previous === type ? null : type

/**
 * The comment and post action that changes a rating.
 * @param {AccountRatingValue | null} next
 * @param {AccountRatingValue | null} confirmed
 * @returns {'like' | 'dislike' | 'unlike' | 'undislike'}
 */
export const ratingAction = (next, confirmed) =>
  next === 'LIKE' ? 'like' : next === 'DISLIKE' ? 'dislike' : confirmed === 'LIKE' ? 'unlike' : 'undislike'

/**
 * Likes or dislikes something, or takes the rating back when it has it.
 * @param {AccountRatingKind} kind
 * @param {string} itemId
 * @param {'LIKE' | 'DISLIKE'} type
 * @param {number | null} likeCount as loaded
 * @param {(confirmed: AccountRatingValue | null, next: AccountRatingValue | null, account: YouTubeAccount) => Promise<void>} send
 * @param {number | null} [dislikeCount] a video's dislike count as loaded
 */
export function toggleAccountRating(kind, itemId, type, likeCount, send, dislikeCount) {
  return changeAccountRating(kind, itemId, toggleRating(type), likeCount, send, ratingFailed, { dislikeCount })
}

/**
 * The rating of a comment by the channel in use.
 * @param {string} commentId
 * @returns {'LIKE' | 'DISLIKE' | null}
 */
export function getCommentRating(commentId) {
  return /** @type {'LIKE' | 'DISLIKE' | null} */ (getAccountRating('comment', commentId))
}

/**
 * The like count with the likes the channels of the sign-in made here.
 * @param {string} commentId
 * @param {number} likeCount as loaded
 */
export function getShownCommentLikeCount(commentId, likeCount) {
  return getShownAccountCount('comment', commentId, likeCount) ?? likeCount
}

/**
 * @param {string} commentId
 * @param {import('./api/youtube-account-parsers').YouTubeCommentTarget} target
 * @param {'LIKE' | 'DISLIKE'} type
 * @param {number} likeCount as loaded
 */
export function rateComment(commentId, target, type, likeCount) {
  return toggleAccountRating('comment', commentId, type, likeCount, (confirmed, next, account) =>
    performYouTubeCommentAction(ratingAction(next, confirmed), commentId, target, account))
}

/**
 * The rating of a video by the channel in use.
 * @param {string} videoId
 * @returns {'LIKE' | 'DISLIKE' | null}
 */
export function getVideoRating(videoId) {
  return /** @type {'LIKE' | 'DISLIKE' | null} */ (getAccountRating('video', videoId))
}

/**
 * The dislike count with the dislikes the channels of the sign-in made here.
 * @param {string} videoId
 * @param {number | null} dislikeCount as loaded
 */
export function getShownVideoDislikeCount(videoId, dislikeCount) {
  return countWithChannels(getChannelIds('video', videoId), dislikeCount, id => secondaryCounts.get(id), id => ratings.get(id) === 'DISLIKE')
}

/**
 * @param {string} videoId
 * @param {'LIKE' | 'DISLIKE'} type
 * @param {number | null} likeCount as loaded
 * @param {number | null} dislikeCount as loaded
 */
export function rateVideo(videoId, type, likeCount, dislikeCount) {
  return toggleAccountRating('video', videoId, type, likeCount, (_confirmed, next, account) =>
    // removelike also removes dislikes.
    rateYouTubeVideo(videoId, next === 'LIKE' || next === 'DISLIKE' ? next : 'INDIFFERENT', account), dislikeCount)
}
