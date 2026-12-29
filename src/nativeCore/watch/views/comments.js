// @ts-check
// The comments of a video or community post, from the WebView interface's
// comment section, which loads, sorts, filters, pins and translates them.
import i18n from '../../../renderer/i18n/index'
import { getCommentReplyAccessibleLabel, getCommentReplyCount } from '../../../renderer/helpers/comment-replies'
import { getCommentRating, getShownCommentLikeCount, rateComment } from '../../../renderer/helpers/accountRatings'
import { editYouTubeComment, performYouTubeCommentAction, postYouTubeComment } from '../../../renderer/helpers/api/youtube-account'
import { getSelectedYouTubeProfile, getYouTubeChannelKey } from '../../../renderer/helpers/youtube-account-state'
import { trackCommentReplies, updateEditedWatchedComment } from '../../../renderer/helpers/commentReplyNotifications'
import { ERROR_TOAST_ICON, formatNumber, formatViewCount, getRelativeTimeFromDate, showToast } from '../../../renderer/helpers/utils'
import { isRoundedNumber } from '../../../renderer/helpers/viewCounts'
import { findCommentMentions, getCommentEditDraft, getCommentSubmitText, getRootCommentId } from '../../../renderer/components/CommentSection/youTubeComments'
import store from '../../../renderer/store/index'
import { currentTime } from '../../format/clock.js'
import { cachedSpans, markMatches } from '../richText.js'
import { page } from './upNext.js'

/** @type {any} */
const t = i18n.global.t

/** Replies of a thread that show at once, so that an open thread of thousands does not cross with its page. */
const REPLY_STEP = 100

/**
 * A comment section that runs: its bindings, and what the app adds to it.
 * @typedef {object} CommentSource
 * @property {Record<string, any>} section
 * @property {import('../commentTools.js').CommentTools} tools
 */

/** Why no comments show. @param {Record<string, any>} section */
function emptyMessage(section) {
  if (section.props.commentsDisabled) return t('Comments.Comments are turned off')
  if (!section.showComments.value || section.commentData.value.length > 0 || section.isLoading.value) return null
  return section.props.isPostComments
    ? t('Comments.There are no comments available for this post')
    : t('Comments.There are no comments available for this video')
}

/** @param {CommentSource} source */
export function commentsView({ section, tools }) {
  const { getters } = store
  const enabled = section.youTubeComments.enabled.value
  const profile = getSelectedYouTubeProfile(getters.getYouTubeAccount)
  const sorts = section.sortValues.value
  return {
    title: section.commentsTitle.value,
    countText: section.formattedCommentCount.value || null,
    loading: section.isLoading.value,
    /** Loaded, or saved pins that show although loading failed. */
    shown: section.commentListShown.value,
    canLoad: section.canPerformInitialCommentLoading.value,
    refused: section.commentsRefused.value,
    message: emptyMessage(section),
    disabled: section.props.commentsDisabled,
    more: {
      available: section.canPerformMoreCommentLoading.value,
      automatic: section.canAutomaticallyLoadMoreComments.value,
      loading: section.isLoadingMoreComments.value,
    },
    sort: section.canSortComments.value && !section.props.commentsDisabled
      ? {
          selected: section.sortOrder.value,
          options: sorts.map((/** @type {string} */ id, /** @type {number} */ index) => ({ id, label: section.sortNames.value[index], icon: section.sortIcons.value[index].at(-1) })),
        }
      : null,
    timedHint: section.isTimedSort.value && section.nextTimedCommentTime.value
      ? section.visibleCommentEntries.value.length === 0
        ? t('Comments.Timed comments appear as the video plays', { time: section.nextTimedCommentTime.value })
        : t('Comments.Next timed comment at', { time: section.nextTimedCommentTime.value })
      : null,
    filters: {
      active: section.commentFilters.value.some((/** @type {any} */ filter) => filter.active),
      query: section.commentSearchQuery.value,
      searches: section.commentSearchOpen.value,
      options: section.commentFilters.value.map((/** @type {any} */ { key, label, icon, thumbnail, active }) => ({ id: key, label, icon, thumbnail: thumbnail || null, active })),
      canUse: section.canUseCommentTools.value,
      resultText: section.hasActiveCommentFilters.value
        ? t('Comments.Loaded comment search result count', { count: section.matchingCommentCount.value, total: section.loadedCommentCount.value }, section.matchingCommentCount.value)
        : null,
      emptyText: section.commentListShown.value && section.visibleCommentEntries.value.length === 0 && (section.hasActiveCommentFilters.value || !section.isTimedSort.value)
        ? t('Comments.No loaded comments match your filters')
        : null,
    },
    account: enabled
      ? {
          name: profile?.name ?? '',
          handle: profile?.handle ?? null,
          thumbnail: profile?.thumbnail ?? null,
          channels: getters.getYouTubeAccount?.profiles?.length ?? 0,
          replyingTo: section.youTubeComments.replyingTo.value,
          editing: section.youTubeComments.editing.value,
          posting: tools.posting.value,
        }
      : null,
    count: section.visibleCommentEntries.value.length,
    highlighted: section.props.highlightedCommentId ?? null,
  }
}

/**
 * @param {CommentSource} source
 * @param {any} comment
 * @param {boolean} isPersonallyPinned
 */
function toComment({ section, tools }, comment, isPersonallyPinned) {
  const { getters } = store
  const account = section.youTubeComments
  const rates = account.enabled.value
  const channelLinks = section.enableChannelLinks.value
  const translated = section.translationEnabled.value && comment.showTranslated && comment.translatedLanguage === section.translationLanguage.value
  const shorten = section.shortenViewCounts.value
  const likes = rates ? getShownCommentLikeCount(comment.id, comment.likes ?? 0) : comment.likes ?? 0
  const isOwn = rates && ((account.channelId.value !== null && comment.authorId === account.channelId.value) ||
    (account.postedBy.has(comment.id) && account.postedBy.get(comment.id) === getYouTubeChannelKey(getters.getYouTubeAccount)))
  const image = comment.imageAttachment?.image?.sources?.find((/** @type {any} */ candidate) => /^https:\/\//i.test(candidate.url))
  const query = section.normalizedCommentSearchQuery.value
  const hasPhoto = comment.authorThumb && (!section.hideCommentPhotos.value || comment.isOwner)
  return {
    id: comment.id,
    author: comment.author,
    authorSpans: query === '' ? null : markMatches(comment.author, query),
    authorId: comment.authorId ?? '',
    authorRoute: channelLinks && comment.authorLink ? `/channel/${comment.authorLink}` : null,
    authorThumb: hasPhoto ? comment.authorThumb : null,
    isOwner: comment.isOwner === true,
    verified: comment.authorVerified === true,
    verifiedArtist: comment.authorVerifiedArtist === true,
    memberIcon: comment.isMember && typeof comment.memberIconUrl === 'string' ? comment.memberIconUrl : null,
    subscribed: section.subscribedChannelIds.value.has(comment.authorId),
    pinnedBy: comment.isPinned ? `${t('Comments.Pinned by')} ${section.props.channelName}` : null,
    pinned: isPersonallyPinned,
    pinLabel: isPersonallyPinned
      ? t('Comments.Unpin comment by author', { author: comment.author })
      : t('Comments.Pin comment by author', { author: comment.author }),
    watched: tools.watching.canWatchComments.value && Boolean(comment.authorId) ? tools.watching.isCommentWatched(comment) : null,
    highlighted: comment.id === section.props.highlightedCommentId,
    text: cachedSpans(comment, translated ? comment.translatedText : comment.text, { timestamps: true, highlight: query }),
    translation: section.translationEnabled.value && comment.translationText && tools.offersTranslation(comment)
      ? {
          shown: translated === true,
          loading: section.loadingTranslationIds.has(comment.id),
          label: translated ? t('Comments.Show original') : t('Comments.Translate to {language}', { language: section.translationLanguageName.value }),
        }
      : null,
    image: comment.imageAttachment
      ? {
          url: image?.url ?? null,
          width: image?.width ?? comment.imageAttachment.width ?? null,
          height: image?.height ?? comment.imageAttachment.height ?? null,
          label: comment.imageAttachment.rendererContext?.accessibilityContext?.label ?? '',
          unavailableText: comment.imageAttachment.unavailableText || t('Comments.Image unavailable'),
        }
      : null,
    // A server clock ahead of this one would make a new comment read "in a few seconds"
    time: comment.published ? getRelativeTimeFromDate(comment.published, false, true, Math.max(currentTime(), comment.published)) : comment.time ?? '',
    isEdited: comment.isEdited === true,
    likes: section.hideCommentLikes.value
      ? null
      // A count YouTube rounded stays rounded with the likes made here
      : rates ? formatNumber(likes, shorten && isRoundedNumber(comment.likes ?? 0) ? { notation: 'compact' } : undefined) : formatViewCount(likes, shorten),
    rating: rates ? getCommentRating(comment.id) : null,
    canRate: rates,
    canEdit: isOwn,
    hearted: comment.isHearted ? comment.creatorThumbnail || section.props.channelThumbnail || null : null,
    isHearted: comment.isHearted === true,
  }
}

/** @param {boolean} shown @param {number} replyCount */
const replyToggleLabel = (shown, replyCount) => shown
  ? t('Comments.Hide {replyCount} replies', { replyCount }, replyCount)
  : t('Comments.Reply Count', { replyCount }, replyCount)

/** @param {{ children: any[] }} node @returns {number} */
const countNodes = node => node.children.reduce((/** @type {number} */ count, /** @type {any} */ child) => count + 1 + countNodes(child), 0)

/**
 * Where a row of a thread hangs: on the line of the comment it answers.
 * @typedef {{ parentId: string, depth: number }} ReplyPlace
 */

/**
 * A list keeps its first entry in place. This one is another entry once
 * replies load, so that they show where it was and not above the screen.
 * @param {ReplyPlace} place
 * @param {boolean} loading
 * @param {number} index
 */
const moreButton = ({ parentId, depth }, loading, index) => ({
  id: `${parentId}:more${index}`, parentId, depth, button: { action: 'moreReplies', icon: 'angle-down', label: t('Comments.Show More Replies'), loading },
})

/**
 * The replies of a comment as rows, in the order they show, with the buttons
 * that show more of them.
 * @param {CommentSource} source
 * @param {any[]} nodes
 * @param {ReplyPlace} place
 * @param {any[]} rows
 * @param {number} limit
 */
function addReplies(source, nodes, place, rows, limit) {
  const { section, tools } = source
  const filtering = section.hasActiveCommentFilters.value
  for (const node of nodes) {
    if (rows.length >= limit) return
    const { reply, children } = node
    const loading = section.replyLoads.has(reply.id)
    const loadsMore = !filtering && ((reply.dataType === 'local' && reply.hasReplyToken) || loading)
    const hasReplies = children.length > 0 || loadsMore
    const collapsed = !filtering && tools.collapsed.has(reply.id)
    const label = replyToggleLabel(!collapsed, Math.max(getCommentReplyCount(reply), countNodes(node)))
    rows.push({
      id: reply.id,
      ...place,
      comment: {
        ...toComment(source, reply, section.isCommentPersonallyPinned(reply.id)),
        line: hasReplies ? { label, expanded: !collapsed, enabled: !filtering } : null,
      },
    })
    if (!hasReplies) continue
    const inside = { parentId: reply.id, depth: place.depth + 1 }
    if (collapsed) {
      rows.push({ id: `${reply.id}:show`, ...inside, button: { action: 'toggleReplies', icon: 'angle-down', label } })
      continue
    }
    addReplies(source, children, inside, rows, limit)
    if (loadsMore && rows.length < limit) rows.push(moreButton(inside, loading, rows.length))
  }
}

/** @param {CommentSource} source @param {string} threadId @param {any[]} nodes */
function shownReplies(source, threadId, nodes) {
  const limit = source.tools.replyLimits.get(threadId) ?? REPLY_STEP
  /** @type {any[]} */
  const rows = []
  addReplies(source, nodes, { parentId: threadId, depth: 1 }, rows, limit + 1)
  return { rows: rows.slice(0, limit), limit, isCut: rows.length > limit }
}

/**
 * Tells each row which of the lines beside it go on below it, one for each
 * level: a line does while more rows of its level follow.
 * @param {any[]} rows
 */
function withLines(rows) {
  /** @type {boolean[]} */
  let follows = []
  return rows.toReversed().map(row => {
    const lines = Array.from({ length: row.depth }, (_, level) => follows[level] ?? false)
    follows = [...lines.slice(0, -1), true]
    return { ...row, lines }
  }).reverse()
}

/**
 * @param {CommentSource} source
 * @param {{ comment: any, index: number | null, replyNodes: any[] }} entry `index` is null for a pin that only shows from its saved copy
 */
function toThread(source, { comment, index, replyNodes }) {
  const { section } = source
  const filtering = section.hasActiveCommentFilters.value
  const loading = section.replyLoads.has(comment.id)
  const canLoad = !filtering || (section.creatorCommentsOnly.value && comment.hasOwnerReplied && replyNodes.length === 0)
  const loadsMore = canLoad && (loading || comment.hasReplyToken)
  const shown = (replyNodes.length > 0 && (comment.showReplies || filtering)) || (comment.showReplies && loadsMore)
  const canShow = canLoad && comment.numReplies > 0 && !comment.showReplies
  const { rows, isCut } = shownReplies(source, comment.id, shown ? replyNodes : [])
  const place = { parentId: comment.id, depth: 1 }
  const label = replyToggleLabel(comment.showReplies, getCommentReplyCount(comment))
  const accessibleLabel = getCommentReplyAccessibleLabel(comment, t, section.props.channelName)
  if (index !== null && shown) {
    if (loadsMore || isCut) rows.push(moreButton(place, loading, rows.length))
    if (!filtering && comment.numReplies > 0) rows.push({ id: `${comment.id}:hide`, ...place, button: { action: 'toggleReplies', icon: 'angle-up', label } })
  } else if (index !== null && canShow) {
    rows.push({
      id: `${comment.id}:show`,
      ...place,
      button: {
        action: 'toggleReplies',
        icon: 'angle-down',
        label,
        accessibleLabel,
        loading,
        // The creator is among those who replied
        avatar: (comment.hasOwnerReplied && section.props.channelThumbnail) || null,
      },
    })
  }
  return {
    ...toComment(source, comment, section.isCommentPersonallyPinned(comment.id)),
    hasPinnedReply: !section.isCommentPersonallyPinned(comment.id) && section.commentTreeHasPersonalPin(comment),
    line: shown || canShow ? { label: accessibleLabel, expanded: shown, enabled: index !== null && !filtering && !loading } : null,
    replyRows: withLines(rows),
  }
}

/** @param {CommentSource} source @param {{ offset?: number, limit?: number }} input */
export function commentItemsView(source, input) {
  const { section } = source
  const entries = section.commentListShown.value ? section.visibleCommentEntries.value : []
  return { offset: input.offset ?? 0, count: entries.length, items: page(entries, input).map(entry => toThread(source, entry)) }
}

/**
 * @param {Record<string, any>} section
 * @param {string} commentId
 */
function findShown(section, commentId) {
  const rootId = getRootCommentId(commentId)
  const entry = section.commentEntries.value.find((/** @type {any} */ candidate) => candidate.comment.id === rootId)
  const comment = entry && section.findComment(entry.comment, commentId)
  if (!comment) throw new Error('The comment is gone')
  return { root: entry.comment, index: entry.index, comment }
}

/** @param {unknown} error @param {(error: string) => string} toMessage */
function reportFailure(error, toMessage) {
  console.error(error)
  showToast({ message: toMessage(/** @type {any} */ (error)?.message ?? String(error)), icon: /** @type {[string, string]} */ (ERROR_TOAST_ICON) })
}

export const commentActions = {
  /** Loads the comments, also again after a failure. @param {CommentSource} source */
  load({ section }) {
    // A tap can arrive after the comments loaded on their own, and would add them again
    if (section.canPerformInitialCommentLoading.value) return section.getCommentData()
  },
  /** @param {CommentSource} source */
  reload: ({ section }) => section.reloadCommentData(),
  /** The end of the list shows, or its button was tapped. @param {CommentSource} source */
  more({ section }) {
    if (section.canPerformMoreCommentLoading.value) section.getMoreComments()
  },
  /** @param {CommentSource} source @param {{ sort: 'top' | 'newest' | 'timed' }} input */
  sort: ({ section }, { sort }) => section.handleSortChange(sort),
  /**
   * @param {CommentSource} source
   * @param {{ query?: string, toggle?: string }} input the text to search for, or the filter that was tapped
   */
  filter({ section }, { query, toggle }) {
    if (query !== undefined) section.updateCommentSearchQuery(query)
    section.commentFilters.value.find((/** @type {any} */ filter) => filter.key === toggle)?.toggle()
  },
  /** Shows, hides or loads the replies of a comment or reply. @param {CommentSource} source @param {{ commentId: string }} input */
  toggleReplies({ section, tools }, { commentId }) {
    const { root, index } = findShown(section, commentId)
    if (root.id === commentId) {
      if (index !== null) return section.toggleCommentReplies(root)
    } else if (!tools.collapsed.delete(commentId)) {
      tools.collapsed.add(commentId)
    }
  },
  /** Shows the next replies, and loads them first when all others show. @param {CommentSource} source @param {{ commentId: string }} input */
  moreReplies(source, { commentId }) {
    const { section, tools } = source
    const { root, index } = findShown(section, commentId)
    const { replyNodes = [] } = section.visibleCommentEntries.value.find((/** @type {any} */ entry) => entry.comment.id === root.id) ?? {}
    const { rows, limit, isCut } = shownReplies(source, root.id, replyNodes)
    // A full step also has no room for the replies that load now
    if (rows.length === limit) tools.replyLimits.set(root.id, limit + REPLY_STEP)
    if (isCut && root.id === commentId) return
    if (index !== null) return section.getCommentReplies(root, commentId)
  },
  /** Pins the comment for this profile. @param {CommentSource} source @param {{ commentId: string }} input */
  togglePin({ section }, { commentId }) {
    section.togglePersonalCommentPin(commentId, findShown(section, commentId).root)
  },
  /** Watches the comment for replies. @param {CommentSource} source @param {{ commentId: string }} input */
  toggleWatch: ({ section, tools }, { commentId }) => tools.watching.toggleCommentWatch(findShown(section, commentId).comment),
  /** @param {CommentSource} source @param {{ commentId: string }} input */
  copyLink: ({ section }, { commentId }) => section.copyCommentYoutubeLink(commentId),
  /** @param {CommentSource} source @param {{ commentId: string }} input */
  toggleTranslation: ({ section }, { commentId }) => section.toggleCommentTranslation(findShown(section, commentId).comment),
  /** @param {CommentSource} source @param {{ commentId: string, rating: 'LIKE' | 'DISLIKE' }} input */
  rate({ section }, { commentId, rating }) {
    const { comment } = findShown(section, commentId)
    return rateComment(commentId, section.youTubeComments.target.value, rating, comment.likes ?? 0)
  },
  /** Opens the box that answers a comment, or closes it with null. @param {CommentSource} source @param {{ commentId: string | null }} input */
  setReplyingTo({ section }, { commentId }) { section.youTubeComments.replyingTo.value = commentId },
  /**
   * Opens the box that edits a comment of the account, or closes it with null.
   * @param {CommentSource} source
   * @param {{ commentId: string | null }} input
   * @returns {{ text: string, mentions: { handle: string, channelId: string }[] } | null} what the box starts with
   */
  setEditing({ section }, { commentId }) {
    section.youTubeComments.editing.value = commentId
    return commentId === null ? null : getCommentEditDraft(findShown(section, commentId).comment)
  },
  /**
   * The people that a `@` in the comment box suggests.
   * @param {CommentSource} source
   * @param {{ commentId?: string | null, query: string }} input `commentId` is what the box answers or edits
   */
  mentions({ section }, { commentId = null, query }) {
    const wanted = query.toLowerCase()
    const candidates = section.getMentionCandidates(commentId === null ? null : getRootCommentId(commentId))
      .filter((/** @type {any} */ candidate) => candidate.handle.slice(1).toLowerCase().includes(wanted))
    const startsWith = (/** @type {any} */ candidate) => candidate.handle.slice(1).toLowerCase().startsWith(wanted)
    return [...candidates.filter(startsWith), ...candidates.filter((/** @type {any} */ candidate) => !startsWith(candidate))].slice(0, 6)
  },
  /**
   * @param {CommentSource} source
   * @param {{ text: string, mentions?: { handle: string, channelId: string }[], parentId?: string | null }} input
   * @returns {Promise<{ posted: boolean }>} without it, the box keeps the text
   */
  async post({ section, tools }, { text, mentions = [], parentId = null }) {
    const account = section.youTubeComments
    const target = account.target.value
    const commentText = text.trim()
    if (commentText === '' || target === null || tools.posting.value) return { posted: false }
    // The comment belongs to the channel in use now, even after a switch while it posts.
    const poster = store.getters.getYouTubeAccount
    const used = [...new Set(findCommentMentions(commentText, mentions).map(range => range.mention))]
    const threadId = parentId === null ? null : getRootCommentId(parentId)
    tools.posting.value = true
    try {
      const created = await postYouTubeComment(target, getCommentSubmitText(commentText, used), parentId ?? undefined, poster)
      // Loaded replies are `parentId.replyId`, which a posted reply's ID may lack.
      const posted = threadId && !created.id.includes('.') ? { ...created, id: `${threadId}.${created.id}` } : created
      account.addComment(posted, commentText, used, parentId, poster)
      trackCommentReplies(target, threadId ?? posted.id, posted.id, poster, commentText, account.videoTitle.value)
      showToast({ message: parentId === null ? t('YouTube Account.Comment Posted') : t('YouTube Account.Reply Posted'), icon: ['fas', 'comment'] })
      if (parentId !== null) account.closeReply(parentId)
      return { posted: true }
    } catch (error) {
      reportFailure(error, message => t('YouTube Account.Comment Failed', { error: message }))
      return { posted: false }
    } finally {
      tools.posting.value = false
    }
  },
  /**
   * @param {CommentSource} source
   * @param {{ commentId: string, text: string, mentions?: { handle: string, channelId: string }[] }} input
   * @returns {Promise<{ saved: boolean }>}
   */
  async edit({ section, tools }, { commentId, text, mentions = [] }) {
    const account = section.youTubeComments
    const target = account.target.value
    const commentText = text.trim()
    if (commentText === '' || target === null || tools.posting.value) return { saved: false }
    const used = [...new Set(findCommentMentions(commentText, mentions).map(range => range.mention))]
    tools.posting.value = true
    try {
      await editYouTubeComment(target, commentId, getCommentSubmitText(commentText, used), store.getters.getYouTubeAccount)
      account.updateComment(commentId, commentText, used)
      updateEditedWatchedComment(target, commentId, commentText)
      showToast({ message: t('YouTube Account.Comment Edited'), icon: ['fas', 'pen-to-square'] })
      account.closeEdit(commentId)
      return { saved: true }
    } catch (error) {
      reportFailure(error, message => t('YouTube Account.Edit Comment Failed', { error: message }))
      return { saved: false }
    } finally {
      tools.posting.value = false
    }
  },
  /** Once the user confirmed it. @param {CommentSource} source @param {{ commentId: string }} input */
  async delete({ section }, { commentId }) {
    const account = section.youTubeComments
    try {
      await performYouTubeCommentAction('delete', commentId, account.target.value)
      account.removeComment(commentId)
      showToast({ message: t('YouTube Account.Comment Deleted'), icon: ['fas', 'trash'] })
    } catch (error) {
      reportFailure(error, message => t('YouTube Account.Delete Comment Failed', { error: message }))
    }
  },
}
