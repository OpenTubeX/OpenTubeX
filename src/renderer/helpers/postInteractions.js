import { reactive } from 'vue'

import store from '../store/index'
import i18n from '../i18n/index'
import { getLocalPollResults } from './api/local'
import { rateYouTubePost, voteInYouTubePoll } from './api/youtube-account'
import { countWithOwn as getCountWithOwn, createAccountActionState, getChangeCount } from './accountActionState'
import { getYouTubeChannelKey } from './youtube-account-state'

// Votes in polls, answers to quizzes, and ratings of posts. Kept in memory,
// as the keys contain the sign-in token, and shared, so a post shows them in
// feeds and on its page alike.
const votes = createAccountActionState()
const ratings = createAccountActionState()

/** @type {Map<string, import('./accountActionState').ShownCount>} */
const shownCounts = reactive(new Map())

/**
 * @param {string} key
 * @param {number | null} count
 * @param {boolean} hadOwn
 */
function rememberCount(key, count, hadOwn) {
  shownCounts.set(key, getChangeCount(shownCounts.get(key), count, hadOwn))
}

/**
 * @param {string} key
 * @param {number | null} count
 * @param {boolean} hasOwn
 */
function countWithOwn(key, count, hasOwn) {
  return getCountWithOwn(shownCounts.get(key), count, hasOwn)
}

/** @param {string} error */
const voteFailed = error => i18n.global.t('YouTube Account.Vote Failed', { error })
/**
 * @param {import('./api/youtube-account').YouTubeAccount | null} account
 * @param {string} postId
 */
function getKey(account, postId) {
  return `${getYouTubeChannelKey(account)}\n${postId}`
}

/**
 * The choice the channel in use voted for or answered here, if any.
 * @param {string} postId
 * @returns {number | null}
 */
export function getPollVote(postId) {
  return votes.get(getKey(store.getters.getYouTubeAccount, postId))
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
  // Votes as the channel that clicked, even after a switch while they go out.
  const account = store.getters.getYouTubeAccount
  const key = getKey(account, postId)
  const previous = votes.get(key)
  rememberCount(`votes\n${key}`, totalVotes, votes.confirmed(key) !== null)
  const next = previous === choiceIndex ? null : choiceIndex
  // Voting for another choice moves the vote, and taking it back names the choice.
  votes.change(key, next, confirmed => next === null
    ? voteInYouTubePoll(postId, channelId, confirmed, false, account)
    : voteInYouTubePoll(postId, channelId, next, true, account),
  voteFailed, () => { if (next !== null) loadPollResults(postId, channelId) })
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
  const account = store.getters.getYouTubeAccount
  const key = getKey(account, postId)
  if (votes.get(key) !== null) return
  rememberCount(`votes\n${key}`, totalVotes, false)
  votes.change(key, choiceIndex, () => voteInYouTubePoll(postId, channelId, choiceIndex, true, account, isCorrect), voteFailed)
}

/**
 * The vote or answer count with the account's vote or answer made here.
 * @param {string} postId
 * @param {number | null} totalVotes as loaded
 */
export function getShownVoteCount(postId, totalVotes) {
  const key = getKey(store.getters.getYouTubeAccount, postId)
  return countWithOwn(`votes\n${key}`, totalVotes, votes.get(key) !== null)
}

/** @type {Map<string, import('./api/youtube-account-parsers').PollChoiceResult[]>} */
const pollResults = reactive(new Map())
const loadingPollResults = new Set()

/**
 * The share of the votes of each choice, once the account voted here.
 * @param {string} postId
 */
export function getPollResults(postId) {
  return pollResults.get(postId) ?? null
}

/**
 * @param {string} postId
 * @param {string} channelId
 */
async function loadPollResults(postId, channelId) {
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
 * The account's rating of a post, as made here.
 * @param {string} postId
 * @returns {'LIKE' | 'DISLIKE' | null}
 */
export function getPostRating(postId) {
  return ratings.get(getKey(store.getters.getYouTubeAccount, postId))
}

/**
 * Likes or dislikes a post, or takes the rating back when it has it.
 * @param {string} postId
 * @param {string} channelId the post's channel
 * @param {'LIKE' | 'DISLIKE'} type
 * @param {number | null} likeCount the like count as loaded
 */
export function ratePost(postId, channelId, type, likeCount) {
  const account = store.getters.getYouTubeAccount
  const key = getKey(account, postId)
  const previous = ratings.get(key)
  rememberCount(`likes\n${key}`, likeCount, ratings.confirmed(key) === 'LIKE')
  const next = previous === type ? null : type
  ratings.change(key, next, confirmed => {
    // Liking replaces a dislike and the reverse, like on YouTube.
    const action = next === 'LIKE' ? 'like' : next === 'DISLIKE' ? 'dislike' : confirmed === 'LIKE' ? 'unlike' : 'undislike'
    return rateYouTubePost(postId, channelId, action, account)
  }, error => i18n.global.t('YouTube Account.Rating Failed', { error }))
}

/**
 * The like count with the account's like made here.
 * @param {string} postId
 * @param {number | null} likeCount as loaded
 */
export function getShownLikeCount(postId, likeCount) {
  const key = getKey(store.getters.getYouTubeAccount, postId)
  return countWithOwn(`likes\n${key}`, likeCount, ratings.get(key) === 'LIKE')
}
