// @ts-check
import { shallowReactive, shallowRef, watch } from 'vue'
import store from '../../renderer/store/index'
import { getInvidiousCommunityPost } from '../../renderer/helpers/api/invidious'
import { getLocalCommunityPost } from '../../renderer/helpers/api/local'
import { markWatchedThreadOpened } from '../../renderer/helpers/commentReplyNotifications'
import { markPostNotificationsRead } from '../../renderer/helpers/notificationHistory'
import { loadAccountPostRatings } from '../../renderer/helpers/postInteractions'
import { getPostTabTitle } from '../../renderer/helpers/tabTitles'
import { findSavedTitle } from '../../renderer/helpers/unloadedTabTitles'
import { getYouTubeSyncKey } from '../../renderer/helpers/youtube-account-state'
import { t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { isUnsupported, loadFromBackends, unsupportedMessage } from './backends.js'

/**
 * @param {{ postId: string, authorId?: string, commentId?: string, incognito?: boolean }} input
 * @param {{ id: string, signal: AbortSignal }} page
 */
export function createPostPage(input, page) {
  const { getters } = store
  const { postId, incognito = false } = input
  const post = shallowRef(/** @type {any} */ (null))
  const status = shallowReactive({ loading: true, problem: /** @type {'missing' | 'failed' | 'unsupported' | null} */ (null) })
  const commentId = shallowRef(input.commentId)
  const authorId = () => post.value?.authorId ?? input.authorId

  async function load() {
    Object.assign(status, { loading: true, problem: null })
    try {
      const { result } = await loadFromBackends({
        local: signal => getLocalCommunityPost(postId, input.authorId, signal),
        invidious: signal => getInvidiousCommunityPost(postId, input.authorId, signal),
      }, page.signal)
      if (page.signal.aborted) return
      post.value = result
      if (result === null) status.problem = 'missing'
    } catch (error) {
      if (!page.signal.aborted) status.problem = isUnsupported(error) ? 'unsupported' : 'failed'
    } finally {
      status.loading = false
    }
  }

  const list = createList(`${page.id}/post`, {
    items: () => post.value ? [{ ...post.value, type: 'community' }] : [],
    filter: false,
    context: { page: 'other', incognito, singlePost: true },
  })
  load()

  // YouTube tells the account's ratings only on the channel's page, for its newest posts.
  watch([authorId, () => getters.getYouTubeAccountLoadRatings, () => getYouTubeSyncKey(getters.getYouTubeAccount)], ([channelId]) => {
    if (channelId) loadAccountPostRatings(channelId)
  }, { immediate: true })
  if (!incognito) {
    markPostNotificationsRead(postId)
    // Opening a link to a comment, as from a notification, keeps the comments watched in its thread watched longer.
    watch(commentId, id => {
      if (id) markWatchedThreadOpened(postId, id).catch(error => console.error('Failed to count opening a watched comment', error))
    }, { immediate: true })
    // Naming its channel marks the post as seen before the Posts feed lists it.
    watch([() => getters.getSubscriptionCacheReady, authorId], ([ready, channelId]) => {
      if (ready) store.dispatch('markSubscriptionPostAsSeen', channelId ? { postId, channelIds: [channelId] } : postId)
    }, { immediate: true })
  }

  function problem() {
    switch (status.problem) {
      case 'missing': return { message: t('Channel.Posts.Post unavailable'), icon: 'comment-exclamation', canRetry: false }
      case 'unsupported': return { message: unsupportedMessage(), icon: 'server', canRetry: false }
      case 'failed': return { message: t('Channel.Posts.Post Load Error'), icon: 'circle-exclamation', canRetry: true }
      default: return null
    }
  }

  return {
    /** @param {{ commentId?: string }} next */
    update(next) { commentId.value = next.commentId },
    state() {
      const query = authorId() ? { authorId: authorId() } : {}
      return {
        // Named with the saved author when the post is not shown.
        title: post.value ? getPostTabTitle(post.value.author) : findSavedTitle(`/post/${postId}`, query) ?? getPostTabTitle(),
        loading: status.loading,
        problem: problem(),
        list: listInfo(list),
        // The address with the author, so that opening the post again needs no lookup.
        route: authorId() ? `/post/${postId}?authorId=${authorId()}${commentId.value ? `&commentId=${encodeURIComponent(commentId.value)}` : ''}` : null,
        comments: getters.getHideComments || !post.value
          ? null
          : {
              postId: post.value.postId,
              authorId: post.value.authorId ?? null,
              channelName: post.value.author ?? '',
              channelThumbnail: post.value.authorThumbnails?.[0]?.url ?? null,
              count: post.value.commentCount ?? null,
              highlightedCommentId: commentId.value ?? null,
              canSort: getters.getBackendPreference === 'local',
            },
      }
    },
    retry: load,
  }
}
