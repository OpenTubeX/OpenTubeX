// @ts-check
// What cards do besides their menu: revealing blocked entries, showing the
// original of a changed title, listing the channels of a collaboration, AI
// summaries, and rating, voting and translating on posts.
import store from '../../renderer/store/index'
import { getLocalVideoChannels } from '../../renderer/helpers/api/lazyVideoLookups'
import { answerQuiz, getPollVote, ratePost, togglePollVote } from '../../renderer/helpers/postInteractions'
import { setRssFeedItemsSeen } from '../../renderer/helpers/rssFeeds'
import { menuApi, resolveTarget, toggleDeArrow } from '../actions/menus.js'
import { repairApi } from '../actions/repair.js'
import { shareApi } from '../actions/share.js'
import { collaborators, imageUrl } from '../format/details.js'
import { revealEntry, unwrapEntry } from '../format/filters.js'
import { canRatePost } from '../format/posts.js'
import { postSource } from '../format/richText.js'
import { toggleTranslation } from '../format/translations.js'
import { listApi, listSlices } from '../lists.js'
import { pageApi } from '../pages/registry.js'

/** @typedef {{ list: string, key: string, shared?: boolean }} PostTarget `shared` is the post inside one that shares it */

/** @param {PostTarget} target */
function postOf(target) {
  const { data, context } = resolveTarget(target)
  const { entry } = unwrapEntry(data, context)
  return target.shared ? entry.postContent.content : entry
}

export const itemSlices = listSlices

export const itemsApi = {
  ...listApi,
  ...pageApi,
  ...menuApi,
  ...repairApi,
  ...shareApi,
  /** Shows a blocked entry until the app closes. @param {{ list: string, key: string }} target */
  'item.reveal': target => {
    const { data, context } = resolveTarget(target)
    revealEntry(data, context)
  },
  /**
   * Opening an entry marks it as seen, unless its tab is incognito. A video
   * does that itself once it plays.
   * @param {{ list: string, key: string, incognito?: boolean }} target
   */
  'item.opened': async target => {
    const { data, context } = resolveTarget(target)
    if (context.incognito) return
    const { type, entry } = unwrapEntry(data, context)
    if (type === 'community') await store.dispatch('markSubscriptionPostAsSeen', entry.postId)
    else if (type === 'media' && entry.isNew === true) (context.setSeen ?? setRssFeedItemsSeen)([entry], true)
  },
  /** Switches between DeArrow's and the creator's title and thumbnail. @param {{ videoId: string }} input */
  'item.toggleDeArrow': ({ videoId }) => { toggleDeArrow(videoId) },
  /** The channels that made a video together. @param {{ videoId: string }} input */
  'item.channels': async ({ videoId }) => {
    let channels = collaborators.get(videoId)
    if (!channels) {
      channels = await getLocalVideoChannels(videoId)
      if (channels?.length) collaborators.set(videoId, channels)
    }
    return (channels ?? []).map((/** @type {any} */ channel) => ({
      id: channel.id,
      name: channel.name,
      detail: channel.subtitle || null,
      avatar: imageUrl(channel.thumbnail),
      route: store.getters.getDisableChannelLinks ? null : `/channel/${channel.id}`,
    }))
  },
  /** YouTube's AI summary as paragraphs, null when the video has none. @param {{ videoId: string }} input */
  'item.summary': async ({ videoId }) => (await import('../../renderer/helpers/api/local')).getLocalVideoSummary(videoId),

  /** Rating again takes the rating back. @param {PostTarget & { rating: 'LIKE' | 'DISLIKE' }} input */
  'post.rate': async ({ rating, ...target }) => {
    const post = postOf(target)
    if (canRatePost(post)) await ratePost(post.postId, post.authorId, rating, post.voteCount)
  },
  /** Votes in a poll, or takes the vote back, and answers a quiz once. @param {PostTarget & { choice: number }} input */
  'post.vote': async ({ choice, ...target }) => {
    const post = postOf(target)
    const poll = post.postContent
    if (!canRatePost(post)) return
    if (poll.type !== 'quiz') await togglePollVote(post.postId, post.authorId, choice, poll.totalVotes ?? 0)
    else if (getPollVote(post.postId) === null) await answerQuiz(post.postId, post.authorId, choice, Boolean(poll.content[choice].isCorrect), poll.totalVotes ?? 0)
  },
  /** Shows the translation of a post, or its original again. @param {PostTarget} target */
  'post.translate': target => toggleTranslation('post', postSource(postOf(target).postText)),
}
