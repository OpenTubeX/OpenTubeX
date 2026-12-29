// @ts-check
// Comments of the video that a Watch page shows, named by its `sessionId`, or
// of a community post, named by the `sessionId` that `comments.open` returns.
import { shallowReactive } from 'vue'
import { holdClock } from '../format/clock.js'
import { defineSlices } from '../slices.js'
import { findSession } from '../watch/sessions.js'
import { loadedWatch, useWatch } from './watch.js'

/** @typedef {import('./watch.js').SessionInput} SessionInput */

/** @type {Map<string, import('../watch/commentPage.js').CommentPage>} */
const pages = shallowReactive(new Map())

/** @param {SessionInput} input */
function findSource({ sessionId }) {
  const page = pages.get(sessionId)
  if (page) return page.source
  const section = findSession({ sessionId })?.parts.comments
  return section ? { section, tools: section.tools } : null
}

/** @param {string} name */
const action = name => async (/** @type {any} */ input) => {
  const watch = await useWatch()
  const source = findSource(input)
  if (!source) throw new Error('No comments are open')
  const actions = /** @type {Record<string, (source: any, input: any) => unknown>} */ (watch.commentActions)
  return await actions[name](source, input)
}

const ACTIONS = [
  'load', 'reload', 'more', 'sort', 'filter', 'toggleReplies', 'moreReplies', 'togglePin', 'toggleWatch', 'copyLink',
  'toggleTranslation', 'rate', 'setReplyingTo', 'setEditing', 'mentions', 'post', 'edit', 'delete',
]

export const commentsApi = {
  ...Object.fromEntries(ACTIONS.map(name => [`comments.${name}`, action(name)])),
  /** Opens the comments of a community post. @param {Parameters<import('./watch.js').WatchModule['createCommentPage']>[0]} input */
  'comments.open': async input => {
    const watch = await useWatch()
    const sessionId = `comments-${crypto.randomUUID()}`
    pages.set(sessionId, watch.createCommentPage(input))
    return { sessionId }
  },
  /** @param {SessionInput} input */
  'comments.close': ({ sessionId }) => {
    pages.get(sessionId)?.unmount()
    pages.delete(sessionId)
  },
}

/**
 * @param {(watch: import('./watch.js').WatchModule, source: any, input: any) => unknown} read
 * @returns {(input: any) => unknown}
 */
const sourceSlice = read => input => {
  const watch = loadedWatch()
  const source = watch && findSource(input)
  return source ? read(watch, source, input) : null
}

const readItems = sourceSlice((watch, source, input) => watch.commentItemsView(source, input))

defineSlices({
  'comments.state': sourceSlice((watch, source) => watch.commentsView(source)),
  /** At most 100 threads, each with the replies it shows. */
  'comments.items': {
    /** @param {SessionInput & { offset?: number, limit?: number }} input */
    open(input) {
      const release = holdClock()
      return { read: () => readItems(input), close: release }
    }
  },
})
