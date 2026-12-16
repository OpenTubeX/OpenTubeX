import { reactive } from 'vue'

import i18n from '../i18n/index'
import { getLocalPollResults } from './api/local'
import { getYouTubeChannelPostRatings, rateYouTubePost, voteInYouTubePoll } from './api/youtube-account'
import {
  changeAccountRating,
  getAccountRating,
  getShownAccountCount,
  ratingAction,
  startAccountRatingsRead,
  toggleAccountRating
} from './accountRatings'
import { getYouTubeSyncKey } from './youtube-account-state'

// Votes in polls, answers to quizzes, and ratings of posts, which the account
// ratings datastore keeps, see `src/accountRatings.js`.

/** @param {string} error */
const voteFailed = error => i18n.global.t('YouTube Account.Vote Failed', { error })

/**
 * The choice the channel in use voted for or answered, if any.
 * @param {string} postId
 * @returns {number | null}
 */
export function getPollVote(postId) {
  return /** @type {number | null} */ (getAccountRating('poll', postId))
}

/**
 * Votes for a choice, which moves an earlier vote, or takes the vote back when
 * the choice has it.
 * @param {string} postId
 * @param {string} channelId the post's channel
 * @param {number} choiceIndex
 * @param {number | null} totalVotes the vote count as loaded
 */
export function togglePollVote(postId, channelId, choiceIndex, totalVotes) {
  return changeAccountRating('poll', postId, previous => previous === choiceIndex ? null : choiceIndex, totalVotes,
    // Voting for another choice moves the vote, and taking it back names the choice.
    (confirmed, next, account) => next === null
      ? voteInYouTubePoll(postId, channelId, /** @type {number} */ (confirmed), false, account)
      : voteInYouTubePoll(postId, channelId, /** @type {number} */ (next), true, account),
    voteFailed, { onSent: next => { if (next !== null) loadPollResults(postId, channelId) } })
}

/**
 * Answers a quiz. Like on YouTube, the answer is final.
 * @param {string} postId
 * @param {string} channelId the post's channel
 * @param {number} choiceIndex
 * @param {boolean} isCorrect
 * @param {number | null} totalVotes the answer count as loaded
 */
export function answerQuiz(postId, channelId, choiceIndex, isCorrect, totalVotes) {
  return changeAccountRating('poll', postId, previous => previous === null ? choiceIndex : undefined, totalVotes,
    (_confirmed, _next, account) => voteInYouTubePoll(postId, channelId, choiceIndex, true, account, isCorrect), voteFailed)
}

/**
 * The vote or answer count with the account's vote or answer made here.
 * @param {string} postId
 * @param {number | null} totalVotes as loaded
 */
export function getShownVoteCount(postId, totalVotes) {
  return getShownAccountCount('poll', postId, totalVotes)
}

/** @type {Map<string, import('./api/youtube-account-parsers').PollChoiceResult[]>} */
const pollResults = reactive(new Map())
const loadingPollResults = new Set()

/**
 * The share of the votes of each choice, once the account voted.
 * @param {string} postId
 */
export function getPollResults(postId) {
  return pollResults.get(postId) ?? null
}

/**
 * Loads the share of the votes of each choice, for a poll the account voted in.
 * @param {string} postId
 * @param {string} channelId
 */
export async function loadPollResults(postId, channelId) {
  // Only the local API can load them. They include both states of each choice, so one load serves later votes too.
  if (!process.env.SUPPORTS_LOCAL_API || pollResults.has(postId) || loadingPollResults.has(postId)) return
  loadingPollResults.add(postId)
  try {
    const results = await getLocalPollResults(postId, channelId)
    if (results) pollResults.set(postId, results)
  } catch (error) {
    // The vote counted, so it shows without the results.
    console.warn('Could not load the results of a poll', error)
  } finally {
    loadingPollResults.delete(postId)
  }
}

/**
 * The account's rating of a post.
 * @param {string} postId
 * @returns {'LIKE' | 'DISLIKE' | null}
 */
export function getPostRating(postId) {
  return /** @type {'LIKE' | 'DISLIKE' | null} */ (getAccountRating('post', postId))
}

/**
 * Likes or dislikes a post, or takes the rating back when it has it.
 * @param {string} postId
 * @param {string} channelId the post's channel
 * @param {'LIKE' | 'DISLIKE'} type
 * @param {number | null} likeCount the like count as loaded
 */
export function ratePost(postId, channelId, type, likeCount) {
  return toggleAccountRating('post', postId, type, likeCount, (confirmed, next, account) =>
    rateYouTubePost(postId, channelId, ratingAction(next, confirmed), account))
}

/**
 * The like count with the account's like made here.
 * @param {string} postId
 * @param {number | null} likeCount as loaded
 */
export function getShownLikeCount(postId, likeCount) {
  return getShownAccountCount('post', postId, likeCount)
}

/** @type {Map<string, Promise<void>>} */
const loadingPostRatings = new Map()

/**
 * Reads the account's ratings of a channel's newest posts from YouTube, when
 * the setting allows it. YouTube tells them only for those posts, without
 * polls, and not the votes in polls.
 * @param {string} channelId
 */
export function loadAccountPostRatings(channelId) {
  const read = startAccountRatingsRead()
  // Only a channel ID browses to the channel's page.
  if (!read || !/^UC[\w-]{22}$/.test(channelId)) return
  const key = `${getYouTubeSyncKey(read.account)}\n${channelId}`
  if (loadingPostRatings.has(key)) return
  const loading = getYouTubeChannelPostRatings(channelId, read.account)
    .then(ratings => read.apply('post', ratings))
    .catch(error => console.warn('Could not read the post ratings from YouTube', error))
    .finally(() => loadingPostRatings.delete(key))
  loadingPostRatings.set(key, loading)
}
