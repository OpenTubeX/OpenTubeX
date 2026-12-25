import { encodeProtoParams } from './protobufParams.js'

/**
 * Keeps the comment UI and saved pins on the same attachment shape.
 * @param {import('youtubei.js').YTNodes.CommentImageAttachmentView | null | undefined} attachment
 */
export function parseLocalCommentImageAttachment(attachment) {
  if (!attachment) return undefined

  return {
    width: attachment.width,
    height: attachment.height,
    image: { sources: attachment.image },
    unavailableText: attachment.unavailable_text,
    rendererContext: {
      accessibilityContext: { label: attachment.renderer_context?.accessibility_context?.label }
    }
  }
}

/**
 * Marks the threads made from flat replies. Unlike nested replies, they come
 * in one list without their parents, so they nest by their mentions instead.
 */
export const FLAT_REPLY_RENDERING_PRIORITY = 'RENDERING_PRIORITY_FLAT_REPLY'

const SKIPPED_COMMENT_TREE_KEYS = new Set([
  'responseContext',
  'frameworkUpdates',
  'trackingParams',
  'thumbnails',
  'commentViewModel',
  'commentRenderer',
  'continuationEndpoint',
  'loggingDirectives',
  'accessibility',
  'accessibilityData',
  'buttonViewModel',
  'icon',
])

/**
 * Walks only the subtrees that can contain comment reply renderers or
 * continuation actions, returning whether any node was mutated.
 * @param {object} node
 * @returns {boolean}
 */
function normalizeCommentTree(node) {
  if (!node || typeof node !== 'object') return false
  let mutated = false

  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (normalizeCommentTree(node[i])) mutated = true
    }
    return mutated
  }

  const replies = node.commentRepliesRenderer
  if (replies && !replies.subThreads && Array.isArray(replies.contents)) {
    replies.subThreads = replies.contents.map(asThread)
    delete replies.contents
    mutated = true
  }
  for (const key of ['appendContinuationItemsAction', 'reloadContinuationItemsCommand']) {
    const action = node[key]
    if (Array.isArray(action?.continuationItems)) {
      const items = action.continuationItems
      let itemChanged = false
      for (let i = 0; i < items.length; i++) {
        if (items[i]?.commentViewModel) {
          itemChanged = true
          break
        }
      }
      if (itemChanged) {
        action.continuationItems = items.map(asThread)
        mutated = true
      }
    }
  }
  for (const key in node) {
    if (SKIPPED_COMMENT_TREE_KEYS.has(key)) continue
    const value = node[key]
    if (value && typeof value === 'object') {
      if (normalizeCommentTree(value)) mutated = true
    }
  }
  return mutated
}

/**
 * YouTube serves both flat and nested comment replies. youtubei.js expects
 * nested threads, including in continuation responses, for both variants.
 * @param {object} data
 */
export function normalizeCommentResponse(data) {
  normalizeCommentTree(data)
}

function asThread(item) {
  return item?.commentViewModel
    ? { commentThreadRenderer: { commentViewModel: item, renderingPriority: FLAT_REPLY_RENDERING_PRIORITY } }
    : item
}

/**
 * @param {Response} response
 * @param {(data: object) => void} [onResponse] receives the JSON response before it is normalized
 */
export async function normalizeCommentFetchResponse(response, onResponse = undefined) {
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return response
  const text = await response.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    // The session data (`/sw.js_data`) is JSON behind a `)]}'` prefix. Failing
    // here would make youtubei.js generate the session locally, and YouTube
    // serves such sessions their replies flat, without the replied-to reply.
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
  onResponse?.(data)
  const mutated = normalizeCommentTree(data)
  if (!mutated) {
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers })
}

export const COMMENT_SORT_TOP = 0
export const COMMENT_SORT_TIMED = 2

/**
 * The comment section's continuation (GetCommentsSectionParams), for the sorts
 * youtubei.js cannot request. It leaves out the zero that stands for Top, so
 * YouTube uses the order the video's channel chose instead. Only the mobile
 * apps offer Timed.
 * @param {string} videoId
 * @param {typeof COMMENT_SORT_TOP | typeof COMMENT_SORT_TIMED} sort
 * @param {string} [commentId] a linked comment, whose thread comes first
 */
export function getCommentsContinuation(videoId, sort, commentId = undefined) {
  /** @type {import('./protobufParams.js').ProtoField[]} */
  const options = [[4, videoId], [6, sort], [15, 2]]
  if (commentId) options.push([16, commentId])
  return encodeProtoParams([[2, [[2, videoId]]], [3, 6], [6, [[4, options], [8, 'comments-section']]]])
}

/**
 * Pairs the comments of a Timed response with the video time they belong to.
 * The timed list also holds welcome and end messages, which have no comment.
 * @param {object} data
 * @returns {{ seconds: number, comment: object, toolbarState: object | undefined }[]}
 */
export function getTimedCommentPayloads(data) {
  const payloads = (data?.frameworkUpdates?.entityBatchUpdate?.mutations ?? []).map(mutation => mutation.payload ?? {})
  const comments = new Map()
  const toolbarStates = new Map()
  for (const payload of payloads) {
    if (payload.commentEntityPayload) comments.set(payload.commentEntityPayload.properties?.commentId, payload.commentEntityPayload)
    if (payload.engagementToolbarStateEntityPayload) toolbarStates.set(payload.engagementToolbarStateEntityPayload.key, payload.engagementToolbarStateEntityPayload)
  }

  return payloads
    .flatMap(payload => payload.timedMarkersListSyncEntity?.timedListData?.sections ?? [])
    .flatMap(section => section.timedSyncDataList ?? [])
    .filter(item => comments.has(item.syncItemId))
    .map(item => {
      const comment = comments.get(item.syncItemId)
      for (const run of comment.properties.content?.commandRuns ?? []) {
        addWebCommandMetadata(run.onTap?.innertubeCommand)
      }
      return {
        seconds: Number(item.videoTimeMs) / 1000,
        comment,
        toolbarState: toolbarStates.get(comment.properties.toolbarStateKey)
      }
    })
    .sort((first, second) => first.seconds - second.seconds)
}

/**
 * Android comment links lack the web metadata that youtubei.js reads link
 * types and URLs from. External links keep their URL in the urlEndpoint.
 * @param {object | undefined} command
 */
function addWebCommandMetadata(command) {
  if (!command || command.commandMetadata) return

  let webCommandMetadata
  if (command.watchEndpoint) {
    const { videoId, startTimeSeconds } = command.watchEndpoint
    webCommandMetadata = {
      url: `/watch?v=${videoId}${startTimeSeconds ? `&t=${startTimeSeconds}s` : ''}`,
      webPageType: 'WEB_PAGE_TYPE_WATCH'
    }
  } else if (command.browseEndpoint) {
    const { browseId, canonicalBaseUrl } = command.browseEndpoint
    webCommandMetadata = {
      url: canonicalBaseUrl ?? `/channel/${browseId}`,
      webPageType: browseId?.startsWith('UC') ? 'WEB_PAGE_TYPE_CHANNEL' : 'WEB_PAGE_TYPE_BROWSE'
    }
  }
  if (webCommandMetadata) command.commandMetadata = { webCommandMetadata }
}
