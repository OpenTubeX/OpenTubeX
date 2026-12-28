// @ts-check
// Comments away from the Watch page, which are those of community posts.
import { h, shallowReactive, shallowRef } from 'vue'
import store from '../../renderer/store/index'
import { tabIdKey } from '../../renderer/tabs/TabContext'
import { useCommentTools } from './commentTools.js'
import { CommentSection } from './components.js'
import { headless, mountHeadless } from './headless.js'

/**
 * @param {object} input
 * @param {string} input.tabId
 * @param {string} input.postId
 * @param {string} input.authorId the channel of the post
 * @param {string} [input.channelName]
 * @param {string} [input.channelThumbnail]
 * @param {number | null} [input.commentCount]
 * @param {string | null} [input.commentId] shown first and highlighted
 * @param {string} [input.title] of the post, for the list of watched comments
 */
export function createCommentPage({ tabId, postId, authorId, channelName = '', channelThumbnail = '', commentCount = null, commentId = null, title = '' }) {
  const section = shallowRef(/** @type {Record<string, any> | null} */ (null))
  const props = shallowReactive({
    id: postId,
    channelName,
    channelThumbnail,
    isPostComments: true,
    postAuthorId: authorId,
    // Only YouTube sorts the comments of posts
    showSortBy: store.getters.getBackendPreference === 'local',
    initialCommentCount: commentCount,
    videoTitle: title,
    highlightedCommentId: commentId,
  })
  const component = headless(CommentSection, bindings => { section.value = bindings }, useCommentTools)
  const { unmount } = mountHeadless({ render: () => h(component, props) }, new Map([[tabIdKey, tabId]]))
  return {
    /** The section with its tools, once it runs. */
    get source() { return section.value && { section: section.value, tools: section.value.tools } },
    props,
    unmount,
  }
}

/** @typedef {ReturnType<typeof createCommentPage>} CommentPage */
