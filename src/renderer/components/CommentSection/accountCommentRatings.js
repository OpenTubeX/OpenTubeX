import { onScopeDispose } from 'vue'

import store from '../../store/index'
import { getYouTubeCommentRatings } from '../../helpers/api/youtube-account'
import { createVideoCommentsContinuation } from '../../helpers/api/youtube-account-parsers'
import { startAccountRatingsRead } from '../../helpers/accountRatings'
import { getYouTubeSyncKey } from '../../helpers/youtube-account-state'

/**
 * @typedef {object} PageChain the TV client's pages of comments or replies, read as far as the app loaded its own
 * @property {string | null} continuation the next page, null before the first page of replies is known or after the last
 * @property {number} wanted
 * @property {number} read
 */

/**
 * Reads the account's ratings of a video's comments from YouTube, when the
 * setting allows it. The TV client, which the account works with, lacks much
 * of what the comments show, so it reads its own pages alongside the ones the
 * app loads, a page for each page, and the ratings apply by comment ID.
 * @param {() => string} getVideoId
 * @param {() => boolean} getNewestFirst
 */
export function useAccountCommentRatings(getVideoId, getNewestFirst) {
  /**
   * @type {{
   *   read: NonNullable<ReturnType<typeof startAccountRatingsRead>>,
   *   comments: PageChain,
   *   replies: Map<string, PageChain>,
   *   reading: boolean
   * } | null}
   */
  let state = null

  // The pages of comments the app loaded, which the reads follow.
  let pagesLoaded = 0

  onScopeDispose(() => { state = null })

  /**
   * Starts reading anew, as far as the loaded comments go, when the setting
   * turned on, the channel changed, or a read failed since.
   * @returns {boolean} whether reading is allowed
   */
  function ensureState() {
    if (state && isCurrent(state)) return true
    const read = pagesLoaded > 0 ? startAccountRatingsRead() : null
    state = read && {
      read,
      comments: { continuation: createVideoCommentsContinuation(getVideoId(), getNewestFirst()), wanted: pagesLoaded, read: 0 },
      replies: new Map(),
      reading: false
    }
    return state !== null
  }

  /**
   * A page of the video's comments loaded.
   * @param {boolean} more whether it continued the loaded ones, rather than starting anew
   */
  function pageLoaded(more) {
    pagesLoaded = more ? pagesLoaded + 1 : 1
    if (!more) state = null
    if (!ensureState()) return
    state.comments.wanted = pagesLoaded
    readPages()
  }

  /**
   * A page of a comment's replies loaded.
   * @param {string} commentId
   */
  function repliesLoaded(commentId) {
    if (!ensureState()) return
    let chain = state.replies.get(commentId)
    if (!chain) {
      chain = { continuation: null, wanted: 0, read: 0 }
      state.replies.set(commentId, chain)
    }
    chain.wanted++
    readPages()
  }

  /**
   * Whether the setting still allows reading, as the same channel.
   * @param {NonNullable<typeof state>} current
   */
  const isCurrent = current => store.getters.getYouTubeAccountLoadRatings === true &&
    getYouTubeSyncKey(store.getters.getYouTubeAccount) === getYouTubeSyncKey(current.read.account)

  /** @param {PageChain} chain */
  const hasPageToRead = chain => chain.read < chain.wanted && chain.continuation !== null

  async function readPages() {
    const current = state
    if (!current || current.reading) return
    current.reading = true
    try {
      for (;;) {
        const chain = hasPageToRead(current.comments)
          ? current.comments
          : [...current.replies.values()].find(hasPageToRead)
        if (!chain) break
        // Turned off or switched channels meanwhile: nothing more goes out.
        if (!isCurrent(current)) {
          if (state === current) state = null
          break
        }
        const page = await getYouTubeCommentRatings(chain.continuation, current.read.account)
        if (state !== current) return
        current.read.apply('comment', page.ratings)
        for (const [commentId, continuation] of page.replyContinuations) {
          const replies = current.replies.get(commentId)
          if (!replies) {
            current.replies.set(commentId, { continuation, wanted: 0, read: 0 })
          } else if (replies.read === 0 && replies.continuation === null) {
            replies.continuation = continuation
          }
        }
        chain.continuation = page.continuation
        chain.read++
      }
    } catch (error) {
      // The comments show the ratings made here instead.
      console.warn('Could not read the comment ratings from YouTube', error)
      if (state === current) state = null
    } finally {
      current.reading = false
    }
  }

  return { pageLoaded, repliesLoaded }
}
