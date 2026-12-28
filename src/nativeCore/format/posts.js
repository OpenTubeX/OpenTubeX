// @ts-check
import store from '../../renderer/store/index'
import { usesInvidiousApi } from '../../apiBackends'
import { containsForbiddenText } from '../../forbiddenText'
import { youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious-image-url'
import { getPollResults, getPollVote, getPostRating, getShownLikeCount, getShownVoteCount } from '../../renderer/helpers/postInteractions'
import { isSubscriptionEntryNew } from '../../renderer/helpers/subscription-seen-videos'
import { isVideoHiddenByPreferences } from '../../renderer/helpers/subscriptionFilters'
import { getPostTabTitle } from '../../renderer/helpers/tabTitles'
import { isRoundedNumber } from '../../renderer/helpers/viewCounts'
import { isSignedInToYouTube } from '../../renderer/helpers/youtube-account-state'
import { linkedText, postSource, postText } from './richText.js'
import { formatNumber, relativeText, t } from './text.js'
import { translationOf } from './translations.js'

/** @typedef {import('./context.js').ItemContext} ItemContext */
/** @typedef {{ url: string, width: number | string, height: number | string }} Image */

/** @param {string} url */
function postImageUrl(url) {
  if (!url) return null
  if (!process.env.SUPPORTS_LOCAL_API || usesInvidiousApi(store.getters.getBackendPreference)) return youtubeImageUrlToInvidious(url)
  return url.startsWith('//') ? `https:${url}` : url
}

/** @param {Image[] | undefined} images @param {boolean} [keepCrop] */
function largestImage(images, keepCrop = false) {
  const [image] = [...images ?? []].sort((a, b) => Number.parseInt(String(b.width)) - Number.parseInt(String(a.width)))
  if (!image) return null
  // Several images match YouTube's square crops. A single one shows the full frame.
  const url = keepCrop ? image.url : image.url.replace(/-c-fcrop64=[^-]+/i, '')
  const width = Number.parseInt(String(image.width))
  const height = Number.parseInt(String(image.height))
  return { url: postImageUrl(url), ratio: width > 0 && height > 0 ? width / height : undefined }
}

/** @param {number | null | undefined} loaded @param {number | null | undefined} [shown] */
function countText(loaded, shown = loaded) {
  return shown == null ? undefined : formatNumber(shown, loaded != null && isRoundedNumber(loaded) ? { notation: 'compact' } : undefined)
}

/** @param {any} post */
export function canRatePost(post) {
  return Boolean(post.postId && post.authorId) && isSignedInToYouTube(store.getters)
}

/** @param {any} post @param {any} poll */
function formatPoll(post, poll) {
  const quiz = poll.type === 'quiz'
  const canVote = canRatePost(post)
  const vote = canVote ? getPollVote(post.postId) : null
  const total = poll.totalVotes ?? 0
  const votes = canVote ? getShownVoteCount(post.postId, total) ?? 0 : total
  const loaded = !quiz && vote !== null ? getPollResults(post.postId) : null
  const results = loaded?.length === poll.content.length ? loaded : null
  return {
    quiz,
    canVote: canVote && (!quiz || vote === null),
    vote: vote ?? undefined,
    votes: t('Channel.Posts.votes', { votes: countText(total, votes) }, votes),
    choices: poll.content.map((/** @type {any} */ choice, /** @type {number} */ index) => {
      // The app shows them small, and even the smallest one is large enough.
      const image = choice.image?.reduce((/** @type {Image} */ smallest, /** @type {Image} */ next) => next.height < smallest.height ? next : smallest, choice.image[0])
      const result = results?.[index]
      const share = result ? (index === vote ? result.selected.ratio : result.unselected.ratio) : undefined
      return {
        text: choice.text,
        image: image ? postImageUrl(image.url) : undefined,
        correct: quiz ? choice.isCorrect === true : undefined,
        explanation: choice.explanation || undefined,
        share,
        shareText: share === undefined ? undefined : formatNumber(share, { style: 'percent' }),
      }
    }),
  }
}

/** Why a post shows a text instead of its video. @param {any} video @param {ItemContext} context */
function hiddenVideoText(video, context) {
  if (isVideoHiddenByPreferences(video, { membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet })) {
    return t('Channel.Posts.Members-only video hidden by OpenTubeX')
  }
  const blocked = context.forbiddenTitles !== false && containsForbiddenText([video.title], store.getters.getActiveForbiddenTitles)
  return blocked && !store.getters.getBlurBlockedItemsActive ? t('Channel.Posts.Video hidden by OpenTubeX because of its title') : null
}

/**
 * @param {any} post
 * @param {ItemContext} context
 * @param {(data: any, context: ItemContext) => any} formatItem
 */
function formatAttachment(post, context, formatItem) {
  const attachment = post.postContent
  switch (attachment?.type) {
    case 'image':
      return { images: [largestImage(attachment.content)].filter(image => image?.url) }
    case 'multiImage':
      return { images: attachment.content.map((/** @type {Image[]} */ images) => largestImage(images, true)).filter((/** @type {any} */ image) => image?.url) }
    case 'video': {
      const hidden = hiddenVideoText(attachment.content, context)
      if (hidden) return { notice: hidden }
      const blocked = store.getters.getBlurBlockedItemsActive && context.forbiddenTitles !== false &&
        containsForbiddenText([attachment.content.title], store.getters.getActiveForbiddenTitles)
      return { item: { key: 'attachment', ...formatItem({ type: 'video', ...attachment.content }, { page: context.page, incognito: context.incognito, tabId: context.tabId }), blocked } }
    }
    case 'playlist':
      return { item: { key: 'attachment', ...formatItem({ type: 'playlist', ...attachment.content }, {}) } }
    case 'poll':
    case 'quiz':
      return { poll: formatPoll(post, attachment) }
    case 'sharedPost':
      return attachment.content
        ? { shared: { key: 'shared', ...formatPost(attachment.content, { ...context, embeddedPost: true, singlePost: false }, formatItem) } }
        : { notice: t('Channel.Posts.Original post unavailable') }
    default:
      return {}
  }
}

/** @param {any} post @param {ItemContext} context */
export function isNewPost(post, context) {
  return !context.embeddedPost && isSubscriptionEntryNew(post, store.getters.getSubscriptionSeenPostsById, store.getters.getActiveDataScope, 'postId')
}

/**
 * @param {any} post
 * @param {ItemContext} context
 * @param {(data: any, context: ItemContext) => any} formatItem
 * @returns {Record<string, any>}
 */
export function formatPost(post, context, formatItem) {
  const { getters } = store
  const translation = translationOf('post', postSource(post.postText))
  const text = translation?.text ? linkedText(translation.text) : postText(post.postText)
  const canRate = canRatePost(post)
  const { commentCount, voteCount } = post
  const comments = context.singlePost ? formatNumber(commentCount) : countText(commentCount)
  return {
    id: post.postId,
    type: 'post',
    title: text.text.slice(0, 100),
    route: `/post/${post.postId}?authorId=${encodeURIComponent(post.authorId ?? '')}`,
    tabTitle: getPostTabTitle(post.author),
    channel: {
      id: post.authorId || undefined,
      name: post.author ?? '',
      avatars: [largestImage(post.authorThumbnails)?.url ?? null],
      route: getters.getDisableChannelLinks || !post.authorId ? undefined : `/channel/${post.authorId}`,
    },
    date: post.publishedTime ? relativeText(post.publishedTime) : undefined,
    isNew: getters.getShowNewSubscriptionFeedIndicators && isNewPost(post, context) && post.hideNewSubscriptionFeedIndicator !== true,
    post: {
      text,
      translation: translation ? { label: translation.label, loading: translation.loading } : undefined,
      ...formatAttachment(post, context, formatItem),
      likes: voteCount == null ? undefined : countText(voteCount, canRate ? getShownLikeCount(post.postId, voteCount) : voteCount),
      canRate,
      rating: canRate ? getPostRating(post.postId) ?? undefined : undefined,
      comments: getters.getHideComments || context.singlePost
        ? undefined
        : commentCount == null ? t('Channel.Posts.View Full Post') : comments,
      commentsLabel: commentCount == null ? undefined : t('Global.Counts.Comment Count', { count: comments }, commentCount),
      canShare: !getters.getHideSharingActions && !context.embeddedPost,
    },
  }
}
